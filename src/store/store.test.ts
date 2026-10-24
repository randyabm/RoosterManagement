import { beforeEach, describe, expect, it } from 'vitest';
import { diffRoster, latestVersion, shiftsInPeriod } from '../domain/history';
import { generateRoster } from '../domain/generator';
import { demoData } from '../domain/seed';
import { useStore } from './useStore';

const PS = '2026-10-19';
const st = () => useStore.getState();

beforeEach(() => {
  const d = demoData();
  d.shifts = generateRoster({ ...d, shifts: [] }, PS).shifts;
  d.versions = [];
  d.incidents = [];
  d.settings.currentUser = 'Randy';
  useStore.setState(d);
});

describe('incident log', () => {
  it('does not log planning edits before the roster is published', () => {
    const s = st().shifts.find((x) => x.employeeId && x.date === '2026-10-28')!;
    st().assign(s.id, null);
    expect(st().incidents).toHaveLength(0);
  });

  it('logs changes once published, with who recorded them', () => {
    st().publish(PS);
    const s = st().shifts.find((x) => x.employeeId && x.date === '2026-10-28')!;
    st().assign(s.id, null);
    const types = st().incidents.map((i) => i.type);
    expect(types).toEqual(['roster', 'unassign']);
    expect(st().incidents.every((i) => i.recordedBy === 'Randy')).toBe(true);
  });

  it('records a multi-day absence and frees every shift in the range', () => {
    st().publish(PS);
    const first = st().shifts.find((x) => x.employeeId === 'emp_liam' && x.date === '2026-10-26')!;
    const vacated = st().reportAbsence(first.id, 'personal', 'Medical certificate', '2026-10-29');
    expect(vacated.length).toBe(4); // Liam works Mon–Fri
    const leave = st().leaves.at(-1)!;
    expect([leave.start, leave.end]).toEqual(['2026-10-26', '2026-10-29']);
    expect(st().shifts.filter((x) => vacated.includes(x.id)).every((x) => x.employeeId === null && x.vacatedBy?.employeeId === 'emp_liam')).toBe(true);
    const inc = st().incidents.at(-1)!;
    expect(inc.type).toBe('absence');
    expect(inc.summary).toMatch(/4 days/);
    expect(inc.note).toBe('Medical certificate');
  });

  it('records a late start and can leave the gap as an uncovered shift', () => {
    const s = st().shifts.find((x) => x.employeeId && x.start === '06:00' && x.date === '2026-10-27')!;
    st().changeTimes(s.id, { start: '07:00', end: s.end, breakMinutes: s.breakMinutes }, 'late_start', 'covering, starts at 7', true);
    expect(st().shifts.find((x) => x.id === s.id)?.start).toBe('07:00');
    const gap = st().shifts.find((x) => x.note === 'Gap from late start')!;
    expect([gap.start, gap.end, gap.employeeId]).toEqual(['06:00', '07:00', null]);
    // Late starts are always logged, even on an unpublished roster.
    expect(st().incidents.at(-1)?.type).toBe('late_start');
  });

  it('logs covers with the person they replaced', () => {
    st().publish(PS);
    const s = st().shifts.find((x) => x.employeeId === 'emp_jack' && x.date === '2026-10-27')!;
    st().reportAbsence(s.id, 'personal');
    st().assign(s.id, 'emp_olivia', 'replacement');
    const inc = st().incidents.at(-1)!;
    expect(inc.type).toBe('cover');
    expect(inc.otherEmployeeId).toBe('emp_jack');
  });
});

describe('plan vs actual', () => {
  it('keeps the published plan and diffs it against the executed roster', () => {
    st().publish(PS);
    const s = st().shifts.find((x) => x.employeeId === 'emp_jack' && x.date === '2026-10-27')!;
    st().reportAbsence(s.id, 'personal');
    st().assign(s.id, 'emp_olivia', 'replacement');
    const other = st().shifts.find((x) => x.employeeId && x.date === '2026-10-28')!;
    st().changeTimes(other.id, { start: other.start, end: '12:00', breakMinutes: other.breakMinutes }, 'early_finish');
    st().publish(PS);
    expect(latestVersion(st(), PS)?.version).toBe(2);

    const v1 = st().versions.find((v) => v.version === 1)!;
    expect(v1.shifts.find((x) => x.id === s.id)?.employeeId).toBe('emp_jack'); // plan untouched
    const changes = diffRoster(v1.shifts, shiftsInPeriod(st(), PS));
    expect(changes.find((c) => c.shiftId === s.id)?.kinds).toEqual(['reassigned']);
    expect(changes.find((c) => c.shiftId === other.id)?.kinds).toEqual(['time_changed']);
    expect(changes.find((c) => c.shiftId === other.id)!.hoursDelta).toBeLessThan(0);
  });
});
