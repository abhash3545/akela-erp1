'use client';
import { usePathname } from 'next/navigation';
import { createContext, useContext, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import type { Role } from '@/lib/roles';
import { ChangePassword } from './ChangePassword';

export type Me = { name: string; role: Role; isOwner: boolean; mustChangePassword: boolean; permissions: string[] };

const Ctx = createContext<Me | null>(null);
/** Only used below the provider on signed-in pages, where the user is always present. */
export const useMe = () => useContext(Ctx)!;

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const onLogin = usePathname().startsWith('/login');
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (onLogin) return;
    api<Me>('/auth/me').then(setMe).catch((e) => {
      if (e instanceof ApiError && e.status === 401) location.assign('/login/');
      else setError('Cannot reach the server. Reload to try again.');
    });
  }, [onLogin]);

  if (onLogin) return <>{children}</>;
  if (!me) return <p className="p-6 text-sm text-stone-500">{error || 'Loading…'}</p>;
  if (me.mustChangePassword) return <ChangePassword forced />;
  return <Ctx.Provider value={me}>{children}</Ctx.Provider>;
}
