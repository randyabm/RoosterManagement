import { addDays, toISO, weekdayOf } from './dates';
import { findHeaderRow, normalize, parseBool, parseDate, text, type Sheet } from './imports';
import type { Holiday, ISODate } from './types';

/**
 * Public holidays: the Victorian calendar computed for any year, and reading holiday lists
 * from files (.ics calendars, or spreadsheets with a date and a name column).
 */

const iso = (y: number, m: number, d: number): ISODate => toISO(new Date(y, m - 1, d));

/** Easter Sunday (Gregorian calendar, anonymous algorithm). */
export function easterSunday(year: number): ISODate {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return iso(year, month, day);
}

/** The n-th given weekday (0 = Monday) of a month. */
function nthWeekday(year: number, month: number, weekday: number, n: number): ISODate {
  const first = iso(year, month, 1);
  const offset = (weekday - weekdayOf(first) + 7) % 7;
  return addDays(first, offset + (n - 1) * 7);
}

/** Next Monday when the date falls on a weekend. */
const mondayIfWeekend = (d: ISODate): ISODate => (weekdayOf(d) === 5 ? addDays(d, 2) : weekdayOf(d) === 6 ? addDays(d, 1) : d);

/**
 * Victorian public holidays (Public Holidays Act 1993) for a year. The Friday before the AFL Grand Final is
 * set by the government each year: it is estimated as the Friday before the last Saturday of September.
 */
export function victoriaHolidays(year: number): Holiday[] {
  const easter = easterSunday(year);
  const list: Holiday[] = [];
  const add = (date: ISODate, name: string) => list.push({ date, name, closed: false });

  const newYear = iso(year, 1, 1);
  add(newYear, "New Year's Day");
  if (weekdayOf(newYear) >= 5) add(mondayIfWeekend(newYear), "New Year's Day (additional)");
  const ausDay = iso(year, 1, 26);
  add(mondayIfWeekend(ausDay), weekdayOf(ausDay) >= 5 ? 'Australia Day (observed)' : 'Australia Day');
  add(nthWeekday(year, 3, 0, 2), 'Labour Day');
  add(addDays(easter, -2), 'Good Friday');
  add(addDays(easter, -1), 'Saturday before Easter Sunday');
  add(easter, 'Easter Sunday');
  add(addDays(easter, 1), 'Easter Monday');
  add(iso(year, 4, 25), 'ANZAC Day');
  add(nthWeekday(year, 6, 0, 2), "King's Birthday");
  const lastSat = (() => {
    let d = iso(year, 9, 30);
    while (weekdayOf(d) !== 5) d = addDays(d, -1);
    return d;
  })();
  add(addDays(lastSat, -1), 'Friday before the AFL Grand Final (estimated — check the official date)');
  add(nthWeekday(year, 11, 1, 1), 'Melbourne Cup (metropolitan Melbourne)');

  // Christmas and Boxing Day on a weekend move to the following working days.
  const xmas = iso(year, 12, 25);
  const boxing = iso(year, 12, 26);
  add(xmas, 'Christmas Day');
  add(boxing, 'Boxing Day');
  if (weekdayOf(xmas) >= 5) add(iso(year, 12, 27), 'Christmas Day (additional)');
  if (weekdayOf(boxing) >= 5) add(iso(year, 12, 28), 'Boxing Day (additional)');

  return list.sort((a, b) => a.date.localeCompare(b.date));
}

/** Adds or updates holidays by date. Existing "closed" flags are kept unless the incoming list sets them. */
export function mergeHolidays(existing: Holiday[], incoming: (Holiday & { closedSet?: boolean })[]): { holidays: Holiday[]; added: number; updated: number } {
  const byDate = new Map(existing.map((h) => [h.date, h]));
  let added = 0;
  let updated = 0;
  for (const { closedSet, ...h } of incoming) {
    const old = byDate.get(h.date);
    if (!old) added++;
    else if (old.name !== h.name || (closedSet && old.closed !== h.closed)) updated++;
    byDate.set(h.date, old && !closedSet ? { ...h, closed: old.closed } : h);
  }
  return { holidays: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)), added, updated };
}

