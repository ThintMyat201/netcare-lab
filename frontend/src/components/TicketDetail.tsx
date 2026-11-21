import { useEffect, useState, type ReactNode } from 'react';
import { ArrowRight, CheckCircle2, UserCheck } from 'lucide-react';
import { api, errorStatus, errorText, time } from '../lib/api';
import { enrichTicket, formatLocationBadge, restoreDevice, saveLocalTicket } from '../lib/workflow';
import { Button, ErrorBox, Field, Select } from './shared';
import { Ticket, TicketEvent, User } from '../lib/types';

const RESOLUTION_MIN = 10; // backend/tickets.py: resolution notes must contain at least 10 characters

const isAssigned = (t: Ticket) => !!t.assigned_to;

/** Mirrors backend ticket_role(): network / access-point faults are Tier 2 (engineers), device faults Tier 1. */
export const ticketRole = (t: Ticket): 'engineer' | 'assistant' =>
  t.assigned_role === 'engineer' || t.assigned_role === 'assistant'
    ? t.assigned_role
    : t.category === 'network' || String(t.asset_tag || '').startsWith('AP-')
      ? 'engineer'
      : 'assistant';
const QUEUE_LABEL = { engineer: 'Network Engineers (Tier 2)', assistant: 'IT Assistants (Tier 1)' } as const;
const assigneeName = (t: Ticket) => (isAssigned(t) ? (t.assigned_name || '').replace(/\s*\(.*?\)/, '').trim() : '');

/** Server rejected nothing — the ticket only exists in this browser (demo simulation / offline copy). */
const isLocalOnly = (t: Ticket, err: unknown) => t.synthetic || errorStatus(err) === 404;

type Props = {
  ticket: Ticket;
  user: User;
  onUpdated: (ticket: Ticket, message: string) => void;
  onClose: () => void;
};

export function TicketDetail({ ticket, user, onUpdated, onClose }: Props) {
  const loc = formatLocationBadge(ticket.lab_name || ticket.lab_id);
  const location = loc.code ? `${loc.code} · ${loc.name || ticket.lab_name}` : ticket.lab_name || 'Campus';
  const resolved = ticket.status === 'resolved';
  // Admins assign; the role that owns the ticket's tier works it, and only its assignee (or anyone, if unassigned).
  const assigning = !resolved && user.role === 'admin';
  const working =
    !resolved && user.role === ticketRole(ticket) && (!ticket.assigned_to || ticket.assigned_to === user.id);

  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-3 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 text-xs">
        <Fact label="Location / Room" value={location} />
        <Fact label="Device" value={ticket.asset_tag || '—'} mono />
        <Fact label="Tier" value={ticket.tier || '—'} />
        <Fact
          label="Priority"
          value={ticket.priority ? ticket.priority[0].toUpperCase() + ticket.priority.slice(1) : '—'}
        />
        <Fact
          label="Assignee"
          value={isAssigned(ticket) ? assigneeName(ticket) : resolved ? '—' : 'Unassigned'}
          tone={!isAssigned(ticket) && !resolved ? 'warn' : undefined}
          testId="detail-assignee"
        />
        <Fact label="Opened" value={`${time(ticket.created_at, true)} MYT`} />
      </dl>

      {resolved && (
        <div
          className="p-3.5 rounded-lg border border-emerald-200 dark:border-emerald-800/50 bg-emerald-50/40 dark:bg-emerald-950/20 text-xs"
          data-testid="resolution-notes"
        >
          <div className="flex items-center gap-1.5 font-semibold text-emerald-800 dark:text-emerald-300 mb-1">
            <CheckCircle2 size={15} className="text-emerald-500" />
            Resolution Notes
          </div>
          <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
            {ticket.resolution_notes || 'Resolved and verified operational.'}
          </p>
        </div>
      )}

      <Timeline events={ticket.events || []} />

      {assigning && <AssignPanel ticket={ticket} user={user} onUpdated={onUpdated} onClose={onClose} />}
      {working && <WorkActions ticket={ticket} user={user} onUpdated={onUpdated} onClose={onClose} />}
      {!assigning && !working && (
        <>
          {!resolved && (
            <p className="text-xs text-slate-500 dark:text-slate-400" data-testid="ticket-handled-by">
              Handled by {QUEUE_LABEL[ticketRole(ticket)]}
              {isAssigned(ticket) ? ` · ${assigneeName(ticket)}` : ' · waiting for assignment'}.
            </p>
          )}
          <Footer onClose={onClose} />
        </>
      )}
    </div>
  );
}

