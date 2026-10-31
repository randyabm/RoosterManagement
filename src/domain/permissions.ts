import type { CommandType } from './commands';

/**
 * User roles. Admin does everything; managers build rosters and manage staff; supervisors run the day
 * (absences, covers, late starts) without administrative tasks; employees see their own shifts and report
 * sickness; viewers only read.
 */
export type Role = 'admin' | 'manager' | 'supervisor' | 'employee' | 'viewer';
export const ROLES: Role[] = ['admin', 'manager', 'supervisor', 'employee', 'viewer'];

export const ROLE_LABEL: Record<Role, string> = {
  admin: 'Admin',
  manager: 'Manager',
  supervisor: 'Supervisor',
  employee: 'Employee',
  viewer: 'Viewer',
};

export const ROLE_INFO: Record<Role, string> = {
  admin: 'Everything, including settings, users and importing/clearing data',
  manager: 'Builds and publishes rosters, manages staff, positions, leave and holidays',
  supervisor: 'Reports absences, late starts and no-shows and covers them with replacements; no administrative tasks',
  employee: 'Sees their own shifts, reports sickness and uploads medical certificates',
  viewer: 'Read only',
};

/** Staff roles each role may also work as, most powerful first. */
const STAFF_PROFILES: Partial<Record<Role, Role[]>> = {
  admin: ['admin', 'manager', 'supervisor'],
  manager: ['manager', 'supervisor'],
  supervisor: ['supervisor'],
  viewer: ['viewer'],
};

/**
 * The profiles a person can sign in as: their role and the staff roles below it, plus Employee when
 * their account is linked to an employee record (a supervisor who also works shifts).
 */
export function profilesFor(role: Role, employeeId: string | null): Role[] {
  if (role === 'employee') return ['employee'];
  return [...(STAFF_PROFILES[role] ?? [role]), ...(employeeId ? (['employee'] as Role[]) : [])];
}

/** Commands that replace or wipe the whole dataset. */
export const DESTRUCTIVE_COMMANDS: CommandType[] = ['importData', 'resetDemo', 'clearAll'];

/** Handling what happens on the day: absences and how they are covered. */
const SUPERVISOR_COMMANDS: CommandType[] = [
  'reportAbsence',
  'reportNoShow',
  'changeTimes',
  'assign',
  'applyMove',
  'setTemp',
  'addNote',
  'reportSick',
  'attachToLeave',
  'offerShift',
  'dismissAlert',
];

const EMPLOYEE_COMMANDS: CommandType[] = ['reportSick', 'attachToLeave', 'acceptOffer', 'declineOffer', 'reportCourseBreak', 'requestAvailability'];

export function canRun(role: Role | undefined, command: CommandType): boolean {
  switch (role) {
    case 'admin':
      return true;
    case 'manager':
      return !DESTRUCTIVE_COMMANDS.includes(command) && command !== 'setSettings';
    case 'supervisor':
      return SUPERVISOR_COMMANDS.includes(command);
    case 'employee':
      return EMPLOYEE_COMMANDS.includes(command);
    default:
      return false;
  }
}

/** Roles that see the whole roster (everyone except employees, who only see their own data). */
export const seesEverything = (role: Role | undefined) => !!role && role !== 'employee';

/** Roles that may open any uploaded document (employees only open their own). */
export const readsAllDocuments = (role: Role | undefined) => role === 'admin' || role === 'manager' || role === 'supervisor';
