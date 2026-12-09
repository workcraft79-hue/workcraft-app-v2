export interface AutoCompleteCandidate {
  id: string;
  status: string;
  flagged?: boolean;
  canceled?: boolean;
  scheduledEndMs?: number;
}

/** Minutes after a booking ends before the dashboard marks it Completed. */
export const AUTO_COMPLETE_GRACE_MS = 15 * 60 * 1000;

/**
 * Bookings the dashboard should mark Completed by itself: still open (confirmed or in the chair),
 * not flagged, at least 15 minutes past their end time, and not already rejected by the server.
 * Canceled and no-show bookings are never touched.
 */
export function selectBookingsDueForAutoComplete<T extends AutoCompleteCandidate>(
  bookings: readonly T[],
  nowMs: number,
  skipIds: ReadonlySet<string> = new Set()
): T[] {
  return bookings.filter(
    (b) =>
      (b.status === 'CONFIRMED' || b.status === 'IN_CHAIR') &&
      !b.flagged &&
      !b.canceled &&
      !skipIds.has(b.id) &&
      typeof b.scheduledEndMs === 'number' &&
      nowMs >= b.scheduledEndMs + AUTO_COMPLETE_GRACE_MS
  );
}
