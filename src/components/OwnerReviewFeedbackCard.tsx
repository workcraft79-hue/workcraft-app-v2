import React, { useEffect, useState } from 'react';

type Item = {
  bookingId: string;
  bookingRef: string;
  rating: number;
  feedbackText: string;
  ratedAt: string;
  clientName: string;
  clientPhone: string;
  clickedGoogle: boolean;
};

interface Props {
  salonId: string;
}

/** Owner view of customer ratings and private notes. Renders nothing if the database is unavailable. */
export const OwnerReviewFeedbackCard: React.FC<Props> = ({ salonId }) => {
  const [data, setData] = useState<{ items: Item[]; count: number; average: number | null } | null>(null);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/salons/${encodeURIComponent(salonId)}/review-feedback`, { credentials: 'include' })
      .then(async (res) => (res.ok ? await res.json() : null))
      .then((json) => {
        if (!cancelled && json?.ok) setData(json);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [salonId]);

  if (!data) return null;
  const items = showAll ? data.items : data.items.slice(0, 5);

  return (
    <section
      aria-label="Customer feedback"
      className="rounded-2xl border border-[#30363D] bg-[#161B22] p-4 sm:p-5 space-y-3"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-black text-[#F0F6FC]">Customer feedback</h2>
        <span className="text-xs text-[#8B949E] tabular-nums">
          {data.count === 0 ? 'No ratings yet' : `${data.average ?? '-'} ★ · ${data.count} rated`}
        </span>
      </div>
      {items.map((it) => {
        const digits = it.clientPhone.replace(/\D/g, '');
        const text = encodeURIComponent(`Hi ${it.clientName || ''}, thank you for your feedback. We would like to make it right.`);
        return (
          <div key={it.bookingId} className="rounded-xl border border-[#30363D] bg-[#0D1117] p-3 space-y-1 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-[#F0F6FC]">{it.clientName || 'Customer'}</span>
              <span className="text-[#D29922]" aria-label={`${it.rating} of 5`}>
                {'★'.repeat(it.rating)}
                <span className="text-[#30363D]">{'★'.repeat(5 - it.rating)}</span>
              </span>
            </div>
            {it.feedbackText && <p className="text-[#C9D1D9] break-words">{it.feedbackText}</p>}
            <div className="flex items-center justify-between gap-2 text-[#8B949E]">
              <span>{new Date(it.ratedAt).toLocaleDateString()}{it.clickedGoogle ? ' · opened Google' : ''}</span>
              {digits && (
                <a
                  href={`https://wa.me/${digits}?text=${text}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] inline-flex items-center font-bold text-[#06B6D4]"
                >
                  Reply on WhatsApp
                </a>
              )}
            </div>
          </div>
        );
      })}
      {data.items.length > 5 && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="min-h-[44px] text-xs font-bold text-[#06B6D4]"
        >
          {showAll ? 'Show fewer' : `Show all (${data.items.length})`}
        </button>
      )}
    </section>
  );
};

export default OwnerReviewFeedbackCard;
