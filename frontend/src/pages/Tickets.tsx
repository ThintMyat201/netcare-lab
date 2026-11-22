import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowUpRight, CheckCheck, Search, Trash2 } from 'lucide-react';
import { api, errorText } from '../lib/api';
import { useAuth } from '../context';
import { dueInfo, DUE_TONE_CLASS, NEXT_STEP, PRIORITY_LABEL } from '../lib/flow';
import { TicketDetail } from '../components/TicketDetail';
import { Button, Empty, ErrorBox, Loading, Modal, PageTitle, Status, useData } from '../components/shared';
import { Ticket, TicketStatus } from '../lib/types';

type Tab = { key: string; label: string; hint?: string; match: (t: Ticket) => boolean };

const has =
  (...statuses: TicketStatus[]) =>
  (t: Ticket) =>
    statuses.includes(t.status);

/** Administrators: one tab per step, the two that need them first. */
const ADMIN_TABS: Tab[] = [
  { key: 'open', label: 'All open', match: t => t.status !== 'closed' },
  { key: 'new', label: 'New', hint: 'assign', match: has('new') },
  { key: 'assigned', label: 'Assigned', match: has('assigned') },
  { key: 'in_progress', label: 'In Progress', match: has('in_progress') },
  { key: 'resolved', label: 'Resolved', hint: 'verify', match: has('resolved') },
  { key: 'closed', label: 'Closed', match: has('closed') },
];

/** Engineers: their own work. */
const ENGINEER_TABS: Tab[] = [
  { key: 'todo', label: 'To do', match: has('assigned', 'in_progress') },
  { key: 'resolved', label: 'Waiting for verification', match: has('resolved') },
  { key: 'closed', label: 'Closed', match: has('closed') },
  { key: 'all', label: 'All', match: () => true },
];

const PRIORITY_DOT: Record<string, string> = { high: 'bg-rose-500', medium: 'bg-amber-500', low: 'bg-sky-500' };

