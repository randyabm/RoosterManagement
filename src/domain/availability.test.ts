import { describe, expect, it } from 'vitest';
import { availabilityOn, availabilityStart, describeAvailability } from './availability';
import { applyCommand } from './commands';
import { addDays, periodStartFor, todayISO } from './dates';
import { RosterIndex } from './rules';
import { demoData } from './seed';
import type { AppData, DayAvailability, Shift } from './types';

const weekdaysOnly: DayAvailability[] = [0, 1, 2, 3, 4, 5, 6].map((d) => (d < 5 ? { available: true, from: '09:00', to: '17:00' } : { available: false }));
const ctx = { user: 'Lucas Silva', employeeId: 'emp_lucas' };
const current = (d: AppData) => periodStartFor(todayISO(), d.settings.periodAnchor, d.settings.periodDays);

describe('employees changing their availability', () => {
  it('starts with the next period when the current one already has a roster', () => {
    const data = demoData();
    const next = addDays(current(data), data.settings.periodDays);
    // The demo has the current period rostered; make sure the next one isn't.
    data.shifts = data.shifts.filter((s) => s.date < next);
    data.versions = data.versions.filter((v) => v.periodStart < next);
    expect(availabilityStart(data, todayISO())).toBe(next);

    const r = applyCommand(data, { type: 'requestAvailability', employeeId: 'emp_sophie', availability: weekdaysOnly }, ctx);
    const lucas = r.data.employees.find((e) => e.id === 'emp_lucas')!;
    expect(lucas.availabilityChange).toMatchObject({ from: next, availability: weekdaysOnly, requestedBy: 'Lucas Silva' });
    // Saturday in the current period still uses the old availability; in the next one the new.
    const sat = (p: string) => addDays(p, 5);
    expect(availabilityOn(lucas, sat(current(data)))?.available).toBe(true);
    expect(availabilityOn(lucas, sat(next))?.available).toBe(false);
    expect(r.result).toEqual({ from: next });
    expect(r.data.incidents.at(-1)!.summary).toMatch(/Lucas Silva changed their availability from .*Mon 09:00–17:00.*Sat —/);
    // The generator and the rules use the new days from then on.
    const shift = { id: 'x', date: sat(next), start: '09:00', end: '13:00', breakMinutes: 0, positionId: lucas.skills[0], employeeId: null } as Shift;
    expect(new RosterIndex(r.data).evaluate(lucas, shift, 'none').soft).toContain('Not available on this weekday');
  });

  it('applies straight away when nothing is rostered yet, and checks the times', () => {
    const data = { ...demoData(), shifts: [], versions: [] };
    const r = applyCommand(data, { type: 'requestAvailability', availability: weekdaysOnly }, ctx);
    const lucas = r.data.employees.find((e) => e.id === 'emp_lucas')!;
    expect(lucas.availability).toEqual(weekdaysOnly);
    expect(lucas.availabilityChange).toBeUndefined();
    expect(() => applyCommand(data, { type: 'requestAvailability', availability: weekdaysOnly.slice(0, 6) }, ctx)).toThrow(/each day/);
    const bad = weekdaysOnly.map((d, i) => (i === 0 ? { available: true, from: '17:00', to: '09:00' } : d));
    expect(() => applyCommand(data, { type: 'requestAvailability', availability: bad }, ctx)).toThrow(/Monday: the end time/);
    expect(describeAvailability([{ available: true }, ...weekdaysOnly.slice(1)])).toMatch(/^Mon all day, Tue 09:00–17:00/);
  });
});
