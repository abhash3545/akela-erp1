'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { useMe } from '@/components/AuthContext';
import { today } from '@/lib/format';

type Customer = { id: string; code: string; businessName: string; creditLimit: number; creditDays: number; isActive: boolean };
type Product = { id: string; name: string; weightPerBagKg: number; isActive: boolean };

type Line = { id: number; product: string; qty: string; unit: 'bags' | 'tonnes'; rate: string };
const blank = (id: number): Line => ({ id, product: '', qty: '', unit: 'bags', rate: '' });
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

export default function NewOrder() {
  const me = useMe();
  const isOutletManager = me.role === 'Outlet Manager';
  const [lines, setLines] = useState<Line[]>([blank(1)]);
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerId, setCustomerId] = useState('');
  const [places, setPlaces] = useState<{ id: string; name: string; type: string; isActive: boolean }[]>([]);
  const [locationId, setLocationId] = useState('');
  const [error, setError] = useState('');
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<number | null>(null);
  const [narration, setNarration] = useState('');
  useEffect(() => {
    api<Product[]>('/products').then((r) => setProducts(r.filter((p) => p.isActive))).catch((e) => setError(e.message));
    api<{ id: string; name: string; type: string; isActive: boolean }[]>('/locations').then((r) => { const a = r.filter((l) => l.isActive); setPlaces(a); setLocationId(a.find((l) => l.type === 'CENTRAL_WAREHOUSE')?.id ?? ''); }).catch(() => undefined);
    api<Customer[]>('/customers').then((r) => setCustomers(r.filter((c) => c.isActive))).catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    setOut(null);
    if (customerId) api<{ id: string; outstanding: number }[]>('/customers').then((r) => setOut(r.find((c) => c.id === customerId)?.outstanding ?? 0)).catch(() => undefined);
  }, [customerId]);
  const customer = customers.find((c) => c.id === customerId);
  const set = (id: number, patch: Partial<Line>) => setLines(lines.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  const kgPerBag = (l: Line) => products.find((p) => p.id === l.product)?.weightPerBagKg ?? 50;
  const toBags = (l: Line) => (Number(l.qty) || 0) * (l.unit === 'tonnes' ? 1000 / kgPerBag(l) : 1);
  const tonnes = lines.reduce((sum, l) => sum + (toBags(l) * kgPerBag(l)) / 1000, 0);
  const bags = lines.reduce((sum, l) => sum + toBags(l), 0);
  // Display estimate only. The backend must calculate the official amounts.
  const amount = lines.reduce((sum, l) => sum + toBags(l) * (Number(l.rate) || 0), 0);
  const partBag = lines.some((l) => !Number.isInteger(toBags(l)));

  async function place(submit: boolean) {
    setBusy(true); setError('');
    try {
      const r = await api<{ id: string }>('/orders', 'POST', { customerId, orderDate: today(), submit, ...(locationId && !isOutletManager ? { locationId } : {}), ...(narration.trim() ? { notes: narration.trim() } : {}), lines: lines.map((l) => ({ productId: l.product, bags: Math.round(toBags(l)), rate: Number(l.rate) })) });
      router.push(`/orders/view/?id=${r.id}`);
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }

  return (
    <form className="space-y-4" onSubmit={(e) => e.preventDefault()}>
      <h1 className="text-2xl font-semibold">New order</h1>
      <div className="card">
        <label><span className="label">Customer</span>
          <select className="input" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
            <option value="">Select customer</option>
            {customers.map((c) => <option key={c.id} value={c.id}>{c.code} {c.businessName}</option>)}
          </select></label>
        {!isOutletManager && places.length > 0 && (
          <label className="mt-3 block"><span className="label">Dispatch from</span>
            <select className="input" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
              {places.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select></label>)}
        {customer && <p className="mt-2 text-sm">Credit limit: ₹{customer.creditLimit.toLocaleString('en-IN')} · Credit days: {customer.creditDays}</p>}
        {customer && out !== null && <p className="mt-1 text-sm">Outstanding now: ₹{out.toLocaleString('en-IN')}</p>}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      </div>
      {lines.map((l) => (
        <div key={l.id} className="card grid gap-3 sm:grid-cols-[2fr_1fr_1fr_1fr_auto] sm:items-end">
          <label><span className="label">Product</span>
            <select className="input" value={l.product} onChange={(e) => set(l.id, { product: e.target.value })}>
              <option value="">Select product</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.weightPerBagKg} kg)</option>)}
            </select></label>
          <label><span className="label">Quantity</span>
            <input className="input" type="number" min="0" step="any" value={l.qty} onChange={(e) => set(l.id, { qty: e.target.value })} /></label>
          <label><span className="label">Unit</span>
            <select className="input" value={l.unit} onChange={(e) => set(l.id, { unit: e.target.value as Line['unit'] })}>
              <option value="bags">Bags</option><option value="tonnes">Tonnes</option>
            </select></label>
          <label><span className="label">Rate per bag (₹, before GST) *</span>
            <input className="input" type="number" min="0.01" step="0.01" required value={l.rate} onChange={(e) => set(l.id, { rate: e.target.value })} />
            <span className="mt-1 block text-xs text-stone-500">{Number(l.rate) > 0 && toBags(l) > 0 ? `Line total ${inr.format(toBags(l) * Number(l.rate))}` : ''}</span></label>
          <button type="button" className="py-2 text-sm text-red-700 disabled:text-stone-300" disabled={lines.length === 1}
            onClick={() => setLines(lines.filter((x) => x.id !== l.id))}>Remove</button>
        </div>
      ))}
      <label className="card block"><span className="label">Narration (discount, terms, remarks). It is copied to the invoice, where you can hide it when printing.</span>
        <textarea className="input" rows={2} maxLength={1000} value={narration} onChange={(e) => setNarration(e.target.value)} placeholder="e.g. Rs 100 per bag discount on cash payment" /></label>
      <button type="button" className="text-sm font-medium text-emerald-800"
        onClick={() => setLines([...lines, blank(Math.max(...lines.map((l) => l.id)) + 1)])}>+ Add product</button>
      <div className="card flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm">
          <b>{bags} bags</b> ({tonnes} t) · Estimate before GST: <b>{inr.format(amount)}</b>
          {partBag && <span className="block text-red-700">Quantity must come to whole bags.</span>}
        </p>
        <button className="btn" disabled={busy || !customerId || partBag || bags <= 0 || lines.some((l) => !l.product || !(Number(l.rate) > 0))} onClick={() => place(true)}>Submit for approval</button>
        <button className="btn" disabled={busy || !customerId || partBag || bags <= 0 || lines.some((l) => !l.product || !(Number(l.rate) > 0))} onClick={() => place(false)}>Save draft</button>
      </div>
    </form>
  );
}
