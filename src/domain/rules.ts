import { absoluteSpan, addDays, fmtHours, fmtShort, minutesOf, mondayOf, periodStartFor, spanMinutes, weekdayOf } from './dates';
import type { AppData, ContractType, Employee, ISODate, Leave, LeaveType, Shift } from './types';
import { trainedFor } from './skills';
import { STUDENT_LIMIT, fortnightsAround, studentWeekCap, studying, studyLimit } from './student';

export const CONTRACT_LABEL: Record<ContractType, string> = {
  full_time: 'Full time',
  part_time: 'Part time',
  casual: 'Casual',
};

export const CONTRACT_SHORT: Record<ContractType, string> = { full_time: 'FT', part_time: 'PT', casual: 'CAS' };

export const CONTRACT_RANK: Record<ContractType, number> = { full_time: 0, part_time: 1, casual: 2 };

export const LEAVE_INFO: Record<LeaveType, { label: string; short: string; paid: boolean }> = {
  annual: { label: 'Annual leave', short: 'AL', paid: true },
  personal: { label: "Personal leave / Sick", short: 'SL', paid: true },
  carers: { label: "Carer's leave", short: 'CL', paid: true },
  compassionate: { label: 'Compassionate / Bereavement leave', short: 'CP', paid: true },
  fdv: { label: 'Family & domestic violence leave', short: 'FDV', paid: true },
  community_service: { label: 'Community service / Jury duty', short: 'CS', paid: true },
  long_service: { label: 'Long service leave', short: 'LSL', paid: true },
  parental: { label: 'Parental leave', short: 'PL', paid: false },
  unpaid: { label: 'Unpaid leave', short: 'UL', paid: false },
  unavailable: { label: 'Unavailable (casual / preference)', short: 'UA', paid: false },
  other: { label: 'Other', short: 'OT', paid: false },
};

export function shiftHours(s: Pick<Shift, 'start' | 'end' | 'breakMinutes'>): number {
  const [a, b] = spanMinutes(s.start, s.end);
  return Math.max(0, b - a - s.breakMinutes) / 60;
}

export function leaveCovers(l: Leave, date: ISODate): boolean {
  return date >= l.start && date <= l.end;
}

/** Does this leave prevent working this shift? Partial-day leave only blocks overlapping shifts. */
export function leaveBlocksShift(l: Leave, shift: Pick<Shift, 'date' | 'start' | 'end'>): boolean {
  if (!leaveCovers(l, shift.date)) return false;
  if (!l.from || !l.to || l.start !== l.end) return true;
  const [ls, le] = absoluteSpan(l.start, l.from, l.to);
  const [ss, se] = absoluteSpan(shift.date, shift.start, shift.end);
  return ls < se && ss < le;
}

export function leavesFor(data: AppData, employeeId: string, date: ISODate): Leave[] {
  return data.leaves.filter((l) => l.employeeId === employeeId && leaveCovers(l, date));
}

/** Hours of paid leave that count towards the contracted hours of the week. */
export function paidLeaveHoursInWeek(data: AppData, emp: Employee, weekStart: ISODate): number {
  if (emp.contractType === 'casual' || emp.contractedHours <= 0) return 0;
  const workDays = Math.max(1, Math.min(5, emp.maxDaysWeek));
  const perDay = emp.contractedHours / workDays;
  let days = 0;
  for (let i = 0; i < 7; i++) {
    const date = addDays(weekStart, i);
    if (!emp.availability[weekdayOf(date)]?.available) continue;
    const full = data.leaves.some(
      (l) => l.employeeId === emp.id && LEAVE_INFO[l.type].paid && leaveCovers(l, date) && !(l.from && l.to),
    );
    if (full) days++;
  }
  return Math.min(workDays, days) * perDay;
}

/** Hours the employee should get this week (their contract), net of paid leave. */
export function weeklyTarget(data: AppData, emp: Employee, weekStart: ISODate): number {
  const contract = emp.minHoursWeek ?? (emp.contractType === 'casual' ? 0 : emp.contractedHours);
  // While studying, the student visa limit comes before the contract.
  const cap = studentWeekCap(emp, weekStart);
  const base = cap == null ? contract : Math.min(contract, cap);
  return Math.max(0, base - paidLeaveHoursInWeek(data, emp, weekStart));
}

