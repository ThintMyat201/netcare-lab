/**
 * Duty state: the single rule that binds Shift Schedule and Equipment Checklists.
 * The server computes it (backend/core.py → duty_state) and returns it on every shift; this module reads it,
 * and mirrors the same rule only when talking to an older backend that does not send it yet.
 */
import { Shift } from './types';
import { dayKeyOf, todayKey } from './audit';

export type DutyState =
  | 'upcoming' // a later day, not yet acknowledged
  | 'awaiting_ack' // today, not yet acknowledged
  | 'missed' // ended without acknowledgement
  | 'accepted' // acknowledged for a later day
  | 'on_duty' // acknowledged and today → may inspect
  | 'handover_due' // acknowledged on an earlier day, never handed over → may only hand over
  | 'completed'
  | 'cancelled';

export const DUTY_LABEL: Record<DutyState, string> = {
  upcoming: 'Upcoming',
  awaiting_ack: 'Awaiting Acknowledgement',
  missed: 'Missed',
  accepted: 'Acknowledged',
  on_duty: 'On Duty',
  handover_due: 'Handover Due',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

/** Status-pill class (.status.<state>); every duty state has a style in App.css and a label in shared.tsx. */
export const DUTY_TONE: Record<DutyState, string> = {
  upcoming: 'upcoming',
  awaiting_ack: 'awaiting_ack',
  missed: 'missed',
  accepted: 'accepted',
  on_duty: 'on_duty',
  handover_due: 'handover_due',
  completed: 'completed',
  cancelled: 'cancelled',
};

export function dutyState(s: Shift, now = new Date()): DutyState {
  const server = (s as Shift & { duty_state?: DutyState }).duty_state;
  if (server) return server;
  if (s.cancelled) return 'cancelled';
  if (s.completed_at) return 'completed';
  const today = todayKey();
  const isToday = dayKeyOf(s.start) === today || dayKeyOf(s.end) === today;
  if (s.acknowledged_at) return isToday ? 'on_duty' : dayKeyOf(s.end) < today ? 'handover_due' : 'accepted';
  if (new Date(s.end) <= now) return 'missed';
  return isToday ? 'awaiting_ack' : 'upcoming';
}

/** What a shift's own assistant may do right now. */
export const canAcknowledge = (state: DutyState) => state === 'upcoming' || state === 'awaiting_ack';
export const canInspect = (state: DutyState) => state === 'on_duty';
export const canHandOver = (state: DutyState) => state === 'on_duty' || state === 'handover_due';

/**
 * An assistant's duty picture for today, per lab:
 * - shiftByLab: the shift whose results that lab shows (on duty first, else the latest of today's shifts)
 * - onDutyByLab: labs they may inspect right now
 */
export function myDutyToday(shifts: Shift[] | null | undefined, userId: string) {
  const today = todayKey();
  const mine = (shifts || [])
    .filter(s => s.assistant_id === userId && !s.cancelled)
    .filter(s => dayKeyOf(s.start) === today || dayKeyOf(s.end) === today || dutyState(s) === 'handover_due')
    .sort((a, b) => (a.start < b.start ? -1 : 1));
  const shiftByLab: Record<string, Shift> = {};
  const onDutyByLab: Record<string, Shift> = {};
  for (const s of mine) {
    const state = dutyState(s);
    if (canInspect(state) && !onDutyByLab[s.lab_id]) onDutyByLab[s.lab_id] = s;
    const held = shiftByLab[s.lab_id];
    if (!held || (!canInspect(dutyState(held)) && (canInspect(state) || dutyState(held) === 'completed')))
      shiftByLab[s.lab_id] = s;
  }
  for (const [lab, s] of Object.entries(onDutyByLab)) shiftByLab[lab] = s;
  return { shifts: mine, shiftByLab, onDutyByLab, labIds: Object.keys(shiftByLab) };
}
