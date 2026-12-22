'use client';
import { useState } from 'react';
import { api } from '@/lib/api';

export function ChangePassword({ forced }: { forced?: boolean }) {
  const [error, setError] = useState('');
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (f.get('newPassword') !== f.get('repeat')) return setError('New passwords do not match');
    try {
      await api('/auth/change-password', 'POST', { currentPassword: f.get('currentPassword'), newPassword: f.get('newPassword') });
      location.assign('/');
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <form onSubmit={submit} className="card w-full max-w-sm space-y-4 p-6">
        <h1 className="text-xl font-semibold">{forced ? 'Set your own password' : 'Change password'}</h1>
        {[['currentPassword', 'Current password'], ['newPassword', 'New password (10+ characters)'], ['repeat', 'Repeat new password']].map(([name, label]) => (
          <label key={name} className="block"><span className="label">{label}</span><input name={name} type="password" required className="input" /></label>
        ))}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <button className="btn w-full">Save password</button>
      </form>
    </main>
  );
}
