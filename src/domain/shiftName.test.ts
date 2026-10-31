import { describe, expect, it } from 'vitest';
import { shiftsCalendar } from './calendar';
import { demoData } from './seed';
import { shiftName } from './shiftName';
import type { Shift } from './types';

describe('shift names', () => {
  it('say which slot of the position it is', () => {
    const { positions } = demoData();
    expect(shiftName(positions, { positionId: 'pos_foh', templateId: 'tpl_foh_bf' })).toBe('Front of House · Breakfast');
    // Extra shifts without a slot: just the position.
    expect(shiftName(positions, { positionId: 'pos_foh' })).toBe('Front of House');
    expect(shiftName(new Map(positions.map((p) => [p.id, p])), { positionId: 'pos_foh', templateId: 'tpl_foh_lu' })).toBe('Front of House · Lunch');
  });

  it('put the slot in the calendar event title', () => {
    const data = demoData();
    const s = { id: 'x', date: '2026-11-02', start: '07:00', end: '12:00', breakMinutes: 0, positionId: 'pos_foh', templateId: 'tpl_foh_bf', employeeId: 'e' } as Shift;
    expect(shiftsCalendar(data, [s])).toContain('SUMMARY:Front of House · Breakfast');
  });
});
