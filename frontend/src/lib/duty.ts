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
  if (s.acknowledged_at || s.status === 'acknowledged') {
    return isToday ? 'on_duty' : dayKeyOf(s.end) < today ? 'handover_due' : 'accepted';
  }
  if (new Date(s.end) <= now) return 'missed';
  return isToday ? 'awaiting_ack' : 'upcoming';
}

/** A shift is acknowledged if acknowledged_at is recorded, or status is acknowledged, or duty is on_duty/accepted. */
export const isAcknowledged = (s: Shift): boolean =>
  Boolean(
    s.acknowledged_at ||
      s.status === 'acknowledged' ||
      (s as any).duty_state === 'on_duty' ||
      (s as any).duty_state === 'accepted' ||
      dutyState(s) === 'on_duty' ||
      dutyState(s) === 'accepted',
  );

/** What a shift's own assistant may do right now. */
export const canAcknowledge = (state: DutyState | string) => state === 'upcoming' || state === 'awaiting_ack';
export const canInspect = (state: DutyState | string) =>
  state === 'on_duty' || state === 'accepted' || state === 'acknowledged' || state === 'handover_due';
export const canHandOver = (state: DutyState | string) =>
  state === 'on_duty' || state === 'handover_due' || state === 'accepted';

export function normalizeLabId(labIdOrName?: string): string {
  if (!labIdOrName) return '';
  const s = String(labIdOrName).trim();
  if (s === 'lab-1' || s === 'lab-2' || s === 'lab-3' || s === 'lab-4') return s;
  if (/computing lab a/i.test(s) || /b-04-03/i.test(s) || /cl-a/i.test(s)) return 'lab-1';
  if (/computing lab b/i.test(s) || /b-04-04/i.test(s) || /cl-b/i.test(s)) return 'lab-2';
  if (/computing lab c/i.test(s) || /b-04-05/i.test(s) || /cl-c/i.test(s)) return 'lab-4';
  if (/cisco/i.test(s) || /innovation/i.test(s) || /tech lab 5-02/i.test(s) || /il/i.test(s)) return 'lab-3';
  return s;
}

/**
 * An assistant's duty picture for today, per lab:
 * - shiftByLab: the shift whose results that lab shows (on duty first, else the latest of today's shifts)
 * - onDutyByLab: labs they may inspect right now
 */
export function myDutyToday(shifts: Shift[] | null | undefined, userId: string, userName?: string) {
  const today = todayKey();
  const isMine = (s: Shift) => {
    if (!userId && !userName) return true;
    if (s.assistant_id && userId && s.assistant_id === userId) return true;
    if (userName && s.assistant_name && s.assistant_name.toLowerCase() === userName.toLowerCase()) return true;
    if (userId && s.assistant_name && s.assistant_name.toLowerCase() === userId.toLowerCase()) return true;
    return false;
  };

  const mine = (shifts || [])
    .filter(s => isMine(s) && !s.cancelled)
    .filter(
      s =>
        dayKeyOf(s.start) === today ||
        dayKeyOf(s.end) === today ||
        isAcknowledged(s) ||
        dutyState(s) === 'handover_due',
    )
    .sort((a, b) => (a.start < b.start ? -1 : 1));

  const shiftByLab: Record<string, Shift> = {};
  const onDutyByLab: Record<string, Shift> = {};

  for (const s of mine) {
    const state = dutyState(s);
    const labKey = normalizeLabId(s.lab_id || s.lab_name);
    if ((canInspect(state) || isAcknowledged(s)) && !s.completed_at) {
      if (!onDutyByLab[labKey]) onDutyByLab[labKey] = s;
    }
    const held = shiftByLab[labKey];
    if (
      !held ||
      (!canInspect(dutyState(held)) &&
        (canInspect(state) || isAcknowledged(s) || dutyState(held) === 'completed'))
    ) {
      shiftByLab[labKey] = s;
    }
  }

  for (const [lab, s] of Object.entries(onDutyByLab)) {
    shiftByLab[lab] = s;
  }

  return { shifts: mine, shiftByLab, onDutyByLab, labIds: Object.keys(shiftByLab) };
}
