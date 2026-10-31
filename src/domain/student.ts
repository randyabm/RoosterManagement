import { addDays, diffDays, mondayOf } from './dates';
import type { Employee, ISODate } from './types';

/**
 * Student visa work limit (Australia): while their course is in session students may work up to
 * 48 hours in any fortnight, a fortnight being any 14 days that start on a Monday. During the course's
 * scheduled breaks there is no limit and only their contract applies. Hours on break days don't count.
 */
export const STUDENT_DEFAULT_LIMIT = 48;
/** How rule messages about the limit start, so the UI can ask for confirmation. */
export const STUDENT_LIMIT = 'Would exceed student visa limit';
/** Days before a visa expires that it is flagged. */
export const VISA_WARNING_DAYS = 30;

export const studyLimit = (emp: Employee): number | null => (emp.student ? (emp.student.maxHoursFortnight ?? STUDENT_DEFAULT_LIMIT) : null);

/** On a scheduled course break on this day (no student limit). */
export const onCourseBreak = (emp: Employee, date: ISODate): boolean => !!emp.student?.breaks?.some((b) => date >= b.start && date <= b.end);

/** Whether the student limit applies on this day. */
export const studying = (emp: Employee, date: ISODate): boolean => !!emp.student && !onCourseBreak(emp, date);

/** The two Monday-start fortnights that contain `date`. */
export const fortnightsAround = (date: ISODate): ISODate[] => {
  const w = mondayOf(date);
  return [addDays(w, -7), w];
};

/**
 * Contracted hours a student can actually be given in a week: in a week with study days, at most half
 * the fortnightly limit (24h), whatever the contract says. The student condition comes first.
 */
export function studentWeekCap(emp: Employee, weekStart: ISODate): number | null {
  const limit = studyLimit(emp);
  if (limit == null) return null;
  for (let d = 0; d < 7; d++) if (studying(emp, addDays(weekStart, d))) return limit / 2;
  return null;
}

/** Days until the visa expires (negative once expired), or null when no date is recorded. */
export const visaDaysLeft = (emp: Employee, today: ISODate): number | null => (emp.student?.visaExpiry ? diffDays(emp.student.visaExpiry, today) : null);
