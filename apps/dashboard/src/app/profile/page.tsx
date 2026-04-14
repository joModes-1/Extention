'use client';

import { useEffect, useMemo, useState } from 'react';

export default function ProfilePage() {
  const [loading, setLoading] = useState(true);
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [email, setEmail] = useState('');
  const [name, setName] = useState('');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const canSaveProfile = useMemo(() => name.trim().length > 0, [name]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSuccess(null);

    fetch('/api/auth/me', { credentials: 'include' })
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        if (data?.success && data?.data?.user) {
          setEmail(data.data.user.email ?? '');
          setName(data.data.user.name ?? '');
        } else if (data?.success && data?.data) {
          setEmail(data.data.email ?? '');
          setName(data.data.name ?? '');
        } else {
          setError(data?.error?.message || 'Failed to load profile');
        }
      })
      .catch(() => {
        if (!cancelled) setError('Failed to load profile');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const onSaveProfile = async () => {
    if (!canSaveProfile) return;
    setSavingProfile(true);
    setError(null);
    setSuccess(null);

    try {
      const res = await fetch('/api/auth/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim() })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setError(data?.error?.message || 'Failed to update profile');
        return;
      }

      const updatedUser = data?.data?.user;
      if (updatedUser?.email) setEmail(updatedUser.email);
      if (typeof updatedUser?.name === 'string') setName(updatedUser.name);

      setSuccess('Profile updated');
    } catch {
      setError('Failed to update profile');
    } finally {
      setSavingProfile(false);
    }
  };

  const onChangePassword = async () => {
    setError(null);
    setSuccess(null);

    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match');
      return;
    }

    setSavingPassword(true);
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setError(data?.error?.message || 'Failed to change password');
        return;
      }

      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setSuccess('Password changed');
    } catch {
      setError('Failed to change password');
    } finally {
      setSavingPassword(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-6">
        <div className="text-2xl font-semibold text-foreground">Profile</div>
        <div className="mt-1 text-sm text-muted-foreground">Your account information.</div>
      </div>

      {error ? (
        <div className="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
          {error}
        </div>
      ) : null}

      {success ? (
        <div className="mb-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
          {success}
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-border bg-background p-6">
          <div className="text-sm font-semibold text-foreground">Account</div>
          <div className="mt-1 text-sm text-muted-foreground">Update your display name.</div>

          <div className="mt-5 space-y-4">
            <div>
              <div className="text-xs font-medium text-muted-foreground">Email</div>
              <input
                value={email}
                disabled
                autoComplete="email"
                className="mt-1 w-full rounded-xl border border-border bg-secondary/40 px-3 py-2 text-sm text-muted-foreground"
              />
            </div>

            <div>
              <div className="text-xs font-medium text-muted-foreground">Name</div>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your name"
                autoComplete="name"
                className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:ring-2 focus:ring-foreground/20"
              />
            </div>

            <button
              type="button"
              onClick={onSaveProfile}
              disabled={loading || savingProfile || !canSaveProfile}
              className="inline-flex items-center justify-center rounded-xl bg-foreground px-4 py-2 text-sm font-medium text-background disabled:opacity-60"
            >
              {savingProfile ? 'Saving…' : 'Save changes'}
            </button>
          </div>
        </div>

        <div className="rounded-2xl border border-border bg-background p-6">
          <div className="text-sm font-semibold text-foreground">Security</div>
          <div className="mt-1 text-sm text-muted-foreground">Change your password.</div>

          <div className="mt-5 space-y-4">
            <div>
              <div className="text-xs font-medium text-muted-foreground">Current password</div>
              <div className="mt-1 flex items-stretch overflow-hidden rounded-xl border border-border bg-background focus-within:ring-2 focus-within:ring-foreground/20">
                <input
                  type={showCurrentPassword ? 'text' : 'password'}
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="••••••••"
                  autoComplete="current-password"
                  className="w-full bg-transparent px-3 py-2 text-sm text-foreground outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowCurrentPassword((v) => !v)}
                  className="px-3 text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  {showCurrentPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>

            <div>
              <div className="text-xs font-medium text-muted-foreground">New password</div>
              <div className="mt-1 flex items-stretch overflow-hidden rounded-xl border border-border bg-background focus-within:ring-2 focus-within:ring-foreground/20">
                <input
                  type={showNewPassword ? 'text' : 'password'}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="At least 8 characters"
                  autoComplete="new-password"
                  className="w-full bg-transparent px-3 py-2 text-sm text-foreground outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPassword((v) => !v)}
                  className="px-3 text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  {showNewPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>

            <div>
              <div className="text-xs font-medium text-muted-foreground">Confirm new password</div>
              <div className="mt-1 flex items-stretch overflow-hidden rounded-xl border border-border bg-background focus-within:ring-2 focus-within:ring-foreground/20">
                <input
                  type={showConfirmPassword ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Repeat new password"
                  autoComplete="new-password"
                  className="w-full bg-transparent px-3 py-2 text-sm text-foreground outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((v) => !v)}
                  className="px-3 text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  {showConfirmPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={onChangePassword}
              disabled={loading || savingPassword || !currentPassword || !newPassword || !confirmPassword}
              className="inline-flex items-center justify-center rounded-xl border border-border bg-background px-4 py-2 text-sm font-medium text-foreground hover:bg-secondary disabled:opacity-60"
            >
              {savingPassword ? 'Updating…' : 'Change password'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
