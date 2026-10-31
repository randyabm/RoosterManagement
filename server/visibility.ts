import { todayISO } from '../src/domain/dates';
import { isPublished } from '../src/domain/history';
import { portalSettings, portalWindowStart } from '../src/domain/portal';
import type { AppData, ISODate, Shift } from '../src/domain/types';

/** Whether an employee may see this shift of theirs: published periods only, unless admins show drafts. */
export const shownToEmployee = (data: AppData, s: Shift) => portalSettings(data.settings).showDrafts || isPublished(data, s.date);

/**
 * What an employee account may see: their own shifts, leave, fixed shifts and incidents, plus the
 * shared reference data (positions, holidays, settings). Nobody else's records leave the server.
 * Shifts go back `pastPeriods` periods (older ones on request, see `/api/me/shifts`); periods that
 * aren't published stay hidden unless admins chose to show them.
 */
export function visibleTo(data: AppData, employeeId: string | null, today: ISODate = todayISO()): AppData {
  const mine = (id: string | null | undefined) => !!employeeId && id === employeeId;
  const from = portalWindowStart(data, today);
  return {
    // Staff housekeeping (who dismissed which alert) stays with staff.
    settings: { ...data.settings, dismissedAlerts: undefined },
    positions: data.positions,
    holidays: data.holidays,
    employees: data.employees.filter((e) => mine(e.id)),
    shifts: data.shifts.filter(
      (s) =>
        (mine(s.employeeId) && s.date >= from && shownToEmployee(data, s)) ||
        // Vacant shifts offered to them.
        (!s.employeeId && !s.tempWorker && !!employeeId && !!s.offer?.to.includes(employeeId)),
    ),
    leaves: data.leaves.filter((l) => mine(l.employeeId)),
    recurring: data.recurring.filter((r) => mine(r.employeeId)),
    incidents: data.incidents.filter((i) => mine(i.employeeId)),
    // Which periods are published, without anyone's shifts.
    versions: data.versions.map((v) => ({ ...v, shifts: [], note: undefined, publishedBy: undefined })),
  };
}
