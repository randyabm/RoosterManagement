import { describe, expect, it } from 'vitest';
import { localNow, remindersDue } from './reminders';
import { demoData } from './seed';
import type { AppData, Shift } from './types';

// 31 Oct 2026, 19:30 in Sydney (AEDT, UTC+11) is 08:30 UTC.
const evening = new Date('2026-10-31T08:30:00Z');
const afternoon = new Date('2026-10-31T05:00:00Z'); // 16:00 in Sydney

const data = (): AppData => {
  const d = demoData();
  const s = (id: string, emp: string, start: string, end: string): Shift => ({ id, date: '2026-11-01', start, end, breakMinutes: 0, positionId: 'pos_foh', employeeId: emp }) as Shift;
  // 1 Nov is in the period published in the demo (from 19 Oct).
  d.shifts = [s('a', 'emp_lucas', '15:00', '18:00'), s('b', 'emp_lucas', '07:00', '11:00'), s('c', 'emp_emma', '09:00', '13:00'), { ...s('d', '', '09:00', '13:00'), employeeId: null }];
  return d;
};

describe('evening shift reminders', () => {
  it('works out the time where the business is', () => {
    expect(localNow(evening, 'Australia/Sydney')).toEqual({ date: '2026-10-31', time: '19:30' });
    expect(localNow(evening, 'Australia/Perth')).toEqual({ date: '2026-10-31', time: '16:30' });
  });

  it('sends each person tomorrow’s shifts in one message, after the reminder time', () => {
    expect(remindersDue(data(), afternoon)).toEqual([]);
    const due = remindersDue(data(), evening);
    expect(due).toHaveLength(2);
    expect(due.find((r) => r.employeeId === 'emp_lucas')).toEqual({
      employeeId: 'emp_lucas',
      date: '2026-11-01',
      title: 'Your 2 shifts tomorrow',
      body: '07:00–11:00 Front of House · 15:00–18:00 Front of House',
    });
    expect(due.find((r) => r.employeeId === 'emp_emma')?.title).toBe('Your shift tomorrow');
  });

  it('follows the admin settings and only reminds about published rosters', () => {
    const off = data();
    off.settings = { ...off.settings, portal: { shiftReminder: false } };
    expect(remindersDue(off, evening)).toEqual([]);
    const late = data();
    late.settings = { ...late.settings, portal: { reminderTime: '20:00' } };
    expect(remindersDue(late, evening)).toEqual([]);
    const draft = data();
    draft.versions = [];
    expect(remindersDue(draft, evening)).toEqual([]);
  });
});