function Fact({
  label,
  value,
  mono,
  tone,
  testId,
}: {
  label: string;
  value: string;
  mono?: boolean;
  tone?: 'warn';
  testId?: string;
}) {
  return (
    <div className="flex flex-col min-w-0">
      <dt className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">{label}</dt>
      <dd
        data-testid={testId}
        title={value}
        className={`mt-1 truncate font-semibold ${mono ? 'font-mono' : ''} ${
          tone === 'warn' ? 'text-amber-600 dark:text-amber-400' : 'text-slate-900 dark:text-slate-100'
        }`}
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
    <section aria-label="Ticket activity">
      <h4 className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-2">Activity</h4>
      <ol className="flex flex-col gap-2.5 max-h-48 overflow-y-auto pr-1" data-testid="ticket-timeline">
        {ordered.map((e, i) => (
          <li key={`${e.timestamp}-${i}`} className="flex gap-2.5 text-xs">
            <span className="mt-1.5 h-1.5 w-1.5 flex-shrink-0 rounded-full bg-slate-400 dark:bg-slate-500" />
            <div className="min-w-0">
              <p className="text-slate-800 dark:text-slate-200">
                <strong className="font-semibold">{e.action}</strong>
                <span className="text-slate-500"> · {e.actor}</span>
              </p>
              {e.notes && <p className="text-slate-600 dark:text-slate-400 mt-0.5 break-words">{e.notes}</p>}
              <p className="text-[11px] text-slate-500 mt-0.5">{time(e.timestamp, true)} MYT</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Footer({ onClose, children }: { onClose: () => void; children?: ReactNode }) {
  return (
    <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
      <Button type="button" variant="outline" size="sm" id="close-ticket-detail" onClick={onClose}>
        Close
      </Button>
      {children}
    </div>
  );
}

// -------------------------------------------------------------------------------------------------- admin

function AssignPanel({ ticket, user, onUpdated, onClose }: Props) {
  const role = ticketRole(ticket);
  // Candidates are the people of the role that works this ticket's tier.
  const [engineers, setEngineers] = useState<User[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [assignee, setAssignee] = useState(ticket.assigned_to || '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    api
      .get<User[]>('/users')
      .then(r => live && setEngineers(r.data.filter(u => u.role === role && u.active)))
      .catch(e => live && setLoadError(errorText(e)));
    return () => {
      live = false;
    };
  }, [role]);

  const unchanged = !assignee || assignee === ticket.assigned_to;

  const assign = async () => {
    const target = engineers?.find(e => e.id === assignee);
    if (!target) return;
    setBusy(true);
    setError('');
    const verb = isAssigned(ticket) ? 'reassigned' : 'assigned';
    try {
      const r = await api.post(`/tickets/${ticket.id}/assign`, { assignee_id: assignee, note: note.trim() });
      const updated = enrichTicket(r.data);
      saveLocalTicket(updated);
      onUpdated(updated, `Ticket ${ticket.number} ${verb} to ${target.name}.`);
      setNote('');
    } catch (err) {
      if (!isLocalOnly(ticket, err)) {
        setError(errorText(err));
        return;
      }
      const updated = enrichTicket({
        ...ticket,
        assigned_to: target.id,
        assigned_name: target.name,
        assigned_role: 'engineer',
        updated_at: new Date().toISOString(),
        events: [
          ...(ticket.events || []),
          {
            actor: user.name,
            action: `${verb === 'reassigned' ? 'Reassigned' : 'Assigned'} to ${target.name}`,
            notes: note.trim(),
            timestamp: new Date().toISOString(),
          },
        ],
      });
      saveLocalTicket(updated);
      onUpdated(updated, `Ticket ${ticket.number} ${verb} to ${target.name}.`);
      setNote('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className="flex flex-col gap-3 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800"
      aria-label="Assign ticket"
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label={isAssigned(ticket) ? 'Reassign to' : 'Assign to'} id="ticket-assignee">
          <Select
            id="ticket-assignee"
            value={assignee}
            disabled={!engineers || busy}
            onChange={e => setAssignee(e.target.value)}
          >
            {!ticket.assigned_to && (
              <option value="">
                {engineers
                  ? role === 'engineer'
                    ? 'Select a Network Engineer…'
                    : 'Select an IT Assistant…'
                  : 'Loading…'}
              </option>
            )}
            {engineers?.map(e => (
              <option key={e.id} value={e.id}>
                {e.name}
                {e.id === ticket.assigned_to ? ' (current)' : ''}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Note for the engineer (optional)" id="ticket-assign-note">
          <input
            id="ticket-assign-note"
            data-testid="ticket-assign-note"
            maxLength={500}
            value={note}
            onChange={e => setNote(e.target.value)}
            placeholder="e.g. Priority for the morning lecture"
          />
        </Field>
      </div>
      <ErrorBox error={loadError || error} />
      <Footer onClose={onClose}>
        <Button variant="primary" size="sm" id="assign-ticket" disabled={busy || unchanged} onClick={assign}>
          <UserCheck size={14} className="mr-1 inline" />
          {busy ? 'Saving…' : isAssigned(ticket) ? 'Reassign' : 'Assign'}
        </Button>
      </Footer>
    </section>
  );
}

// -------------------------------------------------------------------------------------------------- engineer

function WorkActions({ ticket, user, onUpdated, onClose }: Props) {
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const investigating = ticket.status === 'in_progress';
  const notesTooShort = investigating && notes.trim().length < RESOLUTION_MIN;

  const change = async (status: 'in_progress' | 'resolved') => {
    setBusy(true);
    setError('');
    const note = notes.trim() || (status === 'in_progress' ? `Investigation started by ${user.name}.` : '');
    const message =
      status === 'resolved'
        ? `Ticket ${ticket.number} marked as Resolved. ${ticket.asset_tag} restored to operational status.`
        : `Ticket ${ticket.number} moved to In Progress (assigned to ${user.name}).`;
    const finish = (updated: Ticket) => {
      saveLocalTicket(updated);
      if (status === 'resolved') restoreDevice(ticket.asset_id || ticket.asset_tag);
      onUpdated(updated, message);
      setNotes('');
    };
    try {
      const r = await api.patch(`/tickets/${ticket.id}`, { status, resolution_notes: note });
      finish(enrichTicket(r.data));
    } catch (err) {
      if (!isLocalOnly(ticket, err)) {
        setError(errorText(err));
        return;
      }
      const at = new Date().toISOString();
      finish(
        enrichTicket({
          ...ticket,
          status,
          updated_at: at,
          assigned_to: user.id,
          assigned_name: user.name,
          ...(status === 'resolved' ? { resolved_at: at, resolution_notes: note } : {}),
          events: [
            ...(ticket.events || []),
            {
              actor: user.name,
              action: status === 'resolved' ? 'Resolved' : 'Investigation started',
              notes: note,
              timestamp: at,
            },
          ],
        }),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="flex flex-col gap-3" aria-label="Work this ticket">
      <Field label={investigating ? 'Resolution Notes' : 'Investigation Notes (optional)'} id="resolution-notes-input">
        <textarea
          data-testid="resolution-notes-input"
          id="resolution-notes-input"
          rows={2}
          value={notes}
          maxLength={3000}
          onChange={e => setNotes(e.target.value)}
          placeholder={
            investigating
              ? `What was repaired and verified (at least ${RESOLUTION_MIN} characters)…`
              : 'First observations before you start…'
          }
          className="resize-none"
        />
      </Field>
      <ErrorBox error={error} />
      <Footer onClose={onClose}>
        {investigating ? (
          <Button
            variant="primary"
            size="sm"
            id="resolve-ticket"
            disabled={busy || notesTooShort}
            title={notesTooShort ? `Add resolution notes (at least ${RESOLUTION_MIN} characters)` : undefined}
            onClick={() => change('resolved')}
          >
            <CheckCircle2 size={14} className="mr-1 inline" />
            {busy ? 'Saving…' : 'Mark as Resolved'}
          </Button>
        ) : (
          <Button
            variant="primary"
            size="sm"
            id="start-investigation"
            disabled={busy}
            onClick={() => change('in_progress')}
          >
            <ArrowRight size={14} className="mr-1 inline" />
            {busy ? 'Saving…' : 'Begin Investigation'}
          </Button>
        )}
      </Footer>
    </section>
  );
}
