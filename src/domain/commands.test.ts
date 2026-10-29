import { beforeEach, describe, expect, it } from 'vitest';
import { applyCommand, type Command } from './commands';
import { generateRoster } from './generator';
import { diffRoster, latestVersion, shiftsInPeriod } from './history';
import { findIssues } from './issues';
import { RosterIndex } from './rules';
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

describe('training', () => {
  // Someone not trained as a barista and free that Wednesday learns Barista next to whoever works the Morning shift.
  const barista = () => st().shifts.find((x) => x.positionId === 'pos_bar' && x.templateId === 'tpl_bar_am' && x.date === '2026-10-28' && x.employeeId)!;
  const trainee = () => st().shifts.find((x) => x.training)!;
  let learner = '';
  beforeEach(() => {
    learner = st().employees.find(
      (e) => !e.skills.includes('pos_bar') && e.availability[2].available && !st().leaves.some((l) => l.employeeId === e.id && l.start <= '2026-10-28' && l.end >= '2026-10-28'),
    )!.id;
    // Free them that day so they can spend it training.
    for (const x of st().shifts.filter((y) => y.employeeId === learner && y.date === '2026-10-28')) run({ type: 'deleteShift', id: x.id });
  });

  it('adds a trainee as an extra, paid shift and marks the position as in training', () => {
    const b = barista();
    const id = run({ type: 'addTrainee', shiftId: b.id, employeeId: learner }) as string;
    const t = st().shifts.find((x) => x.id === id)!;
    expect(t).toMatchObject({ employeeId: learner, positionId: 'pos_bar', start: b.start, end: b.end, training: { trainerShiftId: b.id } });
    expect(st().employees.find((e) => e.id === learner)?.trainingFor).toEqual(['pos_bar']);
    expect(new RosterIndex(st()).weekHours(learner, '2026-10-28')).toBeGreaterThan(0);
    // No skill needed to be a trainee, and no "not trained" alert.
    expect(findIssues(st(), PS).some((i) => i.shiftId === id)).toBe(false);
  });

  it("doesn't count as cover and survives regenerating the roster", () => {
    const b = barista();
    run({ type: 'addTrainee', shiftId: b.id, employeeId: learner });
    const { report, shifts } = generateRoster(st(), PS);
    const t = shifts.find((x) => x.training)!;
    const trainer = shifts.find((x) => x.id === t.training!.trainerShiftId)!;
    expect(trainer).toMatchObject({ positionId: 'pos_bar', date: '2026-10-28', start: b.start });
    expect(trainer.employeeId).toBeTruthy();
    // The barista slot is still filled by a trained person (trainee didn't use up the headcount).
    expect(shifts.filter((x) => !x.training && x.positionId === 'pos_bar' && x.templateId === 'tpl_bar_am' && x.date === '2026-10-28')).toHaveLength(1);
    expect(report.totalSlots).toBe(110);
  });

  it('removes the trainee shift (not a vacancy) when the trainee is absent', () => {
    const uncovered = () => findIssues(st(), PS).filter((i) => i.kind === 'uncovered').length;
    const before = uncovered();
    run({ type: 'addTrainee', shiftId: barista().id, employeeId: learner });
    const vacated = run({ type: 'reportAbsence', shiftId: trainee().id, leaveType: 'personal' }) as string[];
    expect(st().shifts.some((x) => x.training)).toBe(false);
    expect(vacated).toEqual([]);
    expect(uncovered()).toBe(before);
  });

  it('warns when the trainer is no longer there', () => {
    const b = barista();
    run({ type: 'addTrainee', shiftId: b.id, employeeId: learner });
    run({ type: 'reportAbsence', shiftId: b.id, leaveType: 'personal' });
    expect(findIssues(st(), PS).some((i) => i.kind === 'trainer_missing' && i.shiftId === trainee().id)).toBe(true);
  });

  it('completing training moves the position to trained and logs the hours', () => {
    run({ type: 'addTrainee', shiftId: barista().id, employeeId: learner });
    state = applyCommand(state, { type: 'completeTraining', employeeId: learner, positionId: 'pos_bar' }, { user: 'Randy', now: '2026-10-30T10:00:00.000Z' }).data;
    const e = st().employees.find((x) => x.id === learner)!;
    expect(e.skills).toContain('pos_bar');
    expect(e.trainingFor).toEqual([]);
    expect(st().incidents.at(-1)?.summary).toBe(`${e.name} is now trained for Barista (7.5h of training shifts)`);
  });
});

