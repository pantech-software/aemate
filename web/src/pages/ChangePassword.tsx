import React, { useState } from 'react';
import { api, getSession, storeSession, type Session } from '../session';
import { Notice, PageHeader, PasswordInput, Shell } from '../Shell';

const MIN_LENGTH = 8;

function ChangePasswordForm({ session }: { session: Session }) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const loginId = (session.employeeId || session.loginId || '').toLowerCase();
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setMessage(''); setError('');
    if (newPassword.length < MIN_LENGTH) return setError(`New password must be at least ${MIN_LENGTH} characters.`);
    if (loginId && newPassword.trim().toLowerCase() === loginId) return setError('New password cannot be the same as your ID.');
    if (newPassword !== confirmPassword) return setError('The new passwords do not match.');
    setBusy(true);
    try {
      const result = await api('/auth/change-password', { method: 'POST', body: JSON.stringify({ currentPassword, newPassword }) }, session);
      // The server signs out other devices and returns a fresh session for this one.
      const current = getSession() ?? session;
      storeSession({ ...current, ...(result.accessToken ? { accessToken: result.accessToken, refreshToken: result.refreshToken } : {}), mustChangePassword: false });
      setCurrentPassword(''); setNewPassword(''); setConfirmPassword('');
      setMessage('Password changed. Other devices signed in to your account have been signed out.');
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return <form className="card form-card" onSubmit={submit}>
    <label>Current password<PasswordInput value={currentPassword} onChange={setCurrentPassword} /></label>
    <label>New password<PasswordInput value={newPassword} onChange={setNewPassword} autoComplete="new-password" minLength={MIN_LENGTH} /></label>
    <label>Confirm new password<PasswordInput value={confirmPassword} onChange={setConfirmPassword} autoComplete="new-password" minLength={MIN_LENGTH} /></label>
    <p className="hint">At least {MIN_LENGTH} characters, and not the same as your ID.</p>
    <Notice kind="success">{message}</Notice>
    <Notice kind="error">{error}</Notice>
    <button className="primary block" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save new password'}</button>
  </form>;
}

export default function ChangePasswordPage({ session }: { session: Session }) {
  return <Shell title="Change password" session={session}>
    <PageHeader eyebrow="ACCOUNT SECURITY" title="Change password" subtitle="Changing your password signs you out on all other devices." />
    <ChangePasswordForm session={session} />
  </Shell>;
}
