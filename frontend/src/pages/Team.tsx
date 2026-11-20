import { useState, useEffect, useMemo } from 'react';
import { Plus, Search, UserRoundCog, Lock, Pencil, UserX, UserCheck, Trash2, CheckCheck } from 'lucide-react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { useAuth } from '../context';
import { api, errorText, roleLabel } from '../lib/api';
import { PageTitle, Button, Modal, ErrorBox, Loading, Empty, useData } from '../components/shared';
import { User } from '../lib/types';
import { TeamMemberForm } from '../components/TeamMemberForm';

const ROLE_FILTERS: [string, string][] = [
  ['all', 'All'],
  ['admin', 'Administrators'],
  ['engineer', 'Network Engineers'],
  ['assistant', 'IT Assistants'],
];

const initialsOf = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(part => part[0])
    .slice(0, 2)
    .join('')
    .toUpperCase() || '?';

export function Team() {
  const { user } = useAuth();
  const list = useData<User[]>('/users');
  const [members, setMembers] = useState<any[] | null>(null);
  const [roleFilter, setRoleFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [mode, setMode] = useState<'create' | 'edit' | null>(null);
  const [selected, setSelected] = useState<any>(null);
  const [removing, setRemoving] = useState<any>(null);
  const [error, setError] = useState('');
  const [rowError, setRowError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (Array.isArray(list.data)) setMembers(list.data);
  }, [list.data]);

  useEffect(() => {
    const handleProfileUpdate = (e: any) => {
      const updatedUser = e.detail;
      if (updatedUser && updatedUser.id) {
        setMembers(prev => {
          if (!prev) return prev;
          return prev.map(m => (m.id === updatedUser.id ? { ...m, ...updatedUser } : m));
        });
      }
      list.load();
    };
    window.addEventListener('atlas-user-profile-updated', handleProfileUpdate);
    return () => window.removeEventListener('atlas-user-profile-updated', handleProfileUpdate);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const all = useMemo(() => members || [], [members]);
  const isOwner = (u: any) => u?.id === 'owner';
  const isSelf = (u: any) => u?.id === user.id;
  const isProtected = (u: any) => isOwner(u) || isSelf(u);
  const protectedReason = (u: any) =>
    isOwner(u)
      ? 'Protected · Workspace Owner account cannot be suspended, demoted, or removed'
      : 'Protected · You cannot suspend, demote, or remove your own account';

  const counts = useMemo(
    () => ({
      all: all.length,
      admin: all.filter(u => u.role === 'admin').length,
      engineer: all.filter(u => u.role === 'engineer').length,
      assistant: all.filter(u => u.role === 'assistant').length,
    }),
    [all],
  );

  const rows = all.filter(
    u =>
      (roleFilter === 'all' || u.role === roleFilter) &&
      `${u.name} ${u.email} ${u.role} ${roleLabel(u.role)}`.toLowerCase().includes(search.trim().toLowerCase()),
  );

  const upsertLocal = (row: any) =>
    setMembers(prev => {
      const current = prev || [];
      return current.some(u => u.id === row.id)
        ? current.map(u => (u.id === row.id ? { ...u, ...row } : u))
        : [...current, row];
    });

  const openCreate = () => {
    setSelected(null);
    setMode('create');
  };

  const openEdit = (u: any) => {
    setSelected(u);
    setMode('edit');
  };

  const closeForm = () => {
    setMode(null);
    setSelected(null);
  };

  const toggleStatus = async (u: any) => {
    if (isProtected(u)) return;
    setRowError('');
    try {
      const r = await api.patch(`/users/${u.id}`, { active: !u.active });
      upsertLocal(r.data);
      setNotice(`${r.data.name} is now ${r.data.active ? 'Active' : 'Suspended'}.`);
      list.load();
    } catch (err) {
      setRowError(errorText(err));
    }
  };

  const confirmRemove = async () => {
    if (!removing || isProtected(removing)) return;
    setBusy(true);
    setError('');
    try {
      await api.delete(`/users/${removing.id}`);
      setMembers(prev => (prev || []).filter(u => u.id !== removing.id));
      setNotice(`Removed team member ${removing.name}.`);
      setRemoving(null);
      list.load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageTitle title="Team & Access">
        <Button id="provision-user" variant="primary" onClick={openCreate}>
          <Plus size={16} />
          Add Team Member
        </Button>
      </PageTitle>

      <ErrorBox error={list.error || rowError} retry={list.error ? list.load : undefined} />

      {notice && (
        <div className="success-box" data-testid="user-confirmation">
          <CheckCheck size={16} />
          <span>{notice}</span>
          <button className="text-button" data-testid="dismiss-user-confirmation" onClick={() => setNotice('')}>
            Dismiss
          </button>
        </div>
      )}

      <div className="team-toolbar">
        <div className="search-field">
          <Search size={15} />
          <input
            type="search"
            data-testid="user-search"
            aria-label="Search team members"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search team members by name, email, or role…"
          />
        </div>
        <div className="role-pills" role="group" aria-label="Filter by role">
          {ROLE_FILTERS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              data-testid={`role-filter-${key}`}
              aria-pressed={roleFilter === key}
              className={roleFilter === key ? 'active' : ''}
              onClick={() => setRoleFilter(key)}
            >
              {label}
              <span>{(counts as any)[key]}</span>
            </button>
          ))}
        </div>
      </div>

      {list.busy && !members ? (
        <Loading />
      ) : rows.length ? (
        <div className="table-wrap w-full overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
          <div className="w-full overflow-x-auto">
            <table className="data-table team-table w-full text-left text-sm border-collapse">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800/60 bg-slate-50/50 dark:bg-slate-900/50 text-xs font-semibold tracking-wider text-slate-500 uppercase">
                  <th className="px-5 py-4">TEAM MEMBER</th>
                  <th className="px-5 py-4">EMAIL</th>
                  <th className="px-5 py-4">ASSIGNED ROLE</th>
                  <th className="px-5 py-4">STATUS</th>
                  <th className="px-5 py-4" aria-label="Actions" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {rows.map((u, index) => {
                  const locked = isProtected(u);
                  const isNearBottom = index >= rows.length - 2;
                  return (
                    <tr
                      data-testid={`user-row-${u.id}`}
                      key={u.id}
                      className={`${u.active ? '' : 'is-suspended'} hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors`}
                    >
                      <td className="px-5 py-4">
                        <div className="user-name">
                          <span className="avatar w-9 h-9">{initialsOf(u.name)}</span>
                          <div>
                            <strong>
                              {u.name}
                              {isSelf(u) && <span className="you-badge">you</span>}
                            </strong>
                          </div>
                        </div>
                      </td>
                      <td className="px-5 py-4 text-slate-600 dark:text-slate-400" data-testid={`user-email-${u.id}`}>
                        {u.email}
                      </td>
                      <td className="px-5 py-4">
                        <span className={`role-badge role-${u.role}`} data-testid={`user-role-${u.id}`}>
                          {roleLabel(u.role)}
                        </span>
                      </td>
                      <td className="px-5 py-4">
                        <span
                          className={`member-status ${u.active ? 'active' : 'suspended'}`}
                          data-testid={`user-status-${u.id}`}
                        >
                          <i />
                          {u.active ? 'Active' : 'Suspended'}
                        </span>
                      </td>
                      <td className="px-5 py-4">
                        <DropdownMenu.Root modal={false}>
                          <DropdownMenu.Trigger asChild>
                            <button
                              className="icon-button"
                              title="Manage member"
                              aria-label={`Manage ${u.name}`}
                              data-testid={`edit-user-${u.id}`}
                            >
                              <UserRoundCog size={17} />
                            </button>
                          </DropdownMenu.Trigger>
                          <DropdownMenu.Portal>
                            <DropdownMenu.Content
                              className="member-menu z-50 min-w-[220px] p-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 shadow-xl rounded-xl opacity-100"
                              side={isNearBottom ? 'top' : 'bottom'}
                              align="end"
                              sideOffset={6}
                              collisionPadding={16}
                              avoidCollisions
                            >
                              <DropdownMenu.Label className="member-menu-label px-2.5 py-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                {u.name}
                              </DropdownMenu.Label>
                              <DropdownMenu.Item
                                className="member-menu-item flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80 cursor-pointer outline-none transition-colors"
                                data-testid={`menu-edit-${u.id}`}
                                onSelect={() => openEdit(u)}
                              >
                                <Pencil size={14} /> Edit Member
                              </DropdownMenu.Item>
                              <DropdownMenu.Item
                                className="member-menu-item flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80 cursor-pointer outline-none transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                data-testid={`menu-status-${u.id}`}
                                disabled={locked}
                                title={locked ? protectedReason(u) : undefined}
                                onSelect={() => toggleStatus(u)}
                              >
                                {u.active ? <UserX size={14} /> : <UserCheck size={14} />}
                                {u.active ? 'Suspend Access' : 'Reactivate Access'}
                                {locked && (
                                  <span className="menu-protected ml-auto inline-flex items-center gap-1 text-[10px] font-bold text-amber-500">
                                    <Lock size={11} /> Protected
                                  </span>
                                )}
                              </DropdownMenu.Item>
                              <DropdownMenu.Separator className="member-menu-sep h-px my-1 bg-slate-100 dark:bg-slate-800" />
                              <DropdownMenu.Item
                                className="member-menu-item danger flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer outline-none transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                data-testid={`menu-remove-${u.id}`}
                                disabled={locked}
                                title={locked ? protectedReason(u) : undefined}
                                onSelect={() => {
                                  setError('');
                                  setRemoving(u);
                                }}
                              >
                                <Trash2 size={14} /> Remove Member
                                {locked && (
                                  <span className="menu-protected ml-auto inline-flex items-center gap-1 text-[10px] font-bold text-amber-500">
                                    <Lock size={11} /> Protected
                                  </span>
                                )}
                              </DropdownMenu.Item>
                            </DropdownMenu.Content>
                          </DropdownMenu.Portal>
                        </DropdownMenu.Root>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <Empty text="No team members match your search or role filter." />
      )}

      <Modal
        open={!!mode}
        onClose={(open: boolean) => !open && closeForm()}
        title={mode === 'edit' ? 'Edit Team Member' : 'Add Team Member'}
        id="user-dialog"
      >
        {mode && (
          <TeamMemberForm
            key={selected?.id || 'new'}
            member={mode === 'edit' ? selected : undefined}
            lockRole={mode === 'edit' && isProtected(selected) && selected?.role === 'admin'}
            lockRoleReason={selected ? protectedReason(selected) : undefined}
            existingEmails={all.map(u => u.email || '')}
            onSaved={(row, created) => {
              upsertLocal(row);
              setNotice(
                created
                  ? `Added team member ${row.name} as ${roleLabel(row.role)}.`
                  : `Updated ${row.name} · ${roleLabel(row.role)}.`,
              );
              list.load();
            }}
            onClose={closeForm}
          />
        )}
      </Modal>

      <Modal
        open={!!removing}
        onClose={(open: boolean) => !open && setRemoving(null)}
        title="Remove Team Member"
        id="remove-user-dialog"
      >
        {removing && (
          <div className="flex flex-col gap-4">
            <p
              className="remove-confirm text-sm text-slate-600 dark:text-slate-300"
              data-testid="remove-user-confirm-text"
            >
              Are you sure you want to remove{' '}
              <strong className="font-semibold text-slate-900 dark:text-slate-100">{removing.name}</strong> (
              {roleLabel(removing.role)} · {removing.scope})? Their upcoming shifts will be cancelled; past tickets and
              inspection records are kept for audit.
            </p>
            <ErrorBox error={error} />
            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
              <Button type="button" variant="outline" id="cancel-remove-user" onClick={() => setRemoving(null)}>
                Cancel
              </Button>
              <Button variant="danger" id="confirm-remove-user" disabled={busy} onClick={confirmRemove}>
                <Trash2 size={14} /> {busy ? 'Removing…' : 'Remove Member'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
