import { DateTime } from 'luxon';
export const at = (iso: string, tz: string) => DateTime.fromISO(iso, { zone: tz });
/** Value for <input type="datetime-local">, in the user's configured zone. */
export const toInput = (iso: string | null | undefined, tz: string) => (iso ? at(iso, tz).toFormat("yyyy-MM-dd'T'HH:mm") : '');
export const time = (iso: string, tz: string) => at(iso, tz).toLocaleString(DateTime.TIME_SIMPLE);
export function when(iso: string, tz: string) {
  const d = at(iso, tz);
  const days = d.startOf('day').diff(DateTime.now().setZone(tz).startOf('day'), 'days').days;
  const day =
    days === 0
      ? 'Today'
      : days === 1
        ? 'Tomorrow'
        : days === -1
          ? 'Yesterday'
          : d.toLocaleString(d.year === DateTime.now().year ? { weekday: 'short', day: 'numeric', month: 'short' } : DateTime.DATE_MED);
  return `${day}, ${d.toLocaleString(DateTime.TIME_SIMPLE)}`;
}
export const ago = (iso: string) =>
  Math.abs(Date.now() - Date.parse(iso)) < 60_000 ? 'just now' : (DateTime.fromISO(iso).toRelative() ?? '');
export const fileSize = (n: number) =>
  n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`;
export const words = (s: string) => s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
