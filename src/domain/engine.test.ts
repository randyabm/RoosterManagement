import { describe, expect, it } from 'vitest';
import { addDays, mondayOf } from './dates';
import { generateRoster } from './generator';
import { findIssues } from './issues';
import { suggestReplacements } from './replacement';
import { RosterIndex, leaveBlocksShift, shiftHours, weeklyMax } from './rules';
import { demoData } from './seed';
import { trainedFor } from './skills';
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
      expect(trainedFor(e, s.positionId, s.templateId)).toBe(true);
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

describe('overtime and consecutive days', () => {
  it('never generates overtime', () => {
    const { data, ps } = fresh();
    const idx = new RosterIndex(data);
    for (const e of data.employees) for (const w of [0, 7]) expect(idx.overtimeHours(e.id, addDays(ps, w))).toBe(0);
  });

  it('respects the max consecutive days, also across periods', () => {
    const base = demoData();
    base.settings.maxConsecutiveDays = 3;
    let shifts = generateRoster({ ...base, shifts: [] }, '2026-10-19').shifts;
    shifts = generateRoster({ ...base, shifts }, '2026-11-02').shifts;
    const data = { ...base, shifts };
    for (const e of data.employees) {
      const days = [...new Set(shifts.filter((s) => s.employeeId === e.id).map((s) => s.date))].sort();
      let run = 1;
      for (let i = 1; i < days.length; i++) {
        run = addDays(days[i - 1], 1) === days[i] ? run + 1 : 1;
        expect(run).toBeLessThanOrEqual(3);
      }
    }
    expect(findIssues(data, '2026-10-19').some((i) => i.kind === 'streak')).toBe(false);
  });

  it('counts daily overtime without double counting weekly overtime', () => {
    const { data, ps } = fresh();
    const emp = data.employees.find((e) => e.id === 'emp_sophie')!;
    emp.ordinaryHoursDay = 7;
    const idx = new RosterIndex(data);
    // 5 × 7.5h = 37.5h: under 38h weekly, but 0.5h above the daily limit each day.
    expect(idx.overtimeHours(emp.id, ps)).toBeCloseTo(2.5);
  });

  function extraSupervisorShift() {
    const { data } = fresh();
    // Only Sophie (FT, already at 37.5h that week) can do the new shift.
    for (const e of data.employees) if (e.id !== 'emp_sophie') e.skills = e.skills.filter((s) => s !== 'pos_sup');
    data.employees.find((e) => e.id === 'emp_sophie')!.maxDaysWeek = 6;
    const shift = { id: 'extra', date: '2026-10-24', positionId: 'pos_sup', start: '06:00', end: '10:00', breakMinutes: 0, employeeId: null, source: 'manual' as const, locked: true };
    data.shifts = data.shifts.filter((s) => !(s.employeeId === 'emp_sophie' && s.date === '2026-10-24'));
    data.shifts.push(shift);
    return data;
  }

  it('offers overtime only as a separate option when covering absences', () => {
    const data = extraSupervisorShift();
    const sug = suggestReplacements(data, 'extra')!;
    expect(sug.direct.some((c) => c.employee.id === 'emp_sophie')).toBe(false);
    const ot = sug.overtime.find((c) => c.employee.id === 'emp_sophie');
    expect(ot?.overtime).toBeCloseTo(3.5);
    // The generator would never accept it.
    const idx = new RosterIndex(data);
    expect(idx.evaluate(data.employees.find((e) => e.id === 'emp_sophie')!, data.shifts.find((s) => s.id === 'extra')!, 'max').soft.join()).toMatch(/overtime/);
  });

  it('does not offer overtime to people excluded from it or past their limit', () => {
    const data = extraSupervisorShift();
    const sophie = data.employees.find((e) => e.id === 'emp_sophie')!;
    sophie.allowOvertime = false;
    let sug = suggestReplacements(data, 'extra')!;
    expect(sug.overtime).toHaveLength(0);
    expect(sug.flexible.find((c) => c.employee.id === 'emp_sophie')?.blockers.join()).toMatch(/Overtime not allowed/);

    sophie.allowOvertime = undefined;
    sophie.maxOvertimeWeek = 2;
    sug = suggestReplacements(data, 'extra')!;
    expect(sug.overtime).toHaveLength(0);
    expect(sug.flexible.find((c) => c.employee.id === 'emp_sophie')?.blockers.join()).toMatch(/overtime limit/);
  });
});
