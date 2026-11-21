import { useEffect, useState } from 'react';
import { Download, FileText, RefreshCw } from 'lucide-react';
import { Button, Empty, ErrorBox, Loading, PageTitle, Select, Status, useData } from '../components/shared';
import { time } from '../lib/api';
import { downloadCSV } from '../lib/csv';
import { CATEGORY_LABEL, duration, PRIORITY_LABEL, SHIFT_LABEL, TICKET_LABEL, TICKET_STEPS } from '../lib/flow';
import { Report, ShiftState } from '../lib/types';

const PERIODS: [string, string][] = [
  ['1', 'Last 24 hours'],
  ['7', 'Last 7 days'],
  ['30', 'Last 30 days'],
  ['all', 'All time'],
];

const minutes = (m: number | null) => (m === null ? '—' : duration(m));
const percent = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : '—');

/** Every number here is counted from stored tickets, inspections and shifts (GET /api/reports). */
export function Reports() {
  const [period, setPeriod] = useState('7');
  const { data, error, busy, load } = useData<Report>(`/reports${period === 'all' ? '' : `?days=${period}`}`);
  const periodLabel = PERIODS.find(([key]) => key === period)?.[1] || '';

  useEffect(() => {
    window.addEventListener('atlas-workflow-updated', load);
    return () => window.removeEventListener('atlas-workflow-updated', load);
  }, [period]); // eslint-disable-line react-hooks/exhaustive-deps

  const exportCSV = () => data && downloadCSV(`atlas-netcare-report-${period}.csv`, csvRows(data, periodLabel));
  const exportPDF = () => data && printReport(data, periodLabel);

  return (
    <>
      <PageTitle
        title="Operational Reports"
        subtitle="How the workflow is performing: faults reported, how fast they are fixed, and inspection coverage."
      >
        <div className="flex flex-wrap items-center gap-2">
          <Select id="report-period" aria-label="Period" value={period} onChange={e => setPeriod(e.target.value)}>
            {PERIODS.map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </Select>
          <Button id="report-refresh" onClick={load} disabled={busy} aria-label="Refresh">
            <RefreshCw size={15} className={busy ? 'spin' : ''} />
          </Button>
          <Button id="export-report-csv" onClick={exportCSV} disabled={!data}>
            <Download size={15} /> CSV
          </Button>
          <Button id="export-report-pdf" variant="primary" onClick={exportPDF} disabled={!data}>
            <FileText size={15} /> PDF
          </Button>
        </div>
      </PageTitle>

      <ErrorBox error={error} retry={load} />
      {!data ? busy && <Loading /> : <ReportBody report={data} />}
    </>
  );
}

function ReportBody({ report }: { report: Report }) {
  const t = report.tickets;
  const timing = report.timing;
  const open = t.new + t.assigned + t.in_progress + t.resolved;
  const tiles = [
    { label: 'Faults reported', value: t.total, foot: `${open} still open · ${t.closed} closed` },
    {
      label: 'Fixed on time',
      value: percent(timing.fixed_within_due, timing.fixed),
      foot: timing.fixed
        ? `${timing.fixed_within_due} of ${timing.fixed} fixed within their due time`
        : 'Nothing fixed in this period yet',
    },
    {
      label: 'Average time to fix',
      value: minutes(timing.minutes_to_fix),
      foot: `From report to resolved · assigning takes ${minutes(timing.minutes_to_assign)}`,
    },
    {
      label: 'PC inspections',
      value: report.inspections.total,
      foot: `${report.inspections.passed} all OK · ${report.inspections.failed} with a fault`,
    },
    {
      label: 'Shifts completed',
      value: report.shifts.completed,
      foot: `${report.shifts.missed} missed · ${report.shifts.on_duty} on duty · ${report.shifts.scheduled} scheduled`,
    },
  ];
  const categories = Object.entries(t.by_category).sort((a, b) => b[1] - a[1]);
  const top = Math.max(1, ...categories.map(([, n]) => n));

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5" data-testid="report-tiles">
        {tiles.map(tile => (
          <div
            key={tile.label}
            className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm dark:border-slate-800 dark:bg-slate-900"
          >
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{tile.label}</p>
            <p className="text-2xl font-bold text-slate-900 dark:text-slate-100">{tile.value}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">{tile.foot}</p>
          </div>
        ))}
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <h2 className="mb-1 text-base font-bold text-slate-900 dark:text-slate-100">Tickets by step</h2>
        <p className="mb-3 text-xs text-slate-500">
          Where the faults reported in this period are now.
          {t.overdue ? ` ${t.overdue} not fixed within their due time.` : ''} Priority:{' '}
          {(['high', 'medium', 'low'] as const).map(p => `${PRIORITY_LABEL[p]} ${t.by_priority[p] || 0}`).join(' · ')}.
        </p>
        <ol className="grid grid-cols-2 gap-2 sm:grid-cols-5" data-testid="report-steps">
          {TICKET_STEPS.map((step, i) => (
            <li key={step} className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Step {i + 1}</span>
              <div className="mt-1 flex items-center justify-between gap-2">
                <Status value={step} />
                <strong className="text-xl font-bold text-slate-900 dark:text-slate-100">{t[step]}</strong>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <h2 className="mb-3 text-base font-bold text-slate-900 dark:text-slate-100">Faults by problem</h2>
          {categories.length ? (
            <ul className="flex flex-col gap-2.5" data-testid="report-categories" aria-label="Faults by problem">
              {categories.map(([key, n]) => (
                <li
                  key={key}
                  className="grid grid-cols-[8.5rem_1fr_2rem] items-center gap-3 text-sm"
                  title={`${CATEGORY_LABEL[key] || key}: ${n} ticket${n === 1 ? '' : 's'}`}
                >
                  <span className="truncate text-slate-700 dark:text-slate-300">{CATEGORY_LABEL[key] || key}</span>
                  <span className="h-2 overflow-hidden rounded bg-slate-100 dark:bg-slate-800">
                    <span className="block h-full rounded bg-blue-500" style={{ width: `${(n / top) * 100}%` }} />
                  </span>
                  <span className="text-right font-mono text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {n}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty text="No faults reported in this period." />
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <h2 className="mb-3 text-base font-bold text-slate-900 dark:text-slate-100">Engineers</h2>
          <table className="w-full text-left text-sm" data-testid="report-engineers">
            <thead>
              <tr className="border-b border-slate-100 text-xs uppercase tracking-wider text-slate-500 dark:border-slate-800">
                <th className="py-2">Engineer</th>
                <th className="py-2 text-right">To do</th>
                <th className="py-2 text-right">Fixed</th>
                <th className="py-2 text-right">Avg time to fix</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {report.engineers.map(e => (
                <tr key={e.id}>
                  <td className="py-2 font-medium text-slate-800 dark:text-slate-200">
                    {e.name}
                    {!e.active && <span className="ml-1 text-xs text-slate-400">(inactive)</span>}
                  </td>
                  <td className="py-2 text-right font-mono">{e.to_do}</td>
                  <td className="py-2 text-right font-mono">{e.resolved}</td>
                  <td className="py-2 text-right font-mono">{minutes(e.minutes_to_fix)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <h2 className="mb-3 text-base font-bold text-slate-900 dark:text-slate-100">Labs</h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-sm" data-testid="report-labs">
            <thead>
              <tr className="border-b border-slate-100 text-xs uppercase tracking-wider text-slate-500 dark:border-slate-800">
                <th className="py-2">Lab</th>
                <th className="py-2 text-right">PCs</th>
                <th className="py-2 text-right">Inspections</th>
                <th className="py-2 text-right">With a fault</th>
                <th className="py-2 text-right">Open tickets</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {report.labs.map(l => (
                <tr key={l.id} data-testid={`report-lab-${l.id}`}>
                  <td className="py-2 font-medium text-slate-800 dark:text-slate-200">{l.name}</td>
                  <td className="py-2 text-right font-mono">{l.pcs}</td>
                  <td className="py-2 text-right font-mono">{l.inspections}</td>
                  <td className="py-2 text-right font-mono">{l.failed}</td>
                  <td className="py-2 text-right font-mono">{l.open_tickets}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <p className="text-xs text-slate-500">
        Generated {time(report.generated_at, true)} MYT. Averages only count tickets that reached that step, so a period
        with no fixes shows “—” instead of a guess.
      </p>
    </div>
  );
}

function csvRows(r: Report, periodLabel: string) {
  const t = r.tickets;
  return [
    ['ATLAS NETCARE - OPERATIONAL REPORT', periodLabel],
    ['Generated (MYT)', time(r.generated_at, true)],
    [],
    ['TICKETS', 'Count'],
    ['Reported', t.total],
    ...TICKET_STEPS.map(s => [TICKET_LABEL[s], t[s]]),
    ['Overdue (not fixed in time)', t.overdue],
    [],
    ['TIMING', 'Minutes'],
    ['Average time to assign', r.timing.minutes_to_assign ?? ''],
    ['Average time to fix', r.timing.minutes_to_fix ?? ''],
    ['Average time to close', r.timing.minutes_to_close ?? ''],
    ['Fixed within due time', `${r.timing.fixed_within_due} of ${r.timing.fixed}`],
    [],
    ['INSPECTIONS', 'Count'],
    ['Total', r.inspections.total],
    ['All OK', r.inspections.passed],
    ['With a fault', r.inspections.failed],
    [],
    ['SHIFTS', 'Count'],
    ...(['scheduled', 'on_duty', 'completed', 'missed', 'cancelled'] as ShiftState[]).map(s => [
      SHIFT_LABEL[s],
      r.shifts[s],
    ]),
    [],
    ['LAB', 'PCs', 'Inspections', 'With a fault', 'Open tickets'],
    ...r.labs.map(l => [l.name, l.pcs, l.inspections, l.failed, l.open_tickets]),
    [],
    ['ENGINEER', 'To do', 'Fixed', 'Average minutes to fix'],
    ...r.engineers.map(e => [e.name, e.to_do, e.resolved, e.minutes_to_fix ?? '']),
  ];
}

const escape = (v: unknown) =>
  String(v ?? '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch] as string);

/** A plain printable page (the browser's "Save as PDF") built from the same numbers. */
function printReport(r: Report, periodLabel: string) {
  const win = window.open('', '_blank');
  if (!win) {
    alert('Allow pop-ups for this site to export the PDF.');
    return;
  }
  const table = (head: string[], rows: unknown[][]) =>
    `<table><thead><tr>${head.map(h => `<th>${escape(h)}</th>`).join('')}</tr></thead><tbody>${rows
      .map(row => `<tr>${row.map(c => `<td>${escape(c)}</td>`).join('')}</tr>`)
      .join('')}</tbody></table>`;
  const t = r.tickets;
  win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>atlas-netcare-report</title>
<style>
  @page { size: A4; margin: 15mm; }
  body { font-family: -apple-system, Segoe UI, Roboto, Arial, sans-serif; color: #0f172a; font-size: 12px; }
  h1 { font-size: 20px; margin: 0; } h2 { font-size: 13px; margin: 18px 0 6px; text-transform: uppercase; color: #334155; }
  p { color: #475569; margin: 4px 0 0; }
  table { width: 100%; border-collapse: collapse; } th, td { text-align: left; padding: 5px 6px; border-bottom: 1px solid #e2e8f0; }
  th { font-size: 10px; text-transform: uppercase; color: #64748b; }
</style></head><body>
<h1>Atlas NetCare · Operational Report</h1>
<p>${escape(periodLabel)} · generated ${escape(time(r.generated_at, true))} MYT</p>
<h2>Tickets</h2>
${table(
  ['Reported', ...TICKET_STEPS.map(s => TICKET_LABEL[s]), 'Overdue'],
  [[t.total, ...TICKET_STEPS.map(s => t[s]), t.overdue]],
)}
<h2>Timing</h2>
${table(
  ['Average time to assign', 'Average time to fix', 'Fixed within due time'],
  [
    [
      minutes(r.timing.minutes_to_assign),
      minutes(r.timing.minutes_to_fix),
      `${r.timing.fixed_within_due} of ${r.timing.fixed}`,
    ],
  ],
)}
<h2>Inspections and shifts</h2>
${table(
  ['Inspections', 'All OK', 'With a fault', 'Shifts completed', 'Missed'],
  [[r.inspections.total, r.inspections.passed, r.inspections.failed, r.shifts.completed, r.shifts.missed]],
)}
<h2>Labs</h2>
${table(
  ['Lab', 'PCs', 'Inspections', 'With a fault', 'Open tickets'],
  r.labs.map(l => [l.name, l.pcs, l.inspections, l.failed, l.open_tickets]),
)}
<h2>Engineers</h2>
${table(
  ['Engineer', 'To do', 'Fixed', 'Average time to fix'],
  r.engineers.map(e => [e.name, e.to_do, e.resolved, minutes(e.minutes_to_fix)]),
)}
<script>window.onload = () => window.print();</script>
</body></html>`);
  win.document.close();
}
