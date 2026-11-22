import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, CalendarDays, ClipboardCheck, Monitor, RefreshCw, Send } from 'lucide-react';
import { ErrorBox, Loading, Status, useData } from '../components/shared';
import { ShiftProgress } from '../components/ShiftActions';
import { dayKeyOf, todayKey } from '../lib/audit';
import { currentShift, NEXT_STEP, shiftWhen, SHIFT_LABEL } from '../lib/flow';
import { Checklist, Shift, Ticket } from '../lib/types';

type Card = { title: string; value: number | string; foot: string; to: string; icon: typeof Monitor; alert?: boolean };

/** IT Assistants: their shift, today's inspections and the faults they reported. */
export default function AssistantDashboard() {
  const shifts = useData<Shift[]>('/shifts');
  const tickets = useData<Ticket[]>('/tickets');
  const checks = useData<Checklist[]>('/checklists');

  const refresh = () => {
    shifts.load();
    tickets.load();
    checks.load();
  };

  useEffect(() => {
    window.addEventListener('atlas-workflow-updated', refresh);
    const timer = window.setInterval(refresh, 30000);
    return () => {
      window.removeEventListener('atlas-workflow-updated', refresh);
      window.clearInterval(timer);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!shifts.data || !tickets.data || !checks.data) {
    return (
      <>
        <h1 className="mb-4 text-2xl font-bold" data-testid="page-title">
          Dashboard
        </h1>
        <ErrorBox error={shifts.error || tickets.error || checks.error} retry={refresh} />
        <Loading />
      </>
    );
  }

  const shift = currentShift(shifts.data);
  const onDuty = shift?.state === 'on_duty' ? shift : undefined;
  const today = todayKey();
  const checkedToday = checks.data.filter(c => dayKeyOf(c.created_at) === today);
  const faultsToday = checkedToday.filter(c => c.result === 'failed').length;
  const openReports = tickets.data.filter(t => t.status !== 'closed');
  const upcoming = [...shifts.data]
    .filter(s => s.state === 'on_duty' || s.state === 'scheduled')
    .sort((a, b) => (a.start < b.start ? -1 : 1))
    .slice(0, 5);
  const latestReports = [...tickets.data].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, 5);

  const cards: Card[] = [
    {
      title: 'My shift',
      value: shift ? SHIFT_LABEL[shift.state] : 'None',
      foot: shift ? `${shift.lab_name} · ${shiftWhen(shift)}` : 'No upcoming shifts',
      to: '/shifts',
      icon: CalendarDays,
      alert: !!shift && (shift.can_start || shift.overdue),
    },
    {
      title: 'PCs inspected',
      value: onDuty ? `${onDuty.inspected}/${onDuty.workstations}` : '—',
      foot: onDuty
        ? onDuty.inspected < onDuty.workstations
          ? `${onDuty.workstations - onDuty.inspected} left in ${onDuty.lab_name}`
          : 'All PCs checked'
        : 'Not on duty',
      to: '/checklists',
      icon: Monitor,
    },
    {
      title: 'Inspections today',
      value: checkedToday.length,
      foot: faultsToday ? `${faultsToday} with a fault` : 'No faults found',
      to: '/activity',
      icon: ClipboardCheck,
    },
    {
      title: 'My open reports',
      value: openReports.length,
      foot: openReports.length ? 'Being handled by the admin and engineers' : 'All your reports are closed',
      to: '/checklists',
      icon: Send,
    },
  ];

  return (
    <div className="dashboard-page w-full max-w-full overflow-x-hidden">
      <header className="mb-6 flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100" data-testid="page-title">
          Dashboard
        </h1>
        <button
          type="button"
          id="refresh-overview"
          onClick={refresh}
          className="btn secondary inline-flex items-center gap-1.5 px-3 py-2 text-sm"
        >
          <RefreshCw size={14} className={shifts.busy ? 'animate-spin' : ''} />
          Refresh
        </button>
      </header>

      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((card, i) => (
          <Link
            key={card.title}
            to={card.to}
            data-testid={`metric-${i}`}
            className={`rounded-xl border bg-white p-4 shadow-sm transition-colors hover:border-blue-400 dark:bg-slate-900 dark:hover:border-blue-500 ${
              card.alert ? 'border-amber-300 dark:border-amber-700/70' : 'border-slate-200 dark:border-slate-800'
            }`}
          >
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-700 dark:text-slate-300">{card.title}</span>
              <card.icon size={18} className={card.alert ? 'text-amber-500' : 'text-slate-400'} />
            </div>
            <div className="text-3xl font-bold text-slate-900 dark:text-slate-100">{card.value}</div>
            <p
              className={`mt-1 truncate text-xs ${card.alert ? 'text-amber-600 dark:text-amber-400' : 'text-slate-500'}`}
            >
              {card.foot}
            </p>
          </Link>
        ))}
      </div>

      <div className="mb-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section
          className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:col-span-7"
          data-testid="dashboard-my-shifts"
        >
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-slate-100">
              <CalendarDays size={17} className="text-blue-500" /> My shifts
            </h2>
            <Link
              to="/shifts"
              className="flex items-center gap-1 text-xs font-semibold text-blue-600 dark:text-blue-400"
            >
              My Shifts <ArrowRight size={13} />
            </Link>
          </div>
          {upcoming.length ? (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {upcoming.map(s => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{s.lab_name}</p>
                    <p className="font-mono text-xs text-slate-500">{shiftWhen(s)}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    {s.state === 'on_duty' && <ShiftProgress shift={s} />}
                    <Status value={s.state} />
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-6 text-center text-xs text-slate-400">No upcoming shifts.</p>
          )}
        </section>

        <section
          className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:col-span-5"
          data-testid="dashboard-my-reports"
        >
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-slate-100">
              <AlertTriangle size={17} className="text-amber-500" /> My fault reports
            </h2>
            <Link
              to="/checklists"
              className="flex items-center gap-1 text-xs font-semibold text-blue-600 dark:text-blue-400"
            >
              Equipment Checklist <ArrowRight size={13} />
            </Link>
          </div>
          {latestReports.length ? (
            <ul className="flex flex-col gap-2">
              {latestReports.map(t => (
                <li key={t.id} className="flex items-start justify-between gap-3 p-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {t.number} · {t.asset_tag}
                    </p>
                    <p className="truncate text-xs text-slate-500">{t.title}</p>
                    <p className="text-[11px] text-slate-400">{NEXT_STEP[t.status]}</p>
                  </div>
                  <Status value={t.status} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-6 text-center text-xs text-slate-400">You have not reported any faults.</p>
          )}
        </section>
      </div>
    </div>
  );
}
