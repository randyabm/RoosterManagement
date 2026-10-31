import { addDays, diffDays, fmtDay, fmtHours, inRange, mondayOf, todayISO } from './dates';
import { LEAVE_INFO, RosterIndex, maxConsecutiveDays, maxOvertimeWeek, leaveBlocksShift, sortShifts, timeLabel, weeklyMax, weeklyTarget } from './rules';
import type { AppData, Employee, ISODate } from './types';
import { trainedFor } from './skills';
import { VISA_WARNING_DAYS, studyLimit, visaDaysLeft } from './student';

export type IssueKind =
  | 'uncovered'
  | 'leave_conflict'
  | 'trainer_missing'
  | 'overlap'
  | 'over_max'
  | 'overtime'
  | 'streak'
  | 'under_target'
  | 'skill'
  | 'rest'
  | 'student_limit'
  | 'visa';

export interface Issue {
  kind: IssueKind;
  severity: 'high' | 'medium' | 'low';
  text: string;
  shiftId?: string;
  employeeId?: string;
  date?: ISODate;
}

export const ISSUE_LABEL: Record<IssueKind, string> = {
  uncovered: 'Uncovered',
  trainer_missing: 'Trainee without trainer',
  leave_conflict: 'Leave conflict',
  overlap: 'Double booked',
  over_max: 'Over maximum',
  overtime: 'Overtime',
  streak: 'Too many days in a row',
  under_target: 'Under contract hours',
  skill: 'Not trained',
  rest: 'Short rest',
  student_limit: 'Student visa limit',
  visa: 'Visa expiring',
};

/** Whether a fortnight that includes this week already has all the study-time hours the visa allows. */
function atStudyLimit(idx: RosterIndex, emp: Employee, weekStart: ISODate): boolean {
  const limit = studyLimit(emp);
  return limit != null && [addDays(weekStart, -7), weekStart].some((fs) => idx.studyHours(emp, fs) >= limit - 0.01);
}

