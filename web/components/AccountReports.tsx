'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { inr, today } from '@/lib/format';

type Row = Record<string, string | number>;
const fy = () => { const d = new Date(Date.now() + 5.5 * 3600_000); const y = d.getUTCMonth() >= 3 ? d.getUTCFullYear() : d.getUTCFullYear() - 1; return `${y}-04-01`; };

function csv(name: string, head: string[], rows: (string | number)[][]) {
  const cell = (v: string | number) => `"${String(v).replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;
  const url = URL.createObjectURL(new Blob(['﻿' + [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
  Object.assign(document.createElement('a'), { href: url, download: `${name}.csv` }).click();
  URL.revokeObjectURL(url);
}
export function Grid({ head, rows, name, wrap }: { head: string[]; rows: (string | number)[][]; name: string; wrap?: boolean }) {
  const money = (v: string | number, i: number) => (typeof v === 'number' && !/bags|%/i.test(head[i]) ? inr(v) : v);
  return (
    <div className="space-y-2">
      <button className="btn" disabled={!rows.length} onClick={() => csv(name, head, rows)}>Export CSV</button>
      <div className="card overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead className="bg-stone-100"><tr>{head.map((h) => <th key={h} className="whitespace-nowrap px-4 py-3 font-medium">{h}</th>)}</tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i} className="border-t border-stone-100">{r.map((v, j) => <td key={j} className={`${wrap && typeof v === 'string' && v.length > 30 ? 'min-w-[18rem] whitespace-normal' : 'whitespace-nowrap'} px-4 py-2`}>{money(v, j)}</td>)}</tr>)}
            {!rows.length && <tr><td colSpan={head.length} className="px-4 py-8 text-center text-stone-500">No entries in this period</td></tr>}</tbody>
        </table>
      </div>
    </div>
  );
}

const reports = ['Trial balance', 'Profit and loss', 'Balance sheet', 'Day book', 'GST summary'] as const;

export function AccountReports() {
  const [which, setWhich] = useState<(typeof reports)[number]>('Trial balance');
  const [from, setFrom] = useState(fy());
  const [to, setTo] = useState(today());
  const [loaded, setLoaded] = useState<{ key: string; data: Record<string, unknown> | Row[] } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setError('');
    const q = `from=${from}&to=${to}`;
    const path = { 'Trial balance': `/accounting/reports/trial-balance?to=${to}`, 'Profit and loss': `/accounting/reports/profit-loss?${q}`, 'Balance sheet': `/accounting/reports/balance-sheet?to=${to}`, 'Day book': `/accounting/reports/day-book?${q}`, 'GST summary': `/invoices/reports/gst?${q}` }[which];
    const key = `${which}|${from}|${to}`;
    api<Record<string, unknown> | Row[]>(path).then((data) => setLoaded({ key, data })).catch((e) => setError(e.message));
  }, [which, from, to]);
  // Only show data that belongs to the report on screen, never the previous report's result.
  const data = loaded && loaded.key === `${which}|${from}|${to}` ? loaded.data : null;

  type R = Record<string, string | number>;
  type D = { rows: R[]; income: R[]; expense: R[]; assets: R[]; liabilities: R[]; equity: R[]; totalDebit: number; totalCredit: number; totalIncome: number; totalExpense: number; profit: number; profitToDate: number; totalAssets: number; totalLiabilitiesAndEquity: number; difference: number; note: string };
  const d = data as unknown as D | null;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">{reports.map((r) => <button key={r} onClick={() => setWhich(r)} className={`chip ${r === which ? 'chip-on' : ''}`}>{r}</button>)}</div>
      <div className="flex flex-wrap gap-3">
        {!['Trial balance', 'Balance sheet'].includes(which) && <label><span className="label">From</span><input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>}
        <label><span className="label">{['Trial balance', 'Balance sheet'].includes(which) ? 'As on' : 'To'}</span><input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {d && which === 'Trial balance' && <>
        <Grid name="trial-balance" head={['Code', 'Account', 'Debit', 'Credit']} rows={d.rows.map((r) => [r.code, r.account, r.debit, r.credit])} />
        <p className="text-sm">Total debit {inr(d.totalDebit)} · Total credit {inr(d.totalCredit)} {d.totalDebit === d.totalCredit ? '· balanced' : '· NOT BALANCED'}</p></>}
      {d && which === 'Profit and loss' && <>
        <Grid name="profit-loss" head={['Section', 'Account', 'Amount']} rows={[...d.income.map((r) => ['Income', r.account, r.amount]), ...d.expense.map((r) => ['Expense', r.account, r.amount])]} />
        <p className="text-sm">Income {inr(d.totalIncome)} · Expenses {inr(d.totalExpense)} · <b>{d.profit >= 0 ? 'Profit' : 'Loss'} {inr(Math.abs(d.profit))}</b></p></>}
      {d && which === 'Balance sheet' && <>
        <Grid name="balance-sheet" head={['Section', 'Account', 'Amount']} rows={[...d.assets.map((r) => ['Assets', r.account, r.amount]), ...d.liabilities.map((r) => ['Liabilities', r.account, r.amount]), ...d.equity.map((r) => ['Equity', r.account, r.amount]), ['Equity', 'Profit to date', d.profitToDate]]} />
        <p className="text-sm">Assets {inr(d.totalAssets)} · Liabilities and equity {inr(d.totalLiabilitiesAndEquity)} · Difference {inr(d.difference)}</p></>}
      {Array.isArray(data) && which === 'Day book' && <Grid name="day-book" head={['Voucher', 'Date', 'Type', 'Accounts', 'Amount', 'Narration']} rows={(data as Row[]).map((r) => [r.number, r.date, r.type, r.accounts, r.amount, r.narration])} />}
      {d && which === 'GST summary' && <>
        <Grid name="gst-summary" head={['HSN', 'GST %', 'Bags', 'Taxable', 'CGST', 'SGST', 'IGST']} rows={d.rows.map((r) => [r.hsn, r.gstRate, r.bags, r.taxable, r.cgst, r.sgst, r.igst])} />
        <p className="text-sm text-stone-500">{d.note}</p></>}
    </div>
  );
}

export function Ledger({ mode }: { mode: 'ledger' | 'cash' | 'bank' }) {
  const [accounts, setAccounts] = useState<{ id: string; code: string; name: string; cashBank: string }[]>([]);
  const [accountId, setAccountId] = useState('');
  const [from, setFrom] = useState(fy());
  const [to, setTo] = useState(today());
  const [res, setRes] = useState<{ account: string; opening: number; closing: number; rows: Row[] } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api<typeof accounts>('/accounting/accounts').then((a) => {
      const shown = mode === 'ledger' ? a : a.filter((x) => x.cashBank === (mode === 'cash' ? 'Cash' : 'Bank'));
      setAccounts(shown); setAccountId(shown[0]?.id ?? '');
    }).catch((e) => setError(e.message));
  }, [mode]);
  useEffect(() => {
    if (!accountId) return;
    setError('');
    api<typeof res>(`/accounting/reports/ledger?accountId=${accountId}&from=${from}&to=${to}`).then(setRes).catch((e) => setError(e.message));
  }, [accountId, from, to]);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-3">
        <label><span className="label">Account</span><select className="input" value={accountId} onChange={(e) => setAccountId(e.target.value)}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}</select></label>
        <label><span className="label">From</span><input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label><span className="label">To</span><input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {res && <>
        <p className="text-sm">Opening {inr(res.opening)} · Closing <b>{inr(res.closing)}</b></p>
        <Grid name="ledger" head={['Date', 'Voucher', 'Particulars', 'Debit', 'Credit', 'Balance']} rows={res.rows.map((r) => [r.date, r.voucher, r.particulars, r.debit, r.credit, r.balance])} /></>}
    </div>
  );
}

type Section = { title: string; columns: string[]; rows: (string | number)[][] };
export function ReportView({ kind }: { kind: string }) {
  const [from, setFrom] = useState(`${today().slice(0, 8)}01`);
  const [to, setTo] = useState(today());
  const [res, setRes] = useState<{ key: string; sections: Section[]; period: string } | null>(null);
  const [error, setError] = useState('');
  const key = `${kind}|${from}|${to}`;
  useEffect(() => {
    setError('');
    api<{ sections: Section[]; period: string }>(`/reports/summary/${kind}?from=${from}&to=${to}`).then((r) => setRes({ key, ...r })).catch((e) => setError(e.message));
  }, [kind, from, to, key]);
  const data = res && res.key === key ? res : null;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        <label><span className="label">From</span><input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label><span className="label">To</span><input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {data?.sections.map((s) => <div key={s.title}><h2 className="mb-2 font-semibold">{s.title}</h2><Grid name={`${kind}-${s.title.toLowerCase().replace(/\W+/g, '-')}`} head={s.columns} rows={s.rows} /></div>)}
    </div>
  );
}
