import { Search, X } from 'lucide-react';
import { Select } from './shared';
import { AuditFilters, CATEGORIES, CategoryKey, DayRange, RANGE_PRESETS, RangePreset, todayKey } from '../lib/audit';

type Props = {
  preset: RangePreset;
  onPresetChange: (preset: RangePreset) => void;
  custom: DayRange;
  onCustomChange: (range: DayRange) => void;
  filters: AuditFilters;
  onFiltersChange: (filters: AuditFilters) => void;
  /** Event count per category within the loaded date range. */
  categoryCounts: Record<CategoryKey, number>;
  /** People who appear in the loaded date range, with their event counts. */
  actors: { name: string; count: number }[];
  disabled?: boolean;
};

export function ActivityLogFilters({
  preset,
  onPresetChange,
  custom,
  onCustomChange,
  filters,
  onFiltersChange,
  categoryCounts,
  actors,
  disabled,
}: Props) {
  const today = todayKey();
  const set = (patch: Partial<AuditFilters>) => onFiltersChange({ ...filters, ...patch });
  const toggleCategory = (key: CategoryKey) =>
    set({
      categories: filters.categories.includes(key)
        ? filters.categories.filter(c => c !== key)
        : [...filters.categories, key],
    });

  return (
    <section className="flex flex-col gap-3 mb-4" aria-label="Activity log filters">
      <div className="flex flex-wrap items-end gap-3">
        <div className="search-field flex-1 min-w-[220px] !max-w-none">
          <Search size={15} />
          <input
            type="search"
            data-testid="audit-search"
            aria-label="Search activity"
            value={filters.search}
            onChange={e => set({ search: e.target.value })}
            onKeyDown={e => e.key === 'Escape' && set({ search: '' })}
            placeholder="Search actions, people, equipment tags or incident numbers…"
          />
          {filters.search && (
            <button
              type="button"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              aria-label="Clear search"
              onClick={() => set({ search: '' })}
            >
              <X size={14} />
            </button>
          )}
        </div>

        <label className="flex flex-col gap-1 w-44">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Date range</span>
          <Select
            id="audit-range"
            value={preset}
            onChange={e => onPresetChange(e.target.value as RangePreset)}
            disabled={disabled}
          >
            {RANGE_PRESETS.map(p => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </Select>
        </label>

        {preset === 'custom' && (
          <>
            <label className="flex flex-col gap-1 w-40">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">From</span>
              <input
                type="date"
                data-testid="audit-from"
                value={custom.from || ''}
                max={custom.to || today}
                onChange={e => onCustomChange({ ...custom, from: e.target.value || undefined })}
              />
            </label>
            <label className="flex flex-col gap-1 w-40">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">To</span>
              <input
                type="date"
                data-testid="audit-to"
                value={custom.to || ''}
                min={custom.from}
                max={today}
                onChange={e => onCustomChange({ ...custom, to: e.target.value || undefined })}
              />
            </label>
          </>
        )}

        <label className="flex flex-col gap-1 w-52">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Performed by</span>
          <Select
            id="audit-actor"
            value={filters.actor}
            onChange={e => set({ actor: e.target.value })}
            disabled={disabled}
          >
            <option value="">Everyone</option>
            {filters.actor && !actors.some(a => a.name === filters.actor) && (
              <option value={filters.actor}>{filters.actor} (0)</option>
            )}
            {actors.map(a => (
              <option key={a.name} value={a.name}>
                {a.name} ({a.count})
              </option>
            ))}
          </Select>
        </label>
      </div>

      <div className="role-pills" role="group" aria-label="Filter by category">
        <button
          type="button"
          data-testid="audit-category-all"
          aria-pressed={!filters.categories.length}
          className={!filters.categories.length ? 'active' : ''}
          onClick={() => set({ categories: [] })}
        >
          All categories
        </button>
        {CATEGORIES.map(c => {
          const active = filters.categories.includes(c.key);
          const count = categoryCounts[c.key] || 0;
          return (
            <button
              key={c.key}
              type="button"
              data-testid={`audit-category-${c.key}`}
              aria-pressed={active}
              className={`${active ? 'active' : ''} ${!count && !active ? 'opacity-50' : ''}`}
              onClick={() => toggleCategory(c.key)}
            >
              {c.label}
              <span>{count}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
