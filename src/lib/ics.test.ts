import { describe, expect, it } from 'vitest';
import type { Shift } from '../domain/types';
import { shiftsCalendar } from './ics';

const shift = (over: Partial<Shift>): Shift => ({ id: 'sh_1', date: '2026-11-02', start: '07:00', end: '12:00', positionId: 'pos_foh', employeeId: 'emp_a', ...over }) as Shift;

describe('calendar file', () => {
  it('has one event per shift at local clock times, keyed by the shift id', () => {
    const ics = shiftsCalendar([{ shift: shift({}), title: 'Front of House', details: 'Breakfast; early' }], 'Harbour Café, Manly');
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('UID:sh_1@roster-manager');
    expect(ics).toContain('DTSTART:20261102T070000');
    expect(ics).toContain('DTEND:20261102T120000');
    expect(ics).toContain(String.raw`DESCRIPTION:Breakfast\; early`);
    expect(ics).toContain(String.raw`LOCATION:Harbour Café\, Manly`);
    expect(ics.split('\r\n').filter((l) => l === 'BEGIN:VEVENT')).toHaveLength(1);
  });

  it('ends overnight shifts the next day', () => {
    const ics = shiftsCalendar([{ shift: shift({ start: '22:00', end: '02:00' }), title: 'Bar' }], 'Bar');
    expect(ics).toContain('DTSTART:20261102T220000');
    expect(ics).toContain('DTEND:20261103T020000');
  });
});
