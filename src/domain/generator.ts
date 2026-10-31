import { addDays, inRange, mondayOf, rangeDays, weekdayOf } from './dates';
import { availabilityOn } from './availability';
import { CONTRACT_RANK, isOk, RosterIndex, shiftHours, weeklyMax, weeklyTarget, leaveBlocksShift, type CapMode } from './rules';
import type { AppData, ContractType, Employee, ISODate, Shift } from './types';
import { trainedFor } from './skills';
import { uid } from './uid';

export interface UnderTarget {
  employeeId: string;
  weekStart: ISODate;
  hours: number;
  target: number;
}

export interface GenerationReport {
  periodStart: ISODate;
  totalSlots: number;
  filled: number;
  unfilled: number;
  keptLocked: number;
  byContract: Record<ContractType, number>;
  recurringApplied: number;
  recurringIssues: string[];
  underTarget: UnderTarget[];
}

interface Phase {
  contracts: ContractType[];
  cap: CapMode;
}

export function periodDays(data: AppData, start: ISODate): ISODate[] {
  return rangeDays(start, data.settings.periodDays);
}

/** Every shift the business needs for one day, based on position templates (ignores assignments). */
export function demandFor(data: AppData, date: ISODate) {
  const holiday = data.holidays.find((h) => h.date === date);
  if (holiday?.closed) return [];
  const wd = weekdayOf(date);
  const out: { positionId: string; templateId: string; start: string; end: string; breakMinutes: number; headcount: number }[] = [];
  for (const p of data.positions) {
    if (!p.active) continue;
    for (const t of p.shifts) {
      if (!t.days.includes(wd) || t.headcount <= 0) continue;
      out.push({ positionId: p.id, templateId: t.id, start: t.start, end: t.end, breakMinutes: t.breakMinutes, headcount: t.headcount });
    }
  }
  return out;
}

/** Can the employee ever do this shift, regardless of the rest of the roster? */
function staticEligible(data: AppData, emp: Employee, slot: Shift): boolean {
  if (!emp.active || !trainedFor(emp, slot.positionId, slot.templateId)) return false;
  if (!availabilityOn(emp, slot.date)?.available) return false;
  return !data.leaves.some((l) => l.employeeId === emp.id && leaveBlocksShift(l, slot));
}

/**
 * Builds the roster for one period.
 *
 * Order of assignment:
 *  1. Locked shifts are kept as they are.
 *  2. Recurring (fixed) assignments.
 *  3. Full time staff up to their contracted hours.
 *  4. Part time staff up to their contracted hours.
 *  5. Casuals up to their maximum (spread evenly).
 *  6. FT/PT additional hours up to their maximum (or before casuals, per settings).
 *  Anything left stays as an uncovered shift for the manager to resolve.
 */
