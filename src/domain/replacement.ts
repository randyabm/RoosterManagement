import { absoluteSpan, fmtDay, fmtHours, mondayOf, todayISO } from './dates';
import { shiftName } from './shiftName';
import { RosterIndex, maxOvertimeWeek, shiftHours, timeLabel, weeklyMax, weeklyTarget } from './rules';
import type { AppData, Employee, Shift } from './types';
import { trainedFor } from './skills';

const EPS = 0.01;

export type CandidateCategory = 'needs_hours' | 'casual' | 'extra_hours' | 'overtime';

export interface RebalanceHint {
  shift: Shift;
  toEmployee: Employee;
  text: string;
}

export interface Candidate {
  employee: Employee;
  score: number;
  weekHours: number;
  after: number;
  target: number;
  max: number;
  category: CandidateCategory;
  /** Overtime hours this assignment would add. */
  overtime: number;
  reasons: string[];
  warnings: string[];
  /** Rules that would need to be bent (only for the "flexible" list). */
  blockers: string[];
  rebalance: RebalanceHint[];
}

export interface MoveOption {
  mover: Employee;
  fromShift: Shift;
  backfill: Candidate | null;
  score: number;
  text: string;
}

export interface Suggestions {
  shift: Shift;
  direct: Candidate[];
  /** Only possible with overtime — offered after every option without extra cost. */
  overtime: Candidate[];
  moves: MoveOption[];
  flexible: Candidate[];
}

export const CATEGORY_LABEL: Record<CandidateCategory, string> = {
  needs_hours: 'Short of contract hours',
  casual: 'Casual with capacity',
  extra_hours: 'Additional hours',
  overtime: 'Overtime',
};

function rank(data: AppData, shifts: Shift[], target: Shift, exclude: Set<string>, withRebalance: boolean) {
  const idx = new RosterIndex(data, shifts);
  const posById = new Map(data.positions.map((p) => [p.id, p]));
  const direct: Candidate[] = [];
  const flexible: Candidate[] = [];
  const overtime: Candidate[] = [];
  const h = shiftHours(target);
  const ws = mondayOf(target.date);

  for (const emp of data.employees) {
    if (exclude.has(emp.id)) continue;
    const ev = idx.evaluate(emp, target, 'max', undefined, true);
    if (ev.hard.length) continue;
    const weekHours = idx.weekHours(emp.id, target.date);
    const after = weekHours + h;
    const tgt = weeklyTarget(data, emp, ws);
    const max = weeklyMax(data, emp, ws);
    const category: CandidateCategory =
      ev.overtime > EPS
        ? 'overtime'
        : emp.contractType === 'casual'
          ? 'casual'
          : after <= tgt + EPS
            ? 'needs_hours'
            : 'extra_hours';

    let score = { needs_hours: 100, casual: 60, extra_hours: 30, overtime: 15 }[category];
    const reasons: string[] = [];
    if (category === 'needs_hours') reasons.push(`${fmtHours(tgt - weekHours)} short of contract this week`);
    if (category === 'overtime') {
      reasons.push(`+${fmtHours(ev.overtime)} overtime (limit ${fmtHours(maxOvertimeWeek(data, emp))}/week)`);
      score -= ev.overtime;
    } else {
      const remaining = Math.max(0, max - weekHours);
      reasons.push(`${fmtHours(remaining)} available this week`);
      score += max > 0 ? (remaining / max) * 10 : 0;
    }
    const workingToday = idx.shiftsOf(emp.id).some((s) => s.date === target.date);
    if (!workingToday) {
      reasons.push('Not working that day');
      score += 8;
    }
    if (emp.skills[0] === target.positionId) {
      reasons.push('Main position');
      score += 5;
    }

    const cand: Candidate = {
      employee: emp,
      score,
      weekHours,
      after,
      target: tgt,
      max,
      category,
      overtime: ev.overtime,
      reasons,
      warnings: ev.warnings,
      blockers: ev.soft,
      rebalance: [],
    };
    if (ev.soft.length) {
      cand.score -= 50 + ev.soft.length * 10;
      flexible.push(cand);
    } else if (category === 'overtime') overtime.push(cand);
    else direct.push(cand);
  }

  direct.sort((a, b) => b.score - a.score);
  overtime.sort((a, b) => b.score - a.score);
  flexible.sort((a, b) => b.score - a.score);

  if (withRebalance) {
    for (const c of [...direct.slice(0, 6), ...overtime.slice(0, 4)]) {
      if (c.employee.contractType === 'casual' || c.after <= c.target + EPS) continue;
      c.rebalance = rebalanceHints(data, shifts, target, c.employee, exclude, posById);
    }
  }
  return { direct, overtime, flexible };
}

/**
 * If someone takes the vacated shift and goes over their contracted hours, look at their later
 * shifts of the same week that somebody under their own hours (or a casual) could take instead.
 */
