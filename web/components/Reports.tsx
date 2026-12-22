'use client';
import { useState } from 'react';
import { reportNames } from '@/lib/modules';

const filters = ['Outlet', 'Warehouse', 'Customer', 'Sales executive', 'Product', 'Transaction type'];

export function Reports({ group }: { group: string }) {
  const [report, setReport] = useState(reportNames[group][0]);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {reportNames[group].map((r) => (
          <button key={r} onClick={() => setReport(r)} className={`chip ${r === report ? 'chip-on' : ''}`}>{r}</button>
        ))}
      </div>
      <div className="card space-y-3">
        <h2 className="font-semibold">{report}</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label><span className="label">From</span><input className="input" type="date" /></label>
          <label><span className="label">To</span><input className="input" type="date" /></label>
          {filters.map((f) => (
            <label key={f}><span className="label">{f}</span><select className="input"><option>All</option></select></label>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="btn" disabled>Run report</button>
          <button className="btn" disabled>Export Excel</button>
          <button className="btn" disabled>Export PDF</button>
        </div>
        <p className="text-sm text-stone-500">Results need the backend.</p>
      </div>
    </div>
  );
}
