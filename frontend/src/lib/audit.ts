/**
 * Activity Log helpers: event categories, campus-time date ranges, equipment references and exports.
 * Action names mirror the `audit(...)` calls across backend/*.py.
 */
import { CAMPUS_TIMEZONE, normalizeTimestamp } from './api';
import { AuditEntry } from './types';

// ---------------------------------------------------------------- categories

export type CategoryKey =
  | 'security'
  | 'team'
  | 'shifts'
  | 'inspections'
  | 'incidents'
  | 'network'
  | 'inventory'
  | 'system';

export const CATEGORIES: { key: CategoryKey; label: string }[] = [
  { key: 'security', label: 'Sign-in & security' },
  { key: 'team', label: 'Team & accounts' },
  { key: 'shifts', label: 'Shifts' },
  { key: 'inspections', label: 'Inspections' },
  { key: 'incidents', label: 'Incidents & tickets' },
  { key: 'network', label: 'Network & simulation' },
  { key: 'inventory', label: 'Inventory & locations' },
  { key: 'system', label: 'System' },
];

export const categoryLabel = (key: CategoryKey) => CATEGORIES.find(c => c.key === key)?.label || key;

export function categorize(action = ''): CategoryKey {
  const a = action.toLowerCase();
  if (a === 'signed in' || a === 'access denied' || a.startsWith('updated account') || a.startsWith('updated profile'))
    return 'security';
  if (a.startsWith('team member')) return 'team';
  if (a.startsWith('shift')) return 'shifts';
  if (a.startsWith('checklist') || a.includes('inspect')) return 'inspections';
  if (a.startsWith('ticket') || a.startsWith('incident') || a.startsWith('fault') || a === 'work started')
    return 'incidents';
  if (a.startsWith('scenario') || a.startsWith('device') || a.includes('remediat')) return 'network';
  if (a.startsWith('asset') || a.startsWith('location')) return 'inventory';
  return 'system';
}

/** Events an administrator should notice straight away. */
export const isAlertAction = (action = '') => action.toLowerCase() === 'access denied';

// ---------------------------------------------------------------- campus-time dates (YYYY-MM-DD)

const dayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: CAMPUS_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Campus-time calendar day of a timestamp, as YYYY-MM-DD. */
export const dayKeyOf = (timestamp: string) => dayFormatter.format(new Date(normalizeTimestamp(timestamp)));
export const todayKey = () => dayFormatter.format(new Date());

export const addDays = (key: string, days: number) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};

const fromKey = (key: string) => new Date(`${key}T00:00:00Z`);

export const formatDay = (key: string, withYear = true) =>
  new Intl.DateTimeFormat('en-MY', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(withYear ? { year: 'numeric' } : {}),
  }).format(fromKey(key));

const shortDay = (key: string, withYear: boolean) =>
  new Intl.DateTimeFormat('en-MY', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    ...(withYear ? { year: 'numeric' } : {}),
  }).format(fromKey(key));

export const dayHeading = (key: string, today = todayKey()) =>
  key === today
    ? `Today · ${formatDay(key)}`
    : key === addDays(today, -1)
      ? `Yesterday · ${formatDay(key)}`
      : formatDay(key);

export const formatClock = (timestamp: string) =>
  new Intl.DateTimeFormat('en-MY', {
    timeZone: CAMPUS_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date(normalizeTimestamp(timestamp)));

// ---------------------------------------------------------------- date ranges

export type RangePreset = 'today' | '7d' | '30d' | '90d' | 'all' | 'custom';

export const RANGE_PRESETS: { key: RangePreset; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: '7d', label: 'Last 7 days' },
  { key: '30d', label: 'Last 30 days' },
  { key: '90d', label: 'Last 90 days' },
  { key: 'all', label: 'All time' },
  { key: 'custom', label: 'Custom range…' },
];

/** Inclusive campus-time day range; an open end means "no bound". */
export type DayRange = { from?: string; to?: string };