export interface HolidayFileResult {
  holidays: (Holiday & { closedSet?: boolean })[];
  errors: string[];
}

/** iCalendar (.ics) files, e.g. the public holiday calendars published by governments. */
export function parseIcs(content: string): HolidayFileResult {
  const unfolded = content.replace(/\r?\n[ \t]/g, '');
  const holidays: Holiday[] = [];
  const errors: string[] = [];
  for (const block of unfolded.split('BEGIN:VEVENT').slice(1)) {
    const prop = (name: string) => block.match(new RegExp(`^${name}(?:;[^:\\r\\n]*)?:(.*)$`, 'm'))?.[1]?.trim();
    const start = prop('DTSTART')?.match(/^(\d{4})(\d{2})(\d{2})/);
    const summary = (prop('SUMMARY') ?? 'Public holiday').replace(/\\([,;\\])/g, '$1').replace(/\\n/gi, ' ');
    if (!start) {
      errors.push(`"${summary}": no start date`);
      continue;
    }
    const first = `${start[1]}-${start[2]}-${start[3]}`;
    // All-day events end the day after (exclusive); longer events become one holiday per day.
    const end = prop('DTEND')?.match(/^(\d{4})(\d{2})(\d{2})/);
    const last = end ? addDays(`${end[1]}-${end[2]}-${end[3]}`, -1) : first;
    for (let d = first; ; d = addDays(d, 1)) {
      holidays.push({ date: d, name: summary, closed: false });
      if (d >= last) break;
    }
  }
  return { holidays, errors };
}

const DATE_HEADERS = ['date', 'fecha', 'day', 'holiday date', 'dia'];
const NAME_HEADERS = ['name', 'holiday', 'public holiday', 'description', 'nombre', 'festivo', 'descripcion', 'summary', 'event'];
const CLOSED_HEADERS = ['closed', 'cerrado', 'business closed'];

/** Spreadsheets with a Date column and a Name column (an optional Closed column: Yes/No). */
export function holidaysFromSheet(sheet: Sheet): HolidayFileResult {
  const headerRow = findHeaderRow(sheet);
  const headers = (sheet[headerRow] ?? []).map((h) => normalize(h));
  const find = (names: string[]) => headers.findIndex((h) => names.includes(h));
  let dateCol = find(DATE_HEADERS);
  let nameCol = find(NAME_HEADERS);
  const closedCol = find(CLOSED_HEADERS);
  let rows = sheet.slice(headerRow + 1);
  if (dateCol < 0) {
    // No recognisable headers: take the first column that parses as dates, and the next text column as the name.
    rows = sheet;
    const probe = sheet.find((r) => r.some((c) => tryDate(c)));
    dateCol = probe ? probe.findIndex((c) => tryDate(c)) : -1;
    nameCol = probe ? probe.findIndex((c, i) => i !== dateCol && typeof c === 'string' && c.trim() && !tryDate(c)) : -1;
  }
  if (dateCol < 0) return { holidays: [], errors: ['No date column found. Use a column called "Date" (DD/MM/YYYY) and one called "Name".'] };

  const holidays: HolidayFileResult['holidays'] = [];
  const errors: string[] = [];
  rows.forEach((r, i) => {
    if (!r.some((c) => text(c))) return;
    try {
      const date = parseDate(r[dateCol], 'Date');
      if (!date) return;
      const closed = closedCol >= 0 ? parseBool(r[closedCol]) : undefined;
      holidays.push({ date, name: (nameCol >= 0 ? text(r[nameCol]) : '') || 'Public holiday', closed: closed ?? false, closedSet: closed !== undefined });
    } catch (e) {
      errors.push(`Row ${headerRow + i + 2}: ${(e as Error).message}`);
    }
  });
  return { holidays, errors };
}

function tryDate(c: unknown): boolean {
  try {
    return !!parseDate(c as never, '');
  } catch {
    return false;
  }
}

/** Columns used by the holiday export and template, so a downloaded list can be edited and re-imported. */
export function holidaySheet(holidays: Holiday[]): Sheet {
  return [['Date', 'Name', 'Closed'], ...holidays.map((h) => [h.date.split('-').reverse().join('/'), h.name, h.closed ? 'Yes' : 'No'])];
}
