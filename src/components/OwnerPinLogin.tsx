import React, { useState } from 'react';
import { KeyRound, RefreshCw } from 'lucide-react';
import type { AuthUser } from '../types/auth';

interface OwnerPinLoginProps {
  onAuthenticated: (user: AuthUser) => void;
}

export const OwnerPinLogin: React.FC<OwnerPinLoginProps> = ({ onAuthenticated }) => {
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/owner-pin-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ phone: phone.trim(), pin }),
      });
      const data = (await res.json().catch(() => ({}))) as { user?: AuthUser; error?: string };
      if (!res.ok || !data.user) {
        setError(data.error || 'Phone number or PIN is incorrect.');
        return;
      }
      onAuthenticated(data.user);
    } catch {
      setError('Network problem. Please check your connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="rounded-2xl border border-[#30363D] bg-[#161B22] p-5 sm:p-6 space-y-4">
      <div className="space-y-1 border-b border-[#30363D] pb-3">
        <h2 className="text-base font-black tracking-tight text-[#F0F6FC]">Salon owner? Sign in with your PIN</h2>
        <p className="text-xs text-[#8B949E] leading-relaxed">
          Use your mobile number and the 6-digit PIN you chose from your invite link.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-[#da3633] bg-[#4C1C1D] px-3.5 py-2.5 text-xs font-mono font-bold text-[#F85149] break-words">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-3">
        <label className="block space-y-1.5">
          <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#8B949E]">Mobile number</span>
          <input
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="e.g. +92 300 1234567"
            autoComplete="tel"
            className="w-full min-h-[48px] rounded-xl border border-[#30363D] bg-[#0D1117] px-3.5 py-2.5 text-base text-[#F0F6FC] focus:outline-none focus:border-[#06B6D4]"
          />
        </label>
        <label className="block space-y-1.5">
          <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#8B949E]">6-digit PIN</span>
          <input
            type="password"
            inputMode="numeric"
            autoComplete="current-password"
            maxLength={6}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
            className="w-full min-h-[48px] rounded-xl border border-[#30363D] bg-[#0D1117] px-3.5 py-2.5 text-lg font-mono tracking-[0.4em] text-[#F0F6FC] focus:outline-none focus:border-[#06B6D4]"
          />
        </label>
        <button
          type="submit"
          disabled={loading || !phone.trim() || pin.length !== 6}
          className="w-full min-h-[48px] rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] disabled:opacity-50 text-[#0D1117] px-4 py-3 text-xs font-mono font-black uppercase tracking-wider flex items-center justify-center gap-2"
        >
          {loading ? <RefreshCw className="size-4 animate-spin" /> : <KeyRound className="size-4" />}
          <span>{loading ? 'Signing in...' : 'Sign in with PIN'}</span>
        </button>
      </form>
    </section>
  );
};
