'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { inr } from '@/lib/format';

type O = { id: string; number: string; date: string; customer: string; bags: number; amount: number; by: string; status: string };

export default function Approvals() {
  const [rows, setRows] = useState<O[]>([]);
  const [error, setError] = useState('');
  useEffect(() => { api<O[]>('/orders').then((r) => setRows(r.filter((o) => ['SUBMITTED', 'UNDER_REVIEW'].includes(o.status)))).catch((e) => setError(e.message)); }, []);
  return (
    <div className="space-y-4">
      <Link href="/orders" className="text-sm text-emerald-800">← All orders</Link>
      <h1 className="text-2xl font-semibold">Orders waiting for a decision</h1>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="card overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead className="bg-stone-100"><tr>{['Order', 'Date', 'Customer', 'Bags', 'Amount', 'By', 'Status'].map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((o) => <tr key={o.id} className="border-t"><td className="px-4 py-3"><Link className="text-emerald-800 underline" href={`/orders/view/?id=${o.id}`}>{o.number}</Link></td><td className="px-4">{o.date}</td><td className="px-4">{o.customer}</td><td className="px-4">{o.bags}</td><td className="px-4">{inr(o.amount)}</td><td className="px-4">{o.by}</td><td className="px-4">{o.status}</td></tr>)}
            {!rows.length && <tr><td colSpan={7} className="px-4 py-10 text-center text-stone-500">Nothing is waiting</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
