import { describe, expect, it } from 'vitest';
import { shiftsCalendar } from './calendar';
import { demoData } from './seed';
import type { AppData, Shift } from './types';

const data = (): AppData => ({ ...demoData(), settings: { ...demoData().settings, businessName: 'Harbour Café, Manly' } });
const shift = (over: Partial<Shift>): Shift => ({ id: 'sh_1', date: '2026-11-02', start: '07:00', end: '12:00', breakMinutes: 0, positionId: 'pos_foh', employeeId: 'emp_a', ...over }) as Shift;

describe('calendar', () => {
  it('has one event per shift at the business’s clock times (sent in UTC), keyed by the shift id', () => {
    const ics = shiftsCalendar(data(), [shift({ note: 'Bring keys; early' })]);
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('UID:sh_1@roster-manager');
    // 07:00–12:00 in Sydney on 2 Nov (daylight saving, UTC+11).
    expect(ics).toContain('DTSTART:20261101T200000Z');
    expect(ics).toContain('DTEND:20261102T010000Z');
    expect(ics).toContain('X-WR-TIMEZONE:Australia/Sydney');
    expect(ics).toContain('SUMMARY:Front of House');
    expect(ics).toContain(String.raw`Bring keys\; early`);
    expect(ics).toContain(String.raw`LOCATION:Harbour Café\, Manly`);
    expect(ics.split('\r\n').filter((l) => l === 'BEGIN:VEVENT')).toHaveLength(1);
  });

  it('ends overnight shifts the next day and folds long lines', () => {
    const ics = shiftsCalendar(data(), [shift({ start: '22:00', end: '02:00', note: 'x'.repeat(200) })]);
    // 22:00 → 02:00 the next day, Sydney time.
    expect(ics).toContain('DTSTART:20261102T110000Z');
    expect(ics).toContain('DTEND:20261102T150000Z');
    for (const line of ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });

  it('follows the business time zone and daylight saving', () => {
    const winter = shiftsCalendar(data(), [shift({ date: '2026-06-15', start: '06:30', end: '14:00' })]);
    expect(winter).toContain('DTSTART:20260614T203000Z'); // UTC+10 in June
    const perth = { ...data(), settings: { ...data().settings, timeZone: 'Australia/Perth' } };
    expect(shiftsCalendar(perth, [shift({ start: '06:30', end: '14:00' })])).toContain('DTSTART:20261101T223000Z'); // UTC+8
  });
});
