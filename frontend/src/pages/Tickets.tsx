import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowUpRight, CheckCheck, Plus, Search, Send } from 'lucide-react';
import { useAuth } from '../context';
import { api, errorText } from '../lib/api';
import {
  announceWorkflowChange,
  CATEGORY_LABEL,
  CHECK_LABEL,
  dueInfo,
  DUE_TONE_CLASS,
  NEXT_STEP,
  NOTE_MIN,
  PRIORITY_LABEL,
  SLA_HOURS,
} from '../lib/flow';
import { TicketDetail } from '../components/TicketDetail';
import {
  Button,
  Empty,
  ErrorBox,
  Field,
  Loading,
  Modal,
  PageTitle,
  Select,
  Status,
  useData,
} from '../components/shared';
import { Asset, Priority, Ticket, TicketStatus, User } from '../lib/types';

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
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState('');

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
      <PageTitle
        title={isAdmin ? 'Incident Tickets' : 'My Tickets'}
        subtitle={
          isAdmin
            ? 'Assign new fault reports to an engineer, then verify each fix before closing it.'
            : 'Tickets the administrator assigned to you. Start work, fix the fault, then mark it resolved.'
        }
      >
        {isAdmin && (
          <Button variant="primary" id="new-ticket" onClick={() => setCreating(true)}>
            <Plus size={16} />
            New Ticket
          </Button>
        )}
      </PageTitle>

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

      <div className="listing-toolbar">
        <div className="filter-tabs flex flex-wrap items-center gap-2">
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
        <div className="w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="w-full overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-left text-sm">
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
                      <td className="max-w-[260px] px-4 py-3">
                        <span className="block font-mono text-xs font-bold tracking-wide text-sky-600 dark:text-sky-400">
                          {t.number}
                        </span>
                        <span
                          className="mt-0.5 block truncate text-xs text-slate-500 dark:text-slate-400"
                          title={t.title}
                        >
                          {t.title}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span className="block font-mono text-xs font-medium text-slate-800 dark:text-slate-200">
                          {t.asset_tag}
                        </span>
                        <span className="block text-[11px] text-slate-500">{t.lab_name}</span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <Status value={t.status} id={`ticket-status-${t.id}`} />
                        <span className="mt-1 block text-[11px] text-slate-500">{NEXT_STEP[t.status]}</span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs">
                        <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
                          <span className={`h-1.5 w-1.5 rounded-full ${PRIORITY_DOT[t.priority] || 'bg-slate-400'}`} />
                          {PRIORITY_LABEL[t.priority] || t.priority}
                        </span>
                      </td>
                      <td className={`whitespace-nowrap px-4 py-3 text-xs ${due ? DUE_TONE_CLASS[due.tone] : ''}`}>
                        {due?.text || '—'}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                        {isAdmin
                          ? t.assigned_name || (
                              <span className="font-semibold text-amber-600 dark:text-amber-400">Not assigned</span>
                            )
                          : t.created_by_name || '—'}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <span className="action-btn-uniform inline-flex" aria-hidden>
                          <ArrowUpRight size={15} />
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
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

      {isAdmin && (
        <NewTicketModal
          open={creating}
          onClose={() => setCreating(false)}
          onCreated={(ticket, message) => {
            setCreating(false);
            setNotice(message);
            setTab(ticket.status === 'new' ? 'new' : 'assigned');
            setSelectedId(ticket.id);
            list.load();
          }}
        />
      )}
    </>
  );
}

// ---- Administrator logs a fault directly (phone call, e-mail, monitoring alert) ---------------------------------

type NewProps = { open: boolean; onClose: () => void; onCreated: (t: Ticket, message: string) => void };

