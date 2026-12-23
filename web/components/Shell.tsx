'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { modules } from '@/lib/modules';
import { api } from '@/lib/api';
import { can } from '@/lib/roles';
import { BagMark } from './Brand';
import { useMe } from './AuthContext';
import { BarChart3, BookOpenText, Boxes, ClipboardList, FileText, KeyRound, LayoutDashboard, LogOut, MapPinned, Menu, Package, Settings, ShieldCheck, ShoppingCart, Store, Tags, Truck, UserCog, Users, UsersRound, Wallet, X } from 'lucide-react';

const icons: Record<string, React.ComponentType<{ className?: string }>> = {
  dashboard: LayoutDashboard, customers: Users, visits: MapPinned, orders: ClipboardList, team: UsersRound, pricing: Tags, products: Package,
  inventory: Boxes, dispatch: Truck, purchases: ShoppingCart, invoices: FileText, payments: Wallet, accounts: BookOpenText, credit: ShieldCheck,
  outlets: Store, reports: BarChart3, employees: UserCog, settings: Settings,
};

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

  const initials = me.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();

  return (
    <div className="min-h-screen md:flex">
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-stone-200 bg-white px-4 py-2.5 md:hidden print:hidden">
        <span className="flex items-center gap-2 font-[family-name:var(--font-display)] text-lg font-semibold"><BagMark size={26} />Akela Poultry</span>
        <button onClick={() => setOpen(!open)} aria-expanded={open} aria-label={open ? 'Close menu' : 'Open menu'} className="rounded-lg p-2 hover:bg-stone-100">{open ? <X className="size-5" /> : <Menu className="size-5" />}</button>
      </header>
      <aside className={`${open ? 'flex' : 'hidden'} flex-col border-b border-stone-200 bg-white md:sticky md:top-0 md:flex md:h-screen md:w-64 md:shrink-0 md:border-b-0 md:border-r print:hidden`}>
        <div className="hidden items-center gap-2.5 px-5 pb-4 pt-6 md:flex">
          <BagMark size={34} />
          <div className="leading-tight">
            <p className="font-[family-name:var(--font-display)] text-lg font-semibold text-stone-950">Akela Poultry</p>
            <p className="text-xs text-stone-500">Feed business</p>
          </div>
        </div>
        <nav aria-label="Main" className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-3 py-2">
          {nav.map(([key, title]) => {
            const Icon = icons[key] ?? LayoutDashboard;
            const on = module === key;
            return (
              <Link key={key} href={key === 'dashboard' ? '/' : `/${key}`} onClick={() => setOpen(false)} aria-current={on ? 'page' : undefined}
                className={`group flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors ${on ? 'bg-emerald-50 font-semibold text-emerald-900 shadow-[inset_3px_0_0_var(--color-maize-500)]' : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'}`}>
                <Icon className={`size-[18px] shrink-0 ${on ? 'text-emerald-700' : 'text-stone-400 group-hover:text-stone-600'}`} />
                {title}
              </Link>
            );
          })}
        </nav>
        <div className="border-t border-stone-200 p-3">
          <div className="flex items-center gap-3 px-2 py-1.5">
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-emerald-800 text-sm font-semibold text-white">{initials}</span>
            <div className="min-w-0 leading-tight"><p className="truncate text-sm font-semibold text-stone-900">{me.name}</p><p className="text-xs text-stone-500">{me.role}</p></div>
          </div>
          <div className="mt-1 grid grid-cols-2 gap-1">
            <Link href="/account" onClick={() => setOpen(false)} className="flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-medium text-stone-600 hover:bg-stone-100"><KeyRound className="size-3.5" />Password</Link>
            <button onClick={signOut} className="flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-medium text-stone-600 hover:bg-stone-100"><LogOut className="size-3.5" />Sign out</button>
          </div>
        </div>
      </aside>
      <main className="min-w-0 flex-1 px-4 py-5 md:px-10 md:py-8">
        {!hideNote && (
          <p className="mb-5 flex items-start justify-between gap-3 rounded-lg border border-maize-200 bg-maize-50 px-3.5 py-2.5 text-sm text-stone-800 print:hidden">
            <span>Test version. Purchases and supplier payments are not included yet. Use dummy data only until the checks in docs/PROGRESS.md are done.</span>
            <button aria-label="Hide this notice" className="shrink-0 font-semibold text-maize-700 hover:text-stone-900" onClick={() => { setHideNote(true); try { sessionStorage.setItem('hideNote', '1'); } catch { /* ignore */ } }}>Hide</button>
          </p>
        )}
        {allowed || module === 'account' ? children : <p className="card">This screen is not available to the {me.role} role.</p>}
      </main>
    </div>
  );
}
