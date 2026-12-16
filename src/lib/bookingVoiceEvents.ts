/**
 * Decides which customer booking changes should be announced aloud on the salon owner's dashboard.
 * Pure logic with no browser or React code, so it can be tested.
 */

export interface VoiceBookingSnapshot {
  id: string;
  clientName: string;
  barberName: string;
  phone: string;
  service: string;
  /** "2026-12-07 · 01:00 PM" (salon-local date and time) */
  timeSlot: string;
  sourceType?: string;
  status: string;
}

export type SpokenBookingEventType =
  | 'APPOINTMENT_CONFIRMED'
  | 'URGENT_BRIDAL_GROOM'
  | 'APPOINTMENT_CANCELED'
  | 'RESCHEDULE_CONFIRMED';

export interface SpokenBookingEvent {
  eventType: SpokenBookingEventType;
  booking: VoiceBookingSnapshot;
  /** Time to read out: only the time for today, the date plus time for another day. */
  spokenTime: string;
}

const BRIDAL_OR_GROOM = /bridal|groom|wedding|dulh|دلہن|دولہا|عروس/i;

export function isBridalOrGroomService(serviceText: string): boolean {
  return BRIDAL_OR_GROOM.test(serviceText);
}

function toSpokenTime(timeSlot: string, todayLabel: string, alwaysSayDate = false): string {
  const [datePart, timePart] = timeSlot.split(' · ');
  if (!timePart) return timeSlot;
  return datePart === todayLabel && !alwaysSayDate ? timePart : `${datePart} ${timePart}`;
}

/**
 * @param previous   the bookings seen on the previous check (null before the first check)
 * @param next       the bookings from the latest check
 * @param todayLabelFor  returns today's date label ("YYYY-MM-DD") in the salon's own timezone
 */
export function detectSpokenBookingEvents(
  previous: Map<string, VoiceBookingSnapshot> | null,
  next: VoiceBookingSnapshot[],
  todayLabelFor: (booking: VoiceBookingSnapshot) => string
): SpokenBookingEvent[] {
  if (!previous) return [];
  const events: SpokenBookingEvent[] = [];
  for (const booking of next) {
    // Bookings the owner enters at the counter are never read out loud.
    if (booking.sourceType === 'OWNER_WALKIN') continue;
    const before = previous.get(booking.id);
    const spokenTime = toSpokenTime(booking.timeSlot, todayLabelFor(booking));

    if (!before) {
      if (booking.status === 'CONFIRMED') {
        events.push({
          eventType: isBridalOrGroomService(booking.service) ? 'URGENT_BRIDAL_GROOM' : 'APPOINTMENT_CONFIRMED',
          booking,
          spokenTime,
        });
      }
      continue;
    }
    if (before.status !== 'CANCELED' && booking.status === 'CANCELED') {
      events.push({ eventType: 'APPOINTMENT_CANCELED', booking, spokenTime });
      continue;
    }
    if (before.status !== 'CANCELED' && booking.status !== 'CANCELED' && before.timeSlot !== booking.timeSlot) {
      // A move always says the date too, so the owner can tell a same-day change from another day.
      events.push({
        eventType: 'RESCHEDULE_CONFIRMED',
        booking,
        spokenTime: toSpokenTime(booking.timeSlot, todayLabelFor(booking), true),
      });
    }
  }
  return events;
}
