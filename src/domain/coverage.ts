import { isPublished } from './history';
import { sortShifts } from './rules';
import type { AppData, Incident, ISODate, Shift } from './types';

export type CoverageStatus = 'pending' | 'offered' | 'covered';

export interface CoverageRow {
  shift: Shift;
  status: CoverageStatus;
  /** How it was covered (the cover or temp entry in the incident log). */
  cover?: Incident;
}

/** What needs cover and what was done about it, so everyone sees what is handled and what is still open. */
export function coverageRows(data: AppData, from: ISODate, to: ISODate): CoverageRow[] {
  const covers = new Map<string, Incident>();
  for (const i of data.incidents) if (i.shiftId && (i.type === 'cover' || i.type === 'temp')) covers.set(i.shiftId, i);
  const rows: CoverageRow[] = [];
  for (const s of sortShifts(data.shifts.filter((x) => x.date >= from && x.date <= to && !x.training))) {
    const vacant = !s.employeeId && !s.tempWorker;
    // Gaps in a roster still being planned are planning, not cover.
    if (vacant && (s.vacatedBy || s.offer || isPublished(data, s.date))) rows.push({ shift: s, status: s.offer ? 'offered' : 'pending' });
    else if (!vacant && s.vacatedBy) rows.push({ shift: s, status: 'covered', cover: covers.get(s.id) });
  }
  return rows;
}
