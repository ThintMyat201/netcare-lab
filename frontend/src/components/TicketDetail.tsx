import { useEffect, useState, type ReactNode } from 'react';
import { ArrowRight, CheckCircle2, MessageSquarePlus, RotateCcw, UserCheck, XCircle } from 'lucide-react';
import { api, errorText, time } from '../lib/api';
import {
  announceWorkflowChange,
  CATEGORY_LABEL,
  CHECK_LABEL,
  dueInfo,
  DUE_TONE_CLASS,
  NOTE_MIN,
  PRIORITY_LABEL,
  SLA_HOURS,
} from '../lib/flow';
import { formatLocationBadge, restoreDevice } from '../lib/workflow';
import { Priority, Ticket, TicketEvent, User } from '../lib/types';
import { Button, ErrorBox, Field, Select } from './shared';
import { TicketSteps } from './WorkflowSteps';

type Props = {
  ticket: Ticket;
  user: User;
  /** Engineer id → how many tickets they have to do: shown when an administrator picks one. */
  workload?: Record<string, number>;
  onUpdated: (ticket: Ticket, message: string) => void;
  onClose: () => void;
};

/** A ticket, and only the actions that belong to the signed-in role at the ticket's current step. */
export function TicketDetail({ ticket, user, workload, onUpdated, onClose }: Props) {
  const loc = formatLocationBadge(ticket.lab_name || ticket.lab_id);
  const where = loc.code ? `${loc.code} · ${loc.name || ticket.lab_name}` : ticket.lab_name || 'Campus';
  const due = dueInfo(ticket);
  const problem = ticket.failed_checks?.length
    ? ticket.failed_checks.map(c => CHECK_LABEL[c] || c).join(', ')
    : CATEGORY_LABEL[ticket.category] || ticket.category;
  const isAdmin = user.role === 'admin';
  const mine = user.role === 'engineer' && ticket.assigned_to === user.id;
  const s = ticket.status;

  return (
    <div className="flex flex-col gap-4">
      <TicketSteps status={s} />

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-lg border border-slate-200 bg-slate-50/50 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-800/40 sm:grid-cols-3">
        <Fact label="Device" value={ticket.asset_tag} mono />
        <Fact label="Location" value={where} />
        <Fact label="Problem" value={problem} />
        <Fact label="Priority" value={PRIORITY_LABEL[ticket.priority] || ticket.priority} testId="detail-priority" />
        <Fact label="Due" value={due?.text || '—'} className={due ? DUE_TONE_CLASS[due.tone] : ''} />
        <Fact
          label="Engineer"
          value={ticket.assigned_name || 'Not assigned yet'}
          className={ticket.assigned_name ? '' : 'text-amber-600 dark:text-amber-400'}
          testId="detail-assignee"
        />
        <Fact label="Reported by" value={ticket.created_by_name || '—'} />
        <Fact label="Reported" value={`${time(ticket.created_at, true)} MYT`} />
        {(ticket.report_count || 1) > 1 && <Fact label="Reports" value={`${ticket.report_count} times`} />}
      </dl>

      <Block title="Fault description">{ticket.description}</Block>
      {ticket.resolution_notes && (
        <Block title="How it was fixed" tone="green" testId="resolution-notes">
          {ticket.resolution_notes}
        </Block>
      )}

      {isAdmin && ['new', 'assigned', 'in_progress'].includes(s) && (
        <AssignPanel ticket={ticket} workload={workload} onUpdated={onUpdated} />
      )}
      {isAdmin && s === 'new' && <CloseWithoutRepair ticket={ticket} onUpdated={onUpdated} />}
      {isAdmin && s === 'resolved' && <VerifyPanel ticket={ticket} onUpdated={onUpdated} />}
      {mine && (s === 'assigned' || s === 'in_progress') && <WorkPanel ticket={ticket} onUpdated={onUpdated} />}
      {!isAdmin && !(mine && (s === 'assigned' || s === 'in_progress')) && (
        <p className="text-xs text-slate-500 dark:text-slate-400" data-testid="ticket-read-only">
          {readOnlyNote(ticket, user)}
        </p>
      )}

      <Timeline events={ticket.events || []} />

      <div className="flex items-center justify-end border-t border-slate-200 pt-3 dark:border-slate-800">
        <Button type="button" variant="outline" id="close-ticket-detail" onClick={onClose}>
          Close
        </Button>
      </div>
    </div>
  );
}

