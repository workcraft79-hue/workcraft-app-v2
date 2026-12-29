/**
 * Formats an ISO booking date for display only.
 * API values and booking state remain YYYY-MM-DD.
 */
export function formatBookingDate(date: string | null | undefined): string {
  if (!date) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  if (!match) return date;

  const [, year, month, day] = match;
  const monthNumber = Number(month);
  const dayNumber = Number(day);

  const calendarDate = new Date(Date.UTC(Number(year), monthNumber - 1, dayNumber));
  if (
    monthNumber < 1 ||
    monthNumber > 12 ||
    dayNumber < 1 ||
    dayNumber > 31 ||
    calendarDate.getUTCFullYear() !== Number(year) ||
    calendarDate.getUTCMonth() !== monthNumber - 1 ||
    calendarDate.getUTCDate() !== dayNumber
  ) {
    return date;
  }

  return `${day}-${month}-${year}`;
}