/** Upper bound of hours this week. */
export function weeklyMax(data: AppData, emp: Employee, weekStart: ISODate): number {
  let max: number;
  if (emp.maxHoursWeek != null) max = emp.maxHoursWeek;
  else if (emp.contractType === 'casual') max = data.settings.casualDefaultMaxWeek;
  else if (emp.contractType === 'full_time') max = emp.contractedHours;
  else max = 38;
  return Math.max(0, max - paidLeaveHoursInWeek(data, emp, weekStart));
}

/** Weekly hours that are ordinary time; above this is overtime (net of paid leave). */
export function ordinaryWeek(data: AppData, emp: Employee, weekStart: ISODate): number {
  const rule = data.settings.contractRules[emp.contractType];
  const base =
    emp.ordinaryHoursWeek ??
    (rule.ordinaryFromContract && emp.contractedHours > 0 ? emp.contractedHours : rule.ordinaryHoursWeek);
  return Math.max(0, base - paidLeaveHoursInWeek(data, emp, weekStart));
}

export function ordinaryDay(data: AppData, emp: Employee): number | undefined {
  return emp.ordinaryHoursDay ?? data.settings.contractRules[emp.contractType].ordinaryHoursDay;
}

export function maxOvertimeWeek(data: AppData, emp: Employee): number {
  if (emp.allowOvertime === false) return 0;
  return emp.maxOvertimeWeek ?? data.settings.contractRules[emp.contractType].maxOvertimeWeek;
}

export function maxConsecutiveDays(data: AppData, emp: Employee): number {
  return emp.maxConsecutiveDays ?? data.settings.maxConsecutiveDays;
}

export type CapMode = 'target' | 'max' | 'none';

export interface Evaluation {
  /** Cannot be done at all (skills, leave, double-booking). */
  hard: string[];
  /** Breaks a rule that the manager could choose to bend (availability, rest, hours cap). */
  soft: string[];
  /** Allowed but worth knowing (e.g. additional hours above contract). */
  warnings: string[];
  /** Overtime hours this assignment would add. */
  overtime: number;
}

const EPS = 0.01;

/**
 * Index of shifts per employee so that the generator and the suggestion engine can
 * evaluate thousands of (employee, shift) pairs quickly.
 */
export class RosterIndex {
  readonly byEmp = new Map<string, Shift[]>();
  readonly empById = new Map<string, Employee>();

  constructor(
    readonly data: AppData,
    shifts: Shift[] = data.shifts,
  ) {
    for (const e of data.employees) {
      this.empById.set(e.id, e);
      this.byEmp.set(e.id, []);
    }
    for (const s of shifts) if (s.employeeId) this.byEmp.get(s.employeeId)?.push(s);
  }

  shiftsOf(empId: string): Shift[] {
    return this.byEmp.get(empId) ?? [];
  }

  assign(shift: Shift, empId: string) {
    this.unassign(shift);
    shift.employeeId = empId;
    this.byEmp.get(empId)?.push(shift);
  }

  unassign(shift: Shift) {
    if (!shift.employeeId) return;
    const list = this.byEmp.get(shift.employeeId);
    if (list) {
      const i = list.indexOf(shift);
      if (i >= 0) list.splice(i, 1);
    }
    shift.employeeId = null;
  }

  hoursBetween(empId: string, start: ISODate, endExclusive: ISODate, ignore?: Set<string>): number {
    let h = 0;
    for (const s of this.shiftsOf(empId)) {
      if (ignore?.has(s.id)) continue;
      if (s.date >= start && s.date < endExclusive) h += shiftHours(s);
    }
    return h;
  }

  weekHours(empId: string, date: ISODate, ignore?: Set<string>): number {
    const ws = mondayOf(date);
    return this.hoursBetween(empId, ws, addDays(ws, 7), ignore);
  }

