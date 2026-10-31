import type { ISODate, Settings } from './types';

export const DEFAULT_TIME_ZONE = 'Australia/Sydney';
export const businessTimeZone = (s: Settings) => s.timeZone || DEFAULT_TIME_ZONE;

function parts(at: Date, timeZone: string): Record<string, string> {
  return Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
}

/** The date and time it is now where the business is. */
export function localNow(now: Date, timeZone: string): { date: ISODate; time: string } {
  const p = parts(now, timeZone);
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

/** The instant a wall-clock time (date + HH:MM) happens in a time zone, daylight saving included. */
export function zonedToUtc(date: ISODate, time: string, timeZone: string): Date {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  // The zone's offset at that moment, worked out twice so a daylight-saving change in between is caught.
  const offsetAt = (t: number) => {
    const p = parts(new Date(t), timeZone);
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - t;
  };
  let utc = wall - offsetAt(wall);
  utc = wall - offsetAt(utc);
  return new Date(utc);
}
