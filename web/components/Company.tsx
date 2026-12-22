'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useMe } from './AuthContext';

const fields = [['name', 'Company name'], ['gstin', 'GSTIN'], ['address', 'Address'], ['stateCode', 'GST state code']] as const;
type Data = Record<(typeof fields)[number][0], string | null>;

export function Company() {
  const me = useMe();
  const [company, setCompany] = useState<Data | null>(null);
  const [message, setMessage] = useState('');
  useEffect(() => { api<Data>('/company').then(setCompany).catch((e) => setMessage(e.message)); }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const { name, gstin, address, stateCode } = company!;
    try {
      await api('/company', 'PATCH', { name, address, stateCode, gstin: gstin || null });
      setMessage('Saved');
    } catch (err) { setMessage((err as Error).message); }
  }

  if (!company) return <p className="text-sm">{message || 'Loading…'}</p>;
  return (
    <form onSubmit={save} className="card grid max-w-2xl gap-3">
      {fields.map(([key, label]) => (
        <label key={key}><span className="label">{label}</span>
          <input className="input" disabled={!me.isOwner} required={key !== 'gstin'} value={company[key] ?? ''}
            onChange={(e) => { setCompany({ ...company, [key]: e.target.value }); setMessage(''); }} /></label>
      ))}
      {me.isOwner && <div><button className="btn">Save company</button></div>}
      {message && <p role="status" className="text-sm">{message}</p>}
    </form>
  );
}
