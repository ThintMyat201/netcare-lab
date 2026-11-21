import { useState, useEffect, useMemo, useRef } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { Check, CheckCheck, ArrowUpRight, AlertTriangle, Plus, ArrowRight, Info } from 'lucide-react';
import { useAuth } from '../context';
import { api, errorText, time } from '../lib/api';
import {
  mergeChecklists,
  mergeTickets,
  getLabInspectionProgress,
  formatLocationWithCode,
  findLocation,
} from '../lib/workflow';
import { PageTitle, Button, Modal, Field, Select, ErrorBox, Loading, Empty, useData } from '../components/shared';
import { Asset, Checklist, Shift, Ticket } from '../lib/types';
import { DUTY_LABEL, DUTY_TONE, dutyState, myDutyToday, normalizeLabId, isAcknowledged } from '../lib/duty';
import { dayKeyOf, formatDay } from '../lib/audit';

const categories: [string, string, string, string][] = [
  [
    'power',
    'Power & Boot Sequence',
    'Powers on smoothly and boots OS without errors',
    'Hardware / Peripheral (Tier 1)',
  ],
  [
    'display',
    'Monitor & Display',
    'Screen is clear, properly colored, and responsive',
    'Hardware / Peripheral (Tier 1)',
  ],
  [
    'peripherals',
    'Keyboard & Mouse',
    'All keys, wheel, and pointer buttons respond accurately',
    'Hardware / Peripheral (Tier 1)',
  ],
  [
    'network',
    'Campus Network & Connectivity',
    'Successfully connects to campus network with valid IP',
    'Network / Connectivity (Tier 2)',
  ],
  [
    'software',
    'Required Applications',
    'Required lab software packages launch and run normally',
    'Hardware / Peripheral (Tier 1)',
  ],
];

const LAB_NAMES: Record<string, string> = {
  'lab-1': 'Computing Lab A',
  'lab-2': 'Computing Lab B',
  'lab-4': 'Computing Lab C',
  'lab-3': 'Cisco & Network Lab (Innovation Lab)',
};
const LAB_OPTIONS: [string, string][] = [
  ['lab-1', '[B-04-03] Computing Lab A'],
  ['lab-2', '[B-04-04] Computing Lab B'],
  ['lab-4', '[B-04-05] Computing Lab C'],
  ['lab-3', '[Tech Lab 5-02] Cisco & Network Lab (Innovation Lab)'],
];
const labIdOf = (a: { lab_id?: string; lab_name?: string }) => normalizeLabId(a.lab_id || a.lab_name);

export function generateDefaultWorkstations(labId: string): Asset[] {
  const norm = normalizeLabId(labId);
  const info: Record<string, { code: string; name: string; tagPrefix: string }> = {
    'lab-1': { code: 'B-04-03', name: 'Computing Lab A', tagPrefix: 'PC-CL-A' },
    'lab-2': { code: 'B-04-04', name: 'Computing Lab B', tagPrefix: 'PC-CL-B' },
    'lab-4': { code: 'B-04-05', name: 'Computing Lab C', tagPrefix: 'PC-CL-C' },
    'lab-3': { code: 'Tech Lab 5-02', name: 'Cisco & Network Lab (Innovation Lab)', tagPrefix: 'PC-IL' },
  };
  const target = info[norm] || { code: norm, name: norm, tagPrefix: `PC-${norm.toUpperCase()}` };
  return Array.from({ length: 10 }, (_, i) => {
    const num = String(i + 1).padStart(2, '0');
    return {
      id: `pc-${norm}-${num}`,
      tag: `${target.tagPrefix}-${num}`,
      name: `Workstation ${num}`,
      kind: 'PC',
      lab_id: norm,
      lab_name: target.name,
      ip: `10.10.${norm === 'lab-4' ? 4 : norm === 'lab-3' ? 3 : norm === 'lab-2' ? 2 : 1}.${i + 11}`,
      model: 'Dell OptiPlex 7010',
      archived: false,
      created_at: new Date().toISOString(),
    };
  });
}

const drafts: Record<string, any> = {};
const allPass = (): Checklist['checks'] => ({
  power: 'pass',
  display: 'pass',
  peripherals: 'pass',
  network: 'pass',
  software: 'pass',
});

