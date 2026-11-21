import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCheck, ClipboardCheck, LogIn, LogOut } from 'lucide-react';
import { api, errorText } from '../lib/api';
import { announceWorkflowChange, currentShift, NOTE_MIN, shiftWhen, startHint } from '../lib/flow';
import { Shift } from '../lib/types';
import { Button, ErrorBox, Field, Modal, Status } from './shared';

/** "7/10 PCs" with a bar, and how many had a fault. */
export function ShiftProgress({ shift }: { shift: Pick<Shift, 'inspected' | 'workstations' | 'faults'> }) {
  const pct = shift.workstations ? Math.round((shift.inspected / shift.workstations) * 100) : 0;
  return (
    <div className="min-w-[8.5rem]" data-testid="shift-progress">
      <div className="mb-1 flex items-center justify-between gap-2 text-xs">
        <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
          {shift.inspected}/{shift.workstations} PCs
        </span>
        {shift.faults > 0 && (
          <span className="font-semibold text-rose-600 dark:text-rose-400">
            {shift.faults} fault{shift.faults > 1 ? 's' : ''}
          </span>
        )}
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
        <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** Start a shift. The server checks that it is the assistant's own shift and that its time has come. */
export async function startShift(shift: Shift) {
  const r = await api.post<Shift>(`/shifts/${shift.id}/start`);
  announceWorkflowChange();
  return r.data;
}

type EndProps = { shift: Shift | null; onClose: () => void; onEnded: (s: Shift) => void };

/** End a shift with its handover: the summary is written by the system, the note by the assistant. */
export function EndShiftModal({ shift, onClose, onEnded }: EndProps) {
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const remaining = shift ? Math.max(0, shift.workstations - shift.inspected) : 0;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!shift) return;
    if (remaining > 0 && notes.trim().length < NOTE_MIN) {
      setError(`${remaining} PC(s) were not inspected. Say why (at least ${NOTE_MIN} characters).`);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const r = await api.post<Shift>(`/shifts/${shift.id}/end`, { handover_notes: notes.trim() });
      announceWorkflowChange();
      setNotes('');
      onEnded(r.data);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={!!shift} onClose={() => onClose()} title="End Shift & Hand Over" id="end-shift-dialog">
      {shift && (
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-800/40">
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{shift.lab_name}</p>
            <p className="font-mono text-xs text-slate-500">{shiftWhen(shift)}</p>
            <p className="mt-2 text-sm text-slate-700 dark:text-slate-300" data-testid="handover-summary">
              <strong>
                {shift.inspected}/{shift.workstations}
              </strong>{' '}
              PCs inspected · <strong>{shift.faults}</strong> with a fault reported
            </p>
          </div>
          <Field
            id="handover-notes"
            label={
              remaining > 0 ? `${remaining} PC(s) not inspected: why? (required)` : 'Note for the next shift (optional)'
            }
          >
            <textarea
              id="handover-notes"
              data-testid="handover-notes"
              rows={3}
              maxLength={2000}
              value={notes}
              onChange={e => setNotes(e.target.value)}
              placeholder={
                remaining > 0
                  ? 'e.g. The lab was booked for an exam from 11:00.'
                  : 'Anything the next shift should know'
              }
            />
          </Field>
          <ErrorBox error={error} />
          <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 pt-3 dark:border-slate-800">
            <Button type="button" variant="outline" id="cancel-end-shift" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" id="confirm-end-shift" disabled={busy}>
              <CheckCheck size={15} />
              {busy ? 'Ending…' : 'End Shift'}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

type CardProps = {
  shifts: Shift[] | null;
  onChanged: () => void;
  /** On the checklist page itself there is no need for an "Open Checklist" button. */
  onChecklistPage?: boolean;
};

/** An assistant's shift right now: what it is, and the one button that moves it forward. */
export function MyShiftCard({ shifts, onChanged, onChecklistPage = false }: CardProps) {
  const navigate = useNavigate();
  const shift = currentShift(shifts);
  const [ending, setEnding] = useState<Shift | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  if (!shifts) return null;

  const start = async () => {
    if (!shift) return;
    setBusy(true);
    setError('');
    try {
      await startShift(shift);
      setNotice(`You are on duty in ${shift.lab_name}. Inspect each PC in the Equipment Checklist.`);
      onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className="mb-5 rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900"
      data-testid="my-shift-card"
    >
      {!shift ? (
        <p className="text-sm text-slate-600 dark:text-slate-300">
          You have no upcoming shifts. When an administrator assigns you one, it appears here.
        </p>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              {shift.state === 'on_duty' ? 'You are on duty' : 'Your next shift'}
            </p>
            <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100" data-testid="my-shift-lab">
              {shift.lab_name}
            </h2>
            <p className="font-mono text-xs text-slate-500">{shiftWhen(shift)}</p>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <Status value={shift.state} id="my-shift-state" />
              {shift.state === 'scheduled' && <span className="text-xs text-slate-500">{startHint(shift)}</span>}
              {shift.overdue && (
                <span className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                  Past the end time: please end your shift
                </span>
              )}
            </div>
          </div>
          {shift.state === 'on_duty' && <ShiftProgress shift={shift} />}
          <div className="flex flex-wrap gap-2">
            {shift.state === 'scheduled' && (
              <Button
                variant="primary"
                id="start-shift"
                disabled={busy || !shift.can_start}
                title={shift.can_start ? undefined : startHint(shift)}
                onClick={start}
              >
                <LogIn size={15} />
                {busy ? 'Starting…' : 'Start Shift'}
              </Button>
            )}
            {shift.state === 'on_duty' && !onChecklistPage && (
              <Button variant="primary" id="open-checklist" onClick={() => navigate('/checklists')}>
                <ClipboardCheck size={15} />
                Open Checklist
              </Button>
            )}
            {shift.state === 'on_duty' && (
              <Button variant="secondary" id="end-shift" onClick={() => setEnding(shift)}>
                <LogOut size={15} />
                End Shift
              </Button>
            )}
          </div>
        </div>
      )}
      {notice && (
        <div className="success-box mt-3 mb-0" data-testid="my-shift-notice">
          <CheckCheck size={16} />
          <span>{notice}</span>
          <button type="button" className="text-button" onClick={() => setNotice('')}>
            Dismiss
          </button>
        </div>
      )}
      {error && (
        <div className="mt-3">
          <ErrorBox error={error} />
        </div>
      )}
      <EndShiftModal
        shift={ending}
        onClose={() => setEnding(null)}
        onEnded={s => {
          setEnding(null);
          setNotice(`Shift completed and handed over. ${s.handover_summary || ''}`.trim());
          onChanged();
        }}
      />
    </section>
  );
}
