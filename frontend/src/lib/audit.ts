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
