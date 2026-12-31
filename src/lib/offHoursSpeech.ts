import type { OffHoursAnnouncementEvent } from '../types/concierge';

export type AnnouncementLang = 'en' | 'ur' | 'ar';

/**
 * Pure helper: filter persisted off-hours events to the target salon, window, and unannounced IDs.
 */
export function selectNewOffHoursEvents(
  events: OffHoursAnnouncementEvent[],
  alreadyAnnouncedIds: Set<string>,
  nowMs = Date.now(),
  windowMinutes = 30
): OffHoursAnnouncementEvent[] {
  const cutoffMs = nowMs - windowMinutes * 60000;
  const seenInBatch = new Set<string>();
  return events.filter((ev) => {
    if (!ev || !ev.id) return false;
    if (alreadyAnnouncedIds.has(ev.id) || seenInBatch.has(ev.id)) return false;
    const createdMs = Date.parse(ev.createdAt);
    if (!Number.isFinite(createdMs) || createdMs < cutoffMs) return false;
    seenInBatch.add(ev.id);
    return true;
  });
}

/**
 * Pure helper: builds localized spoken text for a persisted booking change event.
 */
export function formatOffHoursAnnouncementText(
  event: OffHoursAnnouncementEvent,
  lang: AnnouncementLang
): string {
  const when = [event.appointmentDate, event.timeSlot].filter(Boolean).join(' ');
  const client = event.clientName || 'Guest';
  const service = event.serviceText || 'service';
  const barber = event.barberName || 'stylist';

  if (lang === 'ur') {
    if (event.action === 'CANCELED') {
      return `منسوخ شدہ بکنگ: ${client} نے ${when} کو ${barber} کے ساتھ ${service} منسوخ کر دی۔`;
    }
    if (event.action === 'RESCHEDULED') {
      return `تبدیل شدہ بکنگ: ${client} کی ${service} اب ${when} کو ${barber} کے ساتھ ہے۔`;
    }
    return `نئی بکنگ: ${client}، ${service}، ${barber} کے ساتھ، ${when}۔`;
  }

  if (lang === 'ar') {
    if (event.action === 'CANCELED') {
      return `إلغاء حجز: ألغى ${client} موعد ${service} مع ${barber} يوم ${when}.`;
    }
    if (event.action === 'RESCHEDULED') {
      return `تعديل موعد: تم نقل موعد ${client} لخدمة ${service} مع ${barber} إلى ${when}.`;
    }
    return `حجز جديد: ${client}، خدمة ${service} مع ${barber} يوم ${when}.`;
  }

  if (event.action === 'CANCELED') {
    return `Canceled booking: ${client} canceled ${service} with ${barber} for ${when}.`;
  }
  if (event.action === 'RESCHEDULED') {
    return `Rescheduled booking: ${client} moved ${service} with ${barber} to ${when}.`;
  }
  return `New booking: ${client} booked ${service} with ${barber} for ${when}.`;
}

export function formatEmptyOffHoursMessage(lang: AnnouncementLang): string {
  if (lang === 'ur') {
    return 'پچھلے تیس منٹ میں کوئی نئی بکنگ یا تبدیلی نہیں ہوئی۔';
  }
  if (lang === 'ar') {
    return 'لا توجد حجوزات أو تعديلات جديدة خلال الثلاثين دقيقة الماضية.';
  }
  return 'No new booking updates in the last 30 minutes.';
}
