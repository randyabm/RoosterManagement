import { addDays, inRange, periodStartFor } from './dates';
import { shiftHours } from './rules';
import type { AppData, ISODate, IncidentType, RosterVersion, Shift } from './types';

export const INCIDENT_LABEL: Record<IncidentType, string> = {
  absence: 'Absence',
  cover: 'Cover',
  reassign: 'Reassigned',
  unassign: 'Unassigned',
  late_start: 'Late start',
  early_finish: 'Left early',
  time_change: 'Time change',
  no_show: 'No-show',
  temp: 'Temp / agency',
  shift_added: 'Shift added',
  shift_removed: 'Shift removed',
  roster: 'Roster',
  import: 'Import',
  training: 'Training',
  note: 'Note',
};

export function periodOf(data: AppData, date: ISODate): ISODate {
  return periodStartFor(date, data.settings.periodAnchor, data.settings.periodDays);
}

export function periodEnd(data: AppData, periodStart: ISODate): ISODate {
  return addDays(periodStart, data.settings.periodDays - 1);
}

export function versionsOf(data: AppData, periodStart: ISODate): RosterVersion[] {
  return data.versions.filter((v) => v.periodStart === periodStart).sort((a, b) => a.version - b.version);
}

export function latestVersion(data: AppData, periodStart: ISODate): RosterVersion | undefined {
  return versionsOf(data, periodStart).at(-1);
}

/** Once a period is published, changes to it are execution changes and go to the incident log. */
export function isPublished(data: AppData, date: ISODate): boolean {
  const ps = periodOf(data, date);
  return data.versions.some((v) => v.periodStart === ps);
}

export function shiftsInPeriod(data: AppData, periodStart: ISODate): Shift[] {
  const end = periodEnd(data, periodStart);
  return data.shifts.filter((s) => inRange(s.date, periodStart, end));
}

export type ChangeKind = 'reassigned' | 'time_changed' | 'now_uncovered' | 'temp' | 'added' | 'removed';

export const CHANGE_LABEL: Record<ChangeKind, string> = {
  reassigned: 'Different person',
  time_changed: 'Times changed',
  now_uncovered: 'Left uncovered',
  temp: 'Covered by temp',
  added: 'Added',
  removed: 'Removed',
};

export interface ShiftChange {
  shiftId: string;
  date: ISODate;
  positionId: string;
  kinds: ChangeKind[];
  planned?: Shift;
  actual?: Shift;
  hoursDelta: number;
}

const worker = (s: Shift) => s.employeeId ?? (s.tempWorker ? `temp:${s.tempWorker}` : null);

/** What changed between the published plan and what is in the roster now (the executed roster). */
export function diffRoster(planned: Shift[], actual: Shift[]): ShiftChange[] {
  const before = new Map(planned.map((s) => [s.id, s]));
  const after = new Map(actual.map((s) => [s.id, s]));
  const out: ShiftChange[] = [];
  for (const p of planned) {
    const a = after.get(p.id);
    if (!a) {
      out.push({ shiftId: p.id, date: p.date, positionId: p.positionId, kinds: ['removed'], planned: p, hoursDelta: p.employeeId ? -shiftHours(p) : 0 });
      continue;
    }
    const kinds: ChangeKind[] = [];
    if (worker(p) !== worker(a)) {
      if (!a.employeeId && !a.tempWorker) kinds.push('now_uncovered');
      else if (a.tempWorker) kinds.push('temp');
      else kinds.push('reassigned');
    }
    if (p.start !== a.start || p.end !== a.end || p.breakMinutes !== a.breakMinutes) kinds.push('time_changed');
    if (kinds.length) {
      const ph = p.employeeId || p.tempWorker ? shiftHours(p) : 0;
      const ah = a.employeeId || a.tempWorker ? shiftHours(a) : 0;
      out.push({ shiftId: p.id, date: p.date, positionId: p.positionId, kinds, planned: p, actual: a, hoursDelta: ah - ph });
    }
  }
  for (const a of actual) {
    if (before.has(a.id)) continue;
    out.push({ shiftId: a.id, date: a.date, positionId: a.positionId, kinds: ['added'], actual: a, hoursDelta: a.employeeId ? shiftHours(a) : 0 });
  }
  return out.sort((x, y) => (x.date === y.date ? (x.planned ?? x.actual)!.start.localeCompare((y.planned ?? y.actual)!.start) : x.date < y.date ? -1 : 1));
}

export function hoursByEmployee(shifts: Shift[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const s of shifts) if (s.employeeId) m.set(s.employeeId, (m.get(s.employeeId) ?? 0) + shiftHours(s));
  return m;
}

/** Every period that has shifts or a published version, newest first. */
export function knownPeriods(data: AppData): ISODate[] {
  const set = new Set<ISODate>();
  for (const s of data.shifts) set.add(periodOf(data, s.date));
  for (const v of data.versions) set.add(v.periodStart);
  return [...set].sort().reverse();
}
