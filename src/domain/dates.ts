import type { HHmm, ISODate, Weekday } from './types';

export function toISO(d: Date): ISODate {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function fromISO(iso: ISODate): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(iso: ISODate, n: number): ISODate {
  const d = fromISO(iso);
  d.setDate(d.getDate() + n);
  return toISO(d);
}

export function diffDays(a: ISODate, b: ISODate): number {
  const ms = fromISO(a).getTime() - fromISO(b).getTime();
  return Math.round(ms / 86_400_000);
}

export function weekdayOf(iso: ISODate): Weekday {
  return ((fromISO(iso).getDay() + 6) % 7) as Weekday;
}

export function mondayOf(iso: ISODate): ISODate {
  return addDays(iso, -weekdayOf(iso));
}

export function rangeDays(start: ISODate, count: number): ISODate[] {
  return Array.from({ length: count }, (_, i) => addDays(start, i));
}

export function inRange(iso: ISODate, start: ISODate, end: ISODate): boolean {
  return iso >= start && iso <= end;
}

export function minutesOf(t: HHmm): number {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

/** Start/end as minutes from the start of `date`; end may exceed 1440 for overnight shifts. */
export function spanMinutes(start: HHmm, end: HHmm): [number, number] {
  const s = minutesOf(start);
  let e = minutesOf(end);
  if (e <= s) e += 1440;
  return [s, e];
}

/** Absolute interval in epoch minutes, used for overlap / rest checks across days. */
export function absoluteSpan(date: ISODate, start: HHmm, end: HHmm): [number, number] {
  const base = fromISO(date).getTime() / 60_000;
  const [s, e] = spanMinutes(start, end);
  return [base + s, base + e];
}

export function todayISO(): ISODate {
  return toISO(new Date());
}

/** Start of the roster period containing `iso`. */
export function periodStartFor(iso: ISODate, anchor: ISODate, periodDays: number): ISODate {
  const diff = diffDays(iso, anchor);
  const k = Math.floor(diff / periodDays);
  return addDays(anchor, k * periodDays);
}

export const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const WEEKDAY_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function fmtDay(iso: ISODate): string {
  const d = fromISO(iso);
  return `${WEEKDAY_SHORT[weekdayOf(iso)]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

export function fmtShort(iso: ISODate): string {
  const d = fromISO(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

export function fmtHours(h: number): string {
  const r = Math.round(h * 100) / 100;
  return `${Number.isInteger(r) ? r : r.toFixed(1)}h`;
}
