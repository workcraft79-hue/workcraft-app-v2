import React, { useState } from 'react';
import { Check, Copy, Link2, MessageCircle, RefreshCw, X } from 'lucide-react';

interface InviteResult {
  inviteUrl: string;
  expiresAt: string;
  ownerName: string;
  phoneDigits: string;
}

export const FounderOwnerInvitePanel: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [salon, setSalon] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [ownerPhone, setOwnerPhone] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<InviteResult | null>(null);
  const [copied, setCopied] = useState<'link' | 'message' | null>(null);

  const reset = () => {
    setSalon('');
    setOwnerName('');
    setOwnerPhone('');
    setError(null);
    setResult(null);
    setCopied(null);
  };

  const buildMessage = (r: InviteResult) =>
    `Assalam o Alaikum ${r.ownerName}! Welcome to WORKCRAFT Local. ` +
    `Open this link to set your PIN and start using your salon portal:\n${r.inviteUrl}\n\n` +
    `The link works once and expires in 48 hours.`;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/founder/owner-invites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ salonId: salon.trim(), ownerName: ownerName.trim(), ownerPhone: ownerPhone.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as { inviteUrl?: string; expiresAt?: string; error?: string };
      if (!res.ok || !data.inviteUrl) {
        setError(data.error || `Could not create the invite (HTTP ${res.status}).`);
        return;
      }
      setResult({
        inviteUrl: data.inviteUrl,
        expiresAt: data.expiresAt || '',
        ownerName: ownerName.trim(),
        phoneDigits: ownerPhone.replace(/\D/g, ''),
      });
    } catch {
      setError('Network problem. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const copy = async (kind: 'link' | 'message') => {
    if (!result) return;
    const text = kind === 'link' ? result.inviteUrl : buildMessage(result);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      window.setTimeout(() => setCopied(null), 2000);
    } catch {
      setError('Copy was blocked by the browser. Select the text and copy it by hand.');
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed bottom-4 right-4 z-40 min-h-[44px] rounded-full bg-[#06B6D4] hover:bg-[#22D3EE] text-[#0D1117] px-4 text-[11px] font-mono font-black uppercase tracking-wider shadow-lg flex items-center gap-2"
      >
        <Link2 className="size-4" />
        <span>Owner invite</span>
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-3">
          <div className="w-full max-w-md max-h-[92vh] overflow-y-auto rounded-2xl border border-[#30363D] bg-[#161B22] p-5 space-y-4 text-[#F0F6FC]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-black tracking-tight">Invite a salon owner</h2>
                <p className="text-xs text-[#8B949E]">Creates a one-time link. The owner sets their own 6-digit PIN.</p>
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => {
                  setOpen(false);
                  reset();
                }}
                className="rounded-lg p-2 text-[#8B949E] hover:text-[#F0F6FC]"
              >
                <X className="size-5" />
              </button>
            </div>

            {error && (
              <div className="rounded-xl border border-[#da3633] bg-[#4C1C1D] px-3.5 py-2.5 text-xs font-mono font-bold text-[#F85149] break-words">
                {error}
              </div>
            )}

            {!result ? (
              <form onSubmit={handleCreate} className="space-y-3">
                <label className="block space-y-1.5">
                  <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#8B949E]">Salon code</span>
                  <input
                    type="text"
                    value={salon}
                    onChange={(e) => setSalon(e.target.value)}
                    placeholder="e.g. wc_qa_a_20261130"
                    autoCapitalize="none"
                    className="w-full min-h-[48px] rounded-xl border border-[#30363D] bg-[#0D1117] px-3.5 py-2.5 text-base focus:outline-none focus:border-[#06B6D4]"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#8B949E]">Owner name</span>
                  <input
                    type="text"
                    value={ownerName}
                    onChange={(e) => setOwnerName(e.target.value)}
                    className="w-full min-h-[48px] rounded-xl border border-[#30363D] bg-[#0D1117] px-3.5 py-2.5 text-base focus:outline-none focus:border-[#06B6D4]"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#8B949E]">Owner mobile (with country code)</span>
                  <input
                    type="tel"
                    value={ownerPhone}
                    onChange={(e) => setOwnerPhone(e.target.value)}
                    placeholder="+92 300 1234567"
                    className="w-full min-h-[48px] rounded-xl border border-[#30363D] bg-[#0D1117] px-3.5 py-2.5 text-base focus:outline-none focus:border-[#06B6D4]"
                  />
                </label>
                <button
                  type="submit"
                  disabled={loading || !salon.trim() || !ownerName.trim() || !ownerPhone.trim()}
                  className="w-full min-h-[48px] rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] disabled:opacity-50 text-[#0D1117] px-4 py-3 text-xs font-mono font-black uppercase tracking-wider flex items-center justify-center gap-2"
                >
                  {loading ? <RefreshCw className="size-4 animate-spin" /> : <Link2 className="size-4" />}
                  <span>{loading ? 'Creating...' : 'Create invite link'}</span>
                </button>
              </form>
            ) : (
              <div className="space-y-3">
                <div className="rounded-xl border border-[#116329] bg-[#0D3822] px-3.5 py-2.5 text-xs text-[#3FB950]">
                  Invite ready for {result.ownerName}. It works once and expires on{' '}
                  {result.expiresAt ? new Date(result.expiresAt).toLocaleString() : 'the expiry date'}.
                </div>
                <textarea
                  readOnly
                  value={buildMessage(result)}
                  rows={6}
                  onFocus={(e) => e.currentTarget.select()}
                  className="w-full rounded-xl border border-[#30363D] bg-[#0D1117] p-3 text-xs font-mono text-[#F0F6FC]"
                />
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => copy('message')}
                    className="min-h-[44px] rounded-xl border border-[#30363D] hover:border-[#06B6D4] px-3 text-[11px] font-mono font-bold uppercase flex items-center justify-center gap-2"
                  >
                    {copied === 'message' ? <Check className="size-4 text-[#3FB950]" /> : <Copy className="size-4" />}
                    Copy message
                  </button>
                  <button
                    type="button"
                    onClick={() => copy('link')}
                    className="min-h-[44px] rounded-xl border border-[#30363D] hover:border-[#06B6D4] px-3 text-[11px] font-mono font-bold uppercase flex items-center justify-center gap-2"
                  >
                    {copied === 'link' ? <Check className="size-4 text-[#3FB950]" /> : <Copy className="size-4" />}
                    Copy link
                  </button>
                </div>
                <a
                  href={`https://wa.me/${result.phoneDigits}?text=${encodeURIComponent(buildMessage(result))}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[48px] rounded-xl bg-[#238636] hover:bg-[#2EA043] text-white px-4 py-3 text-xs font-mono font-black uppercase tracking-wider flex items-center justify-center gap-2"
                >
                  <MessageCircle className="size-4" />
                  <span>Open WhatsApp with this message</span>
                </a>
                <button
                  type="button"
                  onClick={reset}
                  className="w-full min-h-[44px] rounded-xl border border-[#30363D] px-3 text-[11px] font-mono font-bold uppercase text-[#8B949E]"
                >
                  Create another invite
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
};
