/**
 * The workflow's vocabulary, shared by every screen. The rules themselves live in the backend
 * (backend/core.py, roster.py, tickets.py); this file holds the words, steps and small helpers the screens use.
 *
 *   Admin assigns a shift → Assistant starts it and inspects the lab's PCs → a failed check reports a fault (New)
 *   → Admin assigns an engineer (Assigned) → Engineer starts work (In Progress) → fixes it (Resolved)
 *   → Admin verifies the fix (Closed), or reopens it (back to Assigned).
 */
import { CAMPUS_TIMEZONE } from './api';
import { addDays, dayKeyOf, todayKey } from './audit';
import { Priority, Shift, ShiftState, Ticket, TicketStatus } from './types';

// ---- Shifts -------------------------------------------------------------------------------------------------

export const SHIFT_LABEL: Record<ShiftState, string> = {
  scheduled: 'Scheduled',
  on_duty: 'On Duty',
  completed: 'Completed',
  missed: 'Missed',
  cancelled: 'Cancelled',
};

/** The shift an assistant should care about now: on duty, else one they can start, else the next one. */
export function currentShift(shifts: Shift[] | null | undefined): Shift | undefined {
  const sorted = [...(shifts || [])].sort((a, b) => (a.start < b.start ? -1 : 1));
  return (
    sorted.find(s => s.state === 'on_duty') ||
    sorted.find(s => s.can_start) ||
    sorted.find(s => s.state === 'scheduled')
  );
}

const clockFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: CAMPUS_TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
const dayFormat = new Intl.DateTimeFormat('en-MY', {
  timeZone: CAMPUS_TIMEZONE,
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});

export const clock = (iso: string) => clockFormat.format(new Date(iso));

/** "Today", "Tomorrow", "Yesterday", or "Mon 24 Nov" (campus time). */
export function dayLabel(iso: string) {
  const key = dayKeyOf(iso);
  const today = todayKey();
  if (key === today) return 'Today';
  if (key === addDays(today, 1)) return 'Tomorrow';
  if (key === addDays(today, -1)) return 'Yesterday';
  return dayFormat.format(new Date(iso));
}

export const shiftTime = (s: Pick<Shift, 'start' | 'end'>) => `${clock(s.start)} – ${clock(s.end)}`;
export const shiftWhen = (s: Pick<Shift, 'start' | 'end'>) => `${dayLabel(s.start)}, ${shiftTime(s)}`;

/** "Starts in 25 min" / "You can start from 13:30" style hint for a scheduled shift. */
export function startHint(s: Shift, now = Date.now()) {
  if (s.state !== 'scheduled') return '';
  if (s.can_start) return 'Ready to start';
  const opens = new Date(s.start).getTime() - 30 * 60000;
  const minutes = (opens - now) / 60000;
  return minutes < 24 * 60 ? `You can start it from ${clock(new Date(opens).toISOString())}` : 'Upcoming';
}

// ---- Equipment checklist ------------------------------------------------------------------------------------

/** The five checks of every PC inspection (backend/tickets.py → CHECKS). */
export const CHECKS: { key: string; label: string; hint: string }[] = [
  { key: 'power', label: 'Power & boot', hint: 'Turns on and reaches the login screen' },
  { key: 'display', label: 'Monitor & display', hint: 'Clear picture, no flicker or dead pixels' },
  { key: 'peripherals', label: 'Keyboard & mouse', hint: 'Every key, button and the scroll wheel respond' },
  { key: 'network', label: 'Network connection', hint: 'Gets an IP address and opens a campus web page' },
  { key: 'software', label: 'Required software', hint: 'The lab applications open and run' },
];
/** A fault that fits none of the five checks (backend CHECK_LABELS → other). */
export const OTHER_CHECK = { key: 'other', label: 'Other problem', hint: 'Something not listed above' };
export const CHECK_LABEL: Record<string, string> = Object.fromEntries(
  [...CHECKS, OTHER_CHECK].map(c => [c.key, c.label]),
);
export const CATEGORY_LABEL: Record<string, string> = CHECK_LABEL;
export const allPass = () =>
  Object.fromEntries([...CHECKS, OTHER_CHECK].map(c => [c.key, 'pass'])) as Record<string, 'pass' | 'fail'>;

/** Minimum characters for a fault description, a fix note, a reason (backend NOTE_MIN / HANDOVER_MIN). */
export const NOTE_MIN = 10;

// ---- Tickets ------------------------------------------------------------------------------------------------

export const TICKET_STEPS: TicketStatus[] = ['new', 'assigned', 'in_progress', 'resolved', 'closed'];

export const TICKET_LABEL: Record<TicketStatus, string> = {
  new: 'New',
  assigned: 'Assigned',
  in_progress: 'In Progress',
  resolved: 'Resolved',
  closed: 'Closed',
};

/** Whose turn it is at each step. */
export const NEXT_STEP: Record<TicketStatus, string> = {
  new: 'Admin assigns an engineer',
  assigned: 'Engineer starts work',
  in_progress: 'Engineer is fixing it',
  resolved: 'Admin verifies the fix',
  closed: 'Done',
};

export const PRIORITY_LABEL: Record<Priority, string> = { high: 'High', medium: 'Medium', low: 'Low' };
/** Service level: how long a fault of each priority may take from report to fix (backend SLA_HOURS). */
export const SLA_HOURS: Record<Priority, number> = { high: 4, medium: 24, low: 72 };

export const isOpen = (t: Pick<Ticket, 'status'>) => t.status !== 'closed';
export const notFixedYet = (t: Pick<Ticket, 'status'>) => ['new', 'assigned', 'in_progress'].includes(t.status);

/** "45m", "3h 20m", "2d 4h". */
export function duration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

export type DueTone = 'ok' | 'soon' | 'late' | 'done';

/** Due-time badge: "Due in 3h" / "Overdue 20m" until fixed, then "Fixed in 2h 5m" (marked late if past due). */
export function dueInfo(t: Ticket, now = Date.now()): { text: string; tone: DueTone } | null {
  if (!t.due_at) return null;
  const due = new Date(t.due_at).getTime();
  if (!notFixedYet(t)) {
    if (!t.resolved_at) return { text: 'Closed without repair', tone: 'done' };
    const fixedAt = new Date(t.resolved_at).getTime();
    const took = (fixedAt - new Date(t.created_at).getTime()) / 60000;
    return {
      text: `Fixed in ${duration(took)}${fixedAt > due ? ' (late)' : ''}`,
      tone: fixedAt > due ? 'soon' : 'done',
    };
  }
  const left = (due - now) / 60000;
  if (left < 0) return { text: `Overdue ${duration(-left)}`, tone: 'late' };
  return { text: `Due in ${duration(left)}`, tone: left < 60 ? 'soon' : 'ok' };
}

export const DUE_TONE_CLASS: Record<DueTone, string> = {
  ok: 'text-slate-600 dark:text-slate-300',
  soon: 'text-amber-600 dark:text-amber-400',
  late: 'text-rose-600 dark:text-rose-400 font-semibold',
  done: 'text-emerald-600 dark:text-emerald-400',
};

/** Broadcast that shift / inspection / ticket data changed, so the bell, dashboard and lists refresh. */
export const announceWorkflowChange = () => window.dispatchEvent(new Event('atlas-workflow-updated'));
