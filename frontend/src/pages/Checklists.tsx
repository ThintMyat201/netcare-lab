import { useState, useEffect, useMemo } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { Plus, Check, CheckCheck, ArrowUpRight, AlertTriangle } from 'lucide-react';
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
import { DUTY_LABEL, DUTY_TONE, dutyState, myDutyToday } from '../lib/duty';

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
  'lab-3': 'Innovation Lab',
};
const LAB_OPTIONS: [string, string][] = [
  ['lab-1', '[B-04-03] Computing Lab A'],
  ['lab-2', '[B-04-04] Computing Lab B'],
  ['lab-4', '[B-04-05] Computing Lab C'],
  ['lab-3', '[Tech Lab 5-02] Innovation Lab'],
];
const LAB_ID_BY_NAME: Record<string, string> = Object.fromEntries(
  Object.entries(LAB_NAMES).map(([id, name]) => [name, id]),
);
const labIdOf = (a: { lab_id?: string; lab_name?: string }) => a.lab_id || LAB_ID_BY_NAME[a.lab_name || ''] || '';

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
  const [params] = useSearchParams();
  const { data, error, busy, load } = useData<Checklist[]>('/checklists');
  const assets = useData<Asset[]>('/assets');
  const ticketsData = useData<Ticket[]>('/tickets');
  const shiftsData = useData<Shift[]>('/shifts');

  // Checklist availability is bound to the Shift Schedule through one rule, the server's duty state (lib/duty):
  // - an assistant sees only labs where they have a shift today (none → the page is locked);
  // - they can inspect only where that shift is On Duty (acknowledged, not handed over);
  // - each lab shows that shift's results only. Administrators see every lab, read-only.
  const duty = useMemo(
    () => myDutyToday(isAssistant ? shiftsData.data : [], user.id),
    [isAssistant, shiftsData.data, user.id],
  );
  const myLabIds = useMemo<Set<string> | null>(() => (isAssistant ? new Set(duty.labIds) : null), [isAssistant, duty]);
  const inMyLabs = (a: { lab_id?: string; lab_name?: string }) => !myLabIds || myLabIds.has(labIdOf(a));
  const onDutyByLab = duty.onDutyByLab;
  const canInspect = (a: { lab_id?: string; lab_name?: string }) => !!onDutyByLab[labIdOf(a)];
  const currentShiftByLab = duty.shiftByLab;
  const duringShift = (timestamp: string | undefined, s: Shift) => {
    if (!timestamp) return false;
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
    const onUpdate = () => setVersion(v => v + 1);
    window.addEventListener('atlas-workflow-updated', onUpdate);
    return () => window.removeEventListener('atlas-workflow-updated', onUpdate);
  }, []);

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
    if (!isAssistant || !assets.data || (!shiftsData.data && !shiftsData.error)) return;
    const requestedAsset = params.get('asset');
    const requested = requestedAsset && assets.data.find(a => a.id === requestedAsset);
    if (draft.asset_id) {
      const current = assets.data.find(a => a.id === draft.asset_id);
      if (current && !canInspect(current)) setDraft(prev => ({ ...prev, asset_id: '' }));
      return;
    }
    if (requested && canInspect(requested)) {
      setDraft(prev => ({ ...prev, asset_id: requestedAsset }));
      return;
    }
    const targetLab = params.get('lab');
    if (targetLab && onDutyByLab[targetLab]) {
      const prog = getLabInspectionProgress(
        targetLab,
        LAB_NAMES[targetLab] || '',
        allChecklists,
        assets.data,
        onDutyByLab[targetLab].id,
      );
      if (prog.nextUnchecked) {
        setDraft(prev => ({ ...prev, asset_id: prog.nextUnchecked.id }));
      }
    }
  }, [isAssistant, assets.data, params, allChecklists, draft.asset_id, onDutyByLab, shiftsData.error]); // eslint-disable-line react-hooks/exhaustive-deps

  const activeAsset = useMemo(() => {
    return assets.data?.find(a => a.id === draft.asset_id);
  }, [assets.data, draft.asset_id]);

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

  const start = (preselectedAssetId?: string) => {
    if (!isAssistant || !onDutyLabIds.length) return;
    setSuccess(null);
    setFormError('');
    let targetAssetId = preselectedAssetId;
    if (!targetAssetId && assets.data) {
      const lab = labFilter !== 'all' && onDutyByLab[labFilter] ? labFilter : onDutyLabIds[0];
      const prog = getLabInspectionProgress(lab, LAB_NAMES[lab] || '', allChecklists, assets.data, onDutyByLab[lab].id);
      targetAssetId = prog.nextUnchecked?.id || selectableWorkstations[0]?.id;
    }
    setDraft({ asset_id: targetAssetId || '', checks: allPass(), notes: '', request_id: crypto.randomUUID() });
    setLocked(false);
    setOpen(true);
  };

  const allWorkstations = useMemo(() => {
    const pcs = (assets.data || []).filter(a => a.kind === 'PC' && !a.archived && inMyLabs(a));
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
  }, [assets.data, allTickets, allChecklists, myLabIds, currentShiftByLab]); // eslint-disable-line react-hooks/exhaustive-deps

  const filteredWorkstations = useMemo(() => {
    return allWorkstations.filter(w => {
      const matchesLab =
        labFilter === 'all' ||
        w.lab_id === labFilter ||
        w.lab_name === LAB_NAMES[labFilter] ||
        w.lab_name === labFilter;
      const matchesOutcome = outcomeFilter === 'all' || w.outcomeKey === outcomeFilter;
      return matchesLab && matchesOutcome;
    });
  }, [allWorkstations, labFilter, outcomeFilter]);

  const selectableWorkstations = useMemo(() => {
    const pcs = (assets.data || []).filter(a => a.kind === 'PC' && !a.archived && canInspect(a));
    if (labFilter === 'all') return pcs;
    const inLab = pcs.filter(a => a.lab_id === labFilter || a.lab_name === LAB_NAMES[labFilter]);
    return inLab.length ? inLab : pcs;
  }, [assets.data, labFilter, onDutyByLab]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <PageTitle title="Equipment Checklists">
        {isAssistant && (
          <div className="flex items-center gap-2">
            <Button
              id="new-checklist"
              variant="primary"
              disabled={!onDutyLabIds.length}
              title={
                onDutyLabIds.length ? undefined : 'Acknowledge your shift on the Shift Schedule to start inspecting'
              }
              onClick={() => start()}
            >
              <Plus size={16} className="mr-1" />
              Start Inspection
            </Button>
          </div>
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
                {(state === 'awaiting_ack' || state === 'upcoming') && (
                  <Link to="/shifts" className="text-sky-500 hover:underline">
                    Acknowledge
                  </Link>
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
              You have no shift today, so there is nothing to inspect.{' '}
              <Link to="/shifts" className="text-sky-500 hover:underline">
                Open your Shift Schedule
              </Link>
            </>
          }
        />
      ) : (
        <>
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
                                      routingLabel: isNet ? 'Escalated to Network Eng' : 'Tier 1 Hardware Fault',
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
                                  onClick={() => start(w.id)}
                                >
                                  Inspect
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
                isAssistant && myLabIds && !myLabIds.size
                  ? 'No lab is assigned to you today. Your home lab and shift labs will appear here.'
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
                    <Link
                      className="linked-ticket"
                      data-testid={`success-ticket-${t.id}`}
                      key={t.id}
                      to={`/tickets?ticket=${t.id}`}
                    >
                      <span>
                        {t.number} · {t.category} · {t.category === 'network' ? 'Tier 2' : 'Tier 1'} ·{' '}
                        {t.assigned_name
                          ? t.assigned_role === 'assistant' && t.assigned_name === user.name
                            ? 'assigned to you'
                            : `assigned to ${t.assigned_name}`
                          : 'waiting for assignment'}
                      </span>
                      <ArrowUpRight size={15} />
                    </Link>
                  ))}
                </>
              ) : (
                <p>All five checks passed.</p>
              )}
              <Button id="checklist-done" variant="primary" onClick={() => setOpen(false)}>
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
                      {label} →{' '}
                      {key === 'network' ? 'Tier 2 ticket for a Network Engineer' : 'Tier 1 ticket assigned to you'}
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
                <Button type="button" variant="outline" disabled={sending} onClick={() => setOpen(false)}>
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
              <span className="tier-pill tier2">{viewTicket.routingLabel || 'Escalated to Network Eng'}</span>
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
                <strong>
                  {viewTicket.category === 'network' ? 'Network Engineer (Tier 2 NOC)' : 'Tier 1 Lab Support'}
                </strong>
              </div>
            </div>

            <div className="notice" data-testid="assistant-ticket-notice">
              This incident ticket was automatically logged from your physical lab inspection. Incident investigation
              and ticket resolution are managed exclusively by Tier-2 Network Engineers and Administrators.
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
