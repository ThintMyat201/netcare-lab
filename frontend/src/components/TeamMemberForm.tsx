import React, { useMemo, useState } from 'react';
import { Check, Copy, Eye, EyeOff, Save, UserPlus, Wand2 } from 'lucide-react';
import { api, errorText, roleLabel } from '../lib/api';
import { Button, ErrorBox, Field, Select } from './shared';
import { User } from '../lib/types';

type Role = 'assistant' | 'engineer' | 'admin';

// Mirrors the roles accepted by backend/team.py UserInput.
const ROLES: Role[] = ['assistant', 'engineer', 'admin'];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PASSWORD_MIN = 10;
const PASSWORD_MAX_BYTES = 72; // bcrypt limit enforced by the API
const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%*?';

const generatePassword = (length = 14) => {
  const bytes = new Uint32Array(length);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, n => PASSWORD_ALPHABET[n % PASSWORD_ALPHABET.length]).join('');
};

const byteLength = (value: string) => new TextEncoder().encode(value).length;

const inputClass =
  'w-full rounded-lg px-3.5 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-blue-500 aria-[invalid=true]:border-red-500';

type Props = {
  /** The member being edited. Omit to add a new member. */
  member?: User;
  /** Edit only: the role can't be changed (workspace owner / your own admin account). */
  lockRole?: boolean;
  /** Edit only: tooltip on the locked role field. */
  lockRoleReason?: string;
  /** Emails already in use, for an instant duplicate check (the API re-checks). */
  existingEmails: string[];
  /** Called as soon as the account is created or updated, so the parent can update its list. */
  onSaved: (user: User, created: boolean) => void;
  /** Called when the admin cancels or finishes. */
  onClose: () => void;
};

