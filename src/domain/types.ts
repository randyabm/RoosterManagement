import type { PortalSettings } from './portal';
import type { SupervisionSettings } from './supervision';

export type ContractType = 'full_time' | 'part_time' | 'casual';

/** 0 = Monday … 6 = Sunday (Australian rosters start on Monday). */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** ISO date `YYYY-MM-DD`, always interpreted in local time. */
export type ISODate = string;

/** Time of day `HH:mm`. */
export type HHmm = string;

export interface DayAvailability {
  available: boolean;
  /** Optional window; when empty the employee is available all day. */
  from?: HHmm;
  to?: HHmm;
}

export interface CourseBreak {
  start: ISODate;
  end: ISODate;
  note?: string;
  /** Set when the student reported it from their app. */
  reportedBy?: string;
  reportedAt?: string;
}

export interface StudentVisa {
  /** Hours allowed in any Monday-start fortnight while studying (48 by default). */
  maxHoursFortnight?: number;
  /** Scheduled course breaks: no limit on these days. */
  breaks: CourseBreak[];
  visaExpiry?: ISODate;
}

/** Availability the employee asked for, from a date on (see domain/availability.ts). */
export interface AvailabilityChange {
  from: ISODate;
  availability: DayAvailability[];
  requestedAt: string;
  requestedBy?: string;
}

export interface Employee {
  id: string;
  /** ID in the business's other systems (payroll, HR, rostering). Unique when set. */
  externalId?: string;
  name: string;
  phone?: string;
  email?: string;
  color: string;
  contractType: ContractType;
  /** Agreed ordinary hours per week (FT normally 38, PT agreed hours, casual 0). */
  contractedHours: number;
  /** Custom per-employee overrides. */
  minHoursWeek?: number;
  maxHoursWeek?: number;
  /** A fixed cap per roster period. For student visas use `student`, which follows the visa rules. */
  maxHoursFortnight?: number;
  /** A change of availability that starts on a later date. */
  availabilityChange?: AvailabilityChange;
  /** Student visa holder: limited hours while their course is in session (see domain/student.ts). */
  student?: StudentVisa;
  maxDaysWeek: number;
  /** Per-person exceptions to the contract-type rules (empty = use the contract rule). */
  ordinaryHoursWeek?: number;
  ordinaryHoursDay?: number;
  maxOvertimeWeek?: number;
  maxConsecutiveDays?: number;
  /** false = never offer overtime to this person. */
  allowOvertime?: boolean;
  /** Position ids the employee is trained for. The first one is their main position. */
  skills: string[];
  /**
   * Per position in `skills`: the only slots (shift template ids) the person can do. A position
   * without an entry means every slot of it. See `domain/skills.ts`.
   */
  skillSlots?: Record<string, string[]>;
  /** Positions the employee is currently learning (shadowing a trained colleague). */
  trainingFor?: string[];
  availability: DayAvailability[]; // length 7, index = Weekday
  active: boolean;
  notes?: string;
}

export interface ShiftTemplate {
  id: string;
  name: string;
  start: HHmm;
  end: HHmm;
  /** Unpaid break in minutes. */
  breakMinutes: number;
  days: Weekday[];
  /** How many people are needed for this shift. */
  headcount: number;
}

/** 1 = critical, 2 = normal, 3 = can be left uncovered if needed. */
export type PositionPriority = 1 | 2 | 3;

export interface Position {
  id: string;
  /** ID of this position/area in other systems. Unique when set. */
  externalId?: string;
  name: string;
  color: string;
  priority: PositionPriority;
  shifts: ShiftTemplate[];
  active: boolean;
  /**
   * Whoever works this position supervises the shift: people trained for it get the Supervisor profile,
   * and the supervisor on duty is the one working it.
   */
  supervises?: boolean;
}

export interface RecurringAssignment {
  id: string;
  employeeId: string;
  positionId: string;
  templateId: string;
  days: Weekday[];
  from: ISODate;
  to?: ISODate;
  note?: string;
}

export type LeaveType =
  | 'annual'
  | 'personal'
  | 'carers'
  | 'compassionate'
  | 'fdv'
  | 'community_service'
  | 'long_service'
  | 'parental'
  | 'unpaid'
  | 'unavailable'
  | 'other';

/** A file uploaded with a leave request (e.g. a medical certificate). The content is stored on the server. */
export interface AttachmentRef {
  id: string;
  name: string;
  type: string;
  size: number;
  uploadedAt: string;
  uploadedBy?: string;
}

