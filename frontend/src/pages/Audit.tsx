import { Fragment, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Download, FileText, RefreshCw } from 'lucide-react';
import { PageTitle, Button, ErrorBox, Loading, Empty, useData } from '../components/shared';
import { ActivityLogFilters } from '../components/ActivityLogFilters';
import { time } from '../lib/api';
import { downloadCSV } from '../lib/csv';
import {
  AuditFilters,
  CATEGORIES,
  CategoryKey,
  DayRange,
  RangePreset,
  applyFilters,
  auditPath,
  categorize,
  categoryLabel,
  csvRows,
  dayHeading,
  dayKeyOf,
  exportBaseName,
  formatClock,
  isAlertAction,
  pdfHtml,
  rangeLabel,
  resolveRange,
  splitReferences,
  todayKey,
} from '../lib/audit';
import { AuditEntry } from '../lib/types';

const DEFAULT_PRESET: RangePreset = '30d';
const NO_FILTERS: AuditFilters = { categories: [], actor: '', search: '' };
const SERVER_LIMIT = 5000; // matches AUDIT_LIMIT in backend/reporting.py
const PAGE_SIZE = 200;

const CATEGORY_TONE: Record<CategoryKey, string> = {
  security: 'bg-violet-500/10 text-violet-700 dark:text-violet-300',
  team: 'bg-sky-500/10 text-sky-700 dark:text-sky-300',
  shifts: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
  inspections: 'bg-teal-500/10 text-teal-700 dark:text-teal-300',
  incidents: 'bg-orange-500/10 text-orange-700 dark:text-orange-300',
  network: 'bg-blue-500/10 text-blue-700 dark:text-blue-300',
  inventory: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  system: 'bg-slate-500/10 text-slate-600 dark:text-slate-300',
};