export default function Tickets() {
  const { user } = useAuth();
  const isAdmin = user.role === 'admin';
  const [params, setParams] = useSearchParams();
  const list = useData<Ticket[]>('/tickets');
  const tabs = isAdmin ? ADMIN_TABS : ENGINEER_TABS;
  const [tab, setTab] = useState(() => {
    const asked = params.get('tab');
    return tabs.some(t => t.key === asked) ? (asked as string) : tabs[0].key;
  });
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(params.get('ticket'));
  const [notice, setNotice] = useState('');
  const [deleting, setDeleting] = useState<Ticket | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const confirmDelete = async () => {
    if (!deleting) return;
    setDeleteBusy(true);
    setDeleteError('');
    try {
      await api.delete(`/tickets/${deleting.id}`);
      list.setData(rows => rows && rows.filter(t => t.id !== deleting.id));
      setNotice(`${deleting.number} deleted.`);
      setDeleting(null);
    } catch (e) {
      setDeleteError(errorText(e));
    } finally {
      setDeleteBusy(false);
    }
  };

  useEffect(() => {
    const refresh = () => list.load();
    window.addEventListener('atlas-workflow-updated', refresh);
    return () => window.removeEventListener('atlas-workflow-updated', refresh);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Links such as /tickets?ticket=<id> or ?tab=resolved (dashboard, bell, checklist) open the right view.
  useEffect(() => {
    const asked = params.get('ticket');
    if (asked) setSelectedId(asked);
    const askedTab = params.get('tab');
    if (askedTab && tabs.some(t => t.key === askedTab)) setTab(askedTab);
  }, [params]); // eslint-disable-line react-hooks/exhaustive-deps

  const tickets = useMemo(() => list.data || [], [list.data]);
  const selected = tickets.find(t => t.id === selectedId || t.number === selectedId) || null;
  const current = tabs.find(t => t.key === tab) || tabs[0];
  const query = search.trim().toLowerCase();
  const rows = tickets.filter(
    t =>
      current.match(t) &&
      `${t.number} ${t.title} ${t.asset_tag} ${t.lab_name} ${t.assigned_name || ''}`.toLowerCase().includes(query),
  );

  // How many tickets each engineer still has to do, shown when the administrator picks one.
  const workload = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const t of tickets) {
      if (t.assigned_to && (t.status === 'assigned' || t.status === 'in_progress')) {
        counts[t.assigned_to] = (counts[t.assigned_to] || 0) + 1;
      }
    }
    return counts;
  }, [tickets]);

  const closeDetail = () => {
    setSelectedId(null);
    if (params.has('ticket')) {
      const next = new URLSearchParams(params);
      next.delete('ticket');
      setParams(next, { replace: true });
    }
  };

  return (
    <>
      <PageTitle title={isAdmin ? 'Incident Tickets' : 'My Tickets'} />

      <ErrorBox error={list.error} retry={list.load} />
      {notice && (
        <div className="success-box" data-testid="ticket-notice">
          <CheckCheck size={17} />
          <span>{notice}</span>
          <button className="text-button" data-testid="dismiss-ticket-notice" onClick={() => setNotice('')}>
            Dismiss
          </button>
        </div>
      )}

      <div className="listing-toolbar tickets-toolbar">
        <div className="filter-tabs no-scrollbar flex items-center gap-2">
          {tabs.map(t => {
            const count = tickets.filter(t.match).length;
            return (
              <button
                key={t.key}
                data-testid={`ticket-tab-${t.key}`}
                className={`border-0 ${tab === t.key ? 'active' : ''}`}
                onClick={() => setTab(t.key)}
                title={t.hint ? `Needs you: ${t.hint}` : undefined}
              >
                {t.label}
                {t.hint && count > 0 && (
                  <em className="ml-1 rounded bg-amber-500/15 px-1 text-[10px] font-bold not-italic uppercase text-amber-600 dark:text-amber-400">
                    {t.hint}
                  </em>
                )}
                <span>{count}</span>
              </button>
            );
          })}
        </div>
        <div className="search-field">
          <Search size={16} />
          <input
            data-testid="ticket-search"
            placeholder="Search number, device, lab or engineer…"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>
      </div>

      {list.busy && !list.data ? (
        <Loading />
      ) : rows.length ? (
        <>
          <TicketCards
            rows={rows}
            isAdmin={isAdmin}
            onOpen={setSelectedId}
            onDelete={t => {
              setDeleteError('');
              setDeleting(t);
            }}
          />
          {/* Desktop (1024px and wider): the full table. Smaller screens get the cards above. */}
          <div className="hidden w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:block">
            <div className="w-full overflow-x-auto">
              <table className="ticket-list-table w-full min-w-[720px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-100 bg-slate-50/50 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800/60 dark:bg-slate-900/50">
                    <th className="px-4 py-3">Ticket</th>
                    <th className="px-4 py-3">Device</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Priority</th>
                    <th className="px-4 py-3">Due</th>
                    <th className="px-4 py-3">{isAdmin ? 'Engineer' : 'Reported by'}</th>
                    <th className="px-4 py-3 text-right">Open</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                  {rows.map(t => {
                    const due = dueInfo(t);
                    return (
                      <tr
                        key={t.id}
                        data-testid={`ticket-row-${t.id}`}
                        onClick={() => setSelectedId(t.id)}
                        className="cursor-pointer transition-colors hover:bg-slate-50/50 dark:hover:bg-slate-800/30"
                      >
                        {/* Width caps sit on the text, not the cell: browsers treat max-width on a cell as a fixed width. */}
                        <td className="min-w-[170px] px-4 py-3">
                          <span className="block font-mono text-xs font-bold tracking-wide text-sky-600 dark:text-sky-400">
                            {t.number}
                          </span>
                          <span className="mt-0.5 block max-w-[320px] break-words text-xs text-slate-500 dark:text-slate-400">
                            {t.title}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <span className="block font-mono text-xs font-medium text-slate-800 dark:text-slate-200">
                            {t.asset_tag}
                          </span>
                          <span className="block text-[11px] text-slate-500">{t.lab_name}</span>
                        </td>
                        <td className="min-w-[130px] px-4 py-3">
                          <span className="whitespace-nowrap">
                            <Status value={t.status} id={`ticket-status-${t.id}`} />
                          </span>
                          <span className="mt-1 block text-[11px] text-slate-500">{NEXT_STEP[t.status]}</span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-xs">
                          <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${PRIORITY_DOT[t.priority] || 'bg-slate-400'}`}
                            />
                            {PRIORITY_LABEL[t.priority] || t.priority}
                          </span>
                        </td>
                        <td className={`whitespace-nowrap px-4 py-3 text-xs ${due ? DUE_TONE_CLASS[due.tone] : ''}`}>
                          {due?.text || '—'}
                        </td>
                        <td className="min-w-[110px] px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                          <span className="block max-w-[180px] break-words">
                            {isAdmin
                              ? t.assigned_name || (
                                  <span className="font-semibold text-amber-600 dark:text-amber-400">Not assigned</span>
                                )
                              : t.created_by_name || '—'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <span className="inline-flex items-center gap-1.5">
                            {isAdmin && t.status === 'closed' && (
                              <button
                                type="button"
                                className="action-btn-uniform action-btn-danger inline-flex"
                                data-testid={`delete-ticket-${t.id}`}
                                title={`Delete ${t.number}`}
                                aria-label={`Delete ${t.number}`}
                                onClick={e => {
                                  e.stopPropagation();
                                  setDeleteError('');
                                  setDeleting(t);
                                }}
                              >
                                <Trash2 size={15} />
                              </button>
                            )}
                            <span className="action-btn-uniform inline-flex" aria-hidden>
                              <ArrowUpRight size={15} />
                            </span>
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        <Empty
          text={
            isAdmin
              ? tab === 'new'
                ? 'No new fault reports. Nothing waiting to be assigned.'
                : tab === 'resolved'
                  ? 'No fixes waiting for verification.'
                  : 'No tickets here.'
              : tab === 'todo'
                ? 'Nothing assigned to you right now.'
                : 'No tickets here.'
          }
        />
      )}

      <Modal
        open={!!selected}
        onClose={closeDetail}
        id="ticket-detail-dialog"
        title={
          selected ? (
            <div className="flex flex-col pr-6">
              <div className="flex items-center gap-2.5">
                <span className="rounded border border-slate-200 bg-slate-100 px-2 py-0.5 font-mono text-xs font-bold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  {selected.number}
                </span>
                <Status value={selected.status} id="detail-ticket-status" />
              </div>
              <h3 data-testid="detail-ticket-title" className="mt-2 text-lg font-semibold leading-snug">
                {selected.title}
              </h3>
            </div>
          ) : (
            'Ticket'
          )
        }
      >
        {selected && (
          <TicketDetail
            key={selected.id}
            ticket={selected}
            user={user}
            workload={workload}
            onUpdated={(ticket, message) => {
              list.setData(rows => rows && rows.map(t => (t.id === ticket.id ? ticket : t)));
              setNotice(message);
              list.load();
            }}
            onClose={closeDetail}
          />
        )}
      </Modal>

      <Modal
        open={!!deleting}
        onClose={() => !deleteBusy && setDeleting(null)}
        id="delete-ticket-dialog"
        title={deleting ? `Delete ${deleting.number}?` : 'Delete ticket'}
      >
        {deleting && (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-slate-700 dark:text-slate-300">
              {deleting.asset_tag} · {deleting.title}
            </p>
            <p className="text-xs text-slate-500">This cannot be undone.</p>
            <ErrorBox error={deleteError} />
            <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 pt-3 dark:border-slate-800">
              <Button
                variant="outline"
                id="delete-ticket-cancel"
                disabled={deleteBusy}
                onClick={() => setDeleting(null)}
              >
                Cancel
              </Button>
              <button
                type="button"
                data-testid="delete-ticket-confirm"
                disabled={deleteBusy}
                onClick={confirmDelete}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                <Trash2 size={14} /> {deleteBusy ? 'Deleting…' : 'Delete'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}

type CardProps = {
  rows: Ticket[];
  isAdmin: boolean;
  onOpen: (id: string) => void;
  onDelete: (ticket: Ticket) => void;
};

/** Phones and tablets (below 1024px): one card per ticket instead of a table that would scroll sideways. */
function TicketCards({ rows, isAdmin, onOpen, onDelete }: CardProps) {
  return (
    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:hidden" data-testid="ticket-cards">
      {rows.map(t => {
        const due = dueInfo(t);
        const person = isAdmin ? t.assigned_name : t.created_by_name;
        return (
          <li
            key={t.id}
            className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900"
          >
            <button
              type="button"
              data-testid={`ticket-card-${t.id}`}
              onClick={() => onOpen(t.id)}
              className="flex flex-1 flex-col gap-3 p-4 text-left transition-colors hover:bg-slate-50/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500 dark:hover:bg-slate-800/30"
            >
              <span className="flex items-start justify-between gap-3">
                <span className="min-w-0">
                  <span className="block font-mono text-xs font-bold tracking-wide text-sky-600 dark:text-sky-400">
                    {t.number}
                  </span>
                  <span className="mt-1 block break-words text-sm font-semibold leading-snug text-slate-900 dark:text-slate-100">
                    {t.title}
                  </span>
                </span>
                <span className="shrink-0">
                  <Status value={t.status} id={`ticket-card-status-${t.id}`} />
                </span>
              </span>

              <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs">
                <span className="font-mono font-medium text-slate-800 dark:text-slate-200">{t.asset_tag}</span>
                <span className="text-slate-500">{t.lab_name}</span>
              </span>

              <span className="grid grid-cols-3 gap-2 border-t border-slate-100 pt-3 text-xs dark:border-slate-800/60">
                <span className="min-w-0">
                  <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Priority
                  </span>
                  <span className="mt-0.5 inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
                    <span className={`h-1.5 w-1.5 rounded-full ${PRIORITY_DOT[t.priority] || 'bg-slate-400'}`} />
                    {PRIORITY_LABEL[t.priority] || t.priority}
                  </span>
                </span>
                <span className="min-w-0">
                  <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500">Due</span>
                  <span className={`mt-0.5 block break-words font-medium ${due ? DUE_TONE_CLASS[due.tone] : ''}`}>
                    {due?.text || '—'}
                  </span>
                </span>
                <span className="min-w-0">
                  <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    {isAdmin ? 'Engineer' : 'Reported by'}
                  </span>
                  <span className="mt-0.5 block break-words font-medium text-slate-700 dark:text-slate-300">
                    {person ||
                      (isAdmin ? <span className="text-amber-600 dark:text-amber-400">Not assigned</span> : '—')}
                  </span>
                </span>
              </span>

              <span className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                <span className="min-w-0 break-words">{NEXT_STEP[t.status]}</span>
                <ArrowUpRight size={15} className="shrink-0" aria-hidden />
              </span>
            </button>

            {isAdmin && t.status === 'closed' && (
              <span className="flex justify-end border-t border-slate-100 px-4 py-2 dark:border-slate-800/60">
                <button
                  type="button"
                  className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/10"
                  data-testid={`delete-ticket-card-${t.id}`}
                  aria-label={`Delete ${t.number}`}
                  onClick={() => onDelete(t)}
                >
                  <Trash2 size={14} /> Delete
                </button>
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
