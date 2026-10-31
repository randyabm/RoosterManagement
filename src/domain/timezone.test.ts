import { describe, expect, it } from 'vitest';
import { localNow, zonedToUtc } from './timezone';

describe('time zones', () => {
  it('turns a Sydney wall-clock time into the right instant, with daylight saving', () => {
    expect(zonedToUtc('2026-11-02', '06:30', 'Australia/Sydney').toISOString()).toBe('2026-11-01T19:30:00.000Z');
    expect(zonedToUtc('2026-06-15', '06:30', 'Australia/Sydney').toISOString()).toBe('2026-06-14T20:30:00.000Z');
    // The day daylight saving starts (4 Oct 2026, 2am → 3am).
    expect(zonedToUtc('2026-10-04', '09:00', 'Australia/Sydney').toISOString()).toBe('2026-10-03T22:00:00.000Z');
    expect(localNow(new Date('2026-11-01T19:30:00Z'), 'Australia/Sydney')).toEqual({ date: '2026-11-02', time: '06:30' });
  });
});