function readOnlyNote(t: Ticket, user: User) {
  if (t.status === 'closed') return 'This ticket is closed.';
  if (t.status === 'resolved')
    return user.role === 'engineer'
      ? 'You marked this fixed. The administrator verifies it, then closes it or sends it back to you.'
      : 'Fixed. The administrator is verifying the repair.';
  if (user.role === 'assistant')
    return t.assigned_name
      ? `${t.assigned_name} is handling this fault.`
      : 'Waiting for the administrator to assign an engineer.';
  return 'Only the assigned engineer works on this ticket.';
}

// ---- Administrator: assign / reassign, set priority ---------------------------------------------------------

function AssignPanel({ ticket, workload, onUpdated }: Pick<Props, 'ticket' | 'workload' | 'onUpdated'>) {
  const [engineers, setEngineers] = useState<User[] | null>(null);
  const [assignee, setAssignee] = useState(ticket.assigned_to || '');
  const [priority, setPriority] = useState<Priority>(ticket.priority);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    api
      .get<User[]>('/users')
      .then(r => live && setEngineers(r.data.filter(u => u.role === 'engineer' && u.active)))
      .catch(e => live && setError(errorText(e)));
    return () => {
      live = false;
    };
  }, []);

  const unchanged = !assignee || (assignee === ticket.assigned_to && priority === ticket.priority && !note.trim());
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await api.post<Ticket>(`/tickets/${ticket.id}/assign`, {
        assignee_id: assignee,
        priority,
        note: note.trim(),
      });
      announceWorkflowChange();
      const who = engineers?.find(e => e.id === assignee)?.name || 'the engineer';
      onUpdated(
        r.data,
        assignee === ticket.assigned_to
          ? `${ticket.number} updated.`
          : `${ticket.number} ${ticket.assigned_to ? 'reassigned' : 'assigned'} to ${who} (${PRIORITY_LABEL[priority]} priority).`,
      );
      setNote('');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title={ticket.assigned_to ? 'Reassign or change priority' : 'Assign an engineer'} testId="assign-panel">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Network Engineer" id="ticket-assignee">
          <Select
            id="ticket-assignee"
            value={assignee}
            disabled={!engineers || busy}
            onChange={e => setAssignee(e.target.value)}
          >
            {!ticket.assigned_to && <option value="">{engineers ? 'Choose an engineer…' : 'Loading…'}</option>}
            {engineers?.map(e => (
              <option key={e.id} value={e.id}>
                {e.name} · {workload?.[e.id] ?? 0} to do{e.id === ticket.assigned_to ? ' (current)' : ''}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Priority" id="ticket-priority">
          <Select
            id="ticket-priority"
            value={priority}
            disabled={busy}
            onChange={e => setPriority(e.target.value as Priority)}
          >
            {(['high', 'medium', 'low'] as Priority[]).map(p => (
              <option key={p} value={p}>
                {PRIORITY_LABEL[p]}: fix within {SLA_HOURS[p]}h
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label="Note for the engineer (optional)" id="ticket-assign-note">
        <input
          id="ticket-assign-note"
          data-testid="ticket-assign-note"
          maxLength={500}
          value={note}
          onChange={e => setNote(e.target.value)}
          placeholder="e.g. Lecture in this lab at 14:00"
        />
      </Field>
      <ErrorBox error={error} />
      <div className="flex justify-end">
        <Button variant="primary" id="assign-ticket" disabled={busy || unchanged} onClick={save}>
          <UserCheck size={14} />
          {busy ? 'Saving…' : ticket.assigned_to ? 'Save' : 'Assign'}
        </Button>
      </div>
    </Panel>
  );
}

function CloseWithoutRepair({ ticket, onUpdated }: Pick<Props, 'ticket' | 'onUpdated'>) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const close = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await api.post<Ticket>(`/tickets/${ticket.id}/close`, { notes: reason.trim() });
      announceWorkflowChange();
      onUpdated(r.data, `${ticket.number} closed without repair.`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  if (!open)
    return (
      <button
        type="button"
        className="self-start text-xs font-semibold text-slate-500 hover:text-rose-600 hover:underline"
        data-testid="show-close-without-repair"
        onClick={() => setOpen(true)}
      >
        Not a real fault? Close it without repair
      </button>
    );
  return (
    <Panel title="Close without repair" testId="close-without-repair">
      <Field label="Reason (required)" id="close-reason">
        <input
          id="close-reason"
          data-testid="close-reason"
          value={reason}
          maxLength={500}
          onChange={e => setReason(e.target.value)}
          placeholder="e.g. Duplicate of INC-1002 / the cable was just unplugged"
        />
      </Field>
      <ErrorBox error={error} />
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={() => setOpen(false)}>
          Cancel
        </Button>
        <Button
          variant="danger"
          id="close-without-repair-confirm"
          disabled={busy || reason.trim().length < NOTE_MIN}
          onClick={close}
        >
          <XCircle size={14} /> Close Ticket
        </Button>
      </div>
    </Panel>
  );
}

// ---- Administrator: verify the fix --------------------------------------------------------------------------

function VerifyPanel({ ticket, onUpdated }: Pick<Props, 'ticket' | 'onUpdated'>) {
  const [reopening, setReopening] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const passedAfterFix = (ticket.events || []).some(e => e.action === 'Passed inspection');

  const send = async (step: 'close' | 'reopen') => {
    setBusy(true);
    setError('');
    try {
      const r = await api.post<Ticket>(`/tickets/${ticket.id}/${step}`, {
        notes: step === 'reopen' ? reason.trim() : '',
      });
      announceWorkflowChange();
      onUpdated(
        r.data,
        step === 'close'
          ? `${ticket.number} closed: fix verified.`
          : `${ticket.number} reopened and sent back to ${ticket.assigned_name}.`,
      );
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title="Verify the fix" testId="verify-panel">
      <p className="text-xs text-slate-600 dark:text-slate-300">
        {ticket.assigned_name} marked this as fixed. Check it, then close the ticket, or reopen it if the problem is
        still there.
        {passedAfterFix && (
          <span className="mt-1 block font-semibold text-emerald-600 dark:text-emerald-400">
            ✓ The PC passed an inspection after the fix.
          </span>
        )}
      </p>
      {reopening && (
        <Field label="What is still wrong? (required)" id="reopen-reason">
          <input
            id="reopen-reason"
            data-testid="reopen-reason"
            value={reason}
            maxLength={500}
            onChange={e => setReason(e.target.value)}
            placeholder="e.g. The screen still flickers when it warms up"
          />
        </Field>
      )}
      <ErrorBox error={error} />
      <div className="flex flex-wrap justify-end gap-2">
        {reopening ? (
          <>
            <Button variant="outline" onClick={() => setReopening(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              id="reopen-ticket"
              disabled={busy || reason.trim().length < NOTE_MIN}
              onClick={() => send('reopen')}
            >
              <RotateCcw size={14} /> Send Back to Engineer
            </Button>
          </>
        ) : (
          <>
            <Button variant="secondary" id="show-reopen" onClick={() => setReopening(true)}>
              <RotateCcw size={14} /> Reopen
            </Button>
            <Button variant="primary" id="close-ticket" disabled={busy} onClick={() => send('close')}>
              <CheckCircle2 size={14} /> Confirm Fix &amp; Close
            </Button>
          </>
        )}
      </div>
    </Panel>
  );
}

// ---- Engineer: start, note, resolve ---------------------------------------------------------------------------

function WorkPanel({ ticket, onUpdated }: Pick<Props, 'ticket' | 'onUpdated'>) {
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const working = ticket.status === 'in_progress';

  const send = async (step: 'start' | 'resolve' | 'comment') => {
    setBusy(true);
    setError('');
    try {
      const body = step === 'comment' ? { comment: notes.trim() } : step === 'resolve' ? { notes: notes.trim() } : {};
      const r = await api.post<Ticket>(`/tickets/${ticket.id}/${step}`, body);
      announceWorkflowChange();
      if (step === 'resolve' && ticket.asset_kind === 'AP') restoreDevice(ticket.asset_id);
      onUpdated(
        r.data,
        step === 'start'
          ? `Work started on ${ticket.number}.`
          : step === 'resolve'
            ? `${ticket.number} marked as resolved. The administrator will verify it.`
            : 'Note added.',
      );
      setNotes('');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  if (!working)
    return (
      <Panel title="Your ticket" testId="work-panel">
        <p className="text-xs text-slate-600 dark:text-slate-300">
          The administrator assigned this to you. Press Start Work when you begin the repair, so everyone can see it is
          being handled.
        </p>
        <ErrorBox error={error} />
        <div className="flex justify-end">
          <Button variant="primary" id="start-work" disabled={busy} onClick={() => send('start')}>
            <ArrowRight size={14} /> {busy ? 'Starting…' : 'Start Work'}
          </Button>
        </div>
      </Panel>
    );
  return (
    <Panel title="Fix it" testId="work-panel">
      <Field label="What did you do?" id="fix-notes">
        <textarea
          id="fix-notes"
          data-testid="fix-notes"
          rows={3}
          maxLength={3000}
          value={notes}
          onChange={e => setNotes(e.target.value)}
          placeholder={`e.g. Replaced the HDMI cable and tested the display (at least ${NOTE_MIN} characters to resolve)`}
          className="resize-none"
        />
      </Field>
      <ErrorBox error={error} />
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          variant="secondary"
          id="add-note"
          disabled={busy || notes.trim().length < 2}
          onClick={() => send('comment')}
          title="Save a progress note without resolving"
        >
          <MessageSquarePlus size={14} /> Add Note
        </Button>
        <Button
          variant="primary"
          id="resolve-ticket"
          disabled={busy || notes.trim().length < NOTE_MIN}
          title={notes.trim().length < NOTE_MIN ? `Describe the fix (at least ${NOTE_MIN} characters)` : undefined}
          onClick={() => send('resolve')}
        >
          <CheckCircle2 size={14} /> Mark Resolved
        </Button>
      </div>
    </Panel>
  );
}

// ---- Building blocks ------------------------------------------------------------------------------------------

function Panel({ title, children, testId }: { title: string; children: ReactNode; testId?: string }) {
  return (
    <section
      className="flex flex-col gap-3 rounded-lg border border-blue-200 bg-blue-50/40 p-3.5 dark:border-blue-900/60 dark:bg-blue-950/20"
      aria-label={title}
      data-testid={testId}
    >
      <h4 className="text-xs font-bold uppercase tracking-wider text-blue-700 dark:text-blue-300">{title}</h4>
      {children}
    </section>
  );
}

function Block({
  title,
  children,
  tone,
  testId,
}: {
  title: string;
  children: ReactNode;
  tone?: 'green';
  testId?: string;
}) {
  return (
    <div
      data-testid={testId}
      className={`rounded-lg border p-3 text-xs ${
        tone === 'green'
          ? 'border-emerald-200 bg-emerald-50/40 dark:border-emerald-800/50 dark:bg-emerald-950/20'
          : 'border-slate-200 dark:border-slate-800'
      }`}
    >
      <p className="mb-1 font-semibold text-slate-800 dark:text-slate-200">{title}</p>
      <p className="leading-relaxed text-slate-600 dark:text-slate-300">{children}</p>
    </div>
  );
}

function Fact({
  label,
  value,
  mono,
  className = '',
  testId,
}: {
  label: string;
  value: string;
  mono?: boolean;
  className?: string;
  testId?: string;
}) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</dt>
      <dd
        data-testid={testId}
        title={value}
        className={`mt-1 truncate font-semibold ${mono ? 'font-mono' : ''} ${className || 'text-slate-900 dark:text-slate-100'}`}
      >
        {value}
      </dd>
    </div>
  );
}

function Timeline({ events }: { events: TicketEvent[] }) {
  if (!events.length) return null;
  const ordered = [...events].sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1));
  return (
    <section aria-label="Ticket history">
      <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">History</h4>
      <ol className="flex max-h-52 flex-col gap-2.5 overflow-y-auto pr-1" data-testid="ticket-timeline">
        {ordered.map((e, i) => (
          <li key={`${e.timestamp}-${i}`} className="flex gap-2.5 text-xs">
            <span className="mt-1.5 h-1.5 w-1.5 flex-shrink-0 rounded-full bg-slate-400 dark:bg-slate-500" />
            <div className="min-w-0">
              <p className="text-slate-800 dark:text-slate-200">
                <strong className="font-semibold">{e.action}</strong>
                <span className="text-slate-500"> · {e.actor}</span>
              </p>
              {e.notes && <p className="mt-0.5 break-words text-slate-600 dark:text-slate-400">{e.notes}</p>}
              <p className="mt-0.5 text-[11px] text-slate-500">{time(e.timestamp, true)} MYT</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
