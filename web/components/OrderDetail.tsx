'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { can, inr, statusText, today } from '@/lib/format';
import { useMe } from './AuthContext';

type Line = { id: string; productId: string; sku: string; product: string; bags: number; listRate: number; approvedRate: number | null; dispatchedBags: number };
type Order = {
  id: string; customerId: string; locationId: string; number: string; status: string; date: string; customer: string; location: string; bags: number; amount: number; notes: string | null; by: string;
  approvedBy: string | null; creditOverride: boolean; overrideReason: string | null; decisionReason: string | null; customerOutstanding: number; creditLimit: number;
  lines: Line[]; events: { id: string; at: string; action: string; note: string | null; by: string; to: string | null }[];
  dispatches: { id: string; number: string; status: string; date: string; vehicleNo: string; invoice: string | null }[];
};
type DispatchLines = { id: string; lines: { id: string; sku: string; bags: number }[] };

function Detail() {
  const id = useSearchParams().get('id');
  const me = useMe();
  const [o, setO] = useState<Order | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [rates, setRates] = useState<Record<string, string>>({});
  const [rateReason, setRateReason] = useState('');
  const [override, setOverride] = useState(false);
  const [veh, setVeh] = useState({ vehicleNo: '', driverName: '', driverMobile: '', date: today() });
  const [qty, setQty] = useState<Record<string, string>>({});
  const [deliver, setDeliver] = useState<{ id: string; lines: DispatchLines['lines'] } | null>(null);
  const [got, setGot] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [narr, setNarr] = useState<string | null>(null);
  const [edit, setEdit] = useState<Record<string, { bags: string; rate: string }> | null>(null);
  const [places, setPlaces] = useState<{ id: string; name: string; isActive: boolean }[]>([]);
  const [assignTo, setAssignTo] = useState('');
  useEffect(() => { api<{ id: string; name: string; isActive: boolean }[]>('/locations').then((r) => setPlaces(r.filter((l) => l.isActive))).catch(() => undefined); }, []);

  const load = useCallback(() => { if (id) api<Order>(`/orders/${id}`).then(setO).catch((e) => setError(e.message)); }, [id]);
  useEffect(() => { load(); }, [load]);

  async function run(path: string, body: unknown = {}, method = 'POST') {
    setBusy(true); setError('');
    try { await api(path, method, body); setReason(''); setOverride(false); setDeliver(null); await load(); } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }
  async function openDelivery(did: string) {
    const d = await api<DispatchLines>(`/dispatches/${did}`);
    setDeliver(d); setGot(Object.fromEntries(d.lines.map((l) => [l.id, String(l.bags)])));
  }
  if (!id) return <p className="card">No order selected.</p>;
  if (!o) return <p className="card">{error || 'Loading…'}</p>;

  const st = o.status;
  const canApprove = can(me, 'orders.approve'), canDispatch = can(me, 'dispatch.create'), canInvoice = can(me, 'invoices.create');
  const remaining = (l: Line) => l.bags - l.dispatchedBags;

  return (
    <div className="space-y-4">
      <Link href="/orders" className="text-sm text-emerald-800">← All orders</Link>
      <div className="flex flex-wrap items-center gap-3"><h1 className="text-2xl font-semibold">{o.number}</h1><span className="chip chip-on">{statusText(st)}</span></div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="card grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <p><span className="label">Customer</span>{o.customer}</p>
        <p><span className="label">Dispatch from</span>{o.location}</p>
        <p><span className="label">Date</span>{o.date}</p>
        <p><span className="label">Created by</span>{o.by}</p>
        <p><span className="label">Credit limit</span>{inr(o.creditLimit)}</p>
        <p><span className="label">Outstanding now</span>{inr(o.customerOutstanding)}</p>
        <p><span className="label">Order value (with GST, estimate)</span>{inr(o.amount)}</p>
        <p><span className="label">Approved by</span>{o.approvedBy ?? '—'}</p>
        {o.creditOverride && <p className="col-span-full text-amber-800">Credit limit overridden: {o.overrideReason}</p>}
        {o.decisionReason && <p className="col-span-full">Reason: {o.decisionReason}</p>}
      </div>

      {!['CANCELLED', 'REJECTED'].includes(st) && (
        <div className="card space-y-2">
          <label><span className="label">Narration (discount, terms, remarks). Anyone who can see this order can edit it, and each change is logged.</span>
            <textarea className="input" rows={2} maxLength={1000} value={narr ?? o.notes ?? ''} onChange={(e) => setNarr(e.target.value)} /></label>
          {narr !== null && narr !== (o.notes ?? '') && <button className="btn" disabled={busy} onClick={() => run(`/orders/${id}/narration`, { narration: narr }, 'PATCH').then(() => setNarr(null))}>Save narration</button>}
        </div>
      )}
      {['CANCELLED', 'REJECTED'].includes(st) && o.notes && <p className="card"><span className="label">Narration</span>{o.notes}</p>}

      {['SUBMITTED', 'UNDER_REVIEW', 'RETURNED'].includes(st) && can(me, 'orders.edit') && !edit && (
        <button className="btn" onClick={() => setEdit(Object.fromEntries(o.lines.map((l) => [l.id, { bags: String(l.bags), rate: String(l.listRate) }])))}>Edit bags and rates</button>
      )}
      {edit && (
        <div className="card space-y-3">
          <p className="text-sm text-stone-600">Change the bags or the rate per bag before approval. The change is logged on the order.</p>
          {o.lines.map((l) => (
            <div key={l.id} className="grid items-end gap-3 sm:grid-cols-3">
              <p>{l.sku} {l.product}</p>
              <label><span className="label">Bags</span><input className="input" type="number" min="1" step="1" value={edit[l.id].bags} onChange={(e) => setEdit({ ...edit, [l.id]: { ...edit[l.id], bags: e.target.value } })} /></label>
              <label><span className="label">Rate per bag (₹)</span><input className="input" type="number" min="0.01" step="0.01" value={edit[l.id].rate} onChange={(e) => setEdit({ ...edit, [l.id]: { ...edit[l.id], rate: e.target.value } })} /></label>
            </div>
          ))}
          <div className="flex gap-2">
            <button className="btn" disabled={busy} onClick={() => run(`/orders/${id}`, { customerId: o.customerId, orderDate: o.date, notes: o.notes ?? undefined, lines: o.lines.map((l) => ({ productId: l.productId, bags: Number(edit[l.id].bags), rate: Number(edit[l.id].rate) })) }, 'PUT').then(() => setEdit(null))}>Save changes</button>
            <button className="chip" onClick={() => setEdit(null)}>Cancel</button>
          </div>
        </div>
      )}
      <div className="card overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead className="bg-stone-100 text-stone-600"><tr>{['Product', 'Bags', 'Rate entered', 'Approved rate', 'Dispatched'].map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr></thead>
          <tbody>{o.lines.map((l) => (
            <tr key={l.id} className="border-t border-stone-100">
              <td className="px-4 py-3">{l.sku} {l.product}</td><td className="px-4">{l.bags}</td><td className="px-4">{inr(l.listRate)}</td>
              <td className="px-4">{['SUBMITTED', 'UNDER_REVIEW'].includes(st) && canApprove
                ? <input className="input w-28" type="number" step="0.01" placeholder={String(l.listRate)} value={rates[l.id] ?? ''} onChange={(e) => setRates({ ...rates, [l.id]: e.target.value })} />
                : l.approvedRate === null ? '—' : inr(l.approvedRate)}</td>
              <td className="px-4">{l.dispatchedBags}</td>
            </tr>))}</tbody>
        </table>
      </div>

      {['DRAFT', 'RETURNED'].includes(st) && can(me, 'orders.create') && <button className="btn" disabled={busy} onClick={() => run(`/orders/${id}/submit`)}>Submit for approval</button>}

      {['SUBMITTED', 'UNDER_REVIEW'].includes(st) && canApprove && (
        <div className="card space-y-3">
          <h2 className="font-semibold">Decision</h2>
          <label><span className="label">Reason for rate change (needed only if you changed a rate)</span><input className="input" value={rateReason} onChange={(e) => setRateReason(e.target.value)} /></label>
          {o.customerOutstanding + o.amount > o.creditLimit && (
            <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
              This order would take the customer over the credit limit.
              {can(me, 'credit.approve') && <label className="mt-2 flex items-center gap-2"><input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} /> Override the credit limit (the reason below is recorded)</label>}
            </div>)}
          <label><span className="label">Reason (needed to override, return or reject)</span><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          <div className="flex flex-wrap gap-2">
            <button className="btn" disabled={busy} onClick={() => run(`/orders/${id}/approve`, {
              ...(Object.values(rates).some(Boolean) ? { rates: Object.entries(rates).filter(([, v]) => v).map(([lineId, v]) => ({ lineId, rate: Number(v) })), rateReason } : {}),
              ...(override ? { override: true, overrideReason: reason } : {}) })}>Approve</button>
            {st === 'SUBMITTED' && <button className="btn" disabled={busy} onClick={() => run(`/orders/${id}/review`)}>Start review</button>}
            <button className="btn" disabled={busy} onClick={() => run(`/orders/${id}/return`, { reason })}>Return for changes</button>
            <button className="btn" disabled={busy} onClick={() => run(`/orders/${id}/reject`, { reason })}>Reject</button>
          </div>
        </div>)}

      {st === 'APPROVED' && canDispatch && (
        <div className="card flex flex-wrap items-end gap-3">
          <label><span className="label">Dispatch from</span>
            <select className="input" disabled={me.role === 'Outlet Manager'} value={assignTo || o.locationId} onChange={(e) => setAssignTo(e.target.value)}>
              {places.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select></label>
          <button className="btn" disabled={busy} onClick={() => run(`/orders/${id}/assign`, (assignTo || o.locationId) !== o.locationId ? { locationId: assignTo } : {})}>Assign to warehouse</button>
        </div>)}

      {['ASSIGNED', 'PARTIALLY_DISPATCHED'].includes(st) && canDispatch && (
        <div className="card grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <h2 className="col-span-full font-semibold">Dispatch</h2>
          <label><span className="label">Vehicle number *</span><input className="input" value={veh.vehicleNo} onChange={(e) => setVeh({ ...veh, vehicleNo: e.target.value })} /></label>
          <label><span className="label">Driver *</span><input className="input" value={veh.driverName} onChange={(e) => setVeh({ ...veh, driverName: e.target.value })} /></label>
          <label><span className="label">Driver mobile</span><input className="input" value={veh.driverMobile} onChange={(e) => setVeh({ ...veh, driverMobile: e.target.value })} /></label>
          <label><span className="label">Date</span><input className="input" type="date" value={veh.date} onChange={(e) => setVeh({ ...veh, date: e.target.value })} /></label>
          {o.lines.filter((l) => remaining(l) > 0).map((l) => (
            <label key={l.id}><span className="label">{l.sku}: bags to send (up to {remaining(l)})</span>
              <input className="input" type="number" min="0" max={remaining(l)} value={qty[l.id] ?? String(remaining(l))} onChange={(e) => setQty({ ...qty, [l.id]: e.target.value })} /></label>))}
          <div className="col-span-full"><button className="btn" disabled={busy} onClick={() => run('/dispatches', {
            orderId: id, dispatchDate: veh.date, vehicleNo: veh.vehicleNo, driverName: veh.driverName, ...(veh.driverMobile ? { driverMobile: veh.driverMobile } : {}),
            lines: o.lines.filter((l) => remaining(l) > 0).map((l) => ({ orderLineId: l.id, bags: Number(qty[l.id] ?? remaining(l)) })).filter((l) => l.bags > 0) })}>Dispatch and reduce stock</button></div>
        </div>)}

      {o.dispatches.length > 0 && (
        <div className="card space-y-2">
          <h2 className="font-semibold">Dispatches</h2>
          {o.dispatches.map((d) => (
            <div key={d.id} className="flex flex-wrap items-center gap-3 border-t border-stone-100 pt-2 text-sm">
              <span>{d.number} · {d.date} · {d.vehicleNo} · {statusText(d.status)}</span>
              {d.invoice ? <span>Invoice {d.invoice}</span> : null}
              {d.status === 'DISPATCHED' && can(me, 'dispatch.edit') && !d.invoice && <button className="text-emerald-800 underline" onClick={() => openDelivery(d.id)}>Record delivery</button>}
              {!d.invoice && canInvoice && <button className="text-emerald-800 underline" disabled={busy} onClick={() => run('/invoices', { dispatchId: d.id })}>Create invoice</button>}
            </div>))}
          {deliver && (
            <div className="grid gap-3 rounded-lg bg-stone-50 p-3 sm:grid-cols-3">
              {deliver.lines.map((l) => <label key={l.id}><span className="label">{l.sku}: bags received (sent {l.bags})</span><input className="input" type="number" min="0" max={l.bags} value={got[l.id] ?? ''} onChange={(e) => setGot({ ...got, [l.id]: e.target.value })} /></label>)}
              <label className="sm:col-span-3"><span className="label">Note (needed for a short delivery)</span><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></label>
              <div><button className="btn" disabled={busy} onClick={() => run(`/dispatches/${deliver.id}/deliver`, { deliveredAt: today(), ...(note ? { note } : {}), lines: deliver.lines.map((l) => ({ lineId: l.id, deliveredBags: Number(got[l.id]) })) })}>Save delivery</button></div>
            </div>)}
        </div>)}

      {['DRAFT', 'SUBMITTED', 'RETURNED', 'APPROVED', 'ASSIGNED'].includes(st) && can(me, 'orders.create') && (
        <div className="flex flex-wrap items-center gap-2">
          <input className="input max-w-xs" placeholder="Reason to cancel" value={reason} onChange={(e) => setReason(e.target.value)} />
          <button className="btn" disabled={busy} onClick={() => run(`/orders/${id}/cancel`, { reason })}>Cancel order</button>
        </div>)}
      {st === 'INVOICED' && canApprove && <button className="btn" disabled={busy} onClick={() => run(`/orders/${id}/complete`)}>Mark completed</button>}

      <div className="card">
        <h2 className="mb-2 font-semibold">History</h2>
        <ul className="space-y-1 text-sm">{o.events.map((e) => <li key={e.id}>{new Date(e.at).toLocaleString('en-IN')} · {e.by} · {statusText(e.action)}{e.note ? ` — ${e.note}` : ''}</li>)}</ul>
      </div>
    </div>
  );
}
export function OrderDetail() { return <Suspense fallback={<p className="card">Loading…</p>}><Detail /></Suspense>; }