  /** A student's hours on study days (not course breaks) in the fortnight starting `windowStart`. */
  studyHours(emp: Employee, windowStart: ISODate, ignore?: Set<string>): number {
    const end = addDays(windowStart, 14);
    let h = 0;
    for (const s of this.shiftsOf(emp.id)) if (!ignore?.has(s.id) && s.date >= windowStart && s.date < end && studying(emp, s.date)) h += shiftHours(s);
    return h;
  }

  periodHours(empId: string, date: ISODate, ignore?: Set<string>): number {
    const { periodAnchor, periodDays } = this.data.settings;
    const ps = periodStartFor(date, periodAnchor, periodDays);
    return this.hoursBetween(empId, ps, addDays(ps, periodDays), ignore);
  }

  /**
   * Overtime in the week of `date`: the larger of weekly overtime (hours above ordinary hours)
   * and daily overtime (hours above the daily limit), so the same hours are never counted twice.
   */
  overtimeHours(empId: string, date: ISODate, extra?: Shift, ignore?: Set<string>): number {
    const emp = this.empById.get(empId);
    if (!emp) return 0;
    const ws = mondayOf(date);
    const we = addDays(ws, 7);
    const perDay = new Map<string, number>();
    const add = (s: Shift) => perDay.set(s.date, (perDay.get(s.date) ?? 0) + shiftHours(s));
    for (const s of this.shiftsOf(empId)) {
      if (ignore?.has(s.id) || s.id === extra?.id) continue;
      if (s.date >= ws && s.date < we) add(s);
    }
    if (extra) add(extra);
    let week = 0;
    let daily = 0;
    const dayLimit = ordinaryDay(this.data, emp);
    for (const h of perDay.values()) {
      week += h;
      if (dayLimit != null) daily += Math.max(0, h - dayLimit);
    }
    return Math.max(Math.max(0, week - ordinaryWeek(this.data, emp, ws)), daily);
  }

  /** Length of the run of consecutive working days that `date` would be part of. */
  consecutiveDays(empId: string, date: ISODate, ignore?: Set<string>): number {
    const days = new Set<string>();
    for (const s of this.shiftsOf(empId)) if (!ignore?.has(s.id)) days.add(s.date);
    days.add(date);
    let run = 1;
    for (let d = addDays(date, -1); days.has(d); d = addDays(d, -1)) run++;
    for (let d = addDays(date, 1); days.has(d); d = addDays(d, 1)) run++;
    return run;
  }

