'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useMe } from './AuthContext';

type Line = { id: string; productId: string; sku: string; product: string; bagsSent: number; bagsReceived: number | null };
type Transfer = { id: string; number: string; date: string; from: string; to: string; status: string; note: string | null; decisionNote: string | null; by: string; sentBags: number; receivedBags: number | null; difference: number | null; lines: Line[] };
type Option = { id: string; name: string; sku?: string };
const label: Record<string, string> = { SUBMITTED: 'Waiting for approval', IN_TRANSIT: 'In transit', RECEIVED: 'Received', REJECTED: 'Rejected' };

export function Transfers() {
  const me = useMe();
  const can = (p: string) => me.isOwner || me.permissions.includes(p);
  const [rows, setRows] = useState<Transfer[]>([]);
  const [places, setPlaces] = useState<Option[]>([]);
  const [products, setProducts] = useState<Option[]>([]);
  const [creating, setCreating] = useState(false);
  const [lines, setLines] = useState<{ productId: string; bags: string }[]>([{ productId: '', bags: '' }]);
  const [receiving, setReceiving] = useState<Transfer | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const load = useCallback(() => api<Transfer[]>('/transfers').then(setRows).catch((e) => setError(e.message)), []);
  useEffect(() => {
    load();
    api<Option[]>('/locations').then(setPlaces).catch(() => {});
    api<Option[]>('/products').then(setProducts).catch(() => {});
  }, [load]);

  async function run(action: () => Promise<unknown>, done: string) {
    setError(''); setNotice('');
    try { await action(); setNotice(done); await load(); return true; } catch (e) { setError((e as Error).message); return false; }
  }

  async function create(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = { fromLocationId: f.get('from'), toLocationId: f.get('to'), note: String(f.get('note') ?? '') || undefined, lines: lines.map((l) => ({ productId: l.productId, bags: Number(l.bags) })) };
    if (await run(() => api('/transfers', 'POST', body), 'Transfer submitted for approval')) { setCreating(false); setLines([{ productId: '', bags: '' }]); }
  }

  async function receive(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = { lines: receiving!.lines.map((l) => ({ lineId: l.id, bagsReceived: Number(f.get(l.id)) })) };
    if (await run(() => api(`/transfers/${receiving!.id}/receive`, 'POST', body), 'Transfer received')) setReceiving(null);
  }

  async function reject(t: Transfer) {
    const reason = window.prompt('Reason for rejecting this transfer?');
    if (reason) await run(() => api(`/transfers/${t.id}/reject`, 'POST', { reason }), 'Transfer rejected');
  }

  return (
    <div className="space-y-3">
      <div className="flex justify-end">{can('inventory.create') && <button className="btn" onClick={() => setCreating(!creating)}>{creating ? 'Close' : 'New transfer'}</button>}</div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="text-sm text-emerald-800">{notice}</p>}
      {creating && (
        <form onSubmit={create} className="card space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <label><span className="label">From *</span><select name="from" required className="input"><option value="">Select</option>{places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            <label><span className="label">To *</span><select name="to" required className="input"><option value="">Select</option>{places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            <label><span className="label">Note</span><input name="note" className="input" /></label>
          </div>
          {lines.map((l, i) => (
            <div key={i} className="grid gap-3 sm:grid-cols-[2fr_1fr_auto] sm:items-end">
              <label><span className="label">Product *</span>
                <select required className="input" value={l.productId} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, productId: e.target.value } : x)))}>
                  <option value="">Select</option>{products.map((p) => <option key={p.id} value={p.id}>{p.sku} {p.name}</option>)}
                </select></label>
              <label><span className="label">Bags *</span>
                <input required type="number" min="1" step="1" className="input" value={l.bags} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, bags: e.target.value } : x)))} /></label>
              <button type="button" className="py-2 text-sm text-red-700 disabled:text-stone-300" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))}>Remove</button>
            </div>
          ))}
          <div className="flex gap-3"><button type="button" className="text-sm font-medium text-emerald-800" onClick={() => setLines([...lines, { productId: '', bags: '' }])}>+ Add product</button><button className="btn">Submit transfer</button></div>
        </form>
      )}
      {receiving && (
        <form onSubmit={receive} className="card space-y-3">
          <h2 className="font-semibold">Receive {receiving.number}: enter the bags that actually arrived</h2>
          {receiving.lines.map((l) => (
            <label key={l.id} className="flex flex-wrap items-center gap-3 text-sm"><span className="w-64">{l.sku} {l.product} (sent {l.bagsSent})</span>
              <input name={l.id} type="number" min="0" max={l.bagsSent} step="1" required defaultValue={l.bagsSent} className="input w-28" /></label>
          ))}
          <div className="flex gap-3"><button className="btn">Confirm receipt</button><button type="button" className="text-sm" onClick={() => setReceiving(null)}>Cancel</button></div>
        </form>
      )}
      <div className="card overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead className="bg-stone-100 text-stone-600"><tr>{['No.', 'Date', 'From', 'To', 'Products', 'Sent', 'Received', 'Difference', 'Status', ''].map((h) => <th key={h} className="whitespace-nowrap px-4 py-3 font-medium">{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id} className="whitespace-nowrap border-t border-stone-100">
                <td className="px-4 py-3">{t.number}</td><td className="px-4">{t.date}</td><td className="px-4">{t.from}</td><td className="px-4">{t.to}</td>
                <td className="px-4">{t.lines.map((l) => `${l.sku} ×${l.bagsSent}`).join(', ')}</td>
                <td className="px-4">{t.sentBags}</td><td className="px-4">{t.receivedBags ?? '—'}</td><td className="px-4">{t.difference ?? '—'}</td>
                <td className="px-4">{label[t.status]}{t.decisionNote ? ` (${t.decisionNote})` : ''}</td>
                <td className="space-x-3 px-4">
                  {t.status === 'SUBMITTED' && can('inventory.approve') && <><button className="text-emerald-800" onClick={() => run(() => api(`/transfers/${t.id}/approve`, 'POST'), 'Transfer approved; stock issued')}>Approve</button><button className="text-red-700" onClick={() => reject(t)}>Reject</button></>}
                  {t.status === 'IN_TRANSIT' && can('inventory.edit') && <button className="text-emerald-800" onClick={() => setReceiving(t)}>Receive</button>}
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={10} className="px-4 py-10 text-center text-stone-500">No transfers yet</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