export default function Checklists() {
  const { user } = useAuth();
  const isAssistant = user?.role === 'assistant';
  const [params, setParams] = useSearchParams();
  // `?new=1` opens the inspection form once on arrival; it must not reopen it after the user closes it.
  const autoOpened = useRef(false);
  const { data, error, busy, load } = useData<Checklist[]>('/checklists');
  const assets = useData<Asset[]>('/assets');
  const ticketsData = useData<Ticket[]>('/tickets');
  const shiftsData = useData<Shift[]>('/shifts');

  // Checklist availability is bound to the Shift Schedule through one rule, the server's duty state (lib/duty):
  // - an assistant sees only labs where they have a shift today (none → the page is locked);
  // - they can inspect only where that shift is On Duty (acknowledged, not handed over);
  // - each lab shows that shift's results only. Administrators see every lab, read-only.
  const duty = useMemo(
    () => myDutyToday(isAssistant ? shiftsData.data : [], user?.id || '', user?.name),
    [isAssistant, shiftsData.data, user],
  );

  // Auto-generate standard 10 workstations for any acknowledged lab that has no PC assets in the database
  const allAssets = useMemo(() => {
    const raw = assets.data || [];
    const pcs = raw.filter(a => a.kind === 'PC' && !a.archived);
    const result = [...raw];
    for (const labId of duty.labIds) {
      const norm = normalizeLabId(labId);
      const hasPcs = pcs.some(p => labIdOf(p) === norm);
      if (!hasPcs) {
        result.push(...generateDefaultWorkstations(norm));
      }
    }
    return result;
  }, [assets.data, duty.labIds]);

  const fallbackLabs = useMemo(() => {
    const rawPcs = (assets.data || []).filter(a => a.kind === 'PC' && !a.archived);
    return isAssistant ? duty.labIds.filter(lab => !rawPcs.some(p => labIdOf(p) === normalizeLabId(lab))) : [];
  }, [isAssistant, assets.data, duty.labIds]);

  const myLabIds = useMemo<Set<string> | null>(() => (isAssistant ? new Set(duty.labIds) : null), [isAssistant, duty]);
  const inMyLabs = (a: { lab_id?: string; lab_name?: string }) => !myLabIds || myLabIds.has(labIdOf(a));
  const onDutyByLab = duty.onDutyByLab;
  const canInspect = (a: { lab_id?: string; lab_name?: string }) => !!onDutyByLab[labIdOf(a)];
  const currentShiftByLab = duty.shiftByLab;
  const duringShift = (timestamp: string | undefined, s: Shift) => {
    if (!timestamp) return false;
    if (isAcknowledged(s)) return true;
    const at = new Date(timestamp).getTime();
    const opened = Math.min(
      new Date(s.start).getTime(),
      s.acknowledged_at ? new Date(s.acknowledged_at).getTime() : Infinity,
    );
    const closed = s.completed_at ? new Date(s.completed_at).getTime() : new Date(s.end).getTime();
    return at >= opened && at <= closed;
  };
  const onDutyLabIds = Object.keys(onDutyByLab);
  // No shift today → nothing to inspect or review here; the Shift Schedule is where duty starts.
  const dutyLocked = isAssistant && !!shiftsData.data && !duty.labIds.length;
  // When locked, point at the next shift so it is clear when inspections open.
  const nextShift = useMemo(
    () =>
      (shiftsData.data || [])
        .filter(s => s.assistant_id === user.id && !s.cancelled && !s.completed_at && new Date(s.end) > new Date())
        .sort((a, b) => (a.start < b.start ? -1 : 1))[0],
    [shiftsData.data, user.id],
  );
  // Labs on today's duty that have no registered workstations (nothing to inspect until an admin adds them).
  const labPcCount = (lab: string) =>
    allAssets.filter(a => a.kind === 'PC' && !a.archived && labIdOf(a) === normalizeLabId(lab)).length;
  const emptyDutyLabs = isAssistant && allAssets.length ? duty.labIds.filter(lab => !labPcCount(lab)) : [];
  const labOptions = myLabIds ? LAB_OPTIONS.filter(([id]) => myLabIds.has(id)) : LAB_OPTIONS;

  const initialLabParam = params.get('lab') || 'all';
  const [labFilter, setLabFilter] = useState(initialLabParam);
  const [outcomeFilter, setOutcomeFilter] = useState('all');
  const [version, setVersion] = useState(0);

  const [open, setOpen] = useState(() => isAssistant && params.has('new'));
  const [draft, setDraft] = useState(
    () =>
      drafts[user.id] || {
        asset_id: params.get('asset') || '',
        checks: allPass(),
        notes: '',
        request_id: crypto.randomUUID(),
      },
  );
  const [sending, setSending] = useState(false);
  const [locked, setLocked] = useState(false);
  const [formError, setFormError] = useState('');
  const [success, setSuccess] = useState<any>(null);
  const [selected, setSelected] = useState<any>(null);
  const [viewTicket, setViewTicket] = useState<any>(null);

  useEffect(() => {
    const onUpdate = () => {
      setVersion(v => v + 1);
      load();
      shiftsData.load();
      ticketsData.load();
    };
    window.addEventListener('atlas-workflow-updated', onUpdate);
    return () => window.removeEventListener('atlas-workflow-updated', onUpdate);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!isAssistant && open) {
      setOpen(false);
    }
  }, [isAssistant, open]);

  useEffect(() => {
    drafts[user.id] = draft;
  }, [draft, user.id]);

  useEffect(() => {
    if (!myLabIds || (!shiftsData.data && !shiftsData.error)) return;
    if (labFilter !== 'all' && !myLabIds.has(labFilter)) setLabFilter('all');
  }, [myLabIds, labFilter, shiftsData.data, shiftsData.error]);

  const allChecklists = useMemo(
    () => mergeChecklists(data),
    [data, version], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const allTickets = useMemo(
    () => mergeTickets(ticketsData.data),
    [ticketsData.data, version], // eslint-disable-line react-hooks/exhaustive-deps
  );

  useEffect(() => {
    // Wait for today's shifts so a shift-lab link isn't mistaken for an out-of-scope workstation.
    if (!isAssistant || !allAssets.length || (!shiftsData.data && !shiftsData.error)) return;
    if (params.has('new') && onDutyLabIds.length > 0 && !autoOpened.current) {
      autoOpened.current = true;
      setOpen(true);
    }
    const requestedAsset = params.get('asset');
    const requested = requestedAsset && allAssets.find(a => a.id === requestedAsset);
    if (draft.asset_id) {
      const current = allAssets.find(a => a.id === draft.asset_id);
      if (current && !canInspect(current)) setDraft(prev => ({ ...prev, asset_id: '' }));
      return;
    }
    if (requested && canInspect(requested)) {
      setDraft(prev => ({ ...prev, asset_id: requestedAsset }));
      return;
    }
    const targetLab = params.get('lab') || onDutyLabIds[0];
    if (targetLab && onDutyByLab[targetLab]) {
      const prog = getLabInspectionProgress(
        targetLab,
        LAB_NAMES[targetLab] || '',
        allChecklists,
        allAssets,
        onDutyByLab[targetLab].id,
      );
      if (prog.nextUnchecked) {
        setDraft(prev => ({ ...prev, asset_id: prog.nextUnchecked.id }));
      } else if (prog.labWorkstations.length) {
        setDraft(prev => ({ ...prev, asset_id: prog.labWorkstations[0].id }));
      }
    }
  }, [isAssistant, allAssets, params, allChecklists, draft.asset_id, onDutyByLab, onDutyLabIds, open, shiftsData.error]); // eslint-disable-line react-hooks/exhaustive-deps

  const activeAsset = useMemo(() => {
    return allAssets.find(a => a.id === draft.asset_id);
  }, [allAssets, draft.asset_id]);

  const workstationTag = activeAsset?.tag || 'PC-CL-A-01';
  const loc = activeAsset ? findLocation(activeAsset.lab_id) || findLocation(activeAsset.lab_name) : null;
  const roomBadge = loc ? `${loc.code} · ${loc.name}` : activeAsset?.lab_name || 'B-04-03 · Computing Lab A';

  const update = (value: any) => setDraft({ ...draft, ...value });

  const handleModalChange = (nextOpen: boolean) => {
    if (!isAssistant) {
      setOpen(false);
      return;
    }
    setOpen(nextOpen);
    if (!nextOpen && params.has('new')) {
      const next = new URLSearchParams(params);
      next.delete('new');
      setParams(next, { replace: true });
    }
  };

  const failedChecks = categories.filter(([key]) => draft.checks?.[key] === 'fail');
  const NOTE_MIN = 10;

  const submit = async (e: any) => {
    e.preventDefault();
    if (!isAssistant) return;
    if (failedChecks.length && draft.notes.trim().length < NOTE_MIN) {
      setFormError(`Describe the fault (at least ${NOTE_MIN} characters) — it becomes the ticket description.`);
      return;
    }
    setSending(true);
    setLocked(true); // keep the payload identical so a retry with the same request_id replays safely
    setFormError('');
    try {
      const r = await api.post('/checklists', {
        request_id: draft.request_id,
        asset_id: draft.asset_id,
        checks: draft.checks,
        notes: draft.notes.trim(),
      });
      setSuccess(r.data);
      setDraft({ asset_id: '', checks: allPass(), notes: '', request_id: crypto.randomUUID() });
      setLocked(false);
      load();
      ticketsData.load();
      shiftsData.load();
    } catch (err: any) {
      setFormError(errorText(err));
      if (err?.response) setLocked(false); // a definite answer: let them fix it; a network error keeps the draft locked
    } finally {
      setSending(false);
    }
  };

  // Inspect a specific workstation
  const inspect = (assetId: string) => {
    const asset = allAssets.find(a => a.id === assetId);
    if (!isAssistant || !asset || !canInspect(asset)) return;
    setSuccess(null);
    setFormError('');
    setDraft({ asset_id: assetId, checks: allPass(), notes: '', request_id: crypto.randomUUID() });
    setLocked(false);
    setOpen(true);
  };

  // Start or open a 5-point inspection for the lab's next uninspected workstation
  const start = (preselectedAssetId?: string, targetLabId?: string) => {
    if (!isAssistant || !onDutyLabIds.length) return;
    setSuccess(null);
    setFormError('');
    let targetAssetId = preselectedAssetId;
    if (!targetAssetId && allAssets.length) {
      const lab = targetLabId || (labFilter !== 'all' && onDutyByLab[labFilter] ? labFilter : onDutyLabIds[0]);
      const prog = getLabInspectionProgress(lab, LAB_NAMES[lab] || '', allChecklists, allAssets, onDutyByLab[lab]?.id);
      targetAssetId = prog.nextUnchecked?.id || selectableWorkstations[0]?.id;
    }
    setDraft({ asset_id: targetAssetId || '', checks: allPass(), notes: '', request_id: crypto.randomUUID() });
    setLocked(false);
    setOpen(true);
  };

  const ackAndStart = async (shift: Shift) => {
    try {
      await api.post(`/shifts/${shift.id}/acknowledge`);
      window.dispatchEvent(new Event('atlas-workflow-updated'));
      await shiftsData.load();
      await load();
      start(undefined, shift.lab_id);
    } catch (err: any) {
      setFormError(errorText(err));
    }
  };

  // Arriving while On Duty in exactly one lab focuses the page on that lab's workstations.
  const autoFocused = useRef(false);
  useEffect(() => {
    if (autoFocused.current || params.get('lab') || onDutyLabIds.length !== 1) return;
    autoFocused.current = true;
    setLabFilter(onDutyLabIds[0]);
  }, [onDutyLabIds.join(','), params]); // eslint-disable-line react-hooks/exhaustive-deps

  const allWorkstations = useMemo(() => {
    const pcs = allAssets.filter(a => a.kind === 'PC' && !a.archived && inMyLabs(a));
    return pcs.map(pc => {
      const isThisPc = (x: { asset_id?: string; asset_tag?: string }) => x.asset_id === pc.id || x.asset_tag === pc.tag;
      // Assistants: only the current shift counts. Administrators: the all-time audit view.
      const shift = isAssistant ? currentShiftByLab[labIdOf(pc)] : undefined;
      const checks = isAssistant ? (shift ? allChecklists.filter(c => c.shift_id === shift.id) : []) : allChecklists;
      const latestCheck = checks.find(isThisPc);
      const shiftTicketIds = new Set((latestCheck?.tickets || []).map(t => t.id));
      const activeTicket = allTickets.find(
        t =>
          t.status !== 'resolved' &&
          isThisPc(t) &&
          (!isAssistant || (!!shift && (shiftTicketIds.has(t.id) || duringShift(t.created_at, shift)))),
      );
      const linkedTicket = activeTicket || (latestCheck?.tickets && latestCheck.tickets[0]) || null;
      const outcomeKey =
        activeTicket || latestCheck?.result === 'failed'
          ? 'failed'
          : latestCheck?.result === 'passed'
            ? 'passed'
            : 'unchecked';
      const loc = findLocation(pc.lab_name || pc.lab_id);
      const roomCode = loc?.code || pc.lab_id || '—';

      return {
        ...pc,
        activeTicket,
        latestCheck,
        linkedTicket,
        outcomeKey,
        roomCode,
        inspectedBy: latestCheck?.created_by_name || '—',
        submittedAt: latestCheck?.created_at || null,
      };
    });
  }, [allAssets, allTickets, allChecklists, myLabIds, currentShiftByLab]); // eslint-disable-line react-hooks/exhaustive-deps

  const filteredWorkstations = useMemo(() => {
    return allWorkstations.filter(w => {
      const wLab = labIdOf(w);
      const matchesLab =
        labFilter === 'all' ||
        wLab === labFilter ||
        wLab === normalizeLabId(labFilter) ||
        w.lab_id === labFilter ||
        w.lab_name === LAB_NAMES[labFilter] ||
        w.lab_name === labFilter;
      const matchesOutcome = outcomeFilter === 'all' || w.outcomeKey === outcomeFilter;
      return matchesLab && matchesOutcome;
    });
  }, [allWorkstations, labFilter, outcomeFilter]);

  const selectableWorkstations = useMemo(() => {
    const pcs = allWorkstations.filter(a => canInspect(a));
    if (labFilter === 'all') return pcs;
    const norm = normalizeLabId(labFilter);
    const inLab = pcs.filter(a => labIdOf(a) === norm);
    return inLab.length ? inLab : pcs;
  }, [allWorkstations, labFilter, onDutyByLab]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <PageTitle title="Equipment Checklists">
        {isAssistant && onDutyLabIds.length > 0 && (
          <Button variant="primary" id="start-inspection-btn" onClick={() => start()}>
            <Plus size={16} className="mr-1 inline" /> Start Inspection
          </Button>
        )}
      </PageTitle>

      <ErrorBox error={error} retry={load} />

      {isAssistant && duty.labIds.length > 0 && (
        <div className="flex flex-wrap gap-2 mb-4" data-testid="duty-strip">
          {duty.labIds.map(lab => {
            const shift = currentShiftByLab[lab];
            const state = dutyState(shift);
            return (
              <span
                key={lab}
                data-testid={`duty-${lab}`}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-1.5 text-xs"
              >
                <strong className="text-slate-900 dark:text-slate-100">{shift.lab_name}</strong>
                <span className="font-mono text-slate-500">
                  {time(shift.start)}–{time(shift.end)}
                </span>
                <span className={`status ${DUTY_TONE[state]}`}>
                  <i />
                  {DUTY_LABEL[state]}
                </span>
                {state === 'on_duty' &&
                  (() => {
                    const p = getLabInspectionProgress(lab, shift.lab_name, allChecklists, allAssets, shift.id);
                    return (
                      <>
                        <span
                          className="font-mono text-slate-600 dark:text-slate-300"
                          data-testid={`duty-progress-${lab}`}
                        >
                          {p.required ? `${p.checked}/${p.required} inspected` : 'no workstations registered'}
                        </span>
                        <Button
                          size="sm"
                          variant="secondary"
                          className="text-xs py-0.5 px-2 h-6"
                          onClick={() => start(undefined, lab)}
                        >
                          Inspect <ArrowRight size={12} className="ml-1 inline" />
                        </Button>
                      </>
                    );
                  })()}
                {(state === 'awaiting_ack' || state === 'upcoming') && (
                  <Button
                    size="sm"
                    variant="primary"
                    className="text-xs py-0.5 px-2 h-6"
                    onClick={() => ackAndStart(shift)}
                  >
                    <CheckCheck size={12} className="mr-1 inline" /> Acknowledge & Inspect
                  </Button>
                )}
              </span>
            );
          })}
        </div>
      )}

      {dutyLocked ? (
        <Empty
          id="checklists-duty-locked"
          text={
            <>
              {nextShift ? (
                <>
                  No shift today. Your next shift is {nextShift.lab_name} on {formatDay(dayKeyOf(nextShift.start))},{' '}
                  {time(nextShift.start)}–{time(nextShift.end)}
                  {nextShift.acknowledged_at ? ' (acknowledged)' : ''}; inspections open on that day.{' '}
                </>
              ) : (
                <>You have no shifts assigned, so there is nothing to inspect. </>
              )}
              <Link to="/shifts" className="text-sky-500 hover:underline">
                Open your Shift Schedule
              </Link>
            </>
          }
        />
      ) : (
        <>
          {fallbackLabs.length > 0 && (
            <div className="mb-4 p-3.5 rounded-xl border border-sky-200 dark:border-sky-800/60 bg-sky-50/60 dark:bg-sky-950/20 text-xs text-sky-800 dark:text-sky-300 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Info size={16} className="text-sky-600 dark:text-sky-400 flex-shrink-0" />
                <span>
                  <strong>{fallbackLabs.map(l => LAB_NAMES[l] || l).join(', ')}:</strong> 10 standard workstations auto-configured for shift inspection (Hardware inventory fallback active).
                </span>
              </div>
              <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-sky-100 dark:bg-sky-900/50 text-sky-700 dark:text-sky-300 font-semibold flex-shrink-0">
                10 Workstations Ready
              </span>
            </div>
          )}

          <div className="listing-toolbar">
            <div className="filter-tabs">
              {[
                ['all', 'All Workstations', allWorkstations.length],
                ['passed', 'Passed', allWorkstations.filter(w => w.outcomeKey === 'passed').length],
                ['failed', 'Faults Reported', allWorkstations.filter(w => w.outcomeKey === 'failed').length],
                ['unchecked', 'Unchecked', allWorkstations.filter(w => w.outcomeKey === 'unchecked').length],
              ].map(([key, label, count]) => (
                <button
                  key={key}
                  type="button"
                  data-testid={`checklist-outcome-${key}`}
                  className={outcomeFilter === key ? 'active' : ''}
                  onClick={() => setOutcomeFilter(String(key))}
                >
                  {label}
                  <span>{count}</span>
                </button>
              ))}
            </div>

            <Select
              id="checklist-lab-filter"
              aria-label="Filter checklists by lab"
              value={labFilter}
              onChange={e => setLabFilter(e.target.value)}
            >
              <option value="all">{isAssistant ? 'All My Labs' : 'All Campus Labs'}</option>
              {labOptions.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </Select>
          </div>

          {(busy && !data) || (isAssistant && shiftsData.busy && !shiftsData.data) ? (
            <Loading />
          ) : filteredWorkstations.length ? (
            <div className="checklists-table-card-wrapper w-full overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
              <div className="w-full overflow-x-auto">
                <table className="w-full text-left text-sm border-collapse clean-checklists-table">
                  <thead>
                    <tr className="border-b border-slate-100 dark:border-slate-800/60 bg-slate-50/50 dark:bg-slate-900/50 text-xs font-semibold tracking-wider text-slate-500 uppercase">
                      <th className="px-4 py-3 text-left whitespace-nowrap">WORKSTATION</th>
                      <th className="px-4 py-3 text-left whitespace-nowrap">ROOM</th>
                      <th className="px-4 py-3 text-left whitespace-nowrap">INSPECTED BY</th>
                      <th className="px-4 py-3 text-left whitespace-nowrap">OUTCOME</th>
                      <th className="px-4 py-3 text-left whitespace-nowrap">TICKET</th>
                      <th className="px-4 py-3 text-right whitespace-nowrap">SUBMITTED / ACTION</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                    {filteredWorkstations.map(w => {
                      return (
                        <tr
                          key={w.id}
                          data-testid={`checklist-row-${w.latestCheck?.id || w.id}`}
                          className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors"
                        >
                          <td className="px-4 py-3 font-mono font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            {w.tag}
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            {w.roomCode}
                          </td>
                          <td className="px-4 py-3 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {w.inspectedBy}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span
                              className="inline-flex items-center gap-1.5 text-xs font-medium"
                              data-testid={`checklist-result-${w.latestCheck?.id || w.id}`}
                            >
                              <span
                                className={`w-2 h-2 rounded-full ${
                                  w.outcomeKey === 'passed'
                                    ? 'bg-emerald-400'
                                    : w.outcomeKey === 'failed'
                                      ? 'bg-amber-400'
                                      : 'bg-slate-500'
                                }`}
                              />
                              <span
                                className={
                                  w.outcomeKey === 'passed'
                                    ? 'text-emerald-400'
                                    : w.outcomeKey === 'failed'
                                      ? 'text-amber-400'
                                      : 'text-slate-400'
                                }
                              >
                                {w.outcomeKey === 'passed'
                                  ? 'Passed'
                                  : w.outcomeKey === 'failed'
                                    ? 'Fault Reported'
                                    : 'Unchecked'}
                              </span>
                            </span>
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            {w.linkedTicket ? (
                              isAssistant ? (
                                <button
                                  type="button"
                                  className="font-mono text-xs font-semibold text-sky-400 hover:underline cursor-pointer"
                                  data-testid={`checklist-ticket-${w.latestCheck?.id || w.id}-${w.linkedTicket.id}`}
                                  onClick={() => {
                                    const isNet =
                                      w.linkedTicket.category === 'network' ||
                                      w.latestCheck?.checks?.network === 'fail';
                                    setViewTicket({
                                      ...w.linkedTicket,
                                      routingLabel: isNet ? 'Tier 2 · Network' : 'Tier 1 · Device',
                                      statusLabel: w.linkedTicket.status === 'resolved' ? 'Resolved' : 'Open',
                                      assetTag: w.tag,
                                      labName: w.roomCode,
                                    });
                                  }}
                                >
                                  {w.linkedTicket.number}
                                </button>
                              ) : (
                                <Link
                                  className="font-mono text-xs font-semibold text-sky-400 hover:underline"
                                  data-testid={`checklist-ticket-${w.latestCheck?.id || w.id}-${w.linkedTicket.id}`}
                                  to={`/tickets?ticket=${w.linkedTicket.id}`}
                                >
                                  {w.linkedTicket.number}
                                </Link>
                              )
                            ) : (
                              <span className="text-slate-500">—</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="flex items-center justify-end gap-2">
                              <span className="font-mono text-xs text-slate-400 whitespace-nowrap">
                                {w.submittedAt ? time(w.submittedAt, true) : '—'}
                              </span>
                              {isAssistant && canInspect(w) && (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  className="btn-inspect-workstation text-xs py-1 px-2.5 h-7 whitespace-nowrap"
                                  data-testid={`inspect-asset-${w.id}`}
                                  onClick={() => inspect(w.id)}
                                >
                                  {w.latestCheck ? 'Re-inspect' : 'Inspect'}
                                </Button>
                              )}
                              {w.latestCheck && (
                                <button
                                  type="button"
                                  className="action-btn-uniform inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 outline-none focus:outline-none focus:ring-0 transition-colors"
                                  title="View inspection details"
                                  aria-label="View inspection details"
                                  data-testid={`view-checklist-${w.latestCheck.id}`}
                                  onClick={() => setSelected(w.latestCheck)}
                                >
                                  <ArrowUpRight size={15} />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <Empty
              text={
                emptyDutyLabs.length && emptyDutyLabs.length === duty.labIds.length
                  ? `${emptyDutyLabs.map(l => currentShiftByLab[l]?.lab_name || l).join(', ')} has no workstations registered yet, so there is nothing to inspect. Ask an administrator to add them in Hardware Inventory.`
                  : 'No equipment inspections match the selected filters.'
              }
            />
          )}
        </>
      )}

      {isAssistant && (
        <Modal
          open={isAssistant && open && onDutyLabIds.length > 0}
          onClose={handleModalChange}
          title={
            success ? (
              'Inspection Confirmed'
            ) : (
              <div className="flex items-center gap-2.5 flex-wrap">
                <span className="font-mono font-bold text-base text-slate-900 dark:text-slate-100">
                  {workstationTag}
                </span>
                <span className="font-mono text-xs font-semibold px-2 py-0.5 rounded bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                  {roomBadge}
                </span>
              </div>
            )
          }
          id="checklist-dialog"
        >
          {success ? (
            <div className="checklist-success" data-testid="checklist-confirmation">
              <span className="success-icon">
                <CheckCheck size={32} />
              </span>
              <h3>{success.asset_tag}</h3>
              <p>
                {success.replayed
                  ? 'This inspection was already saved — confirmed, not duplicated.'
                  : 'Inspection recorded on your current shift.'}
              </p>
              {success.tickets.length ? (
                <>
                  <p>{success.tickets.length} incident ticket(s) logged:</p>
                  {success.tickets.map((t: any) => (
                    <div className="linked-ticket-readonly" data-testid={`success-ticket-${t.id}`} key={t.id}>
                      <span>
                        <strong>{t.number}</strong> · {t.category} · {t.category === 'network' ? 'Tier 2' : 'Tier 1'} ·{' '}
                        {t.assigned_name ? `assigned to ${t.assigned_name}` : 'waiting for an engineer to be assigned'}
                      </span>
                    </div>
                  ))}
                </>
              ) : (
                <p>All five checks passed.</p>
              )}
              <Button id="checklist-done" variant="primary" onClick={() => handleModalChange(false)}>
                Done
              </Button>
            </div>
          ) : (
            <form onSubmit={submit} className="flex flex-col gap-4">
              <input type="hidden" id="checklist-asset" value={draft.asset_id} readOnly />

              {!activeAsset && (
                <Field label="Select Workstation" id="checklist-asset-select">
                  <Select
                    id="checklist-asset-select"
                    value={draft.asset_id}
                    required
                    disabled={locked || sending}
                    onChange={e => update({ asset_id: e.target.value })}
                  >
                    <option value="">Select a workstation…</option>
                    {selectableWorkstations.map(a => (
                      <option value={a.id} key={a.id}>
                        {a.tag} · {formatLocationWithCode(a.lab_name || a.lab_id)}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}

              <fieldset className="flex flex-col gap-2" disabled={locked || sending}>
                <legend className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                  5-point inspection
                </legend>
                {categories.map(([key, label, hint]) => {
                  const value = draft.checks?.[key] === 'fail' ? 'fail' : 'pass';
                  return (
                    <div
                      key={key}
                      className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{label}</p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{hint}</p>
                      </div>
                      <div className="flex gap-1 flex-shrink-0" role="radiogroup" aria-label={label}>
                        {(['pass', 'fail'] as const).map(option => (
                          <button
                            key={option}
                            type="button"
                            role="radio"
                            aria-checked={value === option}
                            data-testid={`check-${key}-${option}`}
                            onClick={() => update({ checks: { ...draft.checks, [key]: option } })}
                            className={`h-7 px-3 rounded-md text-xs font-semibold transition-colors ${
                              value === option
                                ? option === 'pass'
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-amber-600 text-white'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {option === 'pass' ? 'Pass' : 'Fail'}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </fieldset>

              {failedChecks.length > 0 && (
                <ul className="flex flex-col gap-1 text-xs" data-testid="checklist-routing-preview">
                  {failedChecks.map(([key, label]) => (
                    <li key={key} className="text-amber-700 dark:text-amber-400">
                      {label} → {key === 'network' ? 'Tier 2 network ticket' : 'Tier 1 device ticket'} → Network
                      Engineer
                    </li>
                  ))}
                </ul>
              )}

              <Field
                label={failedChecks.length ? 'Fault description (required)' : 'Notes (optional)'}
                id="checklist-notes"
              >
                <textarea
                  data-testid="checklist-notes"
                  id="checklist-notes"
                  maxLength={2000}
                  value={draft.notes}
                  disabled={locked || sending}
                  onChange={e => update({ notes: e.target.value })}
                  placeholder={
                    failedChecks.length
                      ? 'What you observed, e.g. no signal on the monitor after reseating the cable…'
                      : ''
                  }
                  rows={2}
                />
              </Field>

              <ErrorBox error={formError || assets.error} />

              {locked && !sending && (
                <p className="notice" data-testid="draft-retry-notice">
                  Not confirmed yet. Press Save again — the same record is sent, so nothing is duplicated.
                </p>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
                <Button type="button" variant="outline" disabled={sending} onClick={() => handleModalChange(false)}>
                  Cancel
                </Button>
                <Button type="submit" id="submit-checklist" variant="primary" disabled={sending || !draft.asset_id}>
                  <Check size={14} />
                  {sending
                    ? 'Saving…'
                    : failedChecks.length
                      ? `Save & Log ${failedChecks.length} Fault(s)`
                      : 'Save Inspection'}
                </Button>
              </div>
            </form>
          )}
        </Modal>
      )}

      <Modal
        open={!!selected}
        onClose={() => setSelected(null)}
        title={
          selected ? (
            <div className="flex items-center gap-2.5">
              <span className="font-mono text-base font-bold text-slate-900 dark:text-slate-100">
                {selected.asset_tag || 'Workstation'}
              </span>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                  selected.result === 'passed'
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800/60'
                    : 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-800/60'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    selected.result === 'passed' ? 'bg-emerald-500' : 'bg-rose-500'
                  }`}
                />
                {selected.result === 'passed' ? 'Passed' : 'Fault Reported'}
              </span>
            </div>
          ) : (
            'Inspection Details'
          )
        }
        id="checklist-detail-dialog"
      >
        {selected && (
          <div className="flex flex-col">
            {/* Clean, Compact Checklist Items List */}
            <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800/60 overflow-hidden">
              {categories.map(([key, label, , tierBadge]) => {
                const isPass = selected.checks?.[key] === 'pass';
                return (
                  <div
                    className="flex items-center justify-between px-3.5 py-2.5 hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors"
                    data-testid={`saved-check-${key}`}
                    key={key}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center sm:gap-2">
                      <span className="text-sm font-medium text-slate-900 dark:text-slate-100">{label}</span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">({tierBadge})</span>
                    </div>
                    <div>
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                          isPass
                            ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800/60'
                            : 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-800/60'
                        }`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${isPass ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                        {isPass ? 'Passed' : 'Failed'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Highlighted Technician Audit Notes */}
            {(selected.notes || selected.result === 'failed') && (
              <div
                className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-3.5 text-sm text-amber-700 dark:text-amber-300 mt-4"
                data-testid="saved-checklist-notes"
              >
                <div className="font-semibold mb-1 flex items-center gap-1.5 text-xs uppercase tracking-wider">
                  <AlertTriangle size={14} className="text-amber-500 flex-shrink-0" />
                  <span>Technician Remarks</span>
                </div>
                <p className="text-xs sm:text-sm text-amber-900 dark:text-amber-200">
                  {selected.notes || 'Inspection failed: hardware fault logged and escalated.'}
                </p>
              </div>
            )}

            {/* Standardized Footer */}
            <div className="flex items-center justify-end pt-4 mt-4 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="px-4 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors focus:outline-none cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={!!viewTicket}
        onClose={() => setViewTicket(null)}
        title={`Incident ${viewTicket?.number || 'Ticket'} (Read-Only)`}
        id="read-only-ticket-dialog"
      >
        {viewTicket && (
          <div className="read-only-ticket-view">
            <div className="ticket-meta-row">
              <span className={`status ${viewTicket.status === 'resolved' ? 'online' : 'congested'}`}>
                <i />
                {viewTicket.statusLabel || (viewTicket.status === 'resolved' ? 'Resolved' : 'Open')}
              </span>
              <span className="tier-pill tier2">{viewTicket.routingLabel || 'Network Engineer'}</span>
            </div>

            <div className="detail-metrics read-only-metrics">
              <div>
                <span>Incident Reference</span>
                <strong className="mono">{viewTicket.number || 'INC'}</strong>
              </div>
              <div>
                <span>Ticket Status</span>
                <strong>
                  {viewTicket.statusLabel || (viewTicket.status === 'resolved' ? 'Resolved' : 'Open / In Progress')}
                </strong>
              </div>
              <div>
                <span>Assigned Routing</span>
                <strong>{viewTicket.assigned_to ? viewTicket.assigned_name : 'Waiting for a Network Engineer'}</strong>
              </div>
            </div>

            <div className="notice" data-testid="assistant-ticket-notice">
              You reported this fault. A Network Engineer fixes it; you can follow its status here.
            </div>
            <div className="flex items-center justify-end gap-2.5 pt-3 mt-2 border-t border-slate-200 dark:border-slate-800">
              <Button type="button" variant="outline" id="close-read-only-ticket" onClick={() => setViewTicket(null)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