export function resolveRange(preset: RangePreset, custom: DayRange, today = todayKey()): DayRange {
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case '7d':
      return { from: addDays(today, -6), to: today };
    case '30d':
      return { from: addDays(today, -29), to: today };
    case '90d':
      return { from: addDays(today, -89), to: today };
    case 'all':
      return {};
    case 'custom':
      return custom.from && custom.to && custom.from > custom.to ? { from: custom.to, to: custom.from } : custom;
  }
}

/** API path for a range: start inclusive at local midnight, end exclusive at the next midnight (MYT). */
export function auditPath(range: DayRange) {
  const params = new URLSearchParams();
  if (range.from) params.set('start', `${range.from}T00:00:00+08:00`);
  if (range.to) params.set('end', `${addDays(range.to, 1)}T00:00:00+08:00`);
  const q = params.toString();
  return q ? `/audit?${q}` : '/audit';
}

export function rangeLabel(range: DayRange) {
  if (!range.from && !range.to) return 'All time';
  if (range.from && range.to) {
    if (range.from === range.to) return formatDay(range.from);
    const sameYear = range.from.slice(0, 4) === range.to.slice(0, 4);
    return `${shortDay(range.from, !sameYear)} – ${shortDay(range.to, true)}`;
  }
  return range.from ? `From ${shortDay(range.from, true)}` : `Up to ${shortDay(range.to!, true)}`;
}

// ---------------------------------------------------------------- equipment & incident references

/** Asset tags (AP-CL-B-03, AP-CANTEEN-01, PC-CL-A-03) and incident numbers (INC-1001) embedded in event details. */
export const REFERENCE_PATTERN = /\b(?:AP|PC|INC)(?:-[A-Z0-9]+)+\b/g;

export const splitReferences = (detail = '') => {
  const parts: { text: string; ref: boolean }[] = [];
  let last = 0;
  for (const m of detail.matchAll(REFERENCE_PATTERN)) {
    if (m.index! > last) parts.push({ text: detail.slice(last, m.index), ref: false });
    parts.push({ text: m[0], ref: true });
    last = m.index! + m[0].length;
  }
  if (last < detail.length) parts.push({ text: detail.slice(last), ref: false });
  return parts;
};

// ---------------------------------------------------------------- filtering

export type AuditFilters = {
  categories: CategoryKey[]; // empty = all
  actor: string; // '' = everyone
  search: string;
};

export const searchableText = (a: AuditEntry) =>
  `${a.action} ${a.actor} ${a.detail} ${categoryLabel(categorize(a.action))}`.toLowerCase();

export function applyFilters(rows: AuditEntry[], f: AuditFilters) {
  const terms = f.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter(
    a =>
      (!f.categories.length || f.categories.includes(categorize(a.action))) &&
      (!f.actor || (a.actor || 'System') === f.actor) &&
      (!terms.length || terms.every(t => searchableText(a).includes(t))),
  );
}

// ---------------------------------------------------------------- exports

export type ExportContext = { range: DayRange; filters: AuditFilters; totalInRange: number };

const slug = (v: string) =>
  v
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);

export function exportBaseName({ range, filters }: ExportContext) {
  const period =
    range.from && range.to
      ? range.from === range.to
        ? range.from
        : `${range.from}_to_${range.to}`
      : range.from
        ? `from_${range.from}`
        : range.to
          ? `to_${range.to}`
          : 'all-time';
  const extra = [
    filters.categories.length === 1
      ? slug(categoryLabel(filters.categories[0]))
      : filters.categories.length
        ? 'multi-category'
        : '',
    filters.actor ? slug(filters.actor) : '',
    filters.search.trim() ? 'search' : '',
  ].filter(Boolean);
  return ['atlas-activity-log', period, ...extra].join('_');
}

