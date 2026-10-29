import { addDays, weekdayOf } from './dates';
import type { ISODate } from './types';

/**
 * Reads the days of an absence from a short message such as "estoy enfermo, no voy hoy ni mañana"
 * or "sick until Friday". Used when no AI service is configured, and as its fallback.
 * Always shown to the person for confirmation before anything is recorded.
 */
export interface ParsedAbsence {
  from: ISODate;
  to: ISODate;
  /** False when no day was mentioned and today was assumed. */
  confident: boolean;
}

const WEEKDAYS: Record<string, number> = {
  lunes: 0, martes: 1, miercoles: 2, jueves: 3, viernes: 4, sabado: 5, domingo: 6,
  monday: 0, tuesday: 1, wednesday: 2, thursday: 3, friday: 4, saturday: 5, sunday: 6,
  mon: 0, tue: 1, tues: 1, wed: 2, thu: 3, thur: 3, thurs: 3, fri: 4, sat: 5, sun: 6,
};
const MONTHS: Record<string, number> = {
  ene: 1, enero: 1, jan: 1, january: 1, feb: 2, febrero: 2, february: 2, mar: 3, marzo: 3, march: 3, abr: 4, abril: 4, apr: 4, april: 4,
  may: 5, mayo: 5, jun: 6, junio: 6, june: 6, jul: 7, julio: 7, july: 7, ago: 8, agosto: 8, aug: 8, august: 8,
  sep: 9, sept: 9, septiembre: 9, setiembre: 9, september: 9, oct: 10, octubre: 10, october: 10, nov: 11, noviembre: 11, november: 11,
  dic: 12, diciembre: 12, dec: 12, december: 12,
};
const NUMBERS: Record<string, number> = { un: 1, uno: 1, una: 1, one: 1, dos: 2, two: 2, tres: 3, three: 3, cuatro: 4, four: 4, cinco: 5, five: 5, seis: 6, six: 6, siete: 7, seven: 7 };

const pad = (n: number) => String(n).padStart(2, '0');

/** The next date (today included) that falls on a weekday. */
function nextWeekday(today: ISODate, wd: number): ISODate {
  return addDays(today, (wd - weekdayOf(today) + 7) % 7);
}

/** A day/month without a year: this year, or next year if that date is long gone. */
function dayMonth(today: ISODate, d: number, m: number, y?: number): ISODate | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  let year = y ?? Number(today.slice(0, 4));
  if (year < 100) year += 2000;
  let iso = `${year}-${pad(m)}-${pad(d)}`;
  if (!y && iso < addDays(today, -60)) iso = `${year + 1}-${pad(m)}-${pad(d)}`;
  return new Date(`${iso}T00:00:00`).getDate() === d ? iso : null;
}

export function parseAbsenceText(text: string, today: ISODate): ParsedAbsence {
  const t = ` ${text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9/.\- ]+/g, ' ')
    .replace(/\s+/g, ' ')} `;
  const days: ISODate[] = [];
  let until: ISODate | null = null;
  let count: number | null = null;

  if (/ (pasado manana|day after tomorrow) /.test(t)) days.push(addDays(today, 2));
  // "esta mañana" / "this morning" is today, not tomorrow.
  if (/ (hoy|today|tonight|esta noche|esta tarde|this morning|this afternoon|esta manana|por la manana) /.test(t)) days.push(today);
  if (/ (manana|tomorrow) /.test(t.replace(/ (pasado|esta|la) manana /g, ' '))) days.push(addDays(today, 1));

  for (const m of t.matchAll(/ (\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))? /g)) {
    const iso = dayMonth(today, Number(m[1]), Number(m[2]), m[3] ? Number(m[3]) : undefined);
    if (iso) days.push(iso);
  }
  for (const m of t.matchAll(/ (\d{1,2})(?:st|nd|rd|th)? (?:de |of )?([a-z]{3,10}) /g)) {
    if (MONTHS[m[2]] == null) continue;
    const iso = dayMonth(today, Number(m[1]), MONTHS[m[2]]);
    if (iso) days.push(iso);
  }
  for (const m of t.matchAll(/ ([a-z]{3,10}) (\d{1,2})(?:st|nd|rd|th)? /g)) {
    if (MONTHS[m[1]] == null) continue;
    const iso = dayMonth(today, Number(m[2]), MONTHS[m[1]]);
    if (iso) days.push(iso);
  }

  // "hasta el viernes", "until Friday", "through Wednesday": the end of the absence.
  const untilWords = new Set([...t.matchAll(/ (?:hasta(?: el)?|until|till|through|thru|to|al) (?=([a-z]+) )/g)].map((m) => m[1]));
  for (const [word, wd] of Object.entries(WEEKDAYS)) {
    if (!new RegExp(` ${word} `).test(t)) continue;
    const iso = nextWeekday(today, wd);
    if (untilWords.has(word)) until = iso;
    else days.push(iso);
  }
  if (untilWords.has('manana') || untilWords.has('tomorrow')) until = addDays(today, 1);

  const n = t.match(/ (\d{1,2}|un|uno|una|one|dos|two|tres|three|cuatro|four|cinco|five|seis|six|siete|seven) (?:dias|dia|days|day) /);
  if (n) count = /^\d+$/.test(n[1]) ? Number(n[1]) : NUMBERS[n[1]];
  if (/ (esta semana|this week|rest of the week|resto de la semana) /.test(t)) until = addDays(today, 6 - weekdayOf(today));

  const confident = days.length > 0 || until !== null || count !== null;
  const sorted = [...new Set(days)].sort();
  const from = sorted[0] ?? today;
  let to = sorted.at(-1) ?? from;
  if (until && until > to) to = until;
  if (count && count > 0) to = [to, addDays(from, Math.min(count, 31) - 1)].sort().at(-1)!;
  return { from, to: to < from ? from : to, confident };
}
