import { addDays } from './dates';
import { isPublished } from './history';
import { portalSettings } from './portal';
import { sortShifts } from './rules';
import type { AppData, ISODate, Settings } from './types';

export const DEFAULT_TIME_ZONE = 'Australia/Sydney';
export const businessTimeZone = (s: Settings) => s.timeZone || DEFAULT_TIME_ZONE;

/** The date and time it is now where the business is. */
export function localNow(now: Date, timeZone: string): { date: ISODate; time: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

export interface Reminder {
  employeeId: string;
  date: ISODate;
  title: string;
  body: string;
}

/**
 * Reminders due now: once the business's reminder time has passed, everyone with a published shift
 * tomorrow gets one message with all of tomorrow's shifts. Sending each only once is up to the caller.
 */
export function remindersDue(data: AppData, now: Date): Reminder[] {
  const cfg = portalSettings(data.settings);
  if (!cfg.shiftReminder) return [];
  const local = localNow(now, businessTimeZone(data.settings));
  if (local.time < cfg.reminderTime) return [];
  const tomorrow = addDays(local.date, 1);
  if (!isPublished(data, tomorrow)) return [];
  const pos = new Map(data.positions.map((p) => [p.id, p.name]));
  const byEmp = new Map<string, string[]>();
  for (const s of sortShifts(data.shifts.filter((x) => x.date === tomorrow && x.employeeId))) {
    const list = byEmp.get(s.employeeId!) ?? [];
    list.push(`${s.start}–${s.end} ${pos.get(s.positionId) ?? 'Shift'}${s.training ? ' (training)' : ''}`);
    byEmp.set(s.employeeId!, list);
  }
  return [...byEmp].map(([employeeId, list]) => ({
    employeeId,
    date: tomorrow,
    title: list.length === 1 ? 'Your shift tomorrow' : `Your ${list.length} shifts tomorrow`,
    body: list.join(' · '),
  }));
}
