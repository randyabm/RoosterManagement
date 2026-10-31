import { addDays } from '../domain/dates';
import type { Shift } from '../domain/types';

/** Text values in iCalendar escape commas, semicolons, backslashes and newlines. */
const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/[,;]/g, (c) => `\\${c}`).replace(/\n/g, '\\n');
/** Local ("floating") date-time, so the event shows at the same clock time on the phone. */
const stamp = (date: string, time: string) => `${date.replace(/-/g, '')}T${time.replace(':', '')}00`;

export interface CalendarShift {
  shift: Shift;
  title: string;
  details?: string;
}

/**
 * An .ics calendar with one event per shift. Each event keeps the shift's id, so importing an updated
 * file again changes the existing events instead of adding copies.
 */
export function shiftsCalendar(items: CalendarShift[], business: string): string {
  const now = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Roster Manager//Shifts//EN', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${esc(business)} shifts`];
  for (const { shift: s, title, details } of items) {
    // Shifts past midnight end the next day.
    const endDate = s.end <= s.start ? addDays(s.date, 1) : s.date;
    lines.push(
      'BEGIN:VEVENT',
      `UID:${s.id}@roster-manager`,
      `DTSTAMP:${now}`,
      `DTSTART:${stamp(s.date, s.start)}`,
      `DTEND:${stamp(endDate, s.end)}`,
      `SUMMARY:${esc(title)}`,
      ...(details ? [`DESCRIPTION:${esc(details)}`] : []),
      `LOCATION:${esc(business)}`,
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

/** Hands the calendar file to the browser: phones offer to add the events to their calendar. */
export function downloadCalendar(ics: string, filename: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
