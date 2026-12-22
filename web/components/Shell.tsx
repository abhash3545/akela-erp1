'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { modules } from '@/lib/modules';
import { api } from '@/lib/api';
import { can } from '@/lib/roles';
import { useMe } from './AuthContext';

export function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname().replace(/(.)\/$/, '$1');
  const [open, setOpen] = useState(false);
  if (path === '/login') return <>{children}</>;
  return <Frame path={path} open={open} setOpen={setOpen}>{children}</Frame>;
}

function Frame({ path, open, setOpen, children }: { path: string; open: boolean; setOpen: (v: boolean) => void; children: React.ReactNode }) {
  const me = useMe();
  const [hideNote, setHideNote] = useState(false);
  useEffect(() => { try { setHideNote(sessionStorage.getItem('hideNote') === '1'); } catch { /* storage unavailable */ } }, []);
  const signOut = () => api('/auth/logout', 'POST').then(() => location.assign('/login/'));
  const [, segment, sub] = path.split('/');
  const module = segment || 'dashboard';
  const subTab = sub === 'preview' ? 'preview' : sub;
  const allowed = can(me, module, subTab);
  const nav = [['dashboard', 'Dashboard'], ...Object.entries(modules).filter(([k]) => can(me, k)).map(([k, m]) => [k, m.title])];

  return (
    <div className="min-h-screen md:flex">
      <header className="flex items-center justify-between bg-emerald-950 px-4 py-3 text-white md:hidden print:hidden">
        <span className="font-semibold">Akela Poultry</span>
        <button onClick={() => setOpen(!open)} aria-expanded={open} className="text-sm">Menu</button>
      </header>
      <aside className={`${open ? 'block' : 'hidden'} bg-emerald-950 text-emerald-50 md:sticky md:top-0 md:block md:h-screen md:w-60 md:shrink-0 md:overflow-y-auto print:hidden`}>
        <p className="hidden px-5 py-5 text-lg font-semibold md:block">Akela Poultry</p>
        <p className="px-5 pb-2 text-xs">{me.name}<br />{me.role}</p>
        <nav className="space-y-1 p-2">
          {nav.map(([key, title]) => (
            <Link key={key} href={key === 'dashboard' ? '/' : `/${key}`} onClick={() => setOpen(false)} aria-current={module === key ? 'page' : undefined}
              className={`block rounded-lg px-3 py-2 text-sm ${module === key ? 'bg-emerald-800 font-medium' : 'hover:bg-emerald-900'}`}>
              {title}
            </Link>
          ))}
        </nav>
        <div className="space-y-2 px-5 py-3 text-sm">
          <Link href="/account" onClick={() => setOpen(false)} className="block">Change password</Link>
          <button onClick={signOut}>Sign out</button>
        </div>
      </aside>
      <main className="min-w-0 flex-1 p-4 md:p-8">
        {!hideNote && (
          <p className="mb-4 flex items-start justify-between gap-3 rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-900 print:hidden">
            <span>Everything in the menu works against the database except Purchases and Supplier payments, which are not part of this version. Do not use real customer data until the checks in docs/PROGRESS.md are done.</span>
            <button aria-label="Hide this notice" className="shrink-0 font-medium" onClick={() => { setHideNote(true); try { sessionStorage.setItem('hideNote', '1'); } catch { /* ignore */ } }}>Hide</button>
          </p>
        )}
        {allowed || module === 'account' ? children : <p className="card">This screen is not available to the {me.role} role.</p>}
      </main>
    </div>
  );
}