export interface Leave {
  id: string;
  /** ID of the leave request in the system it was imported from, so re-imports don't duplicate it. */
  externalId?: string;
  employeeId: string;
  type: LeaveType;
  start: ISODate;
  end: ISODate;
  /** Partial-day leave (only meaningful when start === end). */
  from?: HHmm;
  to?: HHmm;
  note?: string;
  createdAt: string;
  /** Supporting documents, e.g. a medical certificate. */
  attachments?: AttachmentRef[];
  /** A certificate is required for this absence (see Settings → sickCertificateDays). */
  certificateRequired?: boolean;
  /** Who reported it, when the employee reported it themselves. */
  reportedBy?: string;
}

export type ShiftSource = 'recurring' | 'auto' | 'manual' | 'replacement';

export interface Shift {
  id: string;
  date: ISODate;
  positionId: string;
  templateId?: string;
  start: HHmm;
  end: HHmm;
  breakMinutes: number;
  employeeId: string | null;
  /** Temporary / agency worker covering a shift no employee could take. */
  tempWorker?: string;
  source: ShiftSource;
  /** Locked shifts survive a regeneration of the roster. */
  locked: boolean;
  vacatedBy?: { employeeId: string; reason: LeaveType; at: string };
  note?: string;
  /**
   * Set when this is a trainee shadowing the person on another shift. Trainee shifts are extra:
   * they don't count towards covering the position, but they are paid hours for the trainee.
   */
  training?: { trainerShiftId: string };
  /** A vacant shift offered to employees through the app; the first one to accept gets it. */
  offer?: ShiftOffer;
}

export interface ShiftOffer {
  at: string;
  by?: string;
  /** Employee ids it was offered to. */
  to: string[];
  declined?: string[];
}

export interface Holiday {
  date: ISODate;
  name: string;
  /** When closed, no shifts are generated that day. */
  closed: boolean;
}

/** When hours stop being ordinary and become overtime, per contract type. */
export interface ContractRule {
  /** Ordinary hours per week; anything above is overtime. */
  ordinaryHoursWeek: number;
  /** Use each person's contracted hours as the ordinary limit instead (FT/PT). */
  ordinaryFromContract: boolean;
  /** Ordinary hours per day; above is overtime. Empty = no daily limit. */
  ordinaryHoursDay?: number;
  /** Most overtime that may be offered per week when covering absences. */
  maxOvertimeWeek: number;
}

export interface DismissedAlert {
  key: string;
  by?: string;
  at: string;
}

export interface Settings {
  businessName: string;
  /** Any Monday that starts a roster period. Periods repeat every `periodDays`. */
  periodAnchor: ISODate;
  periodDays: number;
  minRestHours: number;
  maxShiftsPerDay: number;
  casualDefaultMaxWeek: number;
  /** When true, FT/PT staff take extra hours (up to their max) before casuals are used. */
  extraHoursBeforeCasuals: boolean;
  /** 0 = no limit. */
  maxConsecutiveDays: number;
  /** Sick leave of this many days or more needs a medical certificate (0 = never required). */
  sickCertificateDays: number;
  contractRules: Record<ContractType, ContractRule>;
  /** Alert kinds admins turned off (see domain/issues.ts). */
  disabledAlerts?: string[];
  /** Alerts someone marked as fine; they come back when the alert's details change. */
  dismissedAlerts?: DismissedAlert[];
  /** Supervision hours and how held news reaches the next supervisor (see domain/supervision.ts). */
  supervision?: Partial<SupervisionSettings>;
  /** IANA time zone of the business (e.g. Australia/Sydney), for things that happen at a set time. */
  timeZone?: string;
  /** What employees see in their portal (defaults when missing). */
  portal?: Partial<PortalSettings>;
}

export type IncidentType =
  | 'absence'
  | 'cover'
  | 'reassign'
  | 'unassign'
  | 'late_start'
  | 'early_finish'
  | 'time_change'
  | 'no_show'
  | 'temp'
  | 'shift_added'
  | 'shift_removed'
  | 'roster'
  | 'import'
  | 'training'
  | 'note';

/** One entry of the log of everything that happened while a roster was running. */
export interface Incident {
  id: string;
  /** When it was recorded. */
  at: string;
  /** Roster day it refers to. */
  date: ISODate;
  type: IncidentType;
  employeeId?: string;
  /** E.g. the person who was absent when someone covers. */
  otherEmployeeId?: string;
  shiftId?: string;
  summary: string;
  note?: string;
  recordedBy?: string;
}

/** Snapshot of a period's roster when it was published: the plan to compare execution against. */
export interface RosterVersion {
  id: string;
  periodStart: ISODate;
  version: number;
  publishedAt: string;
  publishedBy?: string;
  note?: string;
  shifts: Shift[];
}

export interface AppData {
  settings: Settings;
  employees: Employee[];
  positions: Position[];
  recurring: RecurringAssignment[];
  leaves: Leave[];
  shifts: Shift[];
  holidays: Holiday[];
  incidents: Incident[];
  versions: RosterVersion[];
}
