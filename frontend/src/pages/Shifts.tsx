import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { ArrowUpRight, CalendarPlus, CheckCheck, FileCheck2, LogIn, LogOut, Trash2 } from 'lucide-react';
import { useAuth } from '../context';
import { api, errorText, time } from '../lib/api';
import { addDays, dayKeyOf, todayKey } from '../lib/audit';
import { announceWorkflowChange, CHECK_LABEL, clock, dayLabel, shiftTime, shiftWhen, startHint } from '../lib/flow';
import { Asset, Shift, ShiftBoard, User } from '../lib/types';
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
import { EndShiftModal, ShiftProgress, startShift } from '../components/ShiftActions';
import { confirmDialog } from '../components/ConfirmDialog';

type Tab = 'today' | 'upcoming' | 'history' | 'all';
const TABS: [Tab, string][] = [
  ['today', 'Today'],
  ['upcoming', 'Upcoming'],
  ['history', 'History'],
  ['all', 'All'],
];

function inTab(s: Shift, tab: Tab, today: string) {
  const day = dayKeyOf(s.start);
  if (tab === 'all') return true;
  if (tab === 'today') return day === today || s.state === 'on_duty';
  if (tab === 'upcoming') return day > today;
  return day < today && s.state !== 'on_duty';
}

export default function Shifts() {
  const { user } = useAuth();
  const isAdmin = user.role === 'admin';
  const list = useData<Shift[]>('/shifts');
  const [tab, setTab] = useState<Tab>(isAdmin ? 'today' : 'all');
  const [assigning, setAssigning] = useState(false);
  const [selected, setSelected] = useState<Shift | null>(null);
  const [ending, setEnding] = useState<Shift | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const refresh = () => list.load();
    window.addEventListener('atlas-workflow-updated', refresh);
    return () => window.removeEventListener('atlas-workflow-updated', refresh);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const today = todayKey();
  const shifts = list.data || [];
  const rows = shifts
    .filter(s => inTab(s, tab, today))
    .sort((a, b) => (tab === 'history' ? (a.start < b.start ? 1 : -1) : a.start < b.start ? -1 : 1));

  const run = async (action: () => Promise<unknown>, message: string) => {
    setBusy(true);
    setError('');
    try {
      await action();
      setNotice(message);
      announceWorkflowChange();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
      list.load();
    }
  };

  const start = (s: Shift) =>
    run(() => startShift(s), `You are on duty in ${s.lab_name}. Inspect each PC in the Equipment Checklist.`);
  const remove = async (s: Shift) => {
    const kind = s.state === 'cancelled' ? 'cancelled' : 'completed';
    const ok = await confirmDialog({
      title: 'Delete this shift?',
      message: `${s.assistant_name}'s ${kind} shift in ${s.lab_name} (${shiftWhen(s)}) will be removed from the schedule. Inspection records are kept.`,
      confirmLabel: 'Delete shift',
      tone: 'danger',
    });
    if (!ok) return;
    setSelected(null);
    run(() => api.delete(`/shifts/${s.id}`), 'Shift deleted.');
  };
  const cancel = async (s: Shift) => {
    const ok = await confirmDialog({
      title: 'Cancel this shift?',
      message: `${s.assistant_name} will be taken off the roster for ${s.lab_name} (${shiftWhen(s)}). The shift stays in the schedule as cancelled.`,
      confirmLabel: 'Cancel shift',
      cancelLabel: 'Keep shift',
      tone: 'danger',
    });
    if (!ok) return;
    setSelected(null);
    run(
      () => api.post(`/shifts/${s.id}/cancel`),
      `Shift cancelled. ${s.assistant_name} has been taken off the roster.`,
    );
  };

  return (
    <>
      <PageTitle title={isAdmin ? 'Shift Schedule' : 'My Shifts'}>
        {isAdmin && (
          <Button variant="primary" id="assign-shift" onClick={() => setAssigning(true)}>
            <CalendarPlus size={16} />
            Assign Shift
          </Button>
        )}
      </PageTitle>

      <ErrorBox error={list.error || error} retry={list.error ? list.load : undefined} />
      {notice && (
        <div className="success-box" data-testid="shift-notice">
          <CheckCheck size={17} />
          <span>{notice}</span>
          <button className="text-button" onClick={() => setNotice('')}>
            Dismiss
          </button>
        </div>
      )}

      <div className="listing-toolbar">
        <div className="filter-tabs">
          {TABS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              data-testid={`shift-tab-${key}`}
              className={tab === key ? 'active' : ''}
              onClick={() => setTab(key)}
            >
              {label}
              <span>{shifts.filter(s => inTab(s, key, today)).length}</span>
            </button>
          ))}
        </div>
      </div>

      {list.busy && !list.data ? (
        <Loading />
      ) : rows.length ? (
        <div className="w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="w-full overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/50 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800/60 dark:bg-slate-900/50">
                  <th className="px-4 py-3">When</th>
                  <th className="px-4 py-3">Lab</th>
                  {isAdmin && <th className="px-4 py-3">Assistant</th>}
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">PCs inspected</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {rows.map(s => (
                  <tr
                    key={s.id}
                    data-testid={`shift-row-${s.id}`}
                    className="cursor-pointer transition-colors hover:bg-slate-50/50 dark:hover:bg-slate-800/30"
                    onClick={() => setSelected(s)}
                  >
                    <td className="whitespace-nowrap px-4 py-3">
                      <span className="block font-semibold text-slate-900 dark:text-slate-100">
                        {dayLabel(s.start)}
                      </span>
                      <span className="font-mono text-xs text-slate-500">{shiftTime(s)}</span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-800 dark:text-slate-200">
                      {s.lab_name}
                    </td>
                    {isAdmin && (
                      <td className="whitespace-nowrap px-4 py-3 text-slate-700 dark:text-slate-300">
                        {s.assistant_name}
                      </td>
                    )}
                    <td className="whitespace-nowrap px-4 py-3">
                      <Status value={s.state} id={`shift-state-${s.id}`} />
                      {s.overdue && <span className="ml-2 text-[11px] font-semibold text-rose-500">overdue</span>}
                    </td>
                    <td className="px-4 py-3">
                      {s.state === 'scheduled' || s.state === 'cancelled' ? (
                        <span className="text-xs text-slate-400">{s.workstations} PCs to inspect</span>
                      ) : (
                        <ShiftProgress shift={s} />
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right" onClick={e => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-2">
                        {!isAdmin && s.can_start && (
                          <Button
                            variant="primary"
                            className="compact"
                            id={`start-${s.id}`}
                            disabled={busy}
                            onClick={() => start(s)}
                          >
                            <LogIn size={13} /> Start
                          </Button>
                        )}
                        {!isAdmin && s.state === 'on_duty' && (
                          <Button
                            variant="secondary"
                            className="compact"
                            id={`end-${s.id}`}
                            onClick={() => setEnding(s)}
                          >
                            <LogOut size={13} /> End
                          </Button>
                        )}
                        {isAdmin && s.state === 'scheduled' && (
                          <Button
                            variant="secondary"
                            className="compact"
                            id={`cancel-${s.id}`}
                            disabled={busy}
                            onClick={() => cancel(s)}
                          >
                            Cancel
                          </Button>
                        )}
                        {isAdmin && (s.state === 'completed' || s.state === 'cancelled') && (
                          <button
                            type="button"
                            className="action-btn-uniform action-btn-danger"
                            aria-label="Delete shift"
                            title="Delete shift"
                            data-testid={`delete-shift-${s.id}`}
                            disabled={busy}
                            onClick={() => remove(s)}
                          >
                            <Trash2 size={15} />
                          </button>
                        )}
                        <button
                          type="button"
                          className="action-btn-uniform"
                          aria-label="Shift details"
                          title="Shift details"
                          data-testid={`shift-detail-${s.id}`}
                          onClick={() => setSelected(s)}
                        >
                          <ArrowUpRight size={15} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <Empty
          text={
            tab === 'today'
              ? isAdmin
                ? 'No shifts today. Use Assign Shift to put an assistant in a lab.'
                : 'No shifts today.'
              : 'No shifts here.'
          }
        />
      )}

      <ShiftDetail
        shift={selected}
        isAdmin={isAdmin}
        busy={busy}
        onClose={() => setSelected(null)}
        onStart={s => {
          setSelected(null);
          start(s);
        }}
        onEnd={s => {
          setSelected(null);
          setEnding(s);
        }}
        onCancel={cancel}
      />
      <EndShiftModal
        shift={ending}
        onClose={() => setEnding(null)}
        onEnded={s => {
          setEnding(null);
          setNotice(`Shift completed and handed over. ${s.handover_summary || ''}`.trim());
          list.load();
        }}
      />
      {isAdmin && (
        <AssignShiftModal
          open={assigning}
          onClose={() => setAssigning(false)}
          onAssigned={s => {
            setAssigning(false);
            setNotice(`${s.assistant_name} is scheduled in ${s.lab_name}, ${shiftWhen(s)}.`);
            setTab(dayKeyOf(s.start) === today ? 'today' : 'upcoming');
            list.load();
          }}
        />
      )}
    </>
  );
}

