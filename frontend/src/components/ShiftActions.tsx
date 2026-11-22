import { useState, type FormEvent } from 'react';
import { CheckCheck } from 'lucide-react';
import { api, errorText } from '../lib/api';
import { announceWorkflowChange, shiftWhen } from '../lib/flow';
import { Shift } from '../lib/types';
import { Button, ErrorBox, Field, Modal } from './shared';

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
    // The server decides whether a note is required: PCs whose fault is already reported need no explanation.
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
            label={remaining > 0 ? `${remaining} PC(s) not inspected: why?` : 'Note for the next shift (optional)'}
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
