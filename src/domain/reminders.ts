import { addDays } from './dates';
import { isPublished } from './history';
import { portalSettings } from './portal';
import { sortShifts } from './rules';
import { businessTimeZone, localNow } from './timezone';
import type { AppData, ISODate } from './types';

export { businessTimeZone, localNow } from './timezone';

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
