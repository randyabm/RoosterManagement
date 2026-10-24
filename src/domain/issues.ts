import { addDays, fmtDay, fmtHours, inRange, mondayOf } from './dates';
import { LEAVE_INFO, RosterIndex, leaveBlocksShift, sortShifts, timeLabel, weeklyMax, weeklyTarget } from './rules';
import type { AppData, ISODate } from './types';

export type IssueKind = 'uncovered' | 'leave_conflict' | 'overlap' | 'over_max' | 'under_target' | 'skill' | 'rest';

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
  leave_conflict: 'Leave conflict',
  overlap: 'Double booked',
  over_max: 'Over maximum',
  under_target: 'Under contract hours',
  skill: 'Not trained',
  rest: 'Short rest',
};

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
    if (!emp.skills.includes(s.positionId))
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
      if (hours > max + 0.01)
        issues.push({ kind: 'over_max', severity: 'medium', text: `${emp.name}: ${fmtHours(hours)} / max ${fmtHours(max)} (week of ${fmtDay(ws)})`, employeeId: emp.id, date: ws });
      else if (emp.contractType !== 'casual' && target - hours >= 1)
        issues.push({ kind: 'under_target', severity: 'low', text: `${emp.name}: ${fmtHours(hours)} / contract ${fmtHours(target)} (week of ${fmtDay(ws)})`, employeeId: emp.id, date: ws });
    }
    if (emp.maxHoursFortnight != null) {
      const fort = idx.hoursBetween(emp.id, periodStart, addDays(periodEnd, 1));
      if (fort > emp.maxHoursFortnight + 0.01)
        issues.push({ kind: 'over_max', severity: 'high', text: `${emp.name}: ${fmtHours(fort)} this fortnight / max ${fmtHours(emp.maxHoursFortnight)}`, employeeId: emp.id });
    }
  }
  const order = { high: 0, medium: 1, low: 2 };
  return issues.sort((a, b) => order[a.severity] - order[b.severity]);
}
