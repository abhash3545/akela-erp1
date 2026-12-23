'use client';
import { Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';
import { BagMark } from '@/components/Brand';
import { api } from '@/lib/api';

/** A pallet of 50 kg feed bags, laid in brick bond. Pure shapes, no image file. */
function Pallet() {
  const bag = (x: number, y: number, tone: string, key: string) => (
    <g key={key} transform={`translate(${x} ${y})`}>
      <rect width="156" height="74" rx="14" fill={tone} />
      <rect y="27" width="156" height="22" fill="#e9a820" />
      <path d="M16 11h124" stroke="#ffffff" strokeOpacity=".35" strokeWidth="2" strokeLinecap="round" strokeDasharray="3 5" />
      <path d="M16 64h124" stroke="#ffffff" strokeOpacity=".35" strokeWidth="2" strokeLinecap="round" strokeDasharray="3 5" />
      <text x="78" y="43" textAnchor="middle" fontSize="13" fontWeight="700" fill="#0f1614" fontFamily="var(--font-sans)">50 kg</text>
    </g>
  );
  const tones = ['#2f7d70', '#1f6458', '#4f9a8d'];
  const rows: [number, number][][] = [
    [[0, 0], [162, 0], [324, 0]],
    [[81, 1], [243, 1]],
    [[0, 2], [162, 2], [324, 2]],
    [[81, 3], [243, 3]],
  ];
  return (
    <svg viewBox="0 0 480 400" className="w-full max-w-[26rem]" role="img" aria-label="A pallet of stacked feed bags">
      <g transform="translate(0 4)">
        {rows.map((row, r) => row.map(([x], i) => bag(x, 252 - r * 80 + 0, tones[(r + i) % 3], `${r}-${i}`)))}
        <rect x="-6" y="332" width="492" height="16" rx="3" fill="#a06e0b" />
        <rect x="14" y="348" width="80" height="26" rx="3" fill="#7d5508" />
        <rect x="200" y="348" width="80" height="26" rx="3" fill="#7d5508" />
        <rect x="386" y="348" width="80" height="26" rx="3" fill="#7d5508" />
      </g>
    </svg>
  );
}

export default function Login() {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      await api('/auth/login', 'POST', { identifier: f.get('identifier'), password: f.get('password') });
      location.assign('/');
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }
  return (
    <main className="grid min-h-screen lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <section className="relative flex flex-col justify-between gap-8 overflow-hidden bg-emerald-800 px-6 py-8 text-white sm:px-10 lg:px-14 lg:py-12">
        <div className="flex items-center gap-3">
          <span className="grid size-11 place-items-center rounded-xl bg-white"><BagMark size={30} /></span>
          <span className="font-[family-name:var(--font-display)] text-xl font-semibold">Akela Poultry</span>
        </div>
        <div className="max-w-lg">
          <h1 className="font-[family-name:var(--font-display)] text-4xl font-semibold leading-[1.05] tracking-tight text-white sm:text-5xl lg:text-6xl">From the mill to the dealer’s door.</h1>
          <p className="mt-4 max-w-md text-base text-emerald-100 lg:text-lg">Orders, stock, dispatch, invoices and accounts for the whole feed business, in one place.</p>
        </div>
        <div className="hidden lg:block"><Pallet /></div>
        <p className="text-sm text-emerald-200">Akela Poultry Private Limited</p>
      </section>

      <section className="flex items-center justify-center bg-white px-6 py-12 sm:px-10">
        <form method="post" onSubmit={submit} className="w-full max-w-sm">
          <h2 className="font-[family-name:var(--font-display)] text-3xl font-semibold text-stone-950">Sign in</h2>
          <p className="mt-1.5 text-sm text-stone-600">Use the mobile number or email your owner registered for you.</p>
          <div className="mt-8 space-y-5">
            <label className="block"><span className="label">Mobile or email</span>
              <input name="identifier" required autoComplete="username" inputMode="email" className="input py-2.5" /></label>
            <label className="block"><span className="label">Password</span>
              <span className="relative block">
                <input name="password" type={show ? 'text' : 'password'} required autoComplete="current-password" className="input py-2.5 pr-11" />
                <button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-stone-500 hover:bg-stone-100 hover:text-stone-800">
                  {show ? <EyeOff className="size-[18px]" /> : <Eye className="size-[18px]" />}
                </button>
              </span></label>
          </div>
          {error && <p role="alert" className="mt-5 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800">{error}</p>}
          <button className="btn mt-7 w-full py-3 text-base" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
          <p className="mt-6 text-sm text-stone-500">Forgot your password? Ask the owner to reset it for you.</p>
        </form>
      </section>
    </main>
  );
}
