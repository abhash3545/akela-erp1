'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useMe } from '@/components/AuthContext';
import { api } from '@/lib/api';
import { can } from '@/lib/roles';
import { Pill } from '@/components/Pill';
import { inr } from '@/lib/format';

type Home = {
  role: string;
  tiles: { label: string; value: number | string; kind: 'money' | 'number' | 'text'; href?: string }[];
  actions: { label: string; href: string }[];
  overdueList: { id: string; customer: string; balance: number; overdue: number }[];
  toInvoice: { id: string; number: string; order: string; customer: string; bags: number; date: string }[];
  recentOrders: { id: string; number: string; date: string; customer: string; bags: number; status: string }[];
};

export default function Dashboard() {
  const me = useMe();
  const [d, setD] = useState<Home | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api<Home>('/dashboard').then(setD).catch((e) => setError(e.message)); }, []);
  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl">Hello, {me.name.split(' ')[0]}</h1>
          <p className="mt-1 text-sm text-stone-600">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} · {me.role}</p>
        </div>
        {can(me, 'orders', 'new') && <Link href="/orders/new" className="btn">New order</Link>}
      </div>
      {error && <p role="alert" className="mb-4 text-red-700">{error}</p>}
      {!d && !error && <p className="text-stone-500">Loading…</p>}
      {d && (
        <>
          <div className="mb-6 overflow-hidden rounded-xl border border-stone-200 bg-white"><div className="-mb-px -mr-px grid grid-cols-2 lg:grid-cols-4">
            {d.tiles.map((t) => {
              const body = (
                <>
                  <p className="text-sm text-stone-600">{t.label}</p>
                  <p className="mt-2 font-[family-name:var(--font-display)] text-[1.7rem] font-semibold leading-none text-stone-950">{t.kind === 'money' ? inr(t.value) : t.kind === 'number' ? Number(t.value).toLocaleString('en-IN') : t.value}</p>
                </>
              );
              return t.href
                ? <Link key={t.label} href={t.href} className="block border-b border-r border-stone-200 p-5 transition-colors hover:bg-emerald-50">{body}</Link>
                : <div key={t.label} className="border-b border-r border-stone-200 p-5">{body}</div>;
            })}
          </div></div>
          {d.actions.length > 0 && (
            <div className="mb-6 flex flex-wrap gap-2">
              {d.actions.map((a) => <Link key={a.href + a.label} href={a.href} className="chip">{a.label}</Link>)}
            </div>
          )}
          <div className="mb-6 grid gap-4 lg:grid-cols-2">
            {d.overdueList.length > 0 && (
              <div className="card p-0 overflow-x-auto">
                <h2 className="px-4 pt-3 font-semibold">Overdue: collect first</h2>
                <table className="mt-2 w-full text-left text-sm">
                  <thead className="bg-stone-100"><tr><th className="px-4 py-2 font-medium">Customer</th><th className="px-4 py-2 text-right font-medium">Overdue</th><th className="px-4 py-2 text-right font-medium">Total owed</th></tr></thead>
                  <tbody>{d.overdueList.map((c) => (
                    <tr key={c.id} className="border-t border-stone-100 hover:bg-stone-50">
                      <td className="px-4 py-2"><Link className="text-emerald-800 underline" href={`/customers/statement/?id=${c.id}`}>{c.customer}</Link></td>
                      <td className="px-4 py-2 text-right tabular-nums text-red-800">{inr(c.overdue)}</td><td className="px-4 py-2 text-right tabular-nums">{inr(c.balance)}</td>
                    </tr>))}</tbody>
                </table>
              </div>
            )}
            {d.toInvoice.length > 0 && (
              <div className="card p-0 overflow-x-auto">
                <h2 className="px-4 pt-3 font-semibold">Delivered, invoice not raised yet</h2>
                <table className="mt-2 w-full text-left text-sm">
                  <thead className="bg-stone-100"><tr><th className="px-4 py-2 font-medium">Dispatch</th><th className="px-4 py-2 font-medium">Customer</th><th className="px-4 py-2 text-right font-medium">Bags</th><th className="px-4 py-2 font-medium">Date</th></tr></thead>
                  <tbody>{d.toInvoice.map((x) => (
                    <tr key={x.id} className="border-t border-stone-100 hover:bg-stone-50">
                      <td className="px-4 py-2"><Link className="text-emerald-800 underline" href="/dispatch/?tab=dispatches">{x.number}</Link></td>
                      <td className="px-4 py-2">{x.customer}</td><td className="px-4 py-2 text-right tabular-nums">{x.bags}</td><td className="px-4 py-2">{x.date}</td>
                    </tr>))}</tbody>
                </table>
              </div>
            )}
          </div>
          {d.recentOrders.length > 0 && (
            <>
              <h2 className="mb-2 font-semibold">Recent orders</h2>
              <div className="card overflow-x-auto p-0">
                <table className="w-full text-left text-sm">
                  <thead className="bg-stone-100"><tr>{['Order no.', 'Date', 'Customer', 'Bags', 'Status'].map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr></thead>
                  <tbody>{d.recentOrders.map((o) => (
                    <tr key={o.id} className="border-t border-stone-100">
                      <td className="px-4 py-2"><Link className="text-emerald-800 underline" href={`/orders/view/?id=${o.id}`}>{o.number}</Link></td>
                      <td className="px-4 py-2">{o.date}</td><td className="px-4 py-2">{o.customer}</td><td className="px-4 py-2">{o.bags}</td><td className="px-4 py-2"><Pill value={o.status} /></td>
                    </tr>))}</tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </>
  );
}
