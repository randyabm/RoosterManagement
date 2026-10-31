import { describe, expect, it } from 'vitest';
import { addDays } from './dates';
import { generateRoster } from './generator';
import { findIssues } from './issues';
import { RosterIndex, weeklyTarget } from './rules';
import { demoData } from './seed';
import { STUDENT_LIMIT, fortnightsAround } from './student';
import type { AppData, Employee, Shift } from './types';

// Roster periods start 19 Oct, 2 Nov, 16 Nov…; Lucas is a student on a break from 23 Nov.
const lucasData = (): { data: AppData; lucas: Employee } => {
  const data = demoData();
  data.shifts = [];
  data.leaves = [];
  const lucas = data.employees.find((e) => e.id === 'emp_lucas')!;
  lucas.availability = lucas.availability.map(() => ({ available: true }));
  lucas.maxDaysWeek = 7;
  return { data, lucas };
};
let n = 0;
const work = (emp: Employee, date: string, hours = 5): Shift =>
  ({
  id: `sh_${n++}`,
  date,
  start: '09:00',
  end: `${String(9 + hours).padStart(2, '0')}:00`,
  breakMinutes: 0,
  positionId: emp.skills[0],
  employeeId: emp.id,
}) as Shift;
const days = (from: string, count: number) => Array.from({ length: count }, (_, i) => addDays(from, i));
const studentSoft = (data: AppData, emp: Employee, shift: Shift) => new RosterIndex(data).evaluate(emp, shift, 'none').soft.filter((m) => m.startsWith(STUDENT_LIMIT));

describe('student visa limit', () => {
  it('checks every Monday-start fortnight, also one that crosses two roster periods', () => {
    const { data, lucas } = lucasData();
    // 25h in the week of 9 Nov (period from 2 Nov) and 20h in the week of 16 Nov (period from 16 Nov).
    data.shifts = [...days('2026-11-09', 5).map((d) => work(lucas, d)), ...days('2026-11-16', 4).map((d) => work(lucas, d))];
    expect(fortnightsAround('2026-11-20')).toEqual(['2026-11-09', '2026-11-16']);
    // Another 5h on Fri 20 Nov makes 50h in the fortnight 9–22 Nov.
    const [msg] = studentSoft(data, lucas, work(lucas, '2026-11-20'));
    expect(msg).toMatch(/50h of 48h in the fortnight from 9 Nov/);
    // 3h fits (48h).
    expect(studentSoft(data, lucas, work(lucas, '2026-11-20', 3))).toEqual([]);
  });

  it('does not count or limit course break days', () => {
    const { data, lucas } = lucasData();
    data.shifts = [...days('2026-11-16', 5).map((d) => work(lucas, d, 8)), ...days('2026-11-09', 1).map((d) => work(lucas, d, 8))];
    // 23 Nov is on the break: no limit, whatever the week before had.
    expect(studentSoft(data, lucas, work(lucas, '2026-11-23', 8))).toEqual([]);
    // 21 Nov is a study day: 9–22 Nov already has 48h of study-time work.
    expect(studentSoft(data, lucas, work(lucas, '2026-11-21', 1))).toHaveLength(1);
    // Hours on break days don't count toward a fortnight that is partly in session (16–29 Nov).
    expect(new RosterIndex({ ...data, shifts: [...data.shifts, work(lucas, '2026-11-24', 8)] }).studyHours(lucas, '2026-11-16')).toBe(40);
  });

  it('puts the student limit before the contract while studying', () => {
    const { data, lucas } = lucasData();
    const pt: Employee = { ...lucas, contractType: 'part_time', contractedHours: 30 };
    expect(weeklyTarget(data, pt, '2026-11-09')).toBe(24);
    // A week fully on the break follows the contract.
    expect(weeklyTarget(data, pt, '2026-11-30')).toBe(30);
    // Not a student: the contract.
    expect(weeklyTarget(data, { ...pt, student: undefined }, '2026-11-09')).toBe(30);
  });

  it('flags fortnights over the limit and visas about to expire', () => {
    const { data, lucas } = lucasData();
    data.shifts = [...days('2026-11-09', 6).map((d) => work(lucas, d)), ...days('2026-11-16', 5).map((d) => work(lucas, d))];
    lucas.student = { ...lucas.student!, visaExpiry: '2026-11-20' };
    const issues = findIssues(data, '2026-11-16').filter((i) => i.employeeId === lucas.id);
    expect(issues.find((i) => i.kind === 'student_limit')?.text).toMatch(/55h .* 9 Nov → .* 22 Nov/);
    expect(issues.find((i) => i.kind === 'visa')).toMatchObject({ severity: 'high' });
  });

  it('never lets the generator go over the limit', () => {
    const data = demoData();
    for (const e of data.employees) if (e.student) e.student = { breaks: [], maxHoursFortnight: 10 };
    let shifts = data.shifts.filter((s) => s.date < '2026-11-02');
    for (const ps of ['2026-11-02', '2026-11-16']) shifts = generateRoster({ ...data, shifts }, ps).shifts;
    const idx = new RosterIndex({ ...data, shifts });
    for (const e of data.employees.filter((x) => x.student))
      for (let fs = '2026-11-02'; fs <= '2026-11-16'; fs = addDays(fs, 7)) expect(idx.studyHours(e, fs)).toBeLessThanOrEqual(10);
  });
});
