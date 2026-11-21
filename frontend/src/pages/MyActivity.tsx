import { Fragment, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CalendarDays, ChevronLeft, ChevronRight, ClipboardCheck, RefreshCw } from 'lucide-react';
import { useAuth } from '../context';
import { Button, Empty, ErrorBox, Loading, PageTitle, useData } from '../components/shared';
import { MyShiftCard } from '../components/ShiftActions';
import { addDays, auditPath, dayHeading, formatClock, splitReferences, todayKey } from '../lib/audit';
import { AuditEntry, Shift } from '../lib/types';

/** The work an IT Assistant contributes: inspecting, reporting faults and running shifts.
 *  (Engineers fix the faults; sign-ins, refusals and profile edits are left out.) */
type Kind = 'inspection' | 'fault' | 'shift';
const KIND_OF: [RegExp, Kind][] = [
  [/^(pc inspected|checklist submitted)$/i, 'inspection'],
  [/^(fault reported|incident reported)$/i, 'fault'],
  [/^shift (started|completed|acknowledged)$/i, 'shift'],
];
const kindOf = (action = ''): Kind | null => KIND_OF.find(([re]) => re.test(action))?.[1] ?? null;

const KIND_STYLE: Record<Kind, { icon: typeof ClipboardCheck; tone: string }> = {
  inspection: { icon: ClipboardCheck, tone: 'text-teal-600 dark:text-teal-300 bg-teal-500/10' },
  fault: { icon: AlertTriangle, tone: 'text-amber-600 dark:text-amber-300 bg-amber-500/10' },
  shift: { icon: CalendarDays, tone: 'text-violet-600 dark:text-violet-300 bg-violet-500/10' },
};

// backend/tickets.py: a 'PC inspected' detail is "<tag> · all checks passed" or "<tag> · fault: <checks> · INC-n"
const checklistOutcome = (detail = '') => {
  const failed = /·\s*fault:/i.test(detail) || /·\s*failed\s*·/i.test(detail);
  return { failed, tickets: failed ? 1 : 0 };
};

/** Readable wording for the backend's action names. */
const label = (a: AuditEntry) => {
  if (kindOf(a.action) === 'inspection')
    return checklistOutcome(a.detail).failed ? 'Inspected a PC · fault reported' : 'Inspected a PC · all OK';
  if (kindOf(a.action) === 'fault') return 'Reported a fault';
  if (/^shift started$/i.test(a.action)) return 'Started a shift';
  if (/^shift completed$/i.test(a.action)) return 'Ended a shift with a handover';
  return a.action;
};

export function MyActivity() {
  const { user } = useAuth();
  const today = todayKey();
  const [day, setDay] = useState(today);
  const { data, error, busy, load } = useData<AuditEntry[]>(
    auditPath({ from: day, to: day }).replace('/audit', '/audit/mine'),
  );
  const shifts = useData<Shift[]>('/shifts');

  useEffect(() => {
    const refresh = () => {
      load();
      shifts.load();
    };
    window.addEventListener('atlas-workflow-updated', refresh);
    return () => window.removeEventListener('atlas-workflow-updated', refresh);
  }, [day]); // eslint-disable-line react-hooks/exhaustive-deps

  const entries = useMemo(() => (data || []).filter(a => kindOf(a.action)), [data]);

  const totals = useMemo(() => {
    let inspections = 0;
    let failed = 0;
    let faults = 0;
    let handovers = 0;
    for (const a of entries) {
      const kind = kindOf(a.action);
      if (kind === 'inspection') {
        const o = checklistOutcome(a.detail);
        inspections++;
        if (o.failed) failed++;
        faults += o.tickets;
      } else if (kind === 'fault') faults++;
      else if (/^shift completed$/i.test(a.action)) handovers++;
    }
    return { inspections, failed, faults, handovers };
  }, [entries]);

  const stats = [
    {
      key: 'inspections',
      label: 'Inspections',
      value: totals.inspections,
      sub: totals.failed ? `${totals.failed} with faults` : 'all passed',
    },
    { key: 'faults', label: 'Faults reported', value: totals.faults, sub: 'sent to the administrator' },
    { key: 'handovers', label: 'Shifts completed', value: totals.handovers, sub: 'with a handover' },
  ];

  return (
    <>
      <PageTitle title="Daily Activity Log">
        <div className="flex items-center gap-1.5" role="group" aria-label="Choose day">
          <Button id="activity-prev-day" aria-label="Previous day" onClick={() => setDay(d => addDays(d, -1))}>
            <ChevronLeft size={15} />
          </Button>
          <span className="min-w-[11rem] text-center text-sm font-semibold" data-testid="activity-day">
            {dayHeading(day, today)}
          </span>
          <Button
            id="activity-next-day"
            aria-label="Next day"
            disabled={day >= today}
            onClick={() => setDay(d => (d >= today ? d : addDays(d, 1)))}
          >
            <ChevronRight size={15} />
          </Button>
          <Button id="activity-refresh" aria-label="Refresh" onClick={load} disabled={busy}>
            <RefreshCw size={15} className={busy ? 'spin' : ''} />
          </Button>
        </div>
      </PageTitle>

      <MyShiftCard shifts={shifts.data} onChanged={shifts.load} />

      <ErrorBox error={error} retry={load} />

      <div className="grid grid-cols-3 gap-3 mb-5" data-testid="activity-totals">
        {stats.map(s => (
          <div
            key={s.key}
            data-testid={`activity-total-${s.key}`}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3"
          >
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{s.label}</p>
            <p className="text-2xl font-bold text-slate-900 dark:text-slate-100 leading-tight">{s.value}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">{s.sub}</p>
          </div>
        ))}
      </div>

      {busy && !data ? (
        <Loading />
      ) : entries.length ? (
        <ol
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800/60"
          data-testid="activity-timeline"
        >
          {entries.map(a => {
            const kind = kindOf(a.action)!;
            const { icon: Icon, tone } = KIND_STYLE[kind];
            const failed = kind === 'inspection' && checklistOutcome(a.detail).failed;
            return (
              <li key={a.id} className="flex items-start gap-3 px-4 py-3" data-testid={`activity-${a.id}`}>
                <span className="font-mono text-xs text-slate-500 w-16 flex-shrink-0 pt-1.5">
                  {formatClock(a.timestamp).slice(0, 5)}
                </span>
                <span
                  className={`flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg ${
                    failed ? KIND_STYLE.fault.tone : tone
                  }`}
                >
                  {failed ? <AlertTriangle size={14} /> : <Icon size={14} />}
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{label(a)}</p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 break-words">
                    {splitReferences(a.detail).map((part, i) =>
                      part.ref ? (
                        <span key={i} className="font-mono">
                          {part.text}
                        </span>
                      ) : (
                        <Fragment key={i}>{part.text}</Fragment>
                      ),
                    )}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      ) : (
        <Empty
          id="activity-empty"
          text={
            day === today ? (
              <>
                Nothing logged yet today.{' '}
                <Link to="/shifts" className="text-sky-500 hover:underline">
                  Go to My Shifts
                </Link>
              </>
            ) : (
              'No activity on this day.'
            )
          }
        />
      )}

      <p className="sr-only">Activity for {user.name}</p>
    </>
  );
}