function rebalanceHints(
  data: AppData,
  shifts: Shift[],
  target: Shift,
  emp: Employee,
  exclude: Set<string>,
  posById: Map<string, { name: string }>,
): RebalanceHint[] {
  const ws = mondayOf(target.date);
  const today = todayISO();
  const withCover = shifts.map((s) => (s.id === target.id ? { ...s, employeeId: emp.id } : s));
  const future = withCover.filter(
    (s) => s.employeeId === emp.id && s.id !== target.id && mondayOf(s.date) === ws && s.date > target.date && s.date >= today,
  );
  const hints: RebalanceHint[] = [];
  for (const f of future) {
    const vacated = withCover.map((s) => (s.id === f.id ? { ...s, employeeId: null } : s));
    const ex = new Set(exclude);
    ex.add(emp.id);
    const { direct } = rank(data, vacated, { ...f, employeeId: null }, ex, false);
    const best = direct.find((d) => d.category !== 'extra_hours');
    if (!best) continue;
    hints.push({
      shift: f,
      toEmployee: best.employee,
      text: `Give their ${fmtDay(f.date)} shift (${posById.get(f.positionId)?.name ?? ''} ${timeLabel(f)}) to ${best.employee.name}`,
    });
    if (hints.length >= 2) break;
  }
  return hints;
}

/** After someone covers a shift: ways to bring them back to their contracted hours later in the week. */
export function suggestAdjustments(data: AppData, shiftId: string): RebalanceHint[] {
  const shift = data.shifts.find((s) => s.id === shiftId);
  const emp = shift?.employeeId ? data.employees.find((e) => e.id === shift.employeeId) : undefined;
  if (!shift || !emp || emp.contractType === 'casual') return [];
  const idx = new RosterIndex(data);
  const ws = mondayOf(shift.date);
  if (idx.weekHours(emp.id, shift.date) <= weeklyTarget(data, emp, ws) + EPS) return [];
  const exclude = new Set<string>();
  if (shift.vacatedBy) exclude.add(shift.vacatedBy.employeeId);
  const posById = new Map(data.positions.map((p) => [p.id, p]));
  return rebalanceHints(data, data.shifts, shift, emp, exclude, posById);
}

export function suggestReplacements(data: AppData, shiftId: string): Suggestions | null {
  const original = data.shifts.find((s) => s.id === shiftId);
  if (!original) return null;
  const target: Shift = { ...original, employeeId: null };
  const shifts = data.shifts.map((s) => (s.id === shiftId ? target : s));
  const exclude = new Set<string>();
  if (original.employeeId) exclude.add(original.employeeId);
  if (original.vacatedBy) exclude.add(original.vacatedBy.employeeId);

  const { direct, overtime, flexible } = rank(data, shifts, target, exclude, true);

  // Moves: someone already rostered that day switches into the vacated position.
  const posById = new Map(data.positions.map((p) => [p.id, p]));
  const targetPos = posById.get(target.positionId);
  const [ts, te] = absoluteSpan(target.date, target.start, target.end);
  const moves: MoveOption[] = [];
  const idx = new RosterIndex(data, shifts);
  for (const o of shifts) {
    // Trainees are extra people, not someone covering a position, so they aren't moved.
    if (o.date !== target.date || !o.employeeId || o.training || o.id === target.id || exclude.has(o.employeeId)) continue;
    const mover = idx.empById.get(o.employeeId);
    if (!mover || !trainedFor(mover, target.positionId, target.templateId)) continue;
    const ev = idx.evaluate(mover, target, 'max', new Set([o.id]));
    if (ev.hard.length || ev.soft.length) continue;

    const fromPos = posById.get(o.positionId);
    const afterMove = shifts.map((s) =>
      s.id === target.id ? { ...s, employeeId: mover.id } : s.id === o.id ? { ...s, employeeId: null } : s,
    );
    const ex = new Set(exclude);
    ex.add(mover.id);
    const backfill = rank(data, afterMove, { ...o, employeeId: null }, ex, false).direct[0] ?? null;

    const prioGain = (fromPos?.priority ?? 2) - (targetPos?.priority ?? 2);
    const [os, oe] = absoluteSpan(o.date, o.start, o.end);
    const onSite = os < te && ts < oe;
    let score = 40 + prioGain * 15 + (onSite ? 5 : 0);
    const fromName = shiftName(posById, o);
    let text = `Move ${mover.name} from ${fromName} (${timeLabel(o)}) to ${shiftName(posById, target)} (${timeLabel(target)})`;
    if (backfill) {
      score += backfill.score / 4;
      text += ` and call ${backfill.employee.name} to cover ${fromName}`;
    } else if (fromPos?.priority === 3) {
      score += 5;
      text += ` and leave ${fromName} uncovered (low priority)`;
    } else {
      score -= 30;
      text += ` — ${fromName} would be left uncovered`;
    }
    moves.push({ mover, fromShift: o, backfill, score, text });
  }
  moves.sort((a, b) => b.score - a.score);

  return { shift: original, direct, overtime, flexible, moves: moves.slice(0, 5) };
}
