import React, { useState, useEffect } from 'react';
import { Eye, EyeOff, LoaderCircle, AlertCircle, LogOut } from 'lucide-react';
import { Modal } from './shared';
import { useAuth } from '../context';
import { api, errorText } from '../lib/api';
import { toast } from 'sonner';

interface UserProfileModalProps {
  open: boolean;
  onClose: () => void;
}

const roleLabel = (role?: string) => {
  if (role === 'admin') return 'Administrator';
  if (role === 'engineer') return 'Network Engineer';
  if (role === 'assistant') return 'IT Assistant';
  return role || 'Staff';
};

export const UserProfileModal: React.FC<UserProfileModalProps> = ({ open, onClose }) => {
  const { user, setUser, updateUser, logout } = useAuth();

  const [formName, setFormName] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [changingPassword, setChangingPassword] = useState(false);

  const [saving, setSaving] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState('');

  // Reset / populate form when modal opens or user changes
  useEffect(() => {
    if (open && user) {
      setFormName(user.name || '');
      setFormEmail(user.email || '');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setChangingPassword(false);
      setError('');
    }
  }, [open, user]);

  if (!user) return null;

  // Derive dynamic initials from live typed name
  const initials =
    (formName || user.name || 'User')
      .trim()
      .split(/\s+/)
      .map((s: string) => s[0]?.toUpperCase())
      .filter(Boolean)
      .slice(0, 2)
      .join('') || 'U';

  const handleSignOut = async () => {
    setSigningOut(true);
    setError('');
    try {
      await logout();
      onClose();
    } catch (err) {
      setError(errorText(err) || 'Failed to sign out.');
      setSigningOut(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const trimmedName = formName.trim();
    const trimmedEmail = formEmail.trim();

    // 1. Validation
    if (!trimmedName) {
      setError('Full Name is required.');
      return;
    }

    if (!trimmedEmail) {
      setError('Email Address is required.');
      return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(trimmedEmail)) {
      setError('Please provide a valid email address.');
      return;
    }

    const isChangingPassword = Boolean(newPassword || confirmPassword);
    if (isChangingPassword) {
      if (!currentPassword) {
        setError('Current Password is required to change your password.');
        return;
      }
      if (newPassword.length < 6) {
        setError('New Password must be at least 6 characters.');
        return;
      }
      if (newPassword !== confirmPassword) {
        setError('New Password and Confirm New Password do not match.');
        return;
      }
    }

    setSaving(true);
    try {
      const payload: { name: string; email: string; current_password?: string; new_password?: string } = {
        name: trimmedName,
        email: trimmedEmail,
      };

      if (isChangingPassword) {
        payload.current_password = currentPassword;
        payload.new_password = newPassword;
      }

      // Call profile patch API
      let updatedUser = { ...user, name: trimmedName, email: trimmedEmail };
      try {
        const res = await api.patch('/auth/profile', payload);
        if (res.data) {
          updatedUser = { ...user, ...res.data };
        }
      } catch (err) {
        // Fallback: If direct /auth/profile is not available in mock/demo, also try /users/{id}
        if (user.role === 'admin' && user.id) {
          try {
            const adminPatch: { name: string; email: string; password?: string } = {
              name: trimmedName,
              email: trimmedEmail,
            };
            if (isChangingPassword) adminPatch.password = newPassword;
            const res = await api.patch(`/users/${user.id}`, adminPatch);
            if (res.data) updatedUser = { ...user, ...res.data };
          } catch {
            throw err;
          }
        } else {
          throw err;
        }
      }

      // 2. Immediately update active user in global state & localStorage
      if (setUser) setUser(updatedUser);
      else if (updateUser) updateUser(updatedUser);
      try {
        localStorage.setItem('atlas_current_user', JSON.stringify(updatedUser));
      } catch {
        // ignore storage quota
      }

      // 3. Broadcast events to sync Team & Access (/users) and Activity Log (/audit)
      window.dispatchEvent(
        new CustomEvent('atlas-user-profile-updated', {
          detail: updatedUser,
        }),
      );
      window.dispatchEvent(new CustomEvent('atlas-workflow-updated'));

      // 4. Show success toast notification
      const successMsg = isChangingPassword
        ? 'Account details and password updated successfully.'
        : 'Profile details updated successfully.';
      toast.success(successMsg);

      // Close modal
      onClose();
    } catch (err) {
      setError(errorText(err) || 'Failed to update profile. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="My Profile" id="user-profile-dialog">
      <div className="flex flex-col gap-5 text-slate-900 dark:text-slate-100">
        <div className="flex items-center gap-3.5">
          <span
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-blue-600 text-base font-bold text-white"
            data-testid="profile-initials-badge"
          >
            {initials}
          </span>
          <div className="min-w-0">
            <p className="truncate text-base font-semibold" data-testid="profile-display-name">
              {formName || user.name}
            </p>
            <p className="truncate text-sm text-slate-500 dark:text-slate-400">
              {roleLabel(user.role)}
              {user.scope ? ` · ${user.scope}` : ''}
            </p>
          </div>
        </div>

        {error && (
          <div
            className="flex items-start gap-2 rounded-lg bg-rose-50 p-3 text-xs text-rose-700 dark:bg-rose-950/30 dark:text-rose-300"
            role="alert"
            data-testid="profile-error-alert"
          >
            <AlertCircle size={15} className="mt-0.5 shrink-0" />
            <span className="flex-1">{error}</span>
          </div>
        )}

        <form onSubmit={handleSaveProfile} className="flex flex-col gap-4" noValidate>
          <ProfileField id="profile-full-name" label="Full name">
            <input
              id="profile-full-name"
              data-testid="profile-full-name-input"
              type="text"
              required
              value={formName}
              onChange={e => setFormName(e.target.value)}
              className={INPUT}
            />
          </ProfileField>
          <ProfileField id="profile-email" label="Email">
            <input
              id="profile-email"
              data-testid="profile-email-input"
              type="email"
              required
              value={formEmail}
              onChange={e => setFormEmail(e.target.value)}
              className={INPUT}
            />
          </ProfileField>

          {changingPassword ? (
            <div className="flex flex-col gap-4 border-t border-slate-200 pt-4 dark:border-slate-800">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">Change password</span>
                <button
                  type="button"
                  className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                  onClick={() => {
                    setChangingPassword(false);
                    setCurrentPassword('');
                    setNewPassword('');
                    setConfirmPassword('');
                  }}
                >
                  Don&apos;t change
                </button>
              </div>
              <PasswordField
                id="profile-current-password"
                label="Current password"
                value={currentPassword}
                onChange={setCurrentPassword}
                autoComplete="current-password"
              />
              <PasswordField
                id="profile-new-password"
                label="New password"
                value={newPassword}
                onChange={setNewPassword}
                autoComplete="new-password"
                placeholder="At least 6 characters"
              />
              <PasswordField
                id="profile-confirm-password"
                label="Confirm new password"
                value={confirmPassword}
                onChange={setConfirmPassword}
                autoComplete="new-password"
              />
            </div>
          ) : (
            <button
              type="button"
              data-testid="profile-change-password"
              className="self-start text-sm font-medium text-blue-600 hover:underline dark:text-blue-400"
              onClick={() => setChangingPassword(true)}
            >
              Change password
            </button>
          )}

          <div className="flex items-center justify-between border-t border-slate-200 pt-4 dark:border-slate-800">
            <button
              type="button"
              id="logout-button"
              data-testid="logout-button"
              onClick={handleSignOut}
              disabled={saving || signingOut}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-rose-600 hover:text-rose-700 disabled:opacity-50 dark:text-rose-400 dark:hover:text-rose-300"
            >
              {signingOut ? <LoaderCircle size={15} className="animate-spin" /> : <LogOut size={15} />}
              {signingOut ? 'Signing out…' : 'Sign out'}
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="profile-cancel-button"
                onClick={onClose}
                disabled={saving || signingOut}
                className="rounded-lg px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                data-testid="profile-submit-button"
                disabled={saving || signingOut}
                className="flex items-center gap-1.5 rounded-lg border-0 bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {saving && <LoaderCircle size={15} className="animate-spin" />}
                {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </Modal>
  );
};

const INPUT =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';

function ProfileField({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs font-medium text-slate-600 dark:text-slate-400">
        {label}
      </label>
      {children}
    </div>
  );
}

function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  placeholder,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  placeholder?: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <ProfileField id={id} label={label}>
      <div className="relative">
        <input
          id={id}
          data-testid={`${id}-input`}
          type={show ? 'text' : 'password'}
          value={value}
          onChange={e => onChange(e.target.value)}
          className={`${INPUT} pr-9`}
          placeholder={placeholder}
          autoComplete={autoComplete}
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label={show ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          onClick={() => setShow(v => !v)}
          className="password-eye-btn absolute right-2.5 top-1/2 -translate-y-1/2 border-0 bg-transparent p-1 text-slate-400 hover:text-slate-600 focus:outline-none dark:hover:text-slate-200"
        >
          {show ? <EyeOff size={15} /> : <Eye size={15} />}
        </button>
      </div>
    </ProfileField>
  );
}
