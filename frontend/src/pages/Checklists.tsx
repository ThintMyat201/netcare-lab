import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Check, CheckCheck, Monitor, Search, Send, Wrench } from 'lucide-react';
import { useAuth } from '../context';
import { api, errorText, time } from '../lib/api';
import { dayKeyOf, todayKey, addDays } from '../lib/audit';
import {
  allPass,
  announceWorkflowChange,
  CHECK_LABEL,
  CHECKS,
  currentShift,
  NOTE_MIN,
  NEXT_STEP,
  shiftWhen,
  TICKET_LABEL,
} from '../lib/flow';
import { BoardPc, Checklist, Shift, ShiftBoard, Ticket, TicketRef } from '../lib/types';
import {
  Button,
  Empty,
  ErrorBox,
  Field,
  Loading,
  Modal,
  PageTitle,
  Select,
  Status,
  useData,
} from '../components/shared';
import { MyShiftCard } from '../components/ShiftActions';

export default function Checklists() {
  const { user } = useAuth();
  return user.role === 'assistant' ? <AssistantChecklist /> : <InspectionRecords />;
}

// ---- IT Assistant: inspect the PCs of the lab you are on duty in -------------------------------------------------

function AssistantChecklist() {
  const shifts = useData<Shift[]>('/shifts');
  const reports = useData<Ticket[]>('/tickets');
  const onDuty = (shifts.data || []).find(s => s.state === 'on_duty');
  const [board, setBoard] = useState<ShiftBoard | null>(null);
  const [boardError, setBoardError] = useState('');
  const [inspecting, setInspecting] = useState<BoardPc | null>(null);

  const loadBoard = useCallback(async () => {
    if (!onDuty) return setBoard(null);
    try {
      setBoard((await api.get<ShiftBoard>(`/shifts/${onDuty.id}/board`)).data);
      setBoardError('');
    } catch (e) {
      setBoardError(errorText(e));
    }
  }, [onDuty?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    loadBoard();
  }, [loadBoard]);

  useEffect(() => {
    const refresh = () => {
      shifts.load();
      reports.load();
    };
    window.addEventListener('atlas-workflow-updated', refresh);
    return () => window.removeEventListener('atlas-workflow-updated', refresh);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const refreshAll = () => {
    shifts.load();
    reports.load();
    loadBoard();
  };

  const pcs = board?.pcs || [];
  const nextUnchecked = (after?: string) => {
    const from = after ? pcs.findIndex(p => p.id === after) : -1;
    return [...pcs.slice(from + 1), ...pcs.slice(0, from + 1)].find(p => !p.inspection && p.id !== after) || null;
  };

  return (
    <>
      <PageTitle
        title="Equipment Checklist"
        subtitle="While you are on duty, report the PCs in your lab that have a fault, then mark the rest OK. A failed check sends a fault report to the administrator."
      />
      <ErrorBox error={shifts.error || boardError} retry={refreshAll} />

      {shifts.busy && !shifts.data ? (
        <Loading />
      ) : !onDuty ? (
        <NotOnDuty shifts={shifts.data || []} onChanged={refreshAll} />
      ) : (
        <>
          <MyShiftCard shifts={shifts.data} onChanged={refreshAll} onChecklistPage />
          {!board ? (
            <Loading />
          ) : (
            <section aria-label="PCs to inspect">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                    PCs in {board.shift.lab_name}
                  </h2>
                  <span className="text-xs text-slate-500">
                    Report only the PCs with a fault, then mark the rest OK in one go.
                  </span>
                </div>
                <RestOkButton shiftId={board.shift.id} pcs={pcs} onDone={refreshAll} />
              </div>
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5" data-testid="pc-grid">
                {pcs.map(pc => (
                  <PcTile key={pc.id} pc={pc} onClick={() => setInspecting(pc)} />
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      <MyReports tickets={reports.data} error={reports.error} />

      <InspectModal
        pc={inspecting}
        nextPc={inspecting ? nextUnchecked(inspecting.id) : null}
        onClose={() => setInspecting(null)}
        onSaved={() => {
          loadBoard();
          shifts.load();
          reports.load();
        }}
        onNext={pc => setInspecting(pc)}
      />
    </>
  );
}

/** One click for the PCs nobody reported: records each unchecked PC (without an unfixed fault) as passed. */
function RestOkButton({ shiftId, pcs, onDone }: { shiftId: string; pcs: BoardPc[]; onDone: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const hasUnfixedFault = (pc: BoardPc) =>
    !!pc.open_ticket && ['new', 'assigned', 'in_progress'].includes(pc.open_ticket.status);
  const rest = pcs.filter(pc => !pc.inspection && !hasUnfixedFault(pc));
  if (!rest.length) return null;

  const markOk = async () => {
    setBusy(true);
    setError('');
    try {
      await api.post('/checklists/rest-ok', { shift_id: shiftId });
      announceWorkflowChange();
      setConfirming(false);
      onDone();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button variant="primary" id="mark-rest-ok" onClick={() => setConfirming(true)}>
        <CheckCheck size={14} /> Mark the rest OK ({rest.length})
      </Button>
      <Modal
        open={confirming}
        onClose={() => !busy && setConfirming(false)}
        title="Mark the rest OK?"
        id="rest-ok-dialog"
      >
        <div className="flex flex-col gap-3">
          <p className="text-sm text-slate-700 dark:text-slate-300">
            {rest.length} PC(s) will be recorded as passing all five checks:
          </p>
          <p className="font-mono text-xs text-slate-500">{rest.map(pc => pc.tag).join(', ')}</p>
          <p className="text-xs text-slate-500">
            Only do this after reporting every PC with a fault. PCs whose fault is still being fixed are left out.
          </p>
          <ErrorBox error={error} />
          <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 pt-3 dark:border-slate-800">
            <Button variant="outline" id="rest-ok-cancel" disabled={busy} onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button variant="primary" id="rest-ok-confirm" disabled={busy} onClick={markOk}>
              <Check size={14} /> {busy ? 'Saving…' : `Mark ${rest.length} OK`}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}

function NotOnDuty({ shifts, onChanged }: { shifts: Shift[]; onChanged: () => void }) {
  const next = currentShift(shifts);
  return (
    <>
      <div
        className="mb-4 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50/60 p-4 text-sm text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/20 dark:text-amber-200"
        data-testid="checklist-locked"
      >
        <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-500" />
        <div>
          <strong className="block">You are not on duty.</strong>
          {next
            ? next.can_start
              ? `Start your shift in ${next.lab_name} to inspect its PCs.`
              : `Your next shift is ${next.lab_name}, ${shiftWhen(next)}. The checklist opens when you start it.`
            : 'You have no upcoming shifts, so there is nothing to inspect. An administrator assigns shifts.'}
        </div>
      </div>
      {next && <MyShiftCard shifts={shifts} onChanged={onChanged} onChecklistPage />}
      {!next && (
        <Link to="/shifts" className="text-sm font-semibold text-blue-600 hover:underline dark:text-blue-400">
          Open My Shifts
        </Link>
      )}
    </>
  );
}

function PcTile({ pc, onClick }: { pc: BoardPc; onClick: () => void }) {
  const result = pc.inspection?.result;
  const tone =
    result === 'passed'
      ? 'border-emerald-300 bg-emerald-50/60 dark:border-emerald-700/60 dark:bg-emerald-950/20'
      : result === 'failed'
        ? 'border-rose-300 bg-rose-50/60 dark:border-rose-700/60 dark:bg-rose-950/20'
        : 'border-slate-200 bg-white hover:border-blue-400 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-blue-500';
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        data-testid={`pc-${pc.id}`}
        className={`flex h-full w-full flex-col gap-1.5 rounded-xl border p-3 text-left shadow-sm transition-colors ${tone}`}
      >
        <span className="flex items-center justify-between gap-2">
          <span className="truncate font-mono text-sm font-bold text-slate-900 dark:text-slate-100">{pc.tag}</span>
          <Monitor size={15} className="shrink-0 text-slate-400" />
        </span>
        <span className="truncate text-[11px] text-slate-500">{pc.placement || pc.name}</span>
        <span
          className={`text-xs font-semibold ${
            result === 'passed'
              ? 'text-emerald-700 dark:text-emerald-400'
              : result === 'failed'
                ? 'text-rose-700 dark:text-rose-400'
                : 'text-slate-500'
          }`}
        >
          {result === 'passed'
            ? '✓ OK'
            : result === 'failed'
              ? `Fault reported · ${pc.inspection?.ticket?.number}`
              : 'Not checked yet'}
        </span>
        {pc.open_ticket && result !== 'failed' && (
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-400">
            <Wrench size={11} />
            {pc.open_ticket.number} · {TICKET_LABEL[pc.open_ticket.status]}
          </span>
        )}
      </button>
    </li>
  );
}

type InspectProps = {
  pc: BoardPc | null;
  nextPc: BoardPc | null;
  onClose: () => void;
  onSaved: () => void;
  onNext: (pc: BoardPc) => void;
};

function InspectModal({ pc, nextPc, onClose, onSaved, onNext }: InspectProps) {
  const [checks, setChecks] = useState(allPass());
  const [notes, setNotes] = useState('');
  const [requestId, setRequestId] = useState('');
  const [sending, setSending] = useState(false);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<Checklist | null>(null);

  useEffect(() => {
    if (!pc) return;
    setChecks(allPass());
    setNotes('');
    setRequestId(crypto.randomUUID());
    setLocked(false);
    setError('');
    setSaved(null);
  }, [pc?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const failed = CHECKS.filter(c => checks[c.key] === 'fail');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!pc) return;
    if (failed.length && notes.trim().length < NOTE_MIN) {
      setError(`Describe what you saw (at least ${NOTE_MIN} characters). It becomes the fault report.`);
      return;
    }
    setSending(true);
    setLocked(true); // the same request_id must carry the same payload, so a retry replays instead of duplicating
    setError('');
    try {
      const r = await api.post<Checklist>('/checklists', {
        request_id: requestId,
        asset_id: pc.id,
        checks,
        notes: notes.trim(),
      });
      setSaved(r.data);
      announceWorkflowChange();
      onSaved();
    } catch (err: any) {
      setError(errorText(err));
      if (err?.response) setLocked(false); // the server answered: nothing was saved, the form can be corrected
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal
      open={!!pc}
      onClose={() => onClose()}
      id="inspect-dialog"
      title={
        pc ? (
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-base font-bold">{pc.tag}</span>
            <span className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-700 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300">
              {pc.placement || pc.lab_name}
            </span>
          </span>
        ) : (
          'Inspect PC'
        )
      }
    >
      {pc && saved ? (
        <SavedView saved={saved} nextPc={nextPc} onNext={onNext} onClose={onClose} />
      ) : (
        pc && (
          <form onSubmit={submit} className="flex flex-col gap-3">
            {pc.inspection && (
              <p className="notice" data-testid="already-inspected">
                Already inspected on this shift at {time(pc.inspection.created_at)} (
                {pc.inspection.result === 'passed' ? 'OK' : 'fault reported'}). Saving again records a new inspection.
              </p>
            )}
            {pc.open_ticket && (
              <p className="notice" data-testid="pc-open-ticket">
                This PC already has an open ticket, <strong>{pc.open_ticket.number}</strong> (
                {TICKET_LABEL[pc.open_ticket.status]}
                {pc.open_ticket.assigned_name ? ` · ${pc.open_ticket.assigned_name}` : ''}). A new fault is added to it.
              </p>
            )}
            <fieldset className="flex flex-col gap-2" disabled={locked || sending}>
              <legend className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                5-point check
              </legend>
              {CHECKS.map(c => {
                const value = checks[c.key];
                return (
                  <div
                    key={c.key}
                    className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2 ${
                      value === 'fail'
                        ? 'border-rose-300 bg-rose-50/50 dark:border-rose-800 dark:bg-rose-950/20'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{c.label}</p>
                      <p className="truncate text-xs text-slate-500 dark:text-slate-400">{c.hint}</p>
                    </div>
                    <div className="flex shrink-0 gap-1" role="radiogroup" aria-label={c.label}>
                      {(['pass', 'fail'] as const).map(option => (
                        <button
                          key={option}
                          type="button"
                          role="radio"
                          aria-checked={value === option}
                          data-testid={`check-${c.key}-${option}`}
                          onClick={() => setChecks({ ...checks, [c.key]: option })}
                          className={`h-7 rounded-md px-3 text-xs font-semibold transition-colors ${
                            value === option
                              ? option === 'pass'
                                ? 'bg-emerald-600 text-white'
                                : 'bg-rose-600 text-white'
                              : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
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
            <Field label={failed.length ? 'What is wrong? (required)' : 'Notes (optional)'} id="inspect-notes">
              <textarea
                id="inspect-notes"
                data-testid="inspect-notes"
                rows={2}
                maxLength={2000}
                disabled={locked || sending}
                value={notes}
                onChange={e => setNotes(e.target.value)}
                placeholder={failed.length ? 'e.g. No picture on the monitor, even after reseating the cable.' : ''}
              />
            </Field>
            {failed.length > 0 && (
              <p className="text-xs text-rose-700 dark:text-rose-400" data-testid="fault-preview">
                {failed.map(c => c.label).join(', ')} failed → a fault report goes to the administrator, who assigns an
                engineer to fix it.
              </p>
            )}
            <ErrorBox error={error} />
            {locked && !sending && (
              <p className="notice" data-testid="retry-notice">
                Not confirmed yet. Press the button again: the same inspection is sent, so nothing is duplicated.
              </p>
            )}
            <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 pt-3 dark:border-slate-800">
              <Button type="button" variant="outline" id="cancel-inspection" disabled={sending} onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" id="save-inspection" disabled={sending}>
                {failed.length ? <Send size={14} /> : <Check size={14} />}
                {sending ? 'Saving…' : failed.length ? 'Send Fault Report' : 'Save: All OK'}
              </Button>
            </div>
          </form>
        )
      )}
    </Modal>
  );
}

function SavedView({
  saved,
  nextPc,
  onNext,
  onClose,
}: {
  saved: Checklist;
  nextPc: BoardPc | null;
  onNext: (pc: BoardPc) => void;
  onClose: () => void;
}) {
  const ticket: TicketRef | null = saved.ticket;
  return (
    <div className="flex flex-col items-center gap-3 py-2 text-center" data-testid="inspection-saved">
      <span
        className={`flex h-12 w-12 items-center justify-center rounded-full ${
          ticket ? 'bg-rose-500/15 text-rose-500' : 'bg-emerald-500/15 text-emerald-500'
        }`}
      >
        {ticket ? <Send size={22} /> : <CheckCheck size={24} />}
      </span>
      {ticket ? (
        <>
          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
            {ticket.new ? `Fault report ${ticket.number} sent` : `Added to open ticket ${ticket.number}`}
          </h3>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {saved.failed_checks.map(c => CHECK_LABEL[c]).join(', ')} failed on {saved.asset_tag}.{' '}
            {ticket.new
              ? 'The administrator will assign an engineer to fix it.'
              : `Status: ${TICKET_LABEL[ticket.status || 'new']}.`}
          </p>
        </>
      ) : (
        <>
          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">{saved.asset_tag} is OK</h3>
          <p className="text-sm text-slate-600 dark:text-slate-300">All five checks passed.</p>
        </>
      )}
      {saved.replayed && (
        <p className="text-xs text-slate-500">This inspection was already saved; nothing was duplicated.</p>
      )}
      <div className="mt-2 flex w-full items-center justify-center gap-2.5 border-t border-slate-200 pt-3 dark:border-slate-800">
        <Button variant="outline" id="inspection-done" onClick={onClose}>
          Done
        </Button>
        {nextPc && (
          <Button variant="primary" id="inspect-next" onClick={() => onNext(nextPc)}>
            Next: {nextPc.tag} <ArrowRight size={14} />
          </Button>
        )}
      </div>
    </div>
  );
}

function MyReports({ tickets, error }: { tickets: Ticket[] | null; error: string }) {
  if (!tickets?.length && !error) return null;
  return (
    <section className="mt-8" aria-label="My fault reports">
      <div className="mb-3">
        <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">My fault reports</h2>
        <p className="text-xs text-slate-500">
          Follow what happens to the faults you reported. The administrator assigns them; engineers fix them.
        </p>
      </div>
      <ErrorBox error={error} />
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <table className="w-full min-w-[560px] text-left text-sm">
          <thead>
            <tr className="border-b border-slate-100 bg-slate-50/50 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800/60 dark:bg-slate-900/50">
              <th className="px-4 py-3">Ticket</th>
              <th className="px-4 py-3">PC</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Engineer</th>
              <th className="px-4 py-3">Next step</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
            {(tickets || []).map(t => (
              <tr key={t.id} data-testid={`my-report-${t.id}`}>
                <td className="px-4 py-3">
                  <span className="block font-mono text-xs font-bold text-slate-900 dark:text-slate-100">
                    {t.number}
                  </span>
                  <span className="block max-w-[14rem] truncate text-xs text-slate-500" title={t.title}>
                    {t.title}
                  </span>
                </td>
                <td className="whitespace-nowrap px-4 py-3 font-mono text-xs">{t.asset_tag}</td>
                <td className="whitespace-nowrap px-4 py-3">
                  <Status value={t.status} />
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                  {t.assigned_name || '—'}
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-500">{NEXT_STEP[t.status]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ---- Administrator: every inspection, read-only ------------------------------------------------------------------

type Range = 'today' | '7d' | 'all';

function InspectionRecords() {
  const { data, error, busy, load } = useData<Checklist[]>('/checklists');
  const [lab, setLab] = useState('all');
  const [result, setResult] = useState<'all' | 'passed' | 'failed'>('all');
  const [range, setRange] = useState<Range>('today');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Checklist | null>(null);

  useEffect(() => {
    window.addEventListener('atlas-workflow-updated', load);
    return () => window.removeEventListener('atlas-workflow-updated', load);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const today = todayKey();
  const inRange = (c: Checklist) =>
    range === 'all' ||
    (range === 'today' ? dayKeyOf(c.created_at) === today : dayKeyOf(c.created_at) > addDays(today, -7));
  const labs = useMemo(
    () => Array.from(new Map((data || []).map(c => [c.lab_id || c.lab_name, c.lab_name])).entries()),
    [data],
  );
  const rows = (data || []).filter(
    c =>
      inRange(c) &&
      (lab === 'all' || (c.lab_id || c.lab_name) === lab) &&
      (result === 'all' || c.result === result) &&
      `${c.asset_tag} ${c.created_by_name} ${c.ticket?.number || ''}`.toLowerCase().includes(search.toLowerCase()),
  );
  const scoped = (data || []).filter(inRange);

  return (
    <>
      <PageTitle
        title="Equipment Checklist"
        subtitle="Every PC inspection the IT Assistants record on their shifts. Failed checks become fault reports in Incident Tickets."
      />
      <ErrorBox error={error} retry={load} />

      <div className="mb-4 grid grid-cols-3 gap-3" data-testid="inspection-totals">
        {[
          ['Inspections', scoped.length],
          ['All OK', scoped.filter(c => c.result === 'passed').length],
          ['Faults reported', scoped.filter(c => c.result === 'failed').length],
        ].map(([label, value]) => (
          <div
            key={label}
            className="rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900"
          >
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
            <p className="text-2xl font-bold text-slate-900 dark:text-slate-100">{value}</p>
          </div>
        ))}
      </div>

      <div className="listing-toolbar">
        <div className="filter-tabs">
          {(
            [
              ['today', 'Today'],
              ['7d', 'Last 7 days'],
              ['all', 'All time'],
            ] as [Range, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={range === key ? 'active' : ''}
              data-testid={`inspection-range-${key}`}
              onClick={() => setRange(key)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select id="inspection-lab" aria-label="Lab" value={lab} onChange={e => setLab(e.target.value)}>
            <option value="all">All labs</option>
            {labs.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </Select>
          <Select
            id="inspection-result"
            aria-label="Result"
            value={result}
            onChange={e => setResult(e.target.value as typeof result)}
          >
            <option value="all">All results</option>
            <option value="passed">All OK</option>
            <option value="failed">Fault reported</option>
          </Select>
          <div className="search-field">
            <Search size={16} />
            <input
              data-testid="inspection-search"
              placeholder="PC, assistant or ticket…"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
        </div>
      </div>

      {busy && !data ? (
        <Loading />
      ) : rows.length ? (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full min-w-[680px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/50 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800/60 dark:bg-slate-900/50">
                <th className="px-4 py-3">Time</th>
                <th className="px-4 py-3">PC</th>
                <th className="px-4 py-3">Lab</th>
                <th className="px-4 py-3">Inspected by</th>
                <th className="px-4 py-3">Result</th>
                <th className="px-4 py-3">Ticket</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {rows.map(c => (
                <tr
                  key={c.id}
                  data-testid={`inspection-row-${c.id}`}
                  onClick={() => setSelected(c)}
                  className="cursor-pointer transition-colors hover:bg-slate-50/50 dark:hover:bg-slate-800/30"
                >
                  <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-slate-500">
                    {time(c.created_at, true)}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 font-mono text-xs font-bold text-slate-900 dark:text-slate-100">
                    {c.asset_tag}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-xs">{c.lab_name}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-xs">{c.created_by_name}</td>
                  <td className="px-4 py-3 text-xs">
                    {c.result === 'passed' ? (
                      <span className="font-semibold text-emerald-600 dark:text-emerald-400">✓ All OK</span>
                    ) : (
                      <span className="font-semibold text-rose-600 dark:text-rose-400">
                        {(c.failed_checks || []).map(k => CHECK_LABEL[k]).join(', ') || 'Fault'}
                      </span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3" onClick={e => e.stopPropagation()}>
                    {c.ticket ? (
                      <Link
                        to={`/tickets?ticket=${c.ticket.id}`}
                        className="font-mono text-xs font-semibold text-sky-600 hover:underline dark:text-sky-400"
                      >
                        {c.ticket.number}
                      </Link>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty
          text={range === 'today' ? 'No inspections recorded today yet.' : 'No inspections match these filters.'}
        />
      )}

      <Modal
        open={!!selected}
        onClose={() => setSelected(null)}
        id="inspection-detail-dialog"
        title={
          selected ? (
            <span className="flex items-center gap-2">
              <span className="font-mono">{selected.asset_tag}</span>
              <Status value={selected.result === 'passed' ? 'online' : 'offline'} />
            </span>
          ) : (
            'Inspection'
          )
        }
      >
        {selected && (
          <div className="flex flex-col gap-3">
            <p className="text-xs text-slate-500">
              {selected.lab_name} · inspected by {selected.created_by_name} · {time(selected.created_at, true)} MYT
            </p>
            <ul className="divide-y divide-slate-100 overflow-hidden rounded-lg border border-slate-200 dark:divide-slate-800/60 dark:border-slate-800">
              {CHECKS.map(c => (
                <li key={c.key} className="flex items-center justify-between px-3.5 py-2.5 text-sm">
                  <span className="text-slate-800 dark:text-slate-200">{c.label}</span>
                  <span
                    className={`text-xs font-semibold ${
                      selected.checks[c.key] === 'pass' ? 'text-emerald-600' : 'text-rose-600'
                    }`}
                  >
                    {selected.checks[c.key] === 'pass' ? 'Pass' : 'Fail'}
                  </span>
                </li>
              ))}
            </ul>
            {selected.notes && (
              <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200">
                “{selected.notes}”
              </p>
            )}
            <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 pt-3 dark:border-slate-800">
              {selected.ticket && (
                <Link
                  to={`/tickets?ticket=${selected.ticket.id}`}
                  className="text-sm font-semibold text-blue-600 hover:underline dark:text-blue-400"
                >
                  Open {selected.ticket.number}
                </Link>
              )}
              <Button variant="outline" id="close-inspection-detail" onClick={() => setSelected(null)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