export function TeamMemberForm({ member, lockRole = false, lockRoleReason, existingEmails, onSaved, onClose }: Props) {
  const isEdit = !!member;
  const [name, setName] = useState(member?.name || '');
  const [email, setEmail] = useState(member?.email || '');
  const [role, setRole] = useState<Role>((member?.role as Role) || 'assistant');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [handoff, setHandoff] = useState<{ user: User; password: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const emailNormalized = email.trim().toLowerCase();
  const ownEmail = member?.email?.toLowerCase();
  const taken = useMemo(
    () => new Set(existingEmails.map(e => e.toLowerCase()).filter(e => e !== ownEmail)),
    [existingEmails, ownEmail],
  );

  const errors = {
    name: name.trim().length < 2 ? 'Enter a full name (at least 2 characters).' : '',
    email: !emailNormalized
      ? 'Enter an email address.'
      : !EMAIL_PATTERN.test(emailNormalized)
        ? 'Enter a valid email address.'
        : taken.has(emailNormalized)
          ? 'This email already has an account.'
          : '',
    // Editing: a blank password keeps the current one.
    password:
      isEdit && !password
        ? ''
        : password.length < PASSWORD_MIN
          ? `Password must be at least ${PASSWORD_MIN} characters.`
          : byteLength(password) > PASSWORD_MAX_BYTES
            ? 'Password is too long (72 bytes maximum).'
            : '',
  };
  const shown = (key: keyof typeof errors) => (touched[key] ? errors[key] : '');
  const isValid = !errors.name && !errors.email && !errors.password;
  const touch = (key: keyof typeof errors) => () => setTouched(t => ({ ...t, [key]: true }));

  const fillGeneratedPassword = () => {
    setPassword(generatePassword());
    setShowPassword(true);
    setTouched(t => ({ ...t, password: true }));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched({ name: true, email: true, password: true });
    if (!isValid) return;
    setBusy(true);
    setError('');
    try {
      const payload = {
        name: name.trim(),
        email: emailNormalized,
        ...(lockRole ? {} : { role }),
        ...(password ? { password } : {}),
      };
      const r = isEdit
        ? await api.patch<User>(`/users/${member!.id}`, payload)
        : await api.post<User>('/users', payload);
      onSaved(r.data, !isEdit);
      if (password) setHandoff({ user: r.data, password });
      else onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  if (handoff) {
    const credentials = `Atlas NetCare sign-in\nEmail: ${handoff.user.email}\nPassword: ${handoff.password}`;
    const copy = async () => {
      try {
        await navigator.clipboard.writeText(credentials);
        setCopied(true);
      } catch {
        setCopied(false);
      }
    };
    return (
      <div className="flex flex-col gap-4 text-slate-900 dark:text-slate-100" data-testid="user-credentials">
        <div className="success-box">
          <Check size={16} />
          <span>
            {isEdit
              ? `${handoff.user.name}'s details and password were updated.`
              : `${handoff.user.name} was added as ${roleLabel(handoff.user.role)}.`}
          </span>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-3.5 text-sm">
          <dt className="text-slate-500">Email</dt>
          <dd className="font-medium break-all">{handoff.user.email}</dd>
          <dt className="text-slate-500">Password</dt>
          <dd className="font-mono break-all" data-testid="credentials-password">
            {handoff.password}
          </dd>
        </dl>
        <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
          <Button type="button" variant="outline" id="copy-credentials" onClick={copy}>
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {copied ? 'Copied' : 'Copy Details'}
          </Button>
          <Button type="button" variant="primary" id="finish-user-form" onClick={onClose}>
            Done
          </Button>
        </div>
      </div>
    );
  }

  const errorLine = (key: keyof typeof errors) =>
    shown(key) ? (
      <p id={`user-${key}-error`} data-testid={`user-${key}-error`} className="field-error text-xs text-red-500 mt-1">
        {shown(key)}
      </p>
    ) : null;

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4 text-slate-900 dark:text-slate-100">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <Field label="Full Name" id="user-name">
            <input
              id="user-name"
              data-testid="user-name"
              autoComplete="off"
              maxLength={80}
              value={name}
              aria-invalid={!!shown('name')}
              aria-describedby={shown('name') ? 'user-name-error' : undefined}
              onChange={e => setName(e.target.value)}
              onBlur={touch('name')}
              placeholder="e.g. Aisyah Rahman"
              className={inputClass}
            />
          </Field>
          {errorLine('name')}
        </div>

        <div>
          <Field label="Email Address" id="user-email">
            <input
              type="email"
              id="user-email"
              data-testid="user-email"
              autoComplete="off"
              value={email}
              aria-invalid={!!shown('email')}
              aria-describedby={shown('email') ? 'user-email-error' : undefined}
              onChange={e => setEmail(e.target.value)}
              onBlur={touch('email')}
              placeholder="name@apu.edu.my"
              className={inputClass}
            />
          </Field>
          {errorLine('email')}
        </div>

        <Field label="Assigned Role" id="user-role">
          <Select
            id="user-role"
            value={role}
            disabled={lockRole}
            title={lockRole ? lockRoleReason : undefined}
            onChange={e => setRole(e.target.value as Role)}
            className={inputClass}
          >
            {ROLES.map(r => (
              <option key={r} value={r}>
                {roleLabel(r)}
              </option>
            ))}
          </Select>
        </Field>

        <div>
          <Field label="Password" id="user-password">
            <div className="flex gap-2">
              <div className="relative flex-1">
                <input
                  type={showPassword ? 'text' : 'password'}
                  id="user-password"
                  data-testid="user-password"
                  autoComplete="new-password"
                  value={password}
                  aria-invalid={!!shown('password')}
                  aria-describedby={shown('password') ? 'user-password-error' : undefined}
                  onChange={e => setPassword(e.target.value)}
                  onBlur={touch('password')}
                  placeholder={isEdit ? 'Leave blank to keep current' : `At least ${PASSWORD_MIN} characters`}
                  className={`${inputClass} pr-9 font-mono`}
                />
                <button
                  type="button"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  onClick={() => setShowPassword(v => !v)}
                >
                  {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
              <Button
                type="button"
                variant="outline"
                id="generate-password"
                title="Generate password"
                aria-label="Generate password"
                onClick={fillGeneratedPassword}
              >
                <Wand2 size={14} />
              </Button>
            </div>
          </Field>
          {errorLine('password')}
        </div>
      </div>

      <ErrorBox error={error} />

      <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
        <Button type="button" variant="outline" id="cancel-user-form" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" id="save-user" type="submit" disabled={busy}>
          {isEdit || busy ? <Save size={14} /> : <UserPlus size={14} />}
          {busy ? 'Saving…' : isEdit ? 'Save Changes' : 'Add Team Member'}
        </Button>
      </div>
    </form>
  );
}
