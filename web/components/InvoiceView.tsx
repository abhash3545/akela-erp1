'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { can, inr, today } from '@/lib/format';
import { useMe } from './AuthContext';

type Inv = {
  id: string; number: string; docType: string; status: string; date: string; dueDate: string; order: string; vehicleNo: string; narration: string | null; placeOfSupply: string; intraState: boolean;
  supplier: { name: string; address: string; gstin: string | null; stateCode: string }; customer: { name: string; address: string; gstin: string | null };
  lines: { id: string; description: string; hsn: string; bags: number; rate: number; gstRate: number; taxable: number; cgst: number; sgst: number; igst: number }[];
  taxable: number; cgst: number; sgst: number; igst: number; roundOff: number; total: number; amountInWords: string; cancelReason: string | null; creditNotes: { number: string; total: number }[];
};

function View() {
  const id = useSearchParams().get('id');
  const me = useMe();
  const [i, setI] = useState<Inv | null>(null);
  const [error, setError] = useState('');
  const [reason, setReason] = useState('');
  const [showN, setShowN] = useState(true);
  const [narr, setNarr] = useState<string | null>(null);
  const [ret, setRet] = useState<Record<string, string>>({});
  const [restock, setRestock] = useState(true);
  const [loc, setLoc] = useState('');
  const [locs, setLocs] = useState<{ id: string; name: string }[]>([]);
  const load = useCallback(() => { if (id) api<Inv>(`/invoices/${id}`).then(setI).catch((e) => setError(e.message)); }, [id]);
  useEffect(() => { load(); api<{ id: string; name: string }[]>('/locations').then(setLocs).catch(() => undefined); }, [load]);
  async function run(path: string, body: unknown) {
    setError('');
    try { await api(path, 'POST', body); setReason(''); setRet({}); await load(); } catch (e) { setError((e as Error).message); }
  }
  if (!id) return <p className="card">No invoice selected.</p>;
  if (!i) return <p className="card">{error || 'Loading…'}</p>;
  const approve = can(me, 'invoices.approve');
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <Link href="/invoices" className="text-sm text-emerald-800">← Invoices</Link>
        <a className="btn" href={`/api/v1/invoices/${i.id}/pdf?narration=${showN ? 1 : 0}`} target="_blank" rel="noreferrer">Open PDF</a>
        <button className="btn" onClick={() => window.print()}>Print</button>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showN} onChange={(e) => setShowN(e.target.checked)} /> Show narration when printing</label>
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="card space-y-3">
        <h1 className="text-center text-xl font-semibold">{i.docType === 'TAX_INVOICE' ? 'Tax invoice' : 'Bill of supply'} {i.status === 'CANCELLED' && <span className="text-red-700">(cancelled)</span>}</h1>
        <div className="grid gap-4 sm:grid-cols-2 text-sm">
          <div><b>{i.supplier.name}</b><br />{i.supplier.address}<br />GSTIN: {i.supplier.gstin ?? 'not registered'} · State {i.supplier.stateCode}</div>
          <div>Invoice no: <b>{i.number}</b><br />Date: {i.date} · Due: {i.dueDate}<br />Order: {i.order} · Vehicle: {i.vehicleNo}</div>
          <div><b>Bill to</b><br />{i.customer.name}<br />{i.customer.address}<br />GSTIN: {i.customer.gstin ?? 'unregistered'}<br />Place of supply: {i.placeOfSupply}</div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-stone-100"><tr>{['Item', 'HSN', 'Bags', 'Rate', 'Taxable', 'GST %', i.intraState ? 'CGST' : 'IGST', ...(i.intraState ? ['SGST'] : [])].map((h) => <th key={h} className="px-3 py-2">{h}</th>)}</tr></thead>
            <tbody>{i.lines.map((l) => <tr key={l.id} className="border-t"><td className="px-3 py-2">{l.description}</td><td className="px-3">{l.hsn}</td><td className="px-3">{l.bags}</td><td className="px-3">{inr(l.rate)}</td><td className="px-3">{inr(l.taxable)}</td><td className="px-3">{l.gstRate}</td><td className="px-3">{inr(i.intraState ? l.cgst : l.igst)}</td>{i.intraState && <td className="px-3">{inr(l.sgst)}</td>}</tr>)}</tbody>
          </table>
        </div>
        <div className="ml-auto max-w-xs text-sm">
          <p className="flex justify-between"><span>Taxable value</span>{inr(i.taxable)}</p>
          {i.intraState ? <><p className="flex justify-between"><span>CGST</span>{inr(i.cgst)}</p><p className="flex justify-between"><span>SGST</span>{inr(i.sgst)}</p></> : <p className="flex justify-between"><span>IGST</span>{inr(i.igst)}</p>}
          {i.roundOff !== 0 && <p className="flex justify-between"><span>Round off</span>{inr(i.roundOff)}</p>}
          <p className="flex justify-between border-t pt-1 font-semibold"><span>Total</span>{inr(i.total)}</p>
        </div>
        <p className="text-sm">{i.amountInWords}</p>
        {i.narration && <p className={`text-sm ${showN ? '' : 'print:hidden opacity-50'}`}><b>Narration:</b> {i.narration}{!showN && <span className="print:hidden"> (hidden in print)</span>}</p>}
        {i.cancelReason && <p className="text-sm text-red-700">Cancelled: {i.cancelReason}</p>}
        {i.creditNotes.length > 0 && <p className="text-sm">Credit notes: {i.creditNotes.map((c) => `${c.number} (${inr(c.total)})`).join(', ')}</p>}
      </div>
      {i.status === 'ISSUED' && can(me, 'invoices.create') && (
        <div className="card space-y-2 print:hidden">
          <label><span className="label">Narration (discount, remarks). Shown on the invoice unless you untick the box above.</span>
            <textarea className="input" rows={2} maxLength={1000} value={narr ?? i.narration ?? ''} onChange={(e) => setNarr(e.target.value)} /></label>
          {narr !== null && narr !== (i.narration ?? '') && <button className="btn" onClick={() => api(`/invoices/${i.id}/narration`, 'PATCH', { narration: narr }).then(() => { setNarr(null); load(); }).catch((e) => setError(e.message))}>Save narration</button>}
        </div>
      )}
      {i.status === 'ISSUED' && approve && (
        <div className="card space-y-3 print:hidden">
          <h2 className="font-semibold">Sales return (credit note)</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            {i.lines.map((l) => <label key={l.id}><span className="label">{l.description}: bags returned (of {l.bags})</span><input className="input" type="number" min="0" max={l.bags} value={ret[l.id] ?? ''} onChange={(e) => setRet({ ...ret, [l.id]: e.target.value })} /></label>)}
            <label><span className="label">Reason *</span><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
            <label className="flex items-center gap-2 pt-6"><input type="checkbox" checked={restock} onChange={(e) => setRestock(e.target.checked)} /> Goods come back to stock</label>
            {restock && <label><span className="label">Into location</span><select className="input" value={loc} onChange={(e) => setLoc(e.target.value)}><option value="">Select</option>{locs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>}
          </div>
          <button className="btn" onClick={() => run('/invoices/credit-notes', { invoiceId: i.id, noteDate: today(), reason, restock, ...(restock ? { restockLocationId: loc } : {}), lines: Object.entries(ret).filter(([, v]) => Number(v) > 0).map(([invoiceLineId, v]) => ({ invoiceLineId, bags: Number(v) })) })}>Issue credit note</button>
          <hr />
          <h2 className="font-semibold">Cancel this invoice</h2>
          <p className="text-sm text-stone-500">Reverses the accounting entries. Not possible once a credit note exists.</p>
          <button className="btn" onClick={() => run(`/invoices/${i.id}/cancel`, { reason })}>Cancel invoice (uses the reason above)</button>
        </div>)}
    </div>
  );
}
export function InvoiceView() { return <Suspense fallback={<p className="card">Loading…</p>}><View /></Suspense>; }
