import { addDays } from './dates';
import type { AppData, Shift } from './types';

/** Text values in iCalendar escape commas, semicolons, backslashes and newlines. */
const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/[,;]/g, (c) => `\\${c}`).replace(/\n/g, '\\n');
/** Local ("floating") date-time, so the event shows at the same clock time on the phone. */
const stamp = (date: string, time: string) => `${date.replace(/-/g, '')}T${time.replace(':', '')}00`;
/** Lines longer than 75 bytes continue on the next line after a space (RFC 5545). */
function fold(line: string): string {
  const out: string[] = [];
  let cur = '';
  for (const ch of line) {
    if (new TextEncoder().encode(cur + ch).length > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = '';
    }
    cur += ch;
  }
  out.push(cur);
  return out.join('\r\n ');
}

/** Shifts past midnight end the next day. */
const endDate = (s: Shift) => (s.end <= s.start ? addDays(s.date, 1) : s.date);

/** What a shift is called in a calendar: the position, and "(training)" for trainees. */
export function shiftTitle(data: AppData, s: Shift): { title: string; details: string } {
  const p = data.positions.find((x) => x.id === s.positionId);
  const slot = p?.shifts.find((t) => t.id === s.templateId)?.name;
  return {
    title: `${p?.name ?? 'Shift'}${s.training ? ' (training)' : ''}`,
    details: [slot, s.breakMinutes ? `${s.breakMinutes} min break` : '', s.note].filter(Boolean).join(' · '),
  };
}

/**
 * An .ics calendar with one event per shift. Each event keeps the shift's id, so importing an updated
 * file again (or a subscribed calendar refreshing) changes the existing events instead of adding copies.
 */
export function shiftsCalendar(data: AppData, shifts: Shift[], name = `${data.settings.businessName} shifts`): string {
  const business = data.settings.businessName;
  const now = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Roster Manager//Shifts//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${esc(name)}`,
    // Subscribed calendars check again every hour (where the app allows it).
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
  ];
  for (const s of shifts) {
    const { title, details } = shiftTitle(data, s);
    lines.push(
      'BEGIN:VEVENT',
      `UID:${s.id}@roster-manager`,
      `DTSTAMP:${now}`,
      `DTSTART:${stamp(s.date, s.start)}`,
      `DTEND:${stamp(endDate(s), s.end)}`,
      `SUMMARY:${esc(title)}`,
      ...(details ? [`DESCRIPTION:${esc(details)}`] : []),
      `LOCATION:${esc(business)}`,
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

/** Opens Google Calendar with the shift filled in (works in the Android app and on the web). */
export function googleCalendarUrl(data: AppData, s: Shift, timeZone?: string): string {
  const { title, details } = shiftTitle(data, s);
  const q = new URLSearchParams({
    action: 'TEMPLATE',
    text: title,
    dates: `${stamp(s.date, s.start)}/${stamp(endDate(s), s.end)}`,
    details,
    location: data.settings.businessName,
    ...(timeZone ? { ctz: timeZone } : {}),
  });
  return `https://calendar.google.com/calendar/render?${q}`;
}