export function generateRoster(data: AppData, periodStart: ISODate): { shifts: Shift[]; report: GenerationReport } {
  const days = periodDays(data, periodStart);
  const periodEnd = days[days.length - 1];
  const outside = data.shifts.filter((s) => !inRange(s.date, periodStart, periodEnd));
  const kept = data.shifts
    .filter((s) => inRange(s.date, periodStart, periodEnd) && s.locked && (s.employeeId || s.tempWorker))
    .map((s) => ({ ...s }));

  const slots: Shift[] = [];
  for (const date of days) {
    for (const d of demandFor(data, date)) {
      const already = kept.filter((k) => !k.training && k.date === date && k.positionId === d.positionId && k.templateId === d.templateId).length;
      for (let i = already; i < d.headcount; i++) {
        slots.push({
          id: uid(),
          date,
          positionId: d.positionId,
          templateId: d.templateId,
          start: d.start,
          end: d.end,
          breakMinutes: d.breakMinutes,
          employeeId: null,
          source: 'auto',
          locked: false,
        });
      }
    }
  }

  // Only shifts near the period can affect rest, consecutive-day and weekly checks; older history just slows the index down.
  const near = outside.filter((s) => s.date >= addDays(periodStart, -14) && s.date <= addDays(periodEnd, 14));
  const idx = new RosterIndex(data, [...near, ...kept]);
  const report: GenerationReport = {
    periodStart,
    totalSlots: slots.length + kept.filter((k) => !k.training).length,
    filled: 0,
    unfilled: 0,
    keptLocked: kept.filter((k) => !k.training).length,
    byContract: { full_time: 0, part_time: 0, casual: 0 },
    recurringApplied: 0,
    recurringIssues: [],
    underTarget: [],
  };

  // 2. Recurring assignments, highest-priority contracts first.
  const recurring = [...data.recurring].sort((a, b) => {
    const ea = idx.empById.get(a.employeeId);
    const eb = idx.empById.get(b.employeeId);
    return (ea ? CONTRACT_RANK[ea.contractType] : 9) - (eb ? CONTRACT_RANK[eb.contractType] : 9);
  });
  for (const r of recurring) {
    const emp = idx.empById.get(r.employeeId);
    if (!emp) continue;
    for (const date of days) {
      if (!r.days.includes(weekdayOf(date)) || date < r.from || (r.to && date > r.to)) continue;
      const already = kept.some((k) => k.date === date && k.employeeId === emp.id && k.templateId === r.templateId);
      if (already) continue;
      const slot = slots.find((s) => !s.employeeId && s.date === date && s.positionId === r.positionId && s.templateId === r.templateId);
      if (!slot) {
        report.recurringIssues.push(`${emp.name} · ${date}: no open slot for their fixed shift`);
        continue;
      }
      const ev = idx.evaluate(emp, slot, 'max');
      if (!isOk(ev)) {
        report.recurringIssues.push(`${emp.name} · ${date}: ${[...ev.hard, ...ev.soft].join(', ')}`);
        continue;
      }
      idx.assign(slot, emp.id);
      slot.source = 'recurring';
      report.recurringApplied++;
    }
  }

  // Scarcity: how many people could ever do each slot. Rare slots get filled first.
  const eligible = new Map<string, Employee[]>();
  for (const s of slots) eligible.set(s.id, data.employees.filter((e) => staticEligible(data, e, s)));

  const phases: Phase[] = data.settings.extraHoursBeforeCasuals
    ? [
        { contracts: ['full_time'], cap: 'target' },
        { contracts: ['part_time'], cap: 'target' },
        { contracts: ['full_time', 'part_time'], cap: 'max' },
        { contracts: ['casual'], cap: 'max' },
      ]
    : [
        { contracts: ['full_time'], cap: 'target' },
        { contracts: ['part_time'], cap: 'target' },
        { contracts: ['casual'], cap: 'max' },
        { contracts: ['full_time', 'part_time'], cap: 'max' },
      ];

  for (const phase of phases) {
    // A pair's evaluation and score only depend on that employee's own shifts, so after each assignment
    // only the pairs of the person who got the shift are recalculated (null = not allowed).
    const cache = new Map<string, Map<string, number | null>>();
    const scoreOf = (emp: Employee, slot: Shift, scarcity: number) => {
      let byEmp = cache.get(emp.id);
      if (!byEmp) cache.set(emp.id, (byEmp = new Map()));
      let score = byEmp.get(slot.id);
      if (score === undefined) {
        score = isOk(idx.evaluate(emp, slot, phase.cap)) ? scorePair(idx, emp, slot, phase.cap, scarcity) : null;
        byEmp.set(slot.id, score);
      }
      return score;
    };
    for (;;) {
      let best: { slot: Shift; emp: Employee; score: number } | null = null;
      for (const slot of slots) {
        if (slot.employeeId) continue;
        const pool = eligible.get(slot.id)!;
        const scarcity = Math.max(1, pool.length);
        for (const emp of pool) {
          if (!phase.contracts.includes(emp.contractType)) continue;
          const score = scoreOf(emp, slot, scarcity);
          if (score === null) continue;
          if (!best || score > best.score || (score === best.score && tieBreak(emp, slot, best))) {
            best = { slot, emp, score };
          }
        }
      }
      if (!best) break;
      idx.assign(best.slot, best.emp.id);
      cache.delete(best.emp.id);
    }
  }

  // Trainees shadow whoever now works the matching shift (the old shift may have been regenerated).
  const all = [...outside, ...kept, ...slots];
  const ids = new Set(all.map((s) => s.id));
  for (const t of kept) {
    if (!t.training || ids.has(t.training.trainerShiftId)) continue;
    const trainer = all.find((s) => !s.training && s.date === t.date && s.positionId === t.positionId && s.start === t.start && s.end === t.end && s.employeeId);
    if (trainer) t.training = { trainerShiftId: trainer.id };
  }

  for (const s of [...slots, ...kept]) {
    if (s.training) continue;
    if (s.employeeId) {
      report.filled++;
      const e = idx.empById.get(s.employeeId);
      if (e) report.byContract[e.contractType]++;
    } else if (s.tempWorker) report.filled++;
    else report.unfilled++;
  }

  for (const emp of data.employees) {
    if (!emp.active || emp.contractType === 'casual') continue;
    for (let w = 0; w < days.length; w += 7) {
      const ws = mondayOf(days[w]);
      const hours = idx.hoursBetween(emp.id, ws, addDays(ws, 7));
      const target = weeklyTarget(data, emp, ws);
      if (target - hours >= 1) report.underTarget.push({ employeeId: emp.id, weekStart: ws, hours, target });
    }
  }

  return { shifts: [...outside, ...kept, ...slots], report };
}

function scorePair(idx: RosterIndex, emp: Employee, slot: Shift, cap: CapMode, scarcity: number): number {
  const ws = mondayOf(slot.date);
  const limit = cap === 'target' ? weeklyTarget(idx.data, emp, ws) : weeklyMax(idx.data, emp, ws);
  const week = idx.weekHours(emp.id, slot.date);
  const deficitRatio = limit > 0 ? (limit - week) / limit : 0;
  let score = deficitRatio * 40 + 30 / scarcity;
  if (emp.skills[0] === slot.positionId) score += 6;
  // Continuity: same shift pattern on other days feels like a stable roster.
  if (idx.shiftsOf(emp.id).some((o) => o.templateId === slot.templateId)) score += 4;
  // Prefer slots that fit the remaining hours well (less leftover fragments).
  const after = limit - week - shiftHours(slot);
  if (after >= 0 && after < 2) score += 3;
  return score;
}

function tieBreak(emp: Employee, slot: Shift, best: { slot: Shift; emp: Employee }): boolean {
  if (slot.date !== best.slot.date) return slot.date < best.slot.date;
  return emp.id < best.emp.id;
}