export function Audit() {
  const [preset, setPreset] = useState<RangePreset>(DEFAULT_PRESET);
  const [custom, setCustom] = useState<DayRange>(() => ({ from: todayKey(), to: todayKey() }));
  const [filters, setFilters] = useState<AuditFilters>(NO_FILTERS);
  const [visible, setVisible] = useState(PAGE_SIZE);

  const range = useMemo(() => resolveRange(preset, custom), [preset, custom]);
  const { data, error, busy, load } = useData<AuditEntry[]>(auditPath(range));

  useEffect(() => {
    const refresh = () => load();
    window.addEventListener('atlas-workflow-updated', refresh);
    window.addEventListener('atlas-user-profile-updated', refresh);
    return () => {
      window.removeEventListener('atlas-workflow-updated', refresh);
      window.removeEventListener('atlas-user-profile-updated', refresh);
    };
  }, [range.from, range.to]); // eslint-disable-line react-hooks/exhaustive-deps

  // Back to the first page whenever the result set changes.
  useEffect(() => setVisible(PAGE_SIZE), [range.from, range.to, filters]);

  // The server already applies the range; re-check here so an older backend that ignores it can't leak other dates.
  const inRange = useMemo(
    () =>
      (data || []).filter(a => {
        const day = a.timestamp ? dayKeyOf(a.timestamp) : '';
        return (!range.from || day >= range.from) && (!range.to || day <= range.to);
      }),
    [data, range.from, range.to],
  );
  const rows = useMemo(() => applyFilters(inRange, filters), [inRange, filters]);

  // Facet counts reflect the date range plus the *other* filters, so each number is what you'd get by picking it.
  const categoryCounts = useMemo(() => {
    const base = applyFilters(inRange, { ...filters, categories: [] });
    const counts = Object.fromEntries(CATEGORIES.map(c => [c.key, 0])) as Record<CategoryKey, number>;
    base.forEach(a => counts[categorize(a.action)]++);
    return counts;
  }, [inRange, filters]);
  const actors = useMemo(() => {
    const counts = new Map<string, number>();
    applyFilters(inRange, { ...filters, actor: '' }).forEach(a =>
      counts.set(a.actor || 'System', (counts.get(a.actor || 'System') || 0) + 1),
    );
    return Array.from(counts, ([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name));
  }, [inRange, filters]);

  const filtersActive = !!(filters.categories.length || filters.actor || filters.search.trim());
  const alerts = rows.filter(a => isAlertAction(a.action)).length;
  const truncated = inRange.length >= SERVER_LIMIT;
  const exportCtx = { range, filters, totalInRange: inRange.length };

  const shown = rows.slice(0, visible);
  const days = useMemo(() => {
    const groups: { key: string; items: AuditEntry[] }[] = [];
    for (const a of shown) {
      const key = dayKeyOf(a.timestamp);
      if (groups[groups.length - 1]?.key === key) groups[groups.length - 1].items.push(a);
      else groups.push({ key, items: [a] });
    }
    return groups;
  }, [shown]);
  const today = todayKey();

  const exportCSV = () => rows.length && downloadCSV(`${exportBaseName(exportCtx)}.csv`, csvRows(rows));

  const exportPDF = () => {
    if (!rows.length) return;
    const win = window.open('', '_blank');
    if (!win) {
      alert('Please allow pop-ups to export the activity log as PDF.');
      return;
    }
    win.document.write(pdfHtml(rows, exportCtx, time(new Date().toISOString(), true)));
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 300);
  };

  const resetAll = () => {
    setFilters(NO_FILTERS);
    setPreset(DEFAULT_PRESET);
  };

  return (
    <>
      <PageTitle title="Activity Log">
        <Button id="refresh-audit" onClick={load} disabled={busy}>
          <RefreshCw size={15} className={busy ? 'spin' : ''} />
          Refresh
        </Button>
        <Button id="export-audit-csv" onClick={exportCSV} disabled={!rows.length}>
          <Download size={15} />
          Export CSV
        </Button>
        <Button id="export-audit-pdf" variant="primary" onClick={exportPDF} disabled={!rows.length}>
          <FileText size={15} />
          Export PDF
        </Button>
      </PageTitle>

      <ErrorBox error={error} retry={load} />

      <ActivityLogFilters
        preset={preset}
        onPresetChange={setPreset}
        custom={custom}
        onCustomChange={setCustom}
        filters={filters}
        onFiltersChange={setFilters}
        categoryCounts={categoryCounts}
        actors={actors}
        disabled={busy && !data}
      />

      <div className="flex flex-wrap items-center justify-between gap-2 mb-3 text-xs text-slate-500 dark:text-slate-400">
        <span data-testid="audit-count" aria-live="polite">
          {data ? (
            <>
              <strong className="text-slate-800 dark:text-slate-200">{rows.length.toLocaleString()}</strong>
              {filtersActive ? ` of ${inRange.length.toLocaleString()}` : ''} events · {rangeLabel(range)} (MYT)
              {alerts > 0 && (
                <span className="ml-2 inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-semibold">
                  <AlertTriangle size={12} /> {alerts} access denied
                </span>
              )}
            </>
          ) : (
            'Loading events…'
          )}
        </span>
        {(filtersActive || preset !== DEFAULT_PRESET) && (
          <button type="button" className="text-button" data-testid="audit-reset" onClick={resetAll}>
            Reset filters
          </button>
        )}
      </div>

      {truncated && (
        <div className="notice mb-3" data-testid="audit-truncated">
          Showing the newest {SERVER_LIMIT.toLocaleString()} events in this range. Narrow the date range to see older
          events.
        </div>
      )}

      {busy && !data ? (
        <Loading />
      ) : rows.length ? (
        <div className="table-wrap w-full overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
          <div className="w-full overflow-x-auto">
            <table className="data-table w-full text-left text-sm border-collapse">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800/60 bg-slate-50/50 dark:bg-slate-900/50 text-xs font-semibold tracking-wider text-slate-500 uppercase">
                  <th className="px-5 py-3.5 w-28">TIME (MYT)</th>
                  <th className="px-5 py-3.5">ACTION</th>
                  <th className="px-5 py-3.5">PERFORMED BY</th>
                  <th className="px-5 py-3.5">DETAILS</th>
                </tr>
              </thead>
              <tbody>
                {days.map(day => (
                  <Fragment key={day.key}>
                    <tr className="bg-slate-50 dark:bg-slate-800/40" data-testid={`audit-day-${day.key}`}>
                      <th
                        colSpan={4}
                        scope="rowgroup"
                        className="px-5 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300"
                      >
                        {dayHeading(day.key, today)}
                        <span className="ml-2 font-normal text-slate-500">
                          {day.items.length} event{day.items.length === 1 ? '' : 's'}
                        </span>
                      </th>
                    </tr>
                    {day.items.map(a => {
                      const cat = categorize(a.action);
                      const alert = isAlertAction(a.action);
                      return (
                        <tr
                          key={a.id}
                          data-testid={`audit-event-${a.id}`}
                          title={a.timestamp}
                          className={`border-t border-slate-100 dark:border-slate-800/60 transition-colors ${
                            alert
                              ? 'bg-rose-500/5 hover:bg-rose-500/10'
                              : 'hover:bg-slate-50/50 dark:hover:bg-slate-800/30'
                          }`}
                        >
                          <td className="px-5 py-3 mono small whitespace-nowrap">{formatClock(a.timestamp)}</td>
                          <td className="px-5 py-3">
                            <div className="flex flex-col items-start gap-1">
                              <span className={`font-semibold ${alert ? 'text-rose-600 dark:text-rose-400' : ''}`}>
                                {alert && <AlertTriangle size={12} className="inline mr-1 -mt-0.5" />}
                                {a.action}
                              </span>
                              <button
                                type="button"
                                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${CATEGORY_TONE[cat]}`}
                                title={`Show only ${categoryLabel(cat)}`}
                                onClick={() => setFilters(f => ({ ...f, categories: [cat] }))}
                              >
                                {categoryLabel(cat)}
                              </button>
                            </div>
                          </td>
                          <td className="px-5 py-3 whitespace-nowrap">
                            <button
                              type="button"
                              className="hover:underline underline-offset-2"
                              title={`Show only ${a.actor || 'System'}`}
                              onClick={() => setFilters(f => ({ ...f, actor: a.actor || 'System' }))}
                            >
                              {a.actor || 'System'}
                            </button>
                          </td>
                          <td className="px-5 py-3 muted">
                            {splitReferences(a.detail).map((part, i) =>
                              part.ref ? (
                                <button
                                  key={i}
                                  type="button"
                                  className="mono text-blue-600 dark:text-blue-400 hover:underline underline-offset-2"
                                  title={`Show all activity for ${part.text}`}
                                  onClick={() => setFilters(f => ({ ...f, search: part.text }))}
                                >
                                  {part.text}
                                </button>
                              ) : (
                                <Fragment key={i}>{part.text}</Fragment>
                              ),
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > visible && (
            <div className="flex items-center justify-center gap-3 py-3 border-t border-slate-100 dark:border-slate-800/60 text-xs text-slate-500">
              Showing {visible.toLocaleString()} of {rows.length.toLocaleString()}
              <Button id="audit-show-more" onClick={() => setVisible(v => v + PAGE_SIZE)}>
                Show {Math.min(PAGE_SIZE, rows.length - visible)} more
              </Button>
            </div>
          )}
        </div>
      ) : (
        <Empty
          id="audit-empty"
          text={
            inRange.length ? (
              <>
                No events match these filters.{' '}
                <button type="button" className="text-button" onClick={() => setFilters(NO_FILTERS)}>
                  Clear filters
                </button>
              </>
            ) : (
              `No activity was recorded ${preset === 'all' ? 'yet' : `in ${rangeLabel(range)}`}.`
            )
          }
        />
      )}
    </>
  );
}
