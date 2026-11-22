import { Fragment, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { useAuth } from '../context';
import { Button, Empty, ErrorBox, Loading, PageTitle, useData } from '../components/shared';
import { ActivityLogFilters } from '../components/ActivityLogFilters';
import {
  AuditFilters,
  DayRange,
  RangePreset,
  applyFilters,
  auditPath,
  dayHeading,
  dayKeyOf,
  formatClock,
  isAlertAction,
  rangeLabel,
  resolveRange,
  splitReferences,
  todayKey,
} from '../lib/audit';
import { AuditEntry } from '../lib/types';

const DEFAULT_PRESET: RangePreset = 'today';
const NO_FILTERS: AuditFilters = { categories: [], actor: '', search: '' };
const SERVER_LIMIT = 500; // matches MY_ACTIVITY_LIMIT in backend/reporting.py

/** The signed-in assistant's or engineer's own activity, laid out like the administrator's Activity Log. */
export function MyActivity() {
  const { user } = useAuth();
  const [preset, setPreset] = useState<RangePreset>(DEFAULT_PRESET);
  const [custom, setCustom] = useState<DayRange>(() => ({ from: todayKey(), to: todayKey() }));
  const [filters, setFilters] = useState<AuditFilters>(NO_FILTERS);

  const range = useMemo(() => resolveRange(preset, custom), [preset, custom]);
  const { data, error, busy, load } = useData<AuditEntry[]>(auditPath(range).replace('/audit', '/audit/mine'));

  useEffect(() => {
    const refresh = () => load();
    window.addEventListener('atlas-workflow-updated', refresh);
    return () => window.removeEventListener('atlas-workflow-updated', refresh);
  }, [range.from, range.to]); // eslint-disable-line react-hooks/exhaustive-deps

  const inRange = useMemo(
    () =>
      (data || []).filter(a => {
        const day = a.timestamp ? dayKeyOf(a.timestamp) : '';
        return (!range.from || day >= range.from) && (!range.to || day <= range.to);
      }),
    [data, range.from, range.to],
  );
  const rows = useMemo(() => applyFilters(inRange, filters), [inRange, filters]);
  const searching = !!filters.search.trim();
  const truncated = inRange.length >= SERVER_LIMIT;

  const days = useMemo(() => {
    const groups: { key: string; items: AuditEntry[] }[] = [];
    for (const a of rows) {
      const key = dayKeyOf(a.timestamp);
      if (groups[groups.length - 1]?.key === key) groups[groups.length - 1].items.push(a);
      else groups.push({ key, items: [a] });
    }
    return groups;
  }, [rows]);
  const today = todayKey();

  const resetAll = () => {
    setFilters(NO_FILTERS);
    setPreset(DEFAULT_PRESET);
  };

  return (
    <>
      <PageTitle title="My Activity">
        <Button id="activity-refresh" onClick={load} disabled={busy}>
          <RefreshCw size={15} className={busy ? 'spin' : ''} />
          Refresh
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
        disabled={busy && !data}
      />

      <div className="flex flex-wrap items-center justify-between gap-2 mb-3 text-xs text-slate-500 dark:text-slate-400">
        <span data-testid="activity-count" aria-live="polite">
          {data ? (
            <>
              <strong className="text-slate-800 dark:text-slate-200">{rows.length.toLocaleString()}</strong>
              {searching ? ` of ${inRange.length.toLocaleString()}` : ''} events · {rangeLabel(range)} (MYT)
            </>
          ) : (
            'Loading events…'
          )}
        </span>
        {(searching || preset !== DEFAULT_PRESET) && (
          <button type="button" className="text-button" data-testid="activity-reset" onClick={resetAll}>
            Reset filters
          </button>
        )}
      </div>

      {truncated && (
        <div className="notice mb-3" data-testid="activity-truncated">
          Showing your newest {SERVER_LIMIT.toLocaleString()} events in this range. Narrow the date range to see older
          events.
        </div>
      )}

      {busy && !data ? (
        <Loading />
      ) : rows.length ? (
        <div className="table-wrap w-full overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
          <div className="w-full overflow-x-auto">
            <table className="data-table w-full text-left text-sm border-collapse" data-testid="activity-table">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800/60 bg-slate-50/50 dark:bg-slate-900/50 text-xs font-semibold tracking-wider text-slate-500 uppercase">
                  <th className="px-5 py-3.5 w-28">TIME (MYT)</th>
                  <th className="px-5 py-3.5">ACTION</th>
                  <th className="px-5 py-3.5">DETAILS</th>
                </tr>
              </thead>
              <tbody>
                {days.map(day => (
                  <Fragment key={day.key}>
                    <tr className="bg-slate-50 dark:bg-slate-800/40" data-testid={`activity-day-${day.key}`}>
                      <th
                        colSpan={3}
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
                      const alert = isAlertAction(a.action);
                      return (
                        <tr
                          key={a.id}
                          data-testid={`activity-${a.id}`}
                          title={a.timestamp}
                          className={`border-t border-slate-100 dark:border-slate-800/60 transition-colors ${
                            alert
                              ? 'bg-rose-500/5 hover:bg-rose-500/10'
                              : 'hover:bg-slate-50/50 dark:hover:bg-slate-800/30'
                          }`}
                        >
                          <td className="px-5 py-3 mono small whitespace-nowrap">{formatClock(a.timestamp)}</td>
                          <td className="px-5 py-3">
                            <span className={`font-semibold ${alert ? 'text-rose-600 dark:text-rose-400' : ''}`}>
                              {alert && <AlertTriangle size={12} className="inline mr-1 -mt-0.5" />}
                              {a.action}
                            </span>
                          </td>
                          <td className="px-5 py-3 muted">
                            {splitReferences(a.detail).map((part, i) =>
                              part.ref ? (
                                <button
                                  key={i}
                                  type="button"
                                  className="mono text-blue-600 dark:text-blue-400 hover:underline underline-offset-2"
                                  title={`Show all my activity for ${part.text}`}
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
        </div>
      ) : (
        <Empty
          id="activity-empty"
          text={
            inRange.length ? (
              <>
                No events match this search.{' '}
                <button type="button" className="text-button" onClick={() => setFilters(NO_FILTERS)}>
                  Clear search
                </button>
              </>
            ) : (
              `No activity ${preset === 'all' ? 'yet' : `in ${rangeLabel(range)}`}.`
            )
          }
        />
      )}

      <p className="sr-only">Activity for {user.name}</p>
    </>
  );
}