export function findIssues(data: AppData, periodStart: ISODate): Issue[] {
  const periodEnd = addDays(periodStart, data.settings.periodDays - 1);
  const shifts = sortShifts(data.shifts.filter((s) => inRange(s.date, periodStart, periodEnd)));
  const idx = new RosterIndex(data);
  const pos = new Map(data.positions.map((p) => [p.id, p]));
  const issues: Issue[] = [];

  for (const s of shifts) {
    const pname = pos.get(s.positionId)?.name ?? '?';
    const where = `${fmtDay(s.date)} · ${pname} ${timeLabel(s)}`;
    if (!s.employeeId) {
      if (!s.tempWorker) {
        const prio = pos.get(s.positionId)?.priority ?? 2;
        issues.push({ kind: 'uncovered', severity: prio === 1 ? 'high' : prio === 2 ? 'medium' : 'low', text: where, shiftId: s.id, date: s.date });
      }
      continue;
    }
    const emp = idx.empById.get(s.employeeId);
    if (!emp) continue;
    const leave = data.leaves.find((l) => l.employeeId === emp.id && leaveBlocksShift(l, s));
    if (leave)
      issues.push({ kind: 'leave_conflict', severity: 'high', text: `${emp.name} is on ${LEAVE_INFO[leave.type].short} — ${where}`, shiftId: s.id, employeeId: emp.id, date: s.date });
    if (s.training) {
      const trainer = data.shifts.find((x) => x.id === s.training!.trainerShiftId);
      if (!trainer?.employeeId)
        issues.push({
          kind: 'trainer_missing',
          severity: 'medium',
          text: `${emp.name} is training ${trainer?.tempWorker ? `with a temp (${trainer.tempWorker})` : 'with nobody trained'} — ${where}`,
          shiftId: s.id,
          employeeId: emp.id,
          date: s.date,
        });
    } else if (!trainedFor(emp, s.positionId, s.templateId))
      issues.push({ kind: 'skill', severity: 'medium', text: `${emp.name} is not trained — ${where}`, shiftId: s.id, employeeId: emp.id, date: s.date });
    const ev = idx.evaluate(emp, s, 'none');
    if (ev.hard.some((h) => h.startsWith('Already working')))
      issues.push({ kind: 'overlap', severity: 'high', text: `${emp.name} double booked — ${where}`, shiftId: s.id, employeeId: emp.id, date: s.date });
    if (ev.soft.some((h) => h.startsWith('Less than')))
      issues.push({ kind: 'rest', severity: 'low', text: `${emp.name} short rest — ${where}`, shiftId: s.id, employeeId: emp.id, date: s.date });
  }

  for (const emp of data.employees) {
    if (!emp.active) continue;
    for (let w = 0; w < data.settings.periodDays; w += 7) {
      const ws = mondayOf(addDays(periodStart, w));
      const hours = idx.hoursBetween(emp.id, ws, addDays(ws, 7));
      const max = weeklyMax(data, emp, ws);
      const target = weeklyTarget(data, emp, ws);
      // Hours above max that are already counted as overtime are reported as overtime instead.
      if (hours - idx.overtimeHours(emp.id, ws) > max + 0.01)
        issues.push({ kind: 'over_max', severity: 'medium', text: `${emp.name}: ${fmtHours(hours)} / max ${fmtHours(max)} (week of ${fmtDay(ws)})`, employeeId: emp.id, date: ws });
      // A student who reached the visa limit in a fortnight with this week isn't short: the limit comes first.
      else if (emp.contractType !== 'casual' && target - hours >= 1 && !atStudyLimit(idx, emp, ws))
        issues.push({ kind: 'under_target', severity: 'low', text: `${emp.name}: ${fmtHours(hours)} / contract ${fmtHours(target)} (week of ${fmtDay(ws)})`, employeeId: emp.id, date: ws });
    }
    for (let w = 0; w < data.settings.periodDays; w += 7) {
      const ws = mondayOf(addDays(periodStart, w));
      const ot = idx.overtimeHours(emp.id, ws);
      if (ot > 0.01) {
        const limit = maxOvertimeWeek(data, emp);
        issues.push({
          kind: 'overtime',
          severity: ot > limit + 0.01 ? 'high' : 'medium',
          text: `${emp.name}: ${fmtHours(ot)} overtime (week of ${fmtDay(ws)})${ot > limit + 0.01 ? ` — limit ${fmtHours(limit)}` : ''}`,
          employeeId: emp.id,
          date: ws,
        });
      }
    }
    const streak = maxConsecutiveDays(data, emp);
    if (streak > 0) {
      const days = [...new Set(idx.shiftsOf(emp.id).map((x) => x.date))].sort();
      let runStart = 0;
      for (let i = 1; i <= days.length; i++) {
        if (i < days.length && diffDays(days[i], days[i - 1]) === 1) continue;
        const len = i - runStart;
        const first = days[runStart];
        const last = days[i - 1];
        if (len > streak && last >= periodStart && first <= periodEnd)
          issues.push({ kind: 'streak', severity: 'high', text: `${emp.name}: ${len} days in a row (${fmtDay(first)} → ${fmtDay(last)}, max ${streak})`, employeeId: emp.id, date: first });
        runStart = i;
      }
    }
    const studyMax = studyLimit(emp);
    if (studyMax != null) {
      // Every Monday-start fortnight that touches the period, including those reaching into the next or previous one.
      for (let fs = addDays(mondayOf(periodStart), -7); fs <= periodEnd; fs = addDays(fs, 7)) {
        const h = idx.studyHours(emp, fs);
        if (h > studyMax + 0.01)
          issues.push({
            kind: 'student_limit',
            severity: 'high',
            text: `${emp.name}: ${fmtHours(h)} of study-time work in the fortnight ${fmtDay(fs)} → ${fmtDay(addDays(fs, 13))} / student visa limit ${fmtHours(studyMax)}`,
            employeeId: emp.id,
            date: fs,
          });
      }
    }
    const visaLeft = visaDaysLeft(emp, todayISO());
    if (visaLeft != null && (visaLeft <= VISA_WARNING_DAYS || emp.student!.visaExpiry! <= periodEnd))
      issues.push({
        kind: 'visa',
        severity: visaLeft < 0 || emp.student!.visaExpiry! <= periodEnd ? 'high' : 'medium',
        text: `${emp.name}: student visa ${visaLeft < 0 ? 'expired' : 'expires'} ${fmtDay(emp.student!.visaExpiry!)}`,
        employeeId: emp.id,
        date: emp.student!.visaExpiry,
      });
    if (emp.maxHoursFortnight != null) {
      const fort = idx.hoursBetween(emp.id, periodStart, addDays(periodEnd, 1));
      if (fort > emp.maxHoursFortnight + 0.01)
        issues.push({ kind: 'over_max', severity: 'high', text: `${emp.name}: ${fmtHours(fort)} this fortnight / max ${fmtHours(emp.maxHoursFortnight)}`, employeeId: emp.id });
    }
  }
  const order = { high: 0, medium: 1, low: 2 };
  return issues.sort((a, b) => order[a.severity] - order[b.severity]);
}

/** Identifies an alert by what it says: if the details change (hours, person, day) it is a new alert. */
export const issueKey = (i: Issue) => `${i.kind}|${i.shiftId ?? ''}|${i.employeeId ?? ''}|${i.date ?? ''}|${i.text}`;

/** Splits alerts into those to show and those someone marked as fine; turned-off kinds are left out. */
export function sortIssues(data: AppData, issues: Issue[]): { active: Issue[]; dismissed: { issue: Issue; by?: string; at: string }[] } {
  const off = new Set(data.settings.disabledAlerts ?? []);
  const marks = new Map((data.settings.dismissedAlerts ?? []).map((d) => [d.key, d]));
  const active: Issue[] = [];
  const dismissed: { issue: Issue; by?: string; at: string }[] = [];
  for (const i of issues) {
    if (off.has(i.kind)) continue;
    const mark = marks.get(issueKey(i));
    if (mark) dismissed.push({ issue: i, by: mark.by, at: mark.at });
    else active.push(i);
  }
  return { active, dismissed };
}
