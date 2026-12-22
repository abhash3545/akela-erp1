'use client';
import { useState } from 'react';
import { api } from '@/lib/api';

export default function Login() {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      await api('/auth/login', 'POST', { identifier: f.get('identifier'), password: f.get('password') });
      location.assign('/');
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <form method="post" onSubmit={submit} className="card w-full max-w-sm space-y-4 p-6">
        <h1 className="text-xl font-semibold">Akela Poultry ERP</h1>
        <label className="block"><span className="label">Mobile or email</span><input name="identifier" required autoComplete="username" className="input" /></label>
        <label className="block"><span className="label">Password</span><input name="password" type="password" required autoComplete="current-password" className="input" /></label>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <button className="btn w-full" disabled={busy}>Sign in</button>
      </form>
    </main>
  );
}
