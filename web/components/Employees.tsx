'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { roles } from '@/lib/roles';
import { useMe } from './AuthContext';

type Employee = { id: string; code: string; name: string; mobile: string; department: string | null; designation: string | null; status: string; role: string | null };

const fields = [
  ['code', 'Employee ID', 'text', true], ['name', 'Name', 'text', true], ['mobile', 'Mobile number', 'tel', true],
  ['email', 'Email', 'email', false], ['department', 'Department', 'text', false], ['designation', 'Designation', 'text', false],
  ['territory', 'Territory', 'text', false], ['joiningDate', 'Joining date', 'date', false],
] as const;

export function Employees() {
  const me = useMe();
  const can = (p: string) => me.isOwner || me.permissions.includes(p);
  const [rows, setRows] = useState<Employee[]>([]);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [resetting, setResetting] = useState<Employee | null>(null);
  const [places, setPlaces] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => { api<{ id: string; name: string }[]>('/locations').then(setPlaces).catch((e) => setError(e.message)); }, []);
  const load = useCallback(() => api<Employee[]>('/employees').then(setRows).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);

  async function run(action: () => Promise<unknown>, done: string) {
    setError(''); setNotice('');
    try { await action(); setNotice(done); await load(); return true; }
    catch (e) { setError((e as Error).message); return false; }
  }

  async function add(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data: Record<string, unknown> = Object.fromEntries([...new FormData(e.currentTarget)].filter(([, v]) => v));
    const { role, temporaryPassword, ...employee } = data;
    if (role && !temporaryPassword) return setError('Enter a temporary password for the login');
    const body = role ? { ...employee, login: { role, temporaryPassword } } : employee;
    if (await run(() => api('/employees', 'POST', body), 'Employee added')) setAdding(false);
  }

  async function reset(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const temporaryPassword = new FormData(e.currentTarget).get('temporaryPassword');
    if (await run(() => api(`/employees/${resetting!.id}/reset-password`, 'POST', { temporaryPassword }), 'Password reset')) setResetting(null);
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Employees</h1>
        {can('employees.create') && <button className="btn" onClick={() => setAdding(!adding)}>{adding ? 'Close' : 'Add employee'}</button>}
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="text-sm text-emerald-800">{notice}</p>}
      {adding && (
        <form onSubmit={add} className="card grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {fields.map(([name, label, type, required]) => (
            <label key={name}><span className="label">{label}</span><input name={name} type={type} required={required} className="input" /></label>
          ))}
          <label><span className="label">Outlet / warehouse</span>
            <select name="locationId" className="input"><option value="">None</option>{places.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
          {me.isOwner && (
            <>
              <label><span className="label">App access role</span>
                <select name="role" className="input"><option value="">No login</option>{roles.map((r) => <option key={r}>{r}</option>)}</select></label>
              <label><span className="label">Temporary password (10+ characters)</span><input name="temporaryPassword" type="password" autoComplete="new-password" className="input" /></label>
            </>
          )}
          <div className="col-span-full"><button className="btn">Save employee</button></div>
        </form>
      )}
      {resetting && (
        <form onSubmit={reset} className="card flex flex-wrap items-end gap-3">
          <label><span className="label">New temporary password for {resetting.name}</span><input name="temporaryPassword" type="password" required autoComplete="new-password" className="input" /></label>
          <button className="btn">Reset</button>
          <button type="button" className="py-2 text-sm" onClick={() => setResetting(null)}>Cancel</button>
        </form>
      )}
      <div className="card overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead className="bg-stone-100 text-stone-600"><tr>{['Employee ID', 'Name', 'Mobile', 'Designation', 'Role', 'Status', ''].map((h) => <th key={h} className="whitespace-nowrap px-4 py-3">{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="whitespace-nowrap border-t border-stone-100">
                <td className="px-4 py-3">{r.code}</td><td className="px-4">{r.name}</td><td className="px-4">{r.mobile}</td>
                <td className="px-4">{r.designation}</td><td className="px-4">{r.role ?? 'No login'}</td>
                <td className="px-4">
                  {can('employees.edit') && r.role !== 'Owner' ? (
                    <select aria-label={`Status of ${r.name}`} className="input w-auto" value={r.status}
                      onChange={(e) => run(() => api(`/employees/${r.id}`, 'PATCH', { status: e.target.value }), 'Status updated')}>
                      <option value="ACTIVE">Active</option><option value="ON_LEAVE">On leave</option><option value="LEFT">Left</option>
                    </select>
                  ) : r.status}
                </td>
                <td className="px-4">{me.isOwner && r.role && r.role !== 'Owner' && <button className="text-emerald-800" onClick={() => setResetting(r)}>Reset password</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