function NewTicketModal({ open, onClose, onCreated }: NewProps) {
  const assets = useData<Asset[]>('/assets');
  const users = useData<User[]>('/users');
  const blank = {
    asset_id: '',
    category: 'power',
    title: '',
    description: '',
    priority: 'medium' as Priority,
    assignee_id: '',
  };
  const [form, setForm] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const devices = (assets.data || []).filter(a => !a.archived).sort((a, b) => a.tag.localeCompare(b.tag));
  const engineers = (users.data || []).filter(u => u.role === 'engineer' && u.active);

  useEffect(() => {
    if (open) {
      setForm(blank);
      setError('');
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (form.description.trim().length < NOTE_MIN) {
      setError(`Describe the fault (at least ${NOTE_MIN} characters).`);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const r = await api.post<Ticket>('/tickets', { ...form, assignee_id: form.assignee_id || null });
      announceWorkflowChange();
      const t = r.data;
      onCreated(
        t,
        t.created === false
          ? `${t.asset_tag} already had an open ticket, so your report was added to ${t.number}.`
          : t.assigned_name
            ? `${t.number} created and assigned to ${t.assigned_name}.`
            : `${t.number} created. Assign an engineer when you are ready.`,
      );
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={() => onClose()} title="New Ticket" id="new-ticket-dialog">
      <form onSubmit={submit} className="flex flex-col gap-1">
        <p className="mb-2 text-xs text-slate-500">
          For faults reported by phone or e-mail, or spotted in Network Monitoring. Faults found during inspections
          arrive here on their own.
        </p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Device" id="new-ticket-asset">
            <Select
              id="new-ticket-asset"
              required
              value={form.asset_id}
              onChange={e => {
                const device = devices.find(d => d.id === e.target.value);
                setForm({
                  ...form,
                  asset_id: e.target.value,
                  category: device?.kind === 'AP' ? 'network' : form.category,
                });
              }}
            >
              <option value="">{assets.data ? 'Choose a PC or access point…' : 'Loading…'}</option>
              {devices.map(a => (
                <option key={a.id} value={a.id}>
                  {a.tag} · {a.lab_name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Problem" id="new-ticket-category">
            <Select
              id="new-ticket-category"
              value={form.category}
              onChange={e => setForm({ ...form, category: e.target.value })}
            >
              {Object.entries(CATEGORY_LABEL).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Title" id="new-ticket-title">
          <input
            id="new-ticket-title"
            data-testid="new-ticket-title"
            required
            minLength={4}
            maxLength={150}
            value={form.title}
            onChange={e => setForm({ ...form, title: e.target.value })}
            placeholder={`e.g. ${CHECK_LABEL.network} lost in the lecture theatre`}
          />
        </Field>
        <Field label="What is wrong?" id="new-ticket-description">
          <textarea
            id="new-ticket-description"
            data-testid="new-ticket-description"
            required
            rows={3}
            maxLength={3000}
            value={form.description}
            onChange={e => setForm({ ...form, description: e.target.value })}
            placeholder="Symptoms, who reported it, anything already tried"
            className="resize-none"
          />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Priority" id="new-ticket-priority">
            <Select
              id="new-ticket-priority"
              value={form.priority}
              onChange={e => setForm({ ...form, priority: e.target.value as Priority })}
            >
              {(['high', 'medium', 'low'] as Priority[]).map(p => (
                <option key={p} value={p}>
                  {PRIORITY_LABEL[p]}: fix within {SLA_HOURS[p]}h
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Assign to (optional)" id="new-ticket-assignee">
            <Select
              id="new-ticket-assignee"
              value={form.assignee_id}
              onChange={e => setForm({ ...form, assignee_id: e.target.value })}
            >
              <option value="">Decide later</option>
              {engineers.map(u => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <ErrorBox error={error || assets.error} />
        <div className="mt-2 flex items-center justify-end gap-2.5 border-t border-slate-200 pt-3 dark:border-slate-800">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" id="submit-new-ticket" disabled={busy}>
            <Send size={14} />
            {busy ? 'Saving…' : 'Create Ticket'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
