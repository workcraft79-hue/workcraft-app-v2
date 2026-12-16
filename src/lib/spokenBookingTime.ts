/**
 * Turns a booking time such as "2026-12-16 01:00 PM" (or just "01:00 PM" for today) into words
 * for the spoken alert: day, then month, then year, in the owner's language.
 * Pure logic with no browser code, so it can be tested.
 */
export type SpokenLang = 'en' | 'ur' | 'ar';

const MONTHS: Record<SpokenLang, string[]> = {
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  ur: ['جنوری', 'فروری', 'مارچ', 'اپریل', 'مئی', 'جون', 'جولائی', 'اگست', 'ستمبر', 'اکتوبر', 'نومبر', 'دسمبر'],
  ar: ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'],
};

const PATTERN = /^(?:(\d{4})-(\d{2})-(\d{2})(?:\s*·\s*|\s+))?(\d{1,2}):(\d{2})\s*(AM|PM)$/i;

function englishPartOfDay(hour12: number, isPm: boolean): string {
  if (!isPm) return hour12 === 12 ? 'at night' : 'in the morning';
  if (hour12 === 12 || hour12 <= 4) return 'in the afternoon';
  if (hour12 <= 7) return 'in the evening';
  return 'at night';
}

function urduPartOfDay(hour12: number, isPm: boolean): string {
  if (!isPm) return hour12 === 12 ? 'رات' : 'صبح';
  if (hour12 === 12 || hour12 <= 3) return 'دوپہر';
  if (hour12 <= 6) return 'شام';
  return 'رات';
}

export function spokenBookingTime(timeSlot: string, lang: SpokenLang): string {
  const m = PATTERN.exec(String(timeSlot ?? '').trim());
  if (!m) return timeSlot;
  const [, year, month, day, hourText, minute, meridiem] = m;
  const hour12 = Number(hourText);
  const isPm = meridiem.toUpperCase() === 'PM';
  const clock = `${hour12}:${minute}`;

  let timeText: string;
  if (lang === 'ur') timeText = `${urduPartOfDay(hour12, isPm)} ${clock}`;
  else if (lang === 'ar') timeText = `${clock} ${isPm ? (hour12 === 12 ? 'ظهراً' : 'مساءً') : 'صباحاً'}`;
  else timeText = `${clock} ${englishPartOfDay(hour12, isPm)}`;

  if (!year) return timeText;
  const monthIndex = Number(month) - 1;
  if (monthIndex < 0 || monthIndex > 11) return timeText;
  const dateText = `${Number(day)} ${MONTHS[lang][monthIndex]} ${year}`;
  return `${dateText}${lang === 'en' ? ',' : '،'} ${timeText}`;
}
