import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileText,
  Inbox,
  Radio,
  Timer,
  Wrench,
} from 'lucide-react';
import { Button, ErrorBox, Loading, Select, SectionHead, Status, useData } from '../components/shared';
import { APTable, TrafficChart } from '../components/Telemetry';
import { ShiftProgress } from '../components/ShiftActions';
import { useAuth } from '../context';
import { time } from '../lib/api';
import { downloadCSV } from '../lib/csv';
import { dueInfo, DUE_TONE_CLASS, NEXT_STEP, shiftTime, SHIFT_LABEL, TICKET_LABEL } from '../lib/flow';
import { getSharedFleetAps } from '../lib/workflow';
import { MonitoringSnapshot, Overview } from '../lib/types';

const LABS = [
  { id: 'lab-1', name: 'Computing Lab A' },
  { id: 'lab-2', name: 'Computing Lab B' },
  { id: 'lab-4', name: 'Computing Lab C' },
  { id: 'lab-3', name: 'Innovation Lab' },
];

type Card = { title: string; value: number | string; foot: string; to: string; icon: typeof Inbox; alert?: boolean };

/** Administrators and Network Engineers. (IT Assistants land on their own activity page.) */
export default function Dashboard() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const isAdmin = user.role === 'admin';
  const monitor = useData<MonitoringSnapshot>('/monitoring');
  const overview = useData<Overview>('/overview');
  const [lab, setLab] = useState('all');
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const onUpdate = () => {
      setVersion(v => v + 1);
      overview.load();
    };
    window.addEventListener('atlas-workflow-updated', onUpdate);
    window.addEventListener('atlas-sim-state', onUpdate);
    const timer = window.setInterval(() => overview.load(), 30000);
    return () => {
      window.removeEventListener('atlas-workflow-updated', onUpdate);
      window.removeEventListener('atlas-sim-state', onUpdate);
      window.clearInterval(timer);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = () => {
    monitor.load();
    overview.load();
  };

  const fleet = useMemo(() => getSharedFleetAps(), [version]); // eslint-disable-line react-hooks/exhaustive-deps
  const apStats = useMemo(
    () => ({
      total: fleet.length,
      online: fleet.filter(a => a.status === 'online').length,
      issues: fleet.filter(a => a.status !== 'online').length,
    }),
    [fleet],
  );

  const o = overview.data;
  const m = monitor.data;
  if (!o) {
    return (
      <>
        <h1 className="mb-4 text-2xl font-bold" data-testid="page-title">
          Dashboard
        </h1>
        <ErrorBox error={overview.error} retry={refresh} />
        {overview.busy && <Loading />}
      </>
    );
  }

  const c = o.tickets;
  const cards: Card[] = isAdmin
    ? [
        {
          title: 'New fault reports',
          value: c.new,
          foot: c.new ? 'Waiting for you to assign an engineer' : 'Nothing waiting to be assigned',
          to: '/tickets?tab=new',
          icon: Inbox,
          alert: c.new > 0,
        },
        {
          title: 'Fixes to verify',
          value: c.resolved,
          foot: c.resolved ? 'Engineers marked these fixed: close or reopen' : 'No fixes waiting for you',
          to: '/tickets?tab=resolved',
          icon: CheckCircle2,
          alert: c.resolved > 0,
        },
        {
          title: 'Being fixed',
          value: c.assigned + c.in_progress,
          foot: c.overdue
            ? `${c.overdue} past their due time`
            : `${c.in_progress} in progress, ${c.assigned} not started`,
          to: '/tickets?tab=open',
          icon: Wrench,
          alert: c.overdue > 0,
        },
        {
          title: 'Assistants on duty',
          value: o.on_duty,
          foot: `${o.shifts_today.length} shift${o.shifts_today.length === 1 ? '' : 's'} today`,
          to: '/shifts',
          icon: CalendarDays,
        },
      ]
    : [
        {
          title: 'To start',
          value: c.assigned,
          foot: c.assigned ? 'Assigned to you, not started yet' : 'Nothing new assigned to you',
          to: '/tickets?tab=todo',
          icon: Inbox,
          alert: c.assigned > 0,
        },
        {
          title: 'In progress',
          value: c.in_progress,
          foot: c.overdue ? `${c.overdue} past their due time` : 'Tickets you are fixing',
          to: '/tickets?tab=todo',
          icon: Wrench,
          alert: c.overdue > 0,
        },
        {
          title: 'Waiting for verification',
          value: c.resolved,
          foot: 'You fixed these; the admin checks them',
          to: '/tickets?tab=resolved',
          icon: CheckCircle2,
        },
        {
          title: 'Access points online',
          value: `${apStats.online}/${apStats.total}`,
          foot: apStats.issues ? `${apStats.issues} need attention` : 'All healthy',
          to: '/monitoring',
          icon: Radio,
          alert: apStats.issues > 0,
        },
      ];

  const exportCSV = () =>
    downloadCSV('atlas-netcare-dashboard.csv', [
      ['ATLAS NETCARE - DASHBOARD', `Generated ${time(new Date().toISOString(), true)} MYT`],
      [],
      ['TICKETS BY STEP', 'Count'],
      ...(['new', 'assigned', 'in_progress', 'resolved', 'closed'] as const).map(s => [TICKET_LABEL[s], c[s]]),
      ['Overdue (not fixed in time)', c.overdue],
      [],
      ['OPEN TICKETS', 'Device', 'Lab', 'Status', 'Engineer', 'Due'],
      ...o.recent_tickets.map(t => [
        t.number,
        t.asset_tag,
        t.lab_name,
        TICKET_LABEL[t.status],
        t.assigned_name || 'Not assigned',
        dueInfo(t)?.text || '',
      ]),
      ...(isAdmin
        ? [
            [],
            ['SHIFTS TODAY', 'Assistant', 'Time', 'Status', 'PCs inspected', 'Faults'],
            ...o.shifts_today.map(s => [
              s.lab_name,
              s.assistant_name,
              shiftTime(s),
              SHIFT_LABEL[s.state],
              `${s.inspected}/${s.workstations}`,
              s.faults,
            ]),
          ]
        : []),
    ]);

  const exportPDF = () => printDashboard(o);

  const aps = fleet.filter(a => lab === 'all' || a.lab_id === lab);

  return (
    <div className="dashboard-page w-full max-w-full overflow-x-hidden">
      <header className="mb-6 flex flex-col gap-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100" data-testid="page-title">
            Dashboard
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <Button id="export-dashboard-csv" onClick={exportCSV}>
            <Download size={15} /> CSV
          </Button>
          {isAdmin && (
            <Button id="export-dashboard-pdf" variant="primary" onClick={exportPDF}>
              <FileText size={15} /> PDF
            </Button>
          )}
        </div>
      </header>

      <ErrorBox error={overview.error} retry={refresh} />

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
            <p className={`mt-1 text-xs ${card.alert ? 'text-amber-600 dark:text-amber-400' : 'text-slate-500'}`}>
              {card.foot}
            </p>
          </Link>
        ))}
      </div>

      <div className="mb-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
        {isAdmin && (
          <section
            className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:col-span-7"
            data-testid="dashboard-shifts"
          >
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-slate-100">
                <ClipboardCheck size={17} className="text-blue-500" /> Today's lab shifts
              </h2>
              <Link
                to="/shifts"
                className="flex items-center gap-1 text-xs font-semibold text-blue-600 dark:text-blue-400"
              >
                Shift Schedule <ArrowRight size={13} />
              </Link>
            </div>
            {o.shifts_today.length ? (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {o.shifts_today.map(s => (
                  <li
                    key={s.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-2.5"
                    data-testid={`dashboard-shift-${s.id}`}
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{s.lab_name}</p>
                      <p className="text-xs text-slate-500">
                        {s.assistant_name} · <span className="font-mono">{shiftTime(s)}</span>
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      {s.state !== 'scheduled' && s.state !== 'cancelled' && <ShiftProgress shift={s} />}
                      <Status value={s.state} />
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="py-6 text-center text-xs text-slate-400">
                No shifts today. Assign one in the Shift Schedule.
              </p>
            )}
          </section>
        )}

        <section
          className={`rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 ${
            isAdmin ? 'lg:col-span-5' : 'lg:col-span-12'
          }`}
          data-testid="dashboard-open-tickets"
        >
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-slate-100">
              <AlertTriangle size={17} className="text-amber-500" />{' '}
              {isAdmin ? 'Latest open tickets' : 'My open tickets'}
            </h2>
            <Link
              to="/tickets"
              className="flex items-center gap-1 text-xs font-semibold text-blue-600 dark:text-blue-400"
            >
              All tickets <ArrowRight size={13} />
            </Link>
          </div>
          {o.recent_tickets.length ? (
            <ul className="flex flex-col gap-2">
              {o.recent_tickets.map(t => {
                const due = dueInfo(t);
                return (
                  <li key={t.id}>
                    <Link
                      to={`/tickets?ticket=${t.id}`}
                      data-testid={`dashboard-ticket-${t.id}`}
                      className="flex items-start justify-between gap-3 rounded-lg border border-transparent p-2.5 transition-colors hover:border-slate-200 hover:bg-slate-50 dark:hover:border-slate-800 dark:hover:bg-slate-800/40"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {t.number} · {t.asset_tag}
                        </p>
                        <p className="truncate text-xs text-slate-500">{t.title}</p>
                        <p className="text-[11px] text-slate-400">{NEXT_STEP[t.status]}</p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <Status value={t.status} />
                        {due && (
                          <span className={`flex items-center gap-1 text-[11px] ${DUE_TONE_CLASS[due.tone]}`}>
                            <Timer size={11} />
                            {due.text}
                          </span>
                        )}
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="py-6 text-center text-xs text-slate-400">No open tickets. Everything is fixed.</p>
          )}
        </section>
      </div>

      {m && (
        <div className="mb-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:col-span-8">
            <TrafficChart history={m.history} height={300} />
          </div>
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:col-span-4">
            <div className="mb-3 flex items-center justify-between">
              <h2
                className="text-base font-semibold text-slate-900 dark:text-slate-100"
                data-testid="section-lab-operational-health"
              >
                Wi-Fi by lab
              </h2>
              <Link to="/monitoring" className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                Live monitoring
              </Link>
            </div>
            <div className="space-y-1">
              {LABS.map((l, i) => {
                const rows = fleet.filter(a => a.lab_name === l.name || a.lab_id === l.id);
                const issues = rows.filter(a => a.status !== 'online').length;
                return (
                  <Link
                    key={l.id}
                    to={`/monitoring?lab=${l.id}`}
                    data-testid={`lab-health-${i}`}
                    className="flex items-center justify-between rounded-lg p-2.5 transition-colors hover:bg-slate-100 dark:hover:bg-slate-800/50"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-slate-800 dark:text-slate-200">
                        {l.name}
                      </span>
                      <span className="block text-xs text-slate-500">{rows.length} access points</span>
                    </span>
                    <span
                      className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
                        issues
                          ? 'border-amber-500/20 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                          : 'border-emerald-500/20 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {issues ? `${issues} alert(s)` : 'Operational'}
                    </span>
                  </Link>
                );
              })}
            </div>
          </section>
        </div>
      )}

      <section className="access-section">
        <SectionHead title="Access Point Status">
          <div className="section-actions flex flex-wrap items-center gap-2 sm:gap-3">
            <Select id="dashboard-lab-filter" value={lab} onChange={e => setLab(e.target.value)}>
              <option value="all">All labs ({fleet.length} APs)</option>
              {LABS.map(l => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </Select>
            <Link to="/monitoring" data-testid="view-all-aps">
              View all access points <ArrowRight size={13} />
            </Link>
          </div>
        </SectionHead>
        <div className="w-full overflow-x-auto">
          <APTable
            aps={[...aps].sort((a, b) => (a.status === 'online' ? 1 : 0) - (b.status === 'online' ? 1 : 0))}
            limit={5}
            onSelect={(a: any) => navigate(`/monitoring?ap=${a.id}`)}
          />
        </div>
      </section>
    </div>
  );
}

const escape = (v: unknown) =>
  String(v ?? '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch] as string);

/** Admin dashboard as a plain printable page (the browser's "Save as PDF"), matching the Reports PDF. */
function printDashboard(o: Overview) {
  const win = window.open('', '_blank');
  if (!win) {
    alert('Allow pop-ups for this site to export the PDF.');
    return;
  }
  const table = (head: string[], rows: unknown[][]) =>
    rows.length
      ? `<table><thead><tr>${head.map(h => `<th>${escape(h)}</th>`).join('')}</tr></thead><tbody>${rows
          .map(row => `<tr>${row.map(c => `<td>${escape(c)}</td>`).join('')}</tr>`)
          .join('')}</tbody></table>`
      : '<p>None.</p>';
  const c = o.tickets;
  const steps = ['new', 'assigned', 'in_progress', 'resolved', 'closed'] as const;
  win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>atlas-netcare-dashboard</title>
<style>
  @page { size: A4; margin: 15mm; }
  body { font-family: -apple-system, Segoe UI, Roboto, Arial, sans-serif; color: #0f172a; font-size: 12px; }
  h1 { font-size: 20px; margin: 0; } h2 { font-size: 13px; margin: 18px 0 6px; text-transform: uppercase; color: #334155; }
  p { color: #475569; margin: 4px 0 0; }
  table { width: 100%; border-collapse: collapse; } th, td { text-align: left; padding: 5px 6px; border-bottom: 1px solid #e2e8f0; }
  th { font-size: 10px; text-transform: uppercase; color: #64748b; }
</style></head><body>
<h1>Atlas NetCare · Dashboard</h1>
<p>Generated ${escape(time(new Date().toISOString(), true))} MYT</p>
<h2>Tickets by step</h2>
${table([...steps.map(s => TICKET_LABEL[s]), 'Overdue'], [[...steps.map(s => c[s]), c.overdue]])}
<h2>Open tickets</h2>
${table(
  ['Ticket', 'Device', 'Lab', 'Status', 'Engineer', 'Due'],
  o.recent_tickets.map(t => [
    t.number,
    t.asset_tag,
    t.lab_name,
    TICKET_LABEL[t.status],
    t.assigned_name || 'Not assigned',
    dueInfo(t)?.text || '',
  ]),
)}
<h2>Shifts today</h2>
${table(
  ['Lab', 'Assistant', 'Time', 'Status', 'PCs inspected', 'Faults'],
  o.shifts_today.map(s => [
    s.lab_name,
    s.assistant_name,
    shiftTime(s),
    SHIFT_LABEL[s.state],
    `${s.inspected}/${s.workstations}`,
    s.faults,
  ]),
)}
<script>window.onload = () => window.print();</script>
</body></html>`);
  win.document.close();
}
