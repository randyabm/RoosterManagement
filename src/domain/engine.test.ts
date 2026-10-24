import { describe, expect, it } from 'vitest';
import { addDays, mondayOf } from './dates';
import { generateRoster } from './generator';
import { findIssues } from './issues';
import { suggestReplacements } from './replacement';
import { RosterIndex, leaveBlocksShift, shiftHours, weeklyMax } from './rules';
import { demoData } from './seed';
import type { AppData } from './types';

function fresh(): { data: AppData; ps: string } {
  const data = demoData();
  const ps = '2026-10-19';
  data.shifts = generateRoster({ ...data, shifts: [] }, ps).shifts;
  return { data, ps };
}

describe('generateRoster', () => {
  it('respects skills, leave and double-booking', () => {
    const { data } = fresh();
    const emp = new Map(data.employees.map((e) => [e.id, e]));
    const idx = new RosterIndex(data);
    for (const s of data.shifts) {
      if (!s.employeeId) continue;
      const e = emp.get(s.employeeId)!;
      expect(e.skills).toContain(s.positionId);
      expect(data.leaves.some((l) => l.employeeId === e.id && leaveBlocksShift(l, s))).toBe(false);
      expect(idx.evaluate(e, s, 'none').hard).toEqual([]);
    }
  });

  it('never exceeds weekly or fortnight maximums', () => {
    const { data, ps } = fresh();
    const idx = new RosterIndex(data);
    for (const e of data.employees) {
      for (const w of [0, 7]) {
        const ws = addDays(ps, w);
        expect(idx.hoursBetween(e.id, ws, addDays(ws, 7))).toBeLessThanOrEqual(weeklyMax(data, e, ws) + 0.01);
      }
      if (e.maxHoursFortnight) expect(idx.hoursBetween(e.id, ps, addDays(ps, 14))).toBeLessThanOrEqual(e.maxHoursFortnight);
    }
  });

  it('gives full timers their hours before casuals', () => {
    const { data, ps } = fresh();
    const { report } = generateRoster({ ...data, shifts: [] }, ps);
    const ftUnder = report.underTarget.filter((u) => data.employees.find((e) => e.id === u.employeeId)?.contractType === 'full_time');
    // Full timers can only be short when they are on leave or no compatible slot exists.
    for (const u of ftUnder) expect(u.target - u.hours).toBeLessThan(8);
    expect(report.byContract.full_time).toBeGreaterThan(0);
    expect(report.recurringApplied).toBeGreaterThan(0);
  });

  it('applies recurring assignments', () => {
    const { data, ps } = fresh();
    const monday = mondayOf(ps);
    const sophieMon = data.shifts.find((s) => s.date === monday && s.employeeId === 'emp_sophie');
    expect(sophieMon?.templateId).toBe('tpl_sup_am');
    expect(sophieMon?.source).toBe('recurring');
  });

  it('keeps locked shifts when regenerating', () => {
    const { data, ps } = fresh();
    const s = data.shifts.find((x) => x.date === ps && x.positionId === 'pos_foh' && x.employeeId)!;
    s.locked = true;
    const { shifts } = generateRoster(data, ps);
    expect(shifts.find((x) => x.id === s.id)?.employeeId).toBe(s.employeeId);
  });
});

describe('suggestReplacements', () => {
  it('excludes the absent employee and only proposes trained people', () => {
    const { data } = fresh();
    const s = data.shifts.find((x) => x.employeeId && x.positionId === 'pos_bar')!;
    const absent = s.employeeId!;
    const sug = suggestReplacements(data, s.id)!;
    expect(sug.direct.length + sug.moves.length + sug.flexible.length).toBeGreaterThan(0);
    for (const c of [...sug.direct, ...sug.flexible]) {
      expect(c.employee.id).not.toBe(absent);
      expect(c.employee.skills).toContain('pos_bar');
    }
    for (const m of sug.moves) expect(m.mover.skills).toContain('pos_bar');
  });

  it('ranks people who still need contracted hours first', () => {
    const { data } = fresh();
    const s = data.shifts.find((x) => x.employeeId && x.positionId === 'pos_foh')!;
    const sug = suggestReplacements(data, s.id)!;
    const cats = sug.direct.map((c) => c.category);
    const firstCasual = cats.indexOf('casual');
    const lastNeeds = cats.lastIndexOf('needs_hours');
    if (firstCasual >= 0 && lastNeeds >= 0) expect(lastNeeds).toBeLessThan(firstCasual);
  });
});

describe('findIssues', () => {
  it('flags assigned shifts that clash with new leave', () => {
    const { data, ps } = fresh();
    const s = data.shifts.find((x) => x.employeeId && x.date === addDays(ps, 3))!;
    data.leaves.push({ id: 'x', employeeId: s.employeeId!, type: 'personal', start: s.date, end: s.date, createdAt: '' });
    expect(findIssues(data, ps).some((i) => i.kind === 'leave_conflict' && i.shiftId === s.id)).toBe(true);
  });

  it('computes shift hours net of breaks, incl. overnight', () => {
    expect(shiftHours({ start: '06:00', end: '14:00', breakMinutes: 30 })).toBe(7.5);
    expect(shiftHours({ start: '22:00', end: '06:00', breakMinutes: 0 })).toBe(8);
  });
});
