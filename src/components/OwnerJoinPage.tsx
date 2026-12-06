import React, { useEffect, useState } from 'react';
import { KeyRound, RefreshCw, ShieldCheck } from 'lucide-react';

interface OwnerJoinPageProps {
  token: string;
}

type JoinStatus = 'loading' | 'ready' | 'invalid' | 'unavailable' | 'done';

export const OwnerJoinPage: React.FC<OwnerJoinPageProps> = ({ token }) => {
  const [status, setStatus] = useState<JoinStatus>('loading');
  const [salonName, setSalonName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [pin, setPin] = useState('');
  const [pinAgain, setPinAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [signInPhone, setSignInPhone] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/owner-invites/${encodeURIComponent(token)}`, { credentials: 'include' });
        if (cancelled) return;
        if (res.status === 404) {
          setStatus('invalid');
          return;
        }
        if (!res.ok) {
          setStatus('unavailable');
          return;
        }
        const data = (await res.json()) as { salonName?: string; ownerName?: string };
        setSalonName(String(data.salonName || ''));
        setOwnerName(String(data.ownerName || ''));
        setStatus('ready');
      } catch {
        if (!cancelled) setStatus('unavailable');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  const digitsOnly = (value: string) => value.replace(/\D/g, '').slice(0, 6);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!/^\d{6}$/.test(pin)) {
      setError('Your PIN must be exactly 6 digits.');
      return;
    }
    if (pin !== pinAgain) {
      setError('The two PINs do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch(`/api/owner-invites/${encodeURIComponent(token)}/redeem`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ pin }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; user?: { phone?: string } };
      if (!res.ok) {
        if (res.status === 404) setStatus('invalid');
        else setError(data.error || 'Could not save your PIN. Please try again.');
        return;
      }
      setSignInPhone(data.user?.phone || '');
      setStatus('done');
      window.setTimeout(() => window.location.assign('/'), 4000);
    } catch {
      setError('Network problem. Please check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#0D1117] text-[#F0F6FC] flex items-center justify-center p-4">
      <section className="w-full max-w-md rounded-2xl border border-[#30363D] bg-[#161B22] p-5 sm:p-6 space-y-5">
        <div className="space-y-1 border-b border-[#30363D] pb-4">
          <p className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#06B6D4]">WORKCRAFT Local</p>
          <h1 className="text-xl font-black tracking-tight">Set up your salon login</h1>
        </div>

        {status === 'loading' && (
          <p className="text-xs font-mono text-[#8B949E] flex items-center gap-2">
            <RefreshCw className="size-4 animate-spin" /> Checking your invite link...
          </p>
        )}

        {status === 'invalid' && (
          <div className="rounded-xl border border-[#da3633] bg-[#4C1C1D] px-3.5 py-3 text-xs text-[#F85149] space-y-1">
            <p className="font-bold">This invite link is invalid, already used, or has expired.</p>
            <p className="text-[#F0F6FC]/80">Please ask the WORKCRAFT team to send you a new link.</p>
          </div>
        )}

        {status === 'unavailable' && (
          <div className="rounded-xl border border-[#9E6A03] bg-[#3B2E0B] px-3.5 py-3 text-xs text-[#D29922]">
            The service is not reachable right now. Please try again in a minute.
          </div>
        )}

        {status === 'done' && (
          <div className="rounded-xl border border-[#116329] bg-[#0D3822] px-3.5 py-3 text-xs text-[#3FB950] flex items-center gap-2">
            <ShieldCheck className="size-4 shrink-0" />
            <span>
              PIN saved. Opening your dashboard...
              {signInPhone ? ` Next time, sign in with ${signInPhone} and your PIN.` : ''}
            </span>
          </div>
        )}

        {status === 'ready' && (
          <form onSubmit={handleSubmit} className="space-y-4">
            <p className="text-sm text-[#F0F6FC]/90 leading-relaxed">
              Welcome{ownerName ? `, ${ownerName}` : ''}! Choose a 6-digit PIN for <strong>{salonName || 'your salon'}</strong>.
              You will use it with your mobile number to sign in.
            </p>

            {error && (
              <div className="rounded-xl border border-[#da3633] bg-[#4C1C1D] px-3.5 py-2.5 text-xs font-mono font-bold text-[#F85149]">
                {error}
              </div>
            )}

            <label className="block space-y-1.5">
              <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#8B949E]">New 6-digit PIN</span>
              <input
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                maxLength={6}
                value={pin}
                onChange={(e) => setPin(digitsOnly(e.target.value))}
                className="w-full min-h-[48px] rounded-xl border border-[#30363D] bg-[#0D1117] px-3.5 py-2.5 text-lg font-mono tracking-[0.4em] text-[#F0F6FC] focus:outline-none focus:border-[#06B6D4]"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#8B949E]">Type the PIN again</span>
              <input
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                maxLength={6}
                value={pinAgain}
                onChange={(e) => setPinAgain(digitsOnly(e.target.value))}
                className="w-full min-h-[48px] rounded-xl border border-[#30363D] bg-[#0D1117] px-3.5 py-2.5 text-lg font-mono tracking-[0.4em] text-[#F0F6FC] focus:outline-none focus:border-[#06B6D4]"
              />
            </label>

            <button
              type="submit"
              disabled={submitting || pin.length !== 6 || pinAgain.length !== 6}
              className="w-full min-h-[48px] rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] disabled:opacity-50 text-[#0D1117] px-4 py-3 text-xs font-mono font-black uppercase tracking-wider flex items-center justify-center gap-2"
            >
              {submitting ? <RefreshCw className="size-4 animate-spin" /> : <KeyRound className="size-4" />}
              <span>{submitting ? 'Saving...' : 'Save PIN and open dashboard'}</span>
            </button>
          </form>
        )}
      </section>
    </main>
  );
};