// ---- Shift detail ---------------------------------------------------------------------------------------------

type DetailProps = {
  shift: Shift | null;
  isAdmin: boolean;
  busy: boolean;
  onClose: () => void;
  onStart: (s: Shift) => void;
  onEnd: (s: Shift) => void;
  onCancel: (s: Shift) => void;
};

function ShiftDetail({ shift, isAdmin, busy, onClose, onStart, onEnd, onCancel }: DetailProps) {
  const [board, setBoard] = useState<ShiftBoard | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setBoard(null);
    setError('');
    if (!shift) return;
    let live = true;
    api
      .get<ShiftBoard>(`/shifts/${shift.id}/board`)
      .then(r => live && setBoard(r.data))
      .catch(e => live && setError(errorText(e)));
    return () => {
      live = false;
    };
  }, [shift]);

  const s = board?.shift || shift;
  return (
    <Modal
      open={!!shift}
      onClose={() => onClose()}
      id="shift-detail-dialog"
      title={
        s ? (
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-base font-bold">{s.lab_name}</span>
            <Status value={s.state} />
          </div>
        ) : (
          'Shift'
        )
      }
    >
      {s && (
        <div className="flex flex-col gap-4">
          <dl className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-slate-50/50 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-800/40 sm:grid-cols-3">
            <Fact label="Assistant" value={s.assistant_name} />
            <Fact label="When" value={shiftWhen(s)} />
            <Fact
              label={s.state === 'scheduled' ? 'Start' : 'Started'}
              value={s.started_at ? `${time(s.started_at, true)}` : startHint(s) || '—'}
            />
          </dl>

          {s.state !== 'scheduled' && s.state !== 'cancelled' && <ShiftProgress shift={s} />}

          <section>
            <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              PCs in this lab ({s.workstations})
            </h4>
            <ErrorBox error={error} />
            {!board && !error ? (
              <Loading />
            ) : (
              <ul className="grid max-h-56 grid-cols-2 gap-2 overflow-y-auto pr-1" data-testid="shift-detail-pcs">
                {board?.pcs.map(pc => {
                  const result = pc.inspection?.result;
                  return (
                    <li
                      key={pc.id}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs ${
                        result === 'passed'
                          ? 'border-emerald-200 bg-emerald-50/50 dark:border-emerald-800/50 dark:bg-emerald-950/20'
                          : result === 'failed'
                            ? 'border-rose-200 bg-rose-50/50 dark:border-rose-800/50 dark:bg-rose-950/20'
                            : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <span className="truncate font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {pc.tag}
                      </span>
                      <span
                        className={`shrink-0 font-semibold ${
                          result === 'passed'
                            ? 'text-emerald-600'
                            : result === 'failed'
                              ? 'text-rose-600'
                              : 'text-slate-400'
                        }`}
                        title={pc.inspection?.failed_checks?.map(c => CHECK_LABEL[c]).join(', ')}
                      >
                        {result === 'passed'
                          ? 'OK'
                          : result === 'failed'
                            ? pc.inspection?.ticket?.number || 'Fault'
                            : 'Not checked'}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {(s.handover_summary || s.handover_notes) && (
            <div
              className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 text-xs dark:border-slate-800 dark:bg-slate-900/40"
              data-testid="shift-handover"
            >
              <div className="mb-1 flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
                <FileCheck2 size={14} className="text-emerald-500" />
                Handover · {s.completed_at ? clock(s.completed_at) : ''}
              </div>
              {s.handover_summary && <p className="text-slate-700 dark:text-slate-300">{s.handover_summary}</p>}
              {s.handover_notes && (
                <p className="mt-1 italic text-slate-600 dark:text-slate-400">“{s.handover_notes}”</p>
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 pt-3 dark:border-slate-800">
            {isAdmin && s.state === 'scheduled' && (
              <Button variant="danger" id="cancel-shift" disabled={busy} onClick={() => onCancel(s)}>
                Cancel Shift
              </Button>
            )}
            {!isAdmin && s.can_start && (
              <Button variant="primary" id="detail-start-shift" disabled={busy} onClick={() => onStart(s)}>
                <LogIn size={14} /> Start Shift
              </Button>
            )}
            {!isAdmin && s.state === 'on_duty' && (
              <Button variant="secondary" id="detail-end-shift" onClick={() => onEnd(s)}>
                <LogOut size={14} /> End Shift
              </Button>
            )}
            <Button variant="outline" id="close-shift-detail" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</dt>
      <dd className="mt-1 truncate font-semibold text-slate-900 dark:text-slate-100" title={value}>
        {value}
      </dd>
    </div>
  );
}

// ---- Assign a shift (administrators) --------------------------------------------------------------------------

const PRESETS: [string, string, string][] = [
  ['Morning', '08:00', '12:00'],
  ['Afternoon', '12:00', '16:00'],
  ['Evening', '16:00', '20:00'],
];

/** "Now": from the current quarter hour, for four hours. */
function nowWindow(): [string, string] {
  const [h, m] = clock(new Date().toISOString()).split(':').map(Number);
  const start = h * 60 + Math.floor(m / 15) * 15;
  const fmt = (mins: number) =>
    `${String(Math.floor(mins / 60) % 24).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
  return [fmt(start), fmt(start + 240)];
}

/** Clicking anywhere in the date field opens the calendar, not only the small icon. */
function openPicker(e: React.MouseEvent<HTMLInputElement>) {
  try {
    e.currentTarget.showPicker?.();
  } catch {
    // older browsers, or the picker is already open: typing and the icon still work
  }
}

type AssignProps = { open: boolean; onClose: () => void; onAssigned: (s: Shift) => void };

function AssignShiftModal({ open, onClose, onAssigned }: AssignProps) {
  const users = useData<User[]>('/users');
  const assets = useData<Asset[]>('/assets');
  const labs = useData<{ id: string; name: string; code?: string }[]>('/labs');
  const [form, setForm] = useState({ assistant_id: '', lab_id: '', date: todayKey(), start: '08:00', end: '12:00' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setError('');
      setForm(f => ({ ...f, date: todayKey() }));
    }
  }, [open]);

  // A shift is inspection duty, so only labs with PCs can be chosen (the API enforces this too).
  const labOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const a of assets.data || []) {
      if (a.kind === 'PC' && !a.archived) counts.set(a.lab_id, (counts.get(a.lab_id) || 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([id, count]) => {
        const lab = labs.data?.find(l => l.id === id);
        return { id, count, name: lab?.name || assets.data?.find(a => a.lab_id === id)?.lab_name || id };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [assets.data, labs.data]);
  const assistants = (users.data || []).filter(u => u.role === 'assistant' && u.active);
  const crossesMidnight = form.end <= form.start;
  const endDate = crossesMidnight ? addDays(form.date, 1) : form.date;
  const [sh, sm] = form.start.split(':').map(Number);
  const [eh, em] = form.end.split(':').map(Number);
  const hours = ((eh * 60 + em - (sh * 60 + sm) + 1440) % 1440 || 1440) / 60;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api.post<Shift>('/shifts', {
        assistant_id: form.assistant_id,
        lab_id: form.lab_id || labOptions[0]?.id,
        start: `${form.date}T${form.start}`,
        end: `${endDate}T${form.end}`,
      });
      announceWorkflowChange();
      onAssigned(r.data);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={() => onClose()} title="Assign a Lab Shift" id="assign-shift-dialog">
      <form onSubmit={submit} className="flex flex-col gap-1">
        <Field label="IT Assistant" id="shift-assistant">
          <Select
            id="shift-assistant"
            required
            value={form.assistant_id}
            onChange={e => setForm({ ...form, assistant_id: e.target.value })}
          >
            <option value="">{users.data ? 'Choose an assistant…' : 'Loading…'}</option>
            {assistants.map(u => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Lab" id="shift-lab">
          <Select
            id="shift-lab"
            required
            value={form.lab_id || labOptions[0]?.id || ''}
            onChange={e => setForm({ ...form, lab_id: e.target.value })}
          >
            {labOptions.length === 0 && <option value="">No lab has PCs registered yet</option>}
            {labOptions.map(l => (
              <option key={l.id} value={l.id}>
                {l.name} · {l.count} PCs
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Date" id="shift-date">
          <input
            id="shift-date"
            data-testid="shift-date"
            type="date"
            required
            min={todayKey()}
            value={form.date}
            onClick={openPicker}
            onChange={e => setForm({ ...form, date: e.target.value })}
          />
        </Field>
        <div className="mb-2 flex flex-wrap gap-1.5" role="group" aria-label="Quick times">
          {PRESETS.map(([label, start, end]) => (
            <button
              key={label}
              type="button"
              data-testid={`shift-preset-${label.toLowerCase()}`}
              onClick={() => setForm({ ...form, start, end })}
              className={`rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors ${
                form.start === start && form.end === end
                  ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-300'
                  : 'border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {label} {start}–{end}
            </button>
          ))}
          <button
            type="button"
            data-testid="shift-preset-now"
            onClick={() => {
              const [start, end] = nowWindow();
              setForm({ ...form, date: todayKey(), start, end });
            }}
            className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            Starting now (4h)
          </button>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Start time" id="shift-start">
            <input
              id="shift-start"
              data-testid="shift-start"
              type="time"
              required
              value={form.start}
              onChange={e => setForm({ ...form, start: e.target.value })}
            />
          </Field>
          <Field label="End time" id="shift-end">
            <input
              id="shift-end"
              data-testid="shift-end"
              type="time"
              required
              value={form.end}
              onChange={e => setForm({ ...form, end: e.target.value })}
            />
          </Field>
        </div>
        <p className="text-xs text-slate-500" data-testid="shift-length">
          {hours} hour{hours === 1 ? '' : 's'}
          {crossesMidnight ? ', ending the next day' : ''}. The assistant can start it from 30 minutes before.
        </p>
        <ErrorBox error={error || users.error || assets.error} />
        <div className="mt-2 flex items-center justify-end gap-2.5 border-t border-slate-200 pt-3 dark:border-slate-800">
          <Button type="button" variant="outline" id="cancel-assign-shift" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" id="save-shift" disabled={busy || !labOptions.length}>
            {busy ? 'Saving…' : 'Assign Shift'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
