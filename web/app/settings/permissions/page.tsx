'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useMe } from '@/components/AuthContext';
import { api } from '@/lib/api';
import { modules } from '@/lib/modules';

const actions = ['view', 'create', 'edit', 'approve', 'delete', 'export'];
type RoleRow = { name: string; isOwner: boolean; permissions: string[] };

export default function Permissions() {
  const me = useMe();
  const [rows, setRows] = useState<RoleRow[]>([]);
  const [name, setName] = useState('Sales Executive');
  const [message, setMessage] = useState('');
  useEffect(() => { api<RoleRow[]>('/roles').then(setRows).catch((e) => setMessage(e.message)); }, []);
  const role = rows.find((r) => r.name === name);
  const locked = !me.isOwner || !role || role.isOwner;

  function toggle(p: string) {
    setMessage('');
    setRows(rows.map((r) => r.name !== name ? r : { ...r, permissions: r.permissions.includes(p) ? r.permissions.filter((x) => x !== p) : [...r.permissions, p] }));
  }
  async function save() {
    try {
      await api(`/roles/${encodeURIComponent(name)}/permissions`, 'PUT', { permissions: role!.permissions });
      setMessage('Saved');
    } catch (e) { setMessage((e as Error).message); }
  }

  return (
    <div className="space-y-4">
      <Link href="/settings" className="text-sm text-emerald-800">← Settings</Link>
      <h1 className="text-2xl font-semibold">Roles & permissions</h1>
      <select className="input max-w-xs" aria-label="Role" value={name} onChange={(e) => { setName(e.target.value); setMessage(''); }}>
        {rows.map((r) => <option key={r.name}>{r.name}</option>)}
      </select>
      <div className="card overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="bg-stone-100"><tr><th className="px-4 py-3 text-left">Module</th>{actions.map((a) => <th key={a} className="px-3 capitalize">{a}</th>)}</tr></thead>
          <tbody>
            {Object.entries(modules).map(([key, m]) => (
              <tr key={key} className="border-t border-stone-100">
                <td className="whitespace-nowrap px-4 py-2">{m.title}</td>
                {actions.map((a) => (
                  <td key={a} className="text-center"><input type="checkbox" aria-label={`${a} ${m.title}`} disabled={locked}
                    checked={!!role && (role.isOwner || role.permissions.includes(`${key}.${a}`))} onChange={() => toggle(`${key}.${a}`)} /></td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button className="btn" disabled={locked} onClick={save}>Save permissions</button>
      {message && <p role="status" className="text-sm">{message}</p>}
    </div>
  );
}
