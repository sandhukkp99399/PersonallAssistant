import { DateTime } from 'luxon';
import type { Recurrence } from '@pa/shared-types';

/** Reads an ISO value; one without an offset is wall-clock time in the user's zone. */
export function toDate(value: string, tz: string): Date {
  return DateTime.fromISO(value, { zone: tz }).toJSDate();
}

/**
 * First occurrence strictly after `after`. Steps from the original anchor in the user's zone, so
 * "9:00 every day" stays at 9:00 across daylight saving and "the 31st" returns to the 31st.
 */
export function nextOccurrence(anchor: Date, recurrence: Recurrence, tz: string, after: Date): Date | null {
  if (recurrence === 'none') return null;
  const start = DateTime.fromJSDate(anchor, { zone: tz });
  const unit = recurrence === 'weekly' ? 'weeks' : recurrence === 'monthly' ? 'months' : 'days';
  const elapsed = Math.floor(DateTime.fromJSDate(after, { zone: tz }).diff(start, unit).as(unit));
  for (let n = Math.max(1, elapsed - 1); ; n++) {
    const next = start.plus({ [unit]: n });
    if (next.toMillis() <= after.getTime()) continue;
    if (recurrence === 'weekdays' && next.weekday > 5) continue;
    return next.toJSDate();
  }
}
