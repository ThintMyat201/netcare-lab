import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';
import { NEXT_STEP, TICKET_LABEL, TICKET_STEPS } from '../lib/flow';
import { TicketStatus } from '../lib/types';

/** The five ticket steps with the current one highlighted, and whose turn it is next. */
export function TicketSteps({ status }: { status: TicketStatus }) {
  const at = TICKET_STEPS.indexOf(status);
  const finished = status === 'closed';
  return (
    <div className="flex flex-col gap-2" data-testid="ticket-steps">
      <ol className="flex items-start" aria-label="Ticket progress">
        {TICKET_STEPS.map((step, i) => {
          const done = i < at || finished;
          const current = i === at && !finished;
          return (
            <Fragment key={step}>
              {i > 0 && (
                <li
                  aria-hidden
                  className={`mt-3 h-0.5 flex-1 rounded ${i <= at ? 'bg-emerald-500' : 'bg-slate-200 dark:bg-slate-700'}`}
                />
              )}
              <li
                className="flex w-16 flex-col items-center gap-1 text-center"
                aria-current={current ? 'step' : undefined}
              >
                <span
                  className={`flex h-6 w-6 items-center justify-center rounded-full border text-[11px] font-bold ${
                    done
                      ? 'border-emerald-500 bg-emerald-500 text-white'
                      : current
                        ? 'border-blue-600 bg-blue-600 text-white ring-4 ring-blue-500/20'
                        : 'border-slate-300 text-slate-400 dark:border-slate-700'
                  }`}
                >
                  {done ? <Check size={13} /> : i + 1}
                </span>
                <span
                  className={`text-[11px] font-semibold leading-tight ${
                    current ? 'text-slate-900 dark:text-slate-100' : 'text-slate-500'
                  }`}
                >
                  {TICKET_LABEL[step]}
                </span>
              </li>
            </Fragment>
          );
        })}
      </ol>
      <p className="text-center text-xs text-slate-500 dark:text-slate-400" data-testid="ticket-next-step">
        {finished ? 'Closed: nothing left to do.' : `Next step: ${NEXT_STEP[status]}.`}
      </p>
    </div>
  );
}

type Stage = { key: TicketStatus; who: string; tab: string };

/** Every ticket step with how many tickets sit there right now; each one opens that list. */
export function WorkflowPipeline({ counts, role }: { counts: Record<TicketStatus, number>; role: string }) {
  const admin = role === 'admin';
  const stages: Stage[] = [
    ...(admin ? [{ key: 'new' as TicketStatus, who: 'Admin assigns an engineer', tab: 'new' }] : []),
    { key: 'assigned', who: 'Engineer starts work', tab: admin ? 'assigned' : 'todo' },
    { key: 'in_progress', who: 'Engineer fixes it', tab: admin ? 'in_progress' : 'todo' },
    { key: 'resolved', who: 'Admin verifies the fix', tab: 'resolved' },
    { key: 'closed', who: 'Done', tab: 'closed' },
  ];
  return (
    <section
      className="mb-6 rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900"
      data-testid="workflow-pipeline"
    >
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
          {admin ? 'Ticket workflow' : 'My ticket workflow'}
        </h2>
        <span className="text-xs text-slate-500">
          Assistant reports a fault → Admin assigns → Engineer fixes → Admin verifies
        </span>
      </div>
      <ol className={`grid grid-cols-2 gap-2 ${admin ? 'sm:grid-cols-5' : 'sm:grid-cols-4'}`}>
        {stages.map((st, i) => {
          const needsAdmin = admin && (st.key === 'new' || st.key === 'resolved') && counts[st.key] > 0;
          return (
            <li key={st.key}>
              <Link
                to={`/tickets?tab=${st.tab}`}
                data-testid={`pipeline-${st.key}`}
                className={`flex h-full flex-col gap-1.5 rounded-lg border p-3 transition-colors hover:border-blue-400 dark:hover:border-blue-500 ${
                  needsAdmin
                    ? 'border-amber-300 bg-amber-50/60 dark:border-amber-700/60 dark:bg-amber-950/20'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Step {i + 1}</span>
                <span className="flex items-center justify-between gap-2">
                  <span className={`status ${st.key}`}>
                    <i />
                    {TICKET_LABEL[st.key]}
                  </span>
                  <strong className="text-2xl font-bold text-slate-900 dark:text-slate-100">
                    {counts[st.key] ?? 0}
                  </strong>
                </span>
                <span className="text-[11px] text-slate-500">{st.who}</span>
              </Link>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
