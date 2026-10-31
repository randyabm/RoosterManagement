import { describe, expect, it } from 'vitest';
import { googleCalendarUrl, shiftsCalendar } from './calendar';
import { demoData } from './seed';
import type { AppData, Shift } from './types';

const data = (): AppData => ({ ...demoData(), settings: { ...demoData().settings, businessName: 'Harbour Café, Manly' } });
const shift = (over: Partial<Shift>): Shift => ({ id: 'sh_1', date: '2026-11-02', start: '07:00', end: '12:00', breakMinutes: 0, positionId: 'pos_foh', employeeId: 'emp_a', ...over }) as Shift;

describe('calendar', () => {
  it('has one event per shift at local clock times, keyed by the shift id', () => {
    const ics = shiftsCalendar(data(), [shift({ note: 'Bring keys; early' })]);
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('UID:sh_1@roster-manager');
    expect(ics).toContain('DTSTART:20261102T070000');
    expect(ics).toContain('DTEND:20261102T120000');
    expect(ics).toContain('SUMMARY:Front of House');
    expect(ics).toContain(String.raw`Bring keys\; early`);
    expect(ics).toContain(String.raw`LOCATION:Harbour Café\, Manly`);
    expect(ics.split('\r\n').filter((l) => l === 'BEGIN:VEVENT')).toHaveLength(1);
  });

  it('ends overnight shifts the next day and folds long lines', () => {
    const ics = shiftsCalendar(data(), [shift({ start: '22:00', end: '02:00', note: 'x'.repeat(200) })]);
    expect(ics).toContain('DTEND:20261103T020000');
    for (const line of ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });

  it('builds a Google Calendar link with the shift filled in', () => {
    const url = new URL(googleCalendarUrl(data(), shift({}), 'Australia/Sydney'));
    expect(url.host).toBe('calendar.google.com');
    expect(url.searchParams.get('action')).toBe('TEMPLATE');
    expect(url.searchParams.get('dates')).toBe('20261102T070000/20261102T120000');
    expect(url.searchParams.get('text')).toBe('Front of House');
    expect(url.searchParams.get('ctz')).toBe('Australia/Sydney');
  });
});
