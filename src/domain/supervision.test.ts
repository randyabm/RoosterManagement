import { describe, expect, it } from 'vitest';
import { demoData } from './seed';
import { routeToSupervisors, supervisorsDuring } from './supervision';
import type { AppData, Shift } from './types';
import { coverageRows } from './coverage';

const shift = (id: string, date: string, start: string, end: string, positionId: string, employeeId: string | null): Shift =>
  ({ id, date, start, end, breakMinutes: 0, positionId, employeeId, source: 'auto', locked: false }) as Shift;

// Morning supervisor Sophie 06:00–14:00, afternoon supervisor Emma 14:00–22:00 on Mon 2 Nov (Sydney, UTC+11).
const data = (): AppData => {
  const d = demoData();
  d.shifts = [
    shift('am', '2026-11-02', '06:00', '14:00', 'pos_sup', 'emp_sophie'),
    shift('pm', '2026-11-02', '14:00', '22:00', 'pos_sup', 'emp_emma'),
    shift('tue', '2026-11-03', '06:00', '14:00', 'pos_sup', 'emp_olivia'),
    shift('bar_pm', '2026-11-02', '16:00', '21:00', 'pos_bar', null),
    shift('bar_tue', '2026-11-03', '07:00', '12:00', 'pos_bar', null),
  ];
  return d;
};
const at = (local: string) => new Date(`${local}+11:00`);

describe('supervisor on duty', () => {
  it('is whoever works a supervising position while the shift happens', () => {
    const d = data();
    expect(supervisorsDuring(d, [d.shifts.find((s) => s.id === 'bar_pm')!])).toEqual(['emp_emma']);
  });

  it('gets the news straight away during supervision hours, about their own shifts only', () => {
    const d = data();
    // Reported at 10:00 about the afternoon: the afternoon supervisor, not the morning one.
    expect(routeToSupervisors(d, [d.shifts.find((s) => s.id === 'bar_pm')!], at('2026-11-02T10:00:00'))).toEqual({ employeeIds: ['emp_emma'] });
  });

  it('outside supervision hours goes to the next supervisor, held until a while before their shift', () => {
    const d = data();
    // 23:30, after 20:30: Olivia starts at 06:00 tomorrow; with the default 30 minutes she hears at 05:30.
    expect(routeToSupervisors(d, [d.shifts.find((s) => s.id === 'bar_tue')!], at('2026-11-02T23:30:00'))).toEqual({
      employeeIds: ['emp_olivia'],
      deliverAt: '2026-11-02T18:30:00.000Z',
    });
    d.settings = { ...d.settings, supervision: { start: '06:00', end: '20:30', leadMinutes: 60 } };
    expect(routeToSupervisors(d, [d.shifts.find((s) => s.id === 'bar_tue')!], at('2026-11-02T23:30:00'))?.deliverAt).toBe('2026-11-02T18:00:00.000Z');
  });

  it('falls back to every supervisor when nobody supervises those shifts', () => {
    const d = data();
    d.positions = d.positions.map((p) => ({ ...p, supervises: undefined }));
    expect(routeToSupervisors(d, [d.shifts.find((s) => s.id === 'bar_pm')!], at('2026-11-02T10:00:00'))).toBeNull();
  });
});

describe('coverage', () => {
  it('lists what needs cover, what is offered and what was covered', () => {
    const d = data();
    d.versions = [{ id: 'v', periodStart: '2026-11-02', version: 1, publishedAt: '2026-11-01T00:00:00Z', shifts: [] }];
    d.shifts.push({ ...shift('cov', '2026-11-03', '09:00', '13:00', 'pos_foh', 'emp_jack'), vacatedBy: { employeeId: 'emp_lucas', reason: 'personal', at: '2026-11-02T08:00:00Z' } });
    d.shifts = d.shifts.map((s) => (s.id === 'bar_tue' ? { ...s, offer: { at: '2026-11-02T09:00:00Z', to: ['emp_jack', 'emp_ethan'], declined: ['emp_ethan'] } } : s));
    const rows = coverageRows(d, '2026-11-02', '2026-11-04');
    expect(rows.map((r) => [r.shift.id, r.status])).toEqual([
      ['bar_pm', 'pending'],
      ['bar_tue', 'offered'],
      ['cov', 'covered'],
    ]);
  });
});