export function filterSummary({ range, filters, totalInRange }: ExportContext, exported: number) {
  return [
    ['Date range (MYT)', rangeLabel(range)],
    ['Categories', filters.categories.length ? filters.categories.map(categoryLabel).join(', ') : 'All categories'],
    ['Performed by', filters.actor || 'Everyone'],
    ['Search', filters.search.trim() ? `"${filters.search.trim()}"` : '—'],
    ['Entries', `${exported} of ${totalInRange} in date range`],
  ];
}

export const csvRows = (rows: AuditEntry[]) => [
  ['Date (MYT)', 'Time (MYT)', 'Category', 'Action', 'Performed By', 'Details', 'Timestamp (ISO 8601)'],
  ...rows.map(a => [
    dayKeyOf(a.timestamp),
    formatClock(a.timestamp),
    categoryLabel(categorize(a.action)),
    a.action,
    a.actor || 'System',
    a.detail,
    a.timestamp,
  ]),
];

const esc = (v: unknown) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export function pdfHtml(rows: AuditEntry[], ctx: ExportContext, exportedAt: string) {
  const summary = filterSummary(ctx, rows.length)
    .map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`)
    .join('');
  let lastDay = '';
  const body = rows
    .map(a => {
      const day = dayKeyOf(a.timestamp);
      const head = day !== lastDay ? `<tr class="day"><td colspan="5">${esc(formatDay(day))}</td></tr>` : '';
      lastDay = day;
      return `${head}<tr${isAlertAction(a.action) ? ' class="alert"' : ''}>
        <td class="mono">${esc(formatClock(a.timestamp))}</td>
        <td>${esc(categoryLabel(categorize(a.action)))}</td>
        <td class="strong">${esc(a.action)}</td>
        <td>${esc(a.actor || 'System')}</td>
        <td class="muted">${esc(a.detail)}</td>
      </tr>`;
    })
    .join('');
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>${esc(exportBaseName(ctx))}</title>
<style>
  @page { size: A4 landscape; margin: 12mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { font-family: -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #0f172a; margin: 0; padding: 20px; font-size: 11px; line-height: 1.45; }
  h1 { font-size: 18px; margin: 0 0 2px; }
  .sub { color: #475569; margin-bottom: 14px; display: flex; justify-content: space-between; }
  dl { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; margin: 0 0 14px; padding: 10px 12px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; }
  dt { font-size: 9px; text-transform: uppercase; letter-spacing: .05em; color: #64748b; font-weight: 700; }
  dd { margin: 2px 0 0; font-weight: 600; }
  table { width: 100%; border-collapse: collapse; }
  th { text-align: left; font-size: 9px; text-transform: uppercase; letter-spacing: .05em; color: #475569; background: #f1f5f9; padding: 6px 8px; border-bottom: 1px solid #cbd5e1; }
  td { padding: 5px 8px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
  tr.day td { background: #eef2f7; font-weight: 700; color: #334155; padding-top: 7px; }
  tr.alert td { background: #fef2f2; }
  .mono { font-family: ui-monospace, Menlo, Consolas, monospace; white-space: nowrap; }
  .strong { font-weight: 600; }
  .muted { color: #475569; }
  .foot { margin-top: 14px; color: #64748b; font-size: 9px; display: flex; justify-content: space-between; }
</style></head>
<body>
  <h1>Atlas NetCare — Activity Log</h1>
  <div class="sub"><span>APU Main Campus · All times Asia/Kuala_Lumpur (MYT)</span><span>Exported ${esc(exportedAt)} MYT</span></div>
  <dl>${summary}</dl>
  <table>
    <thead><tr><th style="width:70px">Time</th><th style="width:130px">Category</th><th style="width:170px">Action</th><th style="width:130px">Performed by</th><th>Details</th></tr></thead>
    <tbody>${body}</tbody>
  </table>
  <div class="foot"><span>Atlas NetCare audit trail</span><span>${rows.length} entries</span></div>
</body></html>`;
}