  /**
   * Checks one employee against one shift. `allowOvertime` is only used when covering
   * absences: overtime then becomes an option (up to the person's overtime limit)
   * instead of a rule break. Roster generation never creates overtime.
   */
  evaluate(emp: Employee, shift: Shift, cap: CapMode, ignore?: Set<string>, allowOvertime = false): Evaluation {
    const out: Evaluation = { hard: [], soft: [], warnings: [], overtime: 0 };
    const { settings } = this.data;
    if (!emp.active) out.hard.push('Employee is inactive');
    // A trainee is learning the position, so they don't need to be trained for it yet.
    if (!shift.training && !trainedFor(emp, shift.positionId, shift.templateId))
      out.hard.push(emp.skills.includes(shift.positionId) ? 'Not trained for this slot' : 'Not trained for this position');

    const leave = this.data.leaves.find((l) => l.employeeId === emp.id && leaveBlocksShift(l, shift));
    if (leave) out.hard.push(`On ${LEAVE_INFO[leave.type].label}`);

    const [ss, se] = absoluteSpan(shift.date, shift.start, shift.end);
    const minRest = settings.minRestHours * 60;
    let sameDay = 0;
    const ws = mondayOf(shift.date);
    const we = addDays(ws, 7);
    const daysInWeek = new Set<string>();
    for (const o of this.shiftsOf(emp.id)) {
      if (o.id === shift.id || ignore?.has(o.id)) continue;
      const [os, oe] = absoluteSpan(o.date, o.start, o.end);
      if (os < se && ss < oe) {
        out.hard.push(`Already working ${o.start}–${o.end} that day`);
        continue;
      }
      if (o.date === shift.date) sameDay++;
      else {
        const gap = os >= se ? os - se : ss - oe;
        if (gap < minRest) out.soft.push(`Less than ${settings.minRestHours}h rest between shifts`);
      }
      if (o.date >= ws && o.date < we) daysInWeek.add(o.date);
    }
    if (sameDay >= settings.maxShiftsPerDay) out.soft.push('Already has a shift that day');

    const av = emp.availability[weekdayOf(shift.date)];
    if (!av?.available) out.soft.push('Not available on this weekday');
    else if (av.from && av.to) {
      const [as, ae] = spanMinutes(av.from, av.to);
      const [s, e] = spanMinutes(shift.start, shift.end);
      if (s < as || e > ae) out.soft.push(`Only available ${av.from}–${av.to}`);
    }

    if (!daysInWeek.has(shift.date) && daysInWeek.size + 1 > emp.maxDaysWeek)
      out.soft.push(`Would exceed ${emp.maxDaysWeek} days this week`);

    const streakLimit = maxConsecutiveDays(this.data, emp);
    if (streakLimit > 0) {
      const run = this.consecutiveDays(emp.id, shift.date, withId(ignore, shift.id));
      if (run > streakLimit) out.soft.push(`Would work ${run} days in a row (max ${streakLimit})`);
    }

    const h = shiftHours(shift);
    const week = this.weekHours(emp.id, shift.date, withId(ignore, shift.id)) + h;
    const target = weeklyTarget(this.data, emp, ws);
    const max = weeklyMax(this.data, emp, ws);
    const without = withId(ignore, shift.id);
    const otBefore = this.overtimeHours(emp.id, shift.date, undefined, without);
    const otAfter = this.overtimeHours(emp.id, shift.date, shift, without);
    out.overtime = Math.max(0, otAfter - otBefore);
    const otLimit = maxOvertimeWeek(this.data, emp);
    if (cap === 'target' && week > target + EPS) out.soft.push('Would exceed contracted hours');
    if (out.overtime > EPS && cap !== 'none') {
      if (!allowOvertime) out.soft.push(`Would create overtime (+${round(out.overtime)}h)`);
      else if (emp.allowOvertime === false) out.soft.push('Overtime not allowed for this person');
      else if (otAfter > otLimit + EPS) out.soft.push(`Would exceed overtime limit (${otLimit}h/week)`);
    }
    const ceiling = allowOvertime ? Math.max(max, ordinaryWeek(this.data, emp, ws)) + otLimit : max;
    if (cap !== 'none' && week > ceiling + EPS && !out.soft.some((m) => m.startsWith('Would exceed overtime limit')))
      out.soft.push(`Would exceed weekly max (${ceiling}h)`);
    if (emp.maxHoursFortnight != null) {
      const fort = this.periodHours(emp.id, shift.date, withId(ignore, shift.id)) + h;
      if (fort > emp.maxHoursFortnight + EPS)
        out.soft.push(`Would exceed fortnightly max (${emp.maxHoursFortnight}h)`);
    }
    const studyMax = studyLimit(emp);
    if (studyMax != null && studying(emp, shift.date)) {
      for (const fs of fortnightsAround(shift.date)) {
        const fort = this.studyHours(emp, fs, withId(ignore, shift.id)) + h;
        if (fort > studyMax + EPS) {
          out.soft.push(`${STUDENT_LIMIT} (${fmtHours(fort)} of ${studyMax}h in the fortnight from ${fmtShort(fs)})`);
          break;
        }
      }
    }
    if (emp.contractType !== 'casual' && week > target + EPS && week <= max + EPS)
      out.warnings.push('Additional hours above contract');
    return out;
  }
}

function round(h: number): number {
  return Math.round(h * 10) / 10;
}

function withId(set: Set<string> | undefined, id: string): Set<string> {
  const s = new Set(set);
  s.add(id);
  return s;
}

export function isOk(ev: Evaluation): boolean {
  return ev.hard.length === 0 && ev.soft.length === 0;
}

export function timeLabel(s: Pick<Shift, 'start' | 'end'>): string {
  return `${s.start}–${s.end}`;
}

export function sortShifts<T extends Pick<Shift, 'date' | 'start'>>(list: T[]): T[] {
  return [...list].sort((a, b) => (a.date === b.date ? minutesOf(a.start) - minutesOf(b.start) : a.date < b.date ? -1 : 1));
}
