'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { list } from '@/lib/api';
import { modules, type Tab } from '@/lib/modules';
import { resources } from '@/lib/resources';
import { Company } from './Company';
import { Transfers } from './Transfers';
import { LiveResource } from './LiveResource';
import { can, type Role } from '@/lib/roles';
import { AddForm } from './AddForm';
import { Reports } from './Reports';
import { AccountReports, Ledger, ReportView } from './AccountReports';
import { useMe } from './AuthContext';
import { Employees } from './Employees';
import { Table } from './Table';

/** Roles that may open an add form, per module. Owner always can. */
const writers: Record<string, Role[]> = {
  customers: ['Sales Executive', 'Accounts Manager', 'Outlet Manager'],
  visits: ['Sales Executive'],
  team: ['Sales Head'],
  pricing: ['Accounts Manager'],
  inventory: ['Warehouse Manager', 'Outlet Manager'],
  dispatch: ['Warehouse Manager'],
  purchases: ['Purchase Manager'],
  invoices: ['Accounts Manager'],
  payments: ['Accounts Manager', 'Accountant'],
  accounts: ['Accounts Manager', 'Accountant', 'Outlet Manager'],
};

export function ModulePage({ slug }: { slug: string }) {
  const m = modules[slug];
  const me = useMe();
  const { role } = me;
  const tabs = m.tabs.filter((t) => (me.isOwner || can(me, slug, t.id)));
  const [active, setActive] = useState('');
  useEffect(() => { const t = new URLSearchParams(window.location.search).get('tab'); if (t) setActive(t); }, []);
  const current = tabs.find((t) => t.id === active) ?? tabs.find((t) => !t.href);

  if (slug === 'employees') return <Employees />;

  function content(tab: Tab) {
    const key = `${slug}/${tab.id}`;
    if (key === 'accounts/ledger' || key === 'accounts/cash' || key === 'accounts/bank') return <Ledger key={key} mode={tab.id as 'ledger' | 'cash' | 'bank'} />;
    if (slug === 'reports' && tab.id === 'accounts') return <AccountReports key={tab.id} />;
    if (slug === 'reports' && ['owner', 'sales', 'executive', 'warehouse', 'outlet'].includes(tab.id)) return <ReportView key={tab.id} kind={tab.id} />;
    if (slug === 'reports') return <Reports key={tab.id} group={tab.id} />;
    if (key === 'settings/company') return <Company />;
    if (key === 'inventory/transfers') return <Transfers />;
    if (resources[key]) return <LiveResource key={key} config={resources[key]} />;
    return <div className="card text-sm"><p className="font-medium">Not included in this version</p><p className="mt-1 text-stone-600">Purchases and suppliers are planned for a later phase. Stock currently enters through <b>Inventory, Receipts</b>.</p></div>;
  }

  return (
    <>
      <h1 className="mb-4 text-2xl font-semibold">{m.title}</h1>
      <div className="mb-4 flex flex-wrap gap-2">
        {tabs.map((t) => t.href
          ? <Link key={t.id} href={t.href} className="chip">{t.title}</Link>
          : <button key={t.id} onClick={() => setActive(t.id)} className={`chip ${t === current ? 'chip-on' : ''}`}>{t.title}</button>)}
      </div>
      {current && content(current)}
    </>
  );
}

function List({ slug, tab, role }: { slug: string; tab: Tab; role: Role }) {
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  useEffect(() => { list(`${slug}/${tab.id}`).then(setRows); }, [slug, tab.id]);
  const shown = rows.filter((r) => Object.values(r).join(' ').toLowerCase().includes(query.toLowerCase()));
  const me = useMe();
  const mayAdd = tab.add && (me.isOwner || (writers[slug]?.includes(role) && me.permissions.includes(`${slug}.create`)));
  const fields = tab.add?.fields.filter((f) => !(f.restricted && role === 'Sales Executive')) ?? [];

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input className="input max-w-xs" placeholder="Search" aria-label="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
        <button className="btn" disabled>Export</button>
        {mayAdd && <button className="btn" onClick={() => setAdding(!adding)}>{adding ? 'Close' : tab.add!.label}</button>}
      </div>
      {adding && mayAdd && <AddForm fields={fields} />}
      <Table columns={tab.columns!} rows={shown} />
    </>
  );
}
