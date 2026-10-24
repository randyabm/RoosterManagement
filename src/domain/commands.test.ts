import { beforeEach, describe, expect, it } from 'vitest';
import { applyCommand, type Command } from './commands';
import { generateRoster } from './generator';
import { diffRoster, latestVersion, shiftsInPeriod } from './history';
import { demoData } from './seed';
import type { AppData } from './types';

const PS = '2026-10-19';
let state: AppData;
const st = () => state;
/** Runs a command the way the server does and returns its result. */
const run = (command: Command) => {
  const out = applyCommand(state, command, { user: 'Randy' });
  state = out.data;
  return out.result;
};

beforeEach(() => {
  const d = demoData();
  d.shifts = generateRoster({ ...d, shifts: [] }, PS).shifts;
  d.versions = [];
  d.incidents = [];
  state = d;
});

describe('incident log', () => {
  it('does not log planning edits before the roster is published', () => {
    const s = st().shifts.find((x) => x.employeeId && x.date === '2026-10-28')!;
    run({ type: 'assign', shiftId: s.id, employeeId: null });
    expect(st().incidents).toHaveLength(0);
  });

  it('logs changes once published, with who recorded them', () => {
    run({ type: 'publish', periodStart: PS });
    const s = st().shifts.find((x) => x.employeeId && x.date === '2026-10-28')!;
    run({ type: 'assign', shiftId: s.id, employeeId: null });
    const types = st().incidents.map((i) => i.type);
    expect(types).toEqual(['roster', 'unassign']);
    expect(st().incidents.every((i) => i.recordedBy === 'Randy')).toBe(true);
  });

  it('records a multi-day absence and frees every shift in the range', () => {
    run({ type: 'publish', periodStart: PS });
    const first = st().shifts.find((x) => x.employeeId === 'emp_liam' && x.date === '2026-10-26')!;
    const vacated = run({ type: 'reportAbsence', shiftId: first.id, leaveType: 'personal', note: 'Medical certificate', until: '2026-10-29' }) as string[];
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
    run({ type: 'changeTimes', shiftId: s.id, times: { start: '07:00', end: s.end, breakMinutes: s.breakMinutes }, kind: 'late_start', note: 'covering, starts at 7', gap: true });
    expect(st().shifts.find((x) => x.id === s.id)?.start).toBe('07:00');
    const gap = st().shifts.find((x) => x.note === 'Gap from late start')!;
    expect([gap.start, gap.end, gap.employeeId]).toEqual(['06:00', '07:00', null]);
    // Late starts are always logged, even on an unpublished roster.
    expect(st().incidents.at(-1)?.type).toBe('late_start');
  });

  it('logs covers with the person they replaced', () => {
    run({ type: 'publish', periodStart: PS });
    const s = st().shifts.find((x) => x.employeeId === 'emp_jack' && x.date === '2026-10-27')!;
    run({ type: 'reportAbsence', shiftId: s.id, leaveType: 'personal' });
    run({ type: 'assign', shiftId: s.id, employeeId: 'emp_olivia', source: 'replacement' });
    const inc = st().incidents.at(-1)!;
    expect(inc.type).toBe('cover');
    expect(inc.otherEmployeeId).toBe('emp_jack');
  });
});

describe('plan vs actual', () => {
  it('keeps the published plan and diffs it against the executed roster', () => {
    run({ type: 'publish', periodStart: PS });
    const s = st().shifts.find((x) => x.employeeId === 'emp_jack' && x.date === '2026-10-27')!;
    run({ type: 'reportAbsence', shiftId: s.id, leaveType: 'personal' });
    run({ type: 'assign', shiftId: s.id, employeeId: 'emp_olivia', source: 'replacement' });
    const other = st().shifts.find((x) => x.employeeId && x.date === '2026-10-28')!;
    run({ type: 'changeTimes', shiftId: other.id, times: { start: other.start, end: '12:00', breakMinutes: other.breakMinutes }, kind: 'early_finish' });
    run({ type: 'publish', periodStart: PS });
    expect(latestVersion(st(), PS)?.version).toBe(2);

    const v1 = st().versions.find((v) => v.version === 1)!;
    expect(v1.shifts.find((x) => x.id === s.id)?.employeeId).toBe('emp_jack'); // plan untouched
    const changes = diffRoster(v1.shifts, shiftsInPeriod(st(), PS));
    expect(changes.find((c) => c.shiftId === s.id)?.kinds).toEqual(['reassigned']);
    expect(changes.find((c) => c.shiftId === other.id)?.kinds).toEqual(['time_changed']);
    expect(changes.find((c) => c.shiftId === other.id)!.hoursDelta).toBeLessThan(0);
  });
});

describe('other commands', () => {
  it('releases shifts that clash with leave entered later', () => {
    const s = st().shifts.find((x) => x.employeeId === 'emp_liam' && x.date === '2026-10-27')!;
    run({ type: 'upsertLeave', leave: { id: 'lv_x', employeeId: 'emp_liam', type: 'annual', start: '2026-10-27', end: '2026-10-27', createdAt: '' } });
    const released = run({ type: 'releaseLeaveShifts', leaveId: 'lv_x' }) as string[];
    expect(released).toEqual([s.id]);
    expect(st().shifts.find((x) => x.id === s.id)?.employeeId).toBeNull();
  });

  it('moves someone and backfills their shift', () => {
    const vacant = st().shifts.find((x) => x.employeeId === 'emp_jack' && x.date === '2026-10-27')!;
    const from = st().shifts.find((x) => x.date === '2026-10-27' && x.employeeId && x.employeeId !== 'emp_jack')!;
    const mover = from.employeeId!;
    run({ type: 'reportAbsence', shiftId: vacant.id, leaveType: 'personal' });
    run({ type: 'applyMove', vacantShiftId: vacant.id, moverId: mover, fromShiftId: from.id, backfillId: 'emp_diego', text: 'move' });
    expect(st().shifts.find((x) => x.id === vacant.id)?.employeeId).toBe(mover);
    expect(st().shifts.find((x) => x.id === from.id)?.employeeId).toBe('emp_diego');
  });
});
