import React from 'react';

export type BookingNoticeCode = 'load' | 'status' | null;

const TEXT: Record<string, Record<'load' | 'status', string>> = {
  en: {
    load: 'Could not refresh bookings. Showing the last saved list. Check your internet connection.',
    status: 'That booking change was not saved. The list will refresh to the saved state.',
  },
  ur: {
    load: 'بکنگز اپ ڈیٹ نہیں ہو سکیں۔ آخری محفوظ فہرست دکھائی جا رہی ہے۔ انٹرنیٹ چیک کریں۔',
    status: 'بکنگ کی تبدیلی محفوظ نہیں ہوئی۔ فہرست محفوظ حالت پر واپس آ جائے گی۔',
  },
  ar: {
    load: 'تعذر تحديث الحجوزات. تظهر آخر قائمة محفوظة. تحقق من اتصال الإنترنت.',
    status: 'لم يتم حفظ تغيير الحجز. ستعود القائمة إلى الحالة المحفوظة.',
  },
};

interface Props {
  code: BookingNoticeCode;
  lang?: string;
}

/** Small warning bar for the owner's booking list. Renders nothing when there is no problem. */
export const OwnerBookingSyncNotice: React.FC<Props> = ({ code, lang = 'en' }) => {
  if (!code) return null;
  const t = TEXT[lang] || TEXT.en;
  const dir = lang === 'ur' || lang === 'ar' ? 'rtl' : 'ltr';
  return (
    <div
      role="alert"
      dir={dir}
      className="rounded-lg border border-[#F85149]/40 bg-[#F85149]/10 px-3 py-2 text-xs font-semibold text-[#FFA198]"
    >
      {t[code]}
    </div>
  );
};
