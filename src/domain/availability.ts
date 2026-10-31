import { WEEKDAY_SHORT, addDays, periodStartFor, weekdayOf } from './dates';
import type { AppData, DayAvailability, Employee, ISODate } from './types';

/** The employee's availability on a day: a requested change counts from its start date. */
export function availabilityOn(emp: Employee, date: ISODate): DayAvailability | undefined {
  const c = emp.availabilityChange;
  return (c && date >= c.from ? c.availability : emp.availability)[weekdayOf(date)];
}

/** Once a change has started it simply becomes their availability. */
export function settleAvailability(emp: Employee, today: ISODate): Employee {
  const c = emp.availabilityChange;
  return c && c.from <= today ? { ...emp, availability: c.availability, availabilityChange: undefined } : emp;
}

/**
 * When an availability change made today starts: the first period that has no roster yet. A period that is
 * published, or already has shifts, keeps the availability it was built with.
 */
export function availabilityStart(data: AppData, today: ISODate): ISODate {
  const { periodAnchor, periodDays: days } = data.settings;
  let p = periodStartFor(today, periodAnchor, days);
  // (history.ts imports rules.ts, which imports this file: periods are worked out here directly.)
  const hasRoster = (start: ISODate) => data.versions.some((v) => v.periodStart === start) || data.shifts.some((s) => s.date >= start && s.date < addDays(start, days));
  if (!hasRoster(p)) return today;
  do p = addDays(p, days);
  while (hasRoster(p));
  return p;
}

/** "Mon 09:00–17:00, Tue all day, Wed —, …" */
export const describeAvailability = (list: DayAvailability[]) =>
  list.map((d, i) => `${WEEKDAY_SHORT[i]} ${!d.available ? '—' : d.from ? `${d.from}–${d.to}` : 'all day'}`).join(', ');
