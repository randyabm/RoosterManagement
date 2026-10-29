import type { AppData } from '../src/domain/types';

/**
 * What an employee account may see: their own shifts, leave, fixed shifts and incidents, plus the
 * shared reference data (positions, holidays, settings). Nobody else's records leave the server.
 */
export function visibleTo(data: AppData, employeeId: string | null): AppData {
  const mine = (id: string | null | undefined) => !!employeeId && id === employeeId;
  return {
    settings: data.settings,
    positions: data.positions,
    holidays: data.holidays,
    employees: data.employees.filter((e) => mine(e.id)),
    // Their shifts, plus vacant shifts offered to them.
    shifts: data.shifts.filter((s) => mine(s.employeeId) || (!s.employeeId && !s.tempWorker && !!employeeId && !!s.offer?.to.includes(employeeId))),
    leaves: data.leaves.filter((l) => mine(l.employeeId)),
    recurring: data.recurring.filter((r) => mine(r.employeeId)),
    incidents: data.incidents.filter((i) => mine(i.employeeId)),
    versions: [],
  };
}