describe('sick reports', () => {
  it('records the leave, releases the shifts and flags a missing certificate', () => {
    const shift = st().shifts.find((x) => x.employeeId && x.date === '2026-10-27')!;
    const empId = shift.employeeId!;
    const out = applyCommand(state, { type: 'reportSick', from: '2026-10-27', to: '2026-10-28', note: 'Flu' }, { user: 'Emp', employeeId: empId, now: '2026-10-27T06:00:00.000Z' });
    const leave = out.data.leaves.at(-1)!;
    expect(leave).toMatchObject({ employeeId: empId, type: 'personal', start: '2026-10-27', end: '2026-10-28', certificateRequired: true, reportedBy: 'Emp', note: 'Flu' });
    expect(out.data.shifts.some((x) => x.employeeId === empId && x.date >= '2026-10-27' && x.date <= '2026-10-28')).toBe(false);
    expect(out.data.shifts.find((x) => x.id === shift.id)!.vacatedBy).toMatchObject({ employeeId: empId, reason: 'personal' });
    expect(out.data.incidents.at(-1)!.summary).toMatch(/sick \(reported by the employee\).*medical certificate pending/);
  });

  it('does not ask for a certificate for a single day, and staff can report for someone', () => {
    const empId = st().employees[0].id;
    run({ type: 'reportSick', employeeId: empId, from: '2026-10-27', to: '2026-10-27' });
    const leave = st().leaves.at(-1)!;
    expect(leave.certificateRequired).toBeUndefined();
    expect(leave.reportedBy).toBeUndefined();
  });

  it('keeps employees to their own records and recent dates', () => {
    const empId = st().employees[0].id;
    const ctx = { user: 'Emp', employeeId: empId, now: '2026-10-27T06:00:00.000Z' };
    expect(() => applyCommand(state, { type: 'reportSick', from: '2026-10-01', to: '2026-10-01' }, ctx)).toThrow(/two weeks/);
    expect(() => applyCommand(state, { type: 'reportSick', from: '2026-10-28', to: '2026-10-27' }, ctx)).toThrow(/first and last day/);
    expect(() => applyCommand(state, { type: 'reportSick', from: '2026-10-27', to: '2026-10-27' }, { ...ctx, employeeId: '' })).toThrow(/not linked/);
    const other = st().leaves.find((l) => l.employeeId !== empId)!;
    const doc = { id: 'doc_1', name: 'c.pdf', type: 'application/pdf', size: 10, uploadedAt: '2026-10-27T06:00:00.000Z' };
    expect(() => applyCommand(state, { type: 'attachToLeave', leaveId: other.id, attachments: [doc] }, ctx)).toThrow(/not found/);
    const out = applyCommand(state, { type: 'attachToLeave', leaveId: other.id, attachments: [doc] }, { user: 'Sam' });
    expect(out.data.leaves.find((l) => l.id === other.id)!.attachments).toEqual([doc]);
  });
});

describe('shift offers', () => {
  const vacantShift = () => {
    const x = st().shifts.find((y) => y.employeeId && y.date === '2026-10-28' && !y.training)!;
    run({ type: 'assign', shiftId: x.id, employeeId: null });
    return st().shifts.find((y) => y.id === x.id)!;
  };

  it('offers a vacant shift and gives it to the first person who accepts', () => {
    const x = vacantShift();
    const free = st().employees.filter((e) => e.skills.includes(x.positionId) && !st().shifts.some((y) => y.employeeId === e.id && y.date === x.date));
    expect(free.length).toBeGreaterThan(0);
    run({ type: 'offerShift', shiftId: x.id, employeeIds: free.map((e) => e.id) });
    expect(st().shifts.find((y) => y.id === x.id)!.offer).toMatchObject({ to: free.map((e) => e.id), by: 'Randy' });

    const [first] = free;
    const out = applyCommand(state, { type: 'acceptOffer', shiftId: x.id }, { user: first.name, employeeId: first.id });
    const taken = out.data.shifts.find((y) => y.id === x.id)!;
    expect(taken).toMatchObject({ employeeId: first.id, source: 'replacement', locked: true });
    expect(taken.offer).toBeUndefined();
    expect(out.data.incidents.at(-1)!.summary).toMatch(/accepted the offered shift/);
    if (free[1]) expect(() => applyCommand(out.data, { type: 'acceptOffer', shiftId: x.id }, { employeeId: free[1].id })).toThrow(/no longer offered|already took/);
  });

  it('only lets the people it was offered to accept, and checks the rules again', () => {
    const x = vacantShift();
    const busy = st().shifts.find((y) => y.employeeId && y.date === x.date && y.id !== x.id && y.start === x.start)!.employeeId!;
    const outsider = st().employees.find((e) => e.id !== busy)!;
    run({ type: 'offerShift', shiftId: x.id, employeeIds: [busy] });
    expect(() => applyCommand(state, { type: 'acceptOffer', shiftId: x.id }, { employeeId: outsider.id })).toThrow(/no longer offered/);
    expect(() => applyCommand(state, { type: 'acceptOffer', shiftId: x.id }, { employeeId: busy })).toThrow(/can't take this shift/);
  });

  it('ends the offer when someone covers it another way, and refuses covered shifts', () => {
    const x = vacantShift();
    const someone = st().employees[0].id;
    run({ type: 'offerShift', shiftId: x.id, employeeIds: [someone] });
    run({ type: 'setTemp', shiftId: x.id, name: 'Agency' });
    expect(st().shifts.find((y) => y.id === x.id)!.offer).toBeUndefined();
    expect(() => run({ type: 'offerShift', shiftId: x.id, employeeIds: [someone] })).toThrow(/already covered/);
  });

  it('records declines', () => {
    const x = vacantShift();
    const [a, b] = st().employees;
    run({ type: 'offerShift', shiftId: x.id, employeeIds: [a.id, b.id] });
    state = applyCommand(state, { type: 'declineOffer', shiftId: x.id }, { employeeId: a.id }).data;
    expect(st().shifts.find((y) => y.id === x.id)!.offer!.declined).toEqual([a.id]);
  });
});
