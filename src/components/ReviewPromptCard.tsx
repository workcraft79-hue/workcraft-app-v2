import React, { useEffect, useState } from 'react';

type Pending = {
  bookingId: string;
  salonName: string;
  serviceSummary: string;
  googleReviewUrl: string;
};

const TEXT: Record<string, Record<string, string>> = {
  en: {
    title: 'How was your visit?',
    note: 'Private note to the salon (optional)',
    send: 'Send',
    notNow: 'Not now',
    didnt: "I didn't visit",
    thanks: 'Thank you! Your feedback was sent to the salon.',
    google: 'Review on Google',
    done: 'Done',
  },
  ur: {
    title: 'آپ کی وزٹ کیسی رہی؟',
    note: 'سیلون کے لیے نجی پیغام (اختیاری)',
    send: 'بھیجیں',
    notNow: 'ابھی نہیں',
    didnt: 'میں وزٹ پر نہیں گیا',
    thanks: 'شکریہ! آپ کی رائے سیلون کو بھیج دی گئی ہے۔',
    google: 'گوگل پر ریویو دیں',
    done: 'ٹھیک ہے',
  },
  roman_ur: {
    title: 'Aap ki visit kaisi rahi?',
    note: 'Salon ke liye private paigham (ikhtiyari)',
    send: 'Bhejein',
    notNow: 'Abhi nahi',
    didnt: 'Main visit par nahi gaya/gayi',
    thanks: 'Shukriya! Aap ki raay salon ko bhej di gayi hai.',
    google: 'Google par review dein',
    done: 'Theek hai',
  },
  ar: {
    title: 'كيف كانت زيارتك؟',
    note: 'رسالة خاصة للصالون (اختياري)',
    send: 'إرسال',
    notNow: 'ليس الآن',
    didnt: 'لم أقم بالزيارة',
    thanks: 'شكرًا! تم إرسال رأيك إلى الصالون.',
    google: 'قيّم على Google',
    done: 'تم',
  },
};

interface Props {
  salonCode: string;
  cToken?: string | null;
  lang?: string;
}

/** Pop-up shown to a returning customer for their latest finished visit. Google link is shown to everyone. */
export const ReviewPromptCard: React.FC<Props> = ({ salonCode, cToken, lang = 'en' }) => {
  const t = TEXT[lang] || TEXT.en;
  const [pending, setPending] = useState<Pending | null>(null);
  const [step, setStep] = useState<'rate' | 'thanks'>('rate');
  const [rating, setRating] = useState(0);
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);

  const base = `/api/public/salons/${encodeURIComponent(salonCode)}`;
  const qs = cToken ? `?c=${encodeURIComponent(cToken)}` : '';

  useEffect(() => {
    let cancelled = false;
    fetch(`${base}/pending-review${qs}`, { credentials: 'include' })
      .then(async (res) => (res.ok ? ((await res.json()) as { pending?: Pending | null }) : null))
      .then((data) => {
        if (!cancelled && data?.pending) setPending(data.pending);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [base, qs]);

  const send = async (action: string, extra: Record<string, unknown> = {}) => {
    if (!pending) return false;
    try {
      const res = await fetch(`${base}/review${qs}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingId: pending.bookingId, action, ...extra }),
      });
      return res.ok;
    } catch {
      return false;
    }
  };

  if (!pending) return null;
  const dir = lang === 'ur' || lang === 'ar' ? 'rtl' : 'ltr';

  const close = () => setPending(null);

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-3" dir={dir}>
      <div className="w-full max-w-sm rounded-2xl border border-[#30363D] bg-[#161B22] p-4 space-y-3 text-[#F0F6FC]">
        {step === 'rate' ? (
          <>
            <div className="space-y-0.5">
              <h2 className="text-base font-black">{t.title}</h2>
              <p className="text-xs text-[#8B949E]">
                {pending.salonName}
                {pending.serviceSummary ? ` · ${pending.serviceSummary}` : ''}
              </p>
            </div>
            <div className="flex justify-center gap-1" dir="ltr">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-label={`${n}`}
                  onClick={() => setRating(n)}
                  className={`size-11 text-3xl leading-none ${n <= rating ? 'text-[#D29922]' : 'text-[#30363D]'}`}
                >
                  ★
                </button>
              ))}
            </div>
            <label className="block text-xs text-[#8B949E] space-y-1">
              <span>{t.note}</span>
              <textarea
                value={feedback}
                onChange={(e) => setFeedback(e.target.value.slice(0, 600))}
                rows={3}
                className="w-full rounded-xl border border-[#30363D] bg-[#0D1117] p-2 text-sm text-[#F0F6FC]"
              />
            </label>
            <button
              type="button"
              disabled={busy || rating < 1}
              onClick={async () => {
                setBusy(true);
                const ok = await send('RATE', { rating, feedback });
                setBusy(false);
                if (ok) setStep('thanks');
              }}
              className="min-h-[44px] w-full rounded-xl bg-[#06B6D4] px-3 text-sm font-bold text-[#0D1117] disabled:opacity-40"
            >
              {t.send}
            </button>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={async () => {
                  await send('SKIP');
                  close();
                }}
                className="min-h-[44px] flex-1 rounded-xl border border-[#30363D] px-3 text-xs font-bold text-[#8B949E]"
              >
                {t.notNow}
              </button>
              <button
                type="button"
                onClick={async () => {
                  await send('DIDNT_VISIT');
                  close();
                }}
                className="min-h-[44px] flex-1 rounded-xl border border-[#30363D] px-3 text-xs font-bold text-[#8B949E]"
              >
                {t.didnt}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="text-sm font-bold">{t.thanks}</p>
            {pending.googleReviewUrl && (
              <a
                href={pending.googleReviewUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => {
                  void send('GOOGLE_CLICK');
                }}
                className="flex min-h-[44px] w-full items-center justify-center rounded-xl border border-[#06B6D4] px-3 text-sm font-bold text-[#06B6D4]"
              >
                {t.google}
              </a>
            )}
            <button
              type="button"
              onClick={close}
              className="min-h-[44px] w-full rounded-xl border border-[#30363D] px-3 text-xs font-bold text-[#8B949E]"
            >
              {t.done}
            </button>
          </>
        )}
      </div>
    </div>
  );
};

export default ReviewPromptCard;
