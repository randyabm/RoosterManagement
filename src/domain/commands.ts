import { WEEKDAY_LONG, diffDays, fmtDay } from './dates';
import { shiftName } from './shiftName';
import { availabilityStart, describeAvailability, settleAvailability } from './availability';
import { generateRoster, type GenerationReport } from './generator';
import { isPublished, periodEnd, versionsOf } from './history';
import { addDays } from './dates';
import { LEAVE_INFO, RosterIndex, leaveBlocksShift, shiftHours, timeLabel } from './rules';
import { demoData, emptyData } from './seed';
import { PHONE_HELP, normalizePhone } from './phone';
import { normalizeSkillSlots, withNormalizedSkills } from './skills';
import type {
  AppData,
  AttachmentRef,
  CourseBreak,
  DayAvailability,
  Employee,
  HHmm,
  ISODate,
  Incident,
  Leave,
  LeaveType,
  Position,
  RecurringAssignment,
  Settings,
  Shift,
  ShiftSource,
} from './types';
import { uid } from './uid';

export type TimeChange = 'late_start' | 'early_finish' | 'time_change';

/**
 * Every change to the data is a command. The browser sends commands to the server, which runs
 * this same function inside a transaction — so the rules live in one place.
 */
export type Command =
  | { type: 'setSettings'; patch: Partial<Settings> }
  | { type: 'upsertEmployee'; employee: Employee }
  | { type: 'deleteEmployee'; id: string }
  | { type: 'upsertPosition'; position: Position }
  | { type: 'deletePosition'; id: string }
  | { type: 'upsertRecurring'; recurring: RecurringAssignment }
  | { type: 'deleteRecurring'; id: string }
  | { type: 'upsertLeave'; leave: Leave }
  | { type: 'deleteLeave'; id: string }
  /** Unassigns every shift that clashes with the leave so they show up as vacancies. */
  | { type: 'releaseLeaveShifts'; leaveId: string }
  | { type: 'setHolidays'; holidays: AppData['holidays'] }
  | { type: 'generate'; periodStart: ISODate }
  | { type: 'clearPeriod'; periodStart: ISODate; periodEnd: ISODate }
  | { type: 'publish'; periodStart: ISODate; note?: string }
  | { type: 'addShift'; shift: Omit<Shift, 'id'> }
  /** Plain edit without logging (lock, note). */
  | { type: 'updateShift'; id: string; patch: Partial<Pick<Shift, 'locked' | 'note'>> }
  | { type: 'deleteShift'; id: string }
  | { type: 'assign'; shiftId: string; employeeId: string | null; source?: ShiftSource }
  | { type: 'setTemp'; shiftId: string; name: string }
  | { type: 'reportAbsence'; shiftId: string; leaveType: LeaveType; note?: string; until?: ISODate }
  | { type: 'changeTimes'; shiftId: string; times: { start: HHmm; end: HHmm; breakMinutes: number }; kind: TimeChange; note?: string; gap?: boolean }
  | { type: 'reportNoShow'; shiftId: string; note?: string }
  | { type: 'applyMove'; vacantShiftId: string; moverId: string; fromShiftId: string; backfillId?: string; text: string }
  | { type: 'addNote'; date: ISODate; text: string; employeeId?: string }
  /** Puts someone on a shift as a trainee, shadowing whoever works that shift. */
  | { type: 'addTrainee'; shiftId: string; employeeId: string }
  /** The trainee is ready: the position moves from "in training" to their trained positions. */
  | { type: 'completeTraining'; employeeId: string; positionId: string }
  | { type: 'deleteIncident'; id: string }
  /**
   * Sick leave reported for a range of days (by the employee themselves, or by staff for someone):
   * records the leave and leaves their shifts in those days to cover.
   */
  | { type: 'reportSick'; employeeId?: string; from: ISODate; to: ISODate; note?: string; attachments?: AttachmentRef[] }
  | { type: 'reportCourseBreak'; employeeId?: string; start: ISODate; end: ISODate; note?: string }
  | { type: 'requestAvailability'; employeeId?: string; availability: DayAvailability[] }
  | { type: 'dismissAlert'; key: string; undo?: boolean }
  /** Adds supporting documents (e.g. a medical certificate) to a leave record. */
  | { type: 'attachToLeave'; leaveId: string; attachments: AttachmentRef[] }
  /** Offers a vacant shift to employees through the app (they get a notification). */
  | { type: 'offerShift'; shiftId: string; employeeIds: string[] }
  /** An employee takes a shift offered to them, if it's still free and no rule stops it. */
  | { type: 'acceptOffer'; shiftId: string }
  | { type: 'declineOffer'; shiftId: string }
  | { type: 'importEmployees'; employees: Employee[]; newPositions: Position[]; fileName?: string }
  | { type: 'importPositions'; positions: Position[]; fileName?: string }
  | { type: 'importLeave'; leaves: Leave[]; release: boolean; fileName?: string }
  | { type: 'importData'; data: AppData }
  | { type: 'resetDemo' }
  | { type: 'clearAll' };

export type CommandType = Command['type'];

export { DESTRUCTIVE_COMMANDS } from './permissions';

/** A command that can't be applied because of the data (shown to the user, not a crash). */
export class CommandError extends Error {}

/** External IDs identify records in other systems, so they must be unique. */
/** Mobiles are kept in E.164 so sign-in and SMS find them whatever way they were typed. */
function withPhone(e: Employee): Employee {
  const raw = e.phone?.trim();
  if (!raw) return { ...e, phone: undefined };
  const phone = normalizePhone(raw);
  if (!phone) throw new CommandError(`"${raw}" is not a valid mobile number (${PHONE_HELP})`);
  return { ...e, phone };
}

/** Seven days, each available or not, with an optional window. */
function validAvailability(list: DayAvailability[]): DayAvailability[] {
  if (!Array.isArray(list) || list.length !== 7) throw new CommandError('Give your availability for each day of the week');
  const hm = /^([01]\d|2[0-3]):[0-5]\d$/;
  return list.map((d, i) => {
    if (!d?.available) return { available: false };
    if (!d.from && !d.to) return { available: true };
    if (!d.from || !d.to || !hm.test(d.from) || !hm.test(d.to)) throw new CommandError(`${WEEKDAY_LONG[i]}: give both times as HH:MM, or leave both empty for all day`);
    if (d.from >= d.to) throw new CommandError(`${WEEKDAY_LONG[i]}: the end time is before the start time`);
    return { available: true, from: d.from, to: d.to };
  });
}

/** Course breaks in order, each with its end on or after its start. */
function withStudent(e: Employee): Employee {
  if (!e.student) return e;
  const limit = e.student.maxHoursFortnight;
  if (limit != null && !(limit > 0)) throw new CommandError('The student visa limit must be more than 0 hours');
  for (const b of e.student.breaks) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.start) || !/^\d{4}-\d{2}-\d{2}$/.test(b.end)) throw new CommandError('Each course break needs a start and an end date');
    if (b.end < b.start) throw new CommandError(`A course break ends before it starts (${b.start} → ${b.end})`);
  }
  return { ...e, student: { ...e.student, breaks: [...e.student.breaks].sort((a, b) => a.start.localeCompare(b.start)) } };
}

function assertUniqueExternalIds(list: { externalId?: string; name?: string; id: string }[], what: string) {
  const seen = new Map<string, string>();
  for (const x of list) {
    if (!x.externalId) continue;
    const k = x.externalId.trim().toLowerCase();
    if (seen.has(k)) throw new CommandError(`External ID "${x.externalId}" is used by more than one ${what}${x.name ? ` (${seen.get(k)} and ${x.name})` : ''}`);
    seen.set(k, x.name ?? x.id);
  }
}

const mergeById = <T extends { id: string }>(list: T[], items: T[]) => {
  const byId = new Map(items.map((x) => [x.id, x]));
  return [...list.map((x) => byId.get(x.id) ?? x), ...items.filter((x) => !list.some((y) => y.id === x.id))];
};

export interface CommandContext {
  /** Name of who is running the command, stamped on incidents and published rosters. */
  user?: string;
  now?: string;
  /** Set when the command comes from an employee account: they can only act on their own records. */
  employeeId?: string;
}

export interface CommandResult {
  data: AppData;
  /** Command-specific return value (e.g. the generation report, vacated shift ids). */
  result?: unknown;
}

export function withDefaults(d: Partial<AppData>): AppData {
  const base = emptyData();
  return {
    ...base,
    ...d,
    settings: {
      ...base.settings,
      ...d.settings,
      contractRules: { ...base.settings.contractRules, ...d.settings?.contractRules },
    },
  };
}

const upsert = <T extends { id: string }>(list: T[], item: T) =>
  list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item];

const name = (s: AppData, id?: string | null) => s.employees.find((e) => e.id === id)?.name ?? '?';
const where = (s: AppData, x: Shift) => `${shiftName(s.positions, x)} ${fmtDay(x.date)} ${timeLabel(x)}`;

export function applyCommand(s: AppData, cmd: Command, ctx: CommandContext = {}): CommandResult {
  const now = ctx.now ?? new Date().toISOString();
  const incident = (i: Omit<Incident, 'id' | 'at' | 'recordedBy'>): Incident => ({ ...i, id: uid('inc'), at: now, recordedBy: ctx.user });
  /** Log only once the period is published: before that, edits are just planning. */
  const logIfPublished = (date: ISODate, i: Omit<Incident, 'id' | 'at' | 'recordedBy'>): Incident[] => (isPublished(s, date) ? [incident(i)] : []);
  const shiftById = (id: string) => s.shifts.find((y) => y.id === id);
  // A trainee shift without its trainee means nothing (it was never needed to cover the position),
  // so whenever a trainee is taken off (absence, no-show, unassign…) their shift goes away.
  // An offer ends as soon as the shift is covered, however that happened.
  const done = (patch: Partial<AppData>, result?: unknown): CommandResult => ({
    data: {
      ...s,
      ...patch,
      ...(patch.shifts
        ? {
            shifts: patch.shifts
              .filter((x) => !(x.training && !x.employeeId))
              .map((x) => (x.offer && (x.employeeId || x.tempWorker) ? (({ offer: _, ...rest }) => rest)(x) : x)),
          }
        : {}),
    },
    result,
  });

  switch (cmd.type) {
    case 'setSettings':
      return done({ settings: { ...s.settings, ...cmd.patch } });
    case 'upsertEmployee': {
      const employees = upsert(s.employees, normalizeSkillSlots(withStudent(withPhone(settleAvailability(cmd.employee, now.slice(0, 10)))), s.positions));
      assertUniqueExternalIds(employees, 'employee');
      return done({ employees });
    }
    case 'deleteEmployee':
      return done({
        employees: s.employees.filter((e) => e.id !== cmd.id),
        recurring: s.recurring.filter((r) => r.employeeId !== cmd.id),
        leaves: s.leaves.filter((l) => l.employeeId !== cmd.id),
        shifts: s.shifts.map((x) => (x.employeeId === cmd.id ? { ...x, employeeId: null } : x)),
      });
    case 'upsertPosition': {
      const positions = upsert(s.positions, cmd.position);
      assertUniqueExternalIds(positions, 'position');
      // Slots removed from the position disappear from the people limited to them.
      return done({ positions, employees: withNormalizedSkills(s.employees, positions) });
    }
    case 'deletePosition':
      return done({
        positions: s.positions.filter((p) => p.id !== cmd.id),
        recurring: s.recurring.filter((r) => r.positionId !== cmd.id),
        shifts: s.shifts.filter((x) => x.positionId !== cmd.id),
        employees: withNormalizedSkills(
          s.employees.map((e) => (e.skills.includes(cmd.id) ? { ...e, skills: e.skills.filter((k) => k !== cmd.id) } : e)),
          s.positions.filter((p) => p.id !== cmd.id),
        ),
      });
    case 'upsertRecurring':
      return done({ recurring: upsert(s.recurring, cmd.recurring) });
    case 'deleteRecurring':
      return done({ recurring: s.recurring.filter((r) => r.id !== cmd.id) });
    case 'upsertLeave':
      return done({ leaves: upsert(s.leaves, cmd.leave) });
    case 'deleteLeave':
      return done({ leaves: s.leaves.filter((l) => l.id !== cmd.id) });
    case 'releaseLeaveShifts': {
      const l = s.leaves.find((x) => x.id === cmd.leaveId);
      if (!l) return done({});
      const released: string[] = [];
      const shifts = s.shifts.map((x) => {
        if (x.employeeId !== l.employeeId || !leaveBlocksShift(l, x)) return x;
        if (!x.training) released.push(x.id);
        return { ...x, employeeId: null, locked: false, vacatedBy: { employeeId: l.employeeId, reason: l.type, at: now } };
      });
      const log = released.length
        ? [incident({ date: l.start, type: 'absence', employeeId: l.employeeId, summary: `${name(s, l.employeeId)} — ${LEAVE_INFO[l.type].label}: ${released.length} shift${released.length === 1 ? '' : 's'} released to cover`, note: l.note })]
        : [];
      return done({ shifts, incidents: [...s.incidents, ...log] }, released);
    }
    case 'setHolidays':
      return done({ holidays: cmd.holidays });

    case 'generate': {
      const { shifts, report } = generateRoster(s, cmd.periodStart);
      const log = logIfPublished(cmd.periodStart, { date: cmd.periodStart, type: 'roster', summary: 'Roster regenerated after publishing' });
      return done({ shifts, incidents: [...s.incidents, ...log] }, report satisfies GenerationReport);
    }
    case 'clearPeriod':
      return done({ shifts: s.shifts.filter((x) => x.date < cmd.periodStart || x.date > cmd.periodEnd) });
    case 'publish': {
      const end = periodEnd(s, cmd.periodStart);
      const version = (versionsOf(s, cmd.periodStart).at(-1)?.version ?? 0) + 1;
      const snapshot = s.shifts.filter((x) => x.date >= cmd.periodStart && x.date <= end).map((x) => structuredClone(x));
      return done({
        versions: [...s.versions, { id: uid('ver'), periodStart: cmd.periodStart, version, publishedAt: now, publishedBy: ctx.user, note: cmd.note, shifts: snapshot }],
        incidents: [...s.incidents, incident({ date: cmd.periodStart, type: 'roster', summary: `Roster published (version ${version})`, note: cmd.note })],
      });
    }
    case 'addShift': {
      const shift: Shift = { ...cmd.shift, id: uid('sh') };
      const log = logIfPublished(shift.date, { date: shift.date, type: 'shift_added', shiftId: shift.id, summary: `Extra shift added: ${where(s, shift)}` });
      return done({ shifts: [...s.shifts, shift], incidents: [...s.incidents, ...log] }, shift.id);
    }
    case 'updateShift':
      return done({ shifts: s.shifts.map((x) => (x.id === cmd.id ? { ...x, ...cmd.patch } : x)) });
    case 'deleteShift': {
      const x = shiftById(cmd.id);
      if (!x) return done({});
      const log = logIfPublished(x.date, { date: x.date, type: 'shift_removed', shiftId: x.id, employeeId: x.employeeId ?? undefined, summary: `Shift removed: ${where(s, x)}` });
      return done({ shifts: s.shifts.filter((y) => y.id !== cmd.id), incidents: [...s.incidents, ...log] });
    }
    case 'assign': {
      const { shiftId, employeeId, source = 'manual' } = cmd;
      const x = shiftById(shiftId);
      if (!x || x.employeeId === employeeId) return done({});
      const prev = x.employeeId;
      const absent = x.vacatedBy?.employeeId;
      const log = logIfPublished(
        x.date,
        !employeeId
          ? { date: x.date, type: 'unassign', shiftId, employeeId: prev ?? undefined, summary: `${name(s, prev)} removed from ${where(s, x)}` }
          : prev
            ? { date: x.date, type: 'reassign', shiftId, employeeId, otherEmployeeId: prev, summary: `${where(s, x)}: ${name(s, prev)} → ${name(s, employeeId)}` }
            : {
                date: x.date,
                type: 'cover',
                shiftId,
                employeeId,
                otherEmployeeId: absent,
                summary: `${name(s, employeeId)} covers ${where(s, x)}${absent ? ` (instead of ${name(s, absent)})` : ''}`,
              },
      );
      return done({
        shifts: s.shifts.map((y) => (y.id === shiftId ? { ...y, employeeId, tempWorker: undefined, source, locked: employeeId != null } : y)),
        incidents: [...s.incidents, ...log],
      });
    }
    case 'setTemp': {
      const x = shiftById(cmd.shiftId);
      if (!x) return done({});
      const log = cmd.name
        ? logIfPublished(x.date, { date: x.date, type: 'temp', shiftId: x.id, otherEmployeeId: x.vacatedBy?.employeeId, summary: `Temp ${cmd.name} covers ${where(s, x)}` })
        : [];
      return done({
        shifts: s.shifts.map((y) => (y.id === cmd.shiftId ? { ...y, employeeId: null, tempWorker: cmd.name || undefined, locked: !!cmd.name, source: 'manual' } : y)),
        incidents: [...s.incidents, ...log],
      });
    }
    case 'reportAbsence': {
      const shift = shiftById(cmd.shiftId);
      if (!shift?.employeeId) return done({}, []);
      const empId = shift.employeeId;
      const end = cmd.until && cmd.until > shift.date ? cmd.until : shift.date;
      const leave: Leave = { id: uid('lv'), employeeId: empId, type: cmd.leaveType, start: shift.date, end, note: cmd.note, createdAt: now };
      const vacated: string[] = [];
      const shifts = s.shifts.map((x) => {
        if (x.employeeId !== empId || !leaveBlocksShift(leave, x)) return x;
        if (!x.training) vacated.push(x.id);
        return { ...x, employeeId: null, locked: false, vacatedBy: { employeeId: empId, reason: cmd.leaveType, at: now } };
      });
      const days = diffDays(end, shift.date) + 1;
      const range = days > 1 ? `${fmtDay(shift.date)} → ${fmtDay(end)} (${days} days)` : fmtDay(shift.date);
      const log = incident({
        date: shift.date,
        type: 'absence',
        employeeId: empId,
        shiftId: shift.id,
        summary: `${name(s, empId)} — ${LEAVE_INFO[cmd.leaveType].label}: ${range}. ${vacated.length} shift${vacated.length === 1 ? '' : 's'} left to cover`,
        note: cmd.note,
      });
      return done({ leaves: [...s.leaves, leave], shifts, incidents: [...s.incidents, log] }, vacated);
    }
    case 'changeTimes': {
      const { times, kind, gap } = cmd;
      const x = shiftById(cmd.shiftId);
      if (!x) return done({});
      const extra: Shift[] = [];
      if (gap && kind === 'late_start' && times.start !== x.start)
        extra.push({ id: uid('sh'), date: x.date, positionId: x.positionId, start: x.start, end: times.start, breakMinutes: 0, employeeId: null, source: 'manual', locked: true, note: 'Gap from late start' });
      if (gap && kind === 'early_finish' && times.end !== x.end)
        extra.push({ id: uid('sh'), date: x.date, positionId: x.positionId, start: times.end, end: x.end, breakMinutes: 0, employeeId: null, source: 'manual', locked: true, note: 'Gap from early finish' });
      const who = x.employeeId ? name(s, x.employeeId) : (x.tempWorker ?? 'Vacant shift');
      const label = kind === 'late_start' ? `starts late at ${times.start}` : kind === 'early_finish' ? `leaves early at ${times.end}` : `times changed to ${times.start}–${times.end}`;
      const entry = { date: x.date, type: kind, shiftId: x.id, employeeId: x.employeeId ?? undefined, summary: `${who} ${label} (${where(s, x)})${extra.length ? ' — gap left uncovered' : ''}`, note: cmd.note };
      // Late starts and early finishes are always incidents; a plain time edit only once published.
      const log = kind === 'time_change' ? logIfPublished(x.date, entry) : [incident(entry)];
      return done({
        shifts: [...s.shifts.map((y) => (y.id === x.id ? { ...y, ...times, locked: true } : y)), ...extra],
        incidents: [...s.incidents, ...log],
      });
    }
    case 'reportNoShow': {
      const x = shiftById(cmd.shiftId);
      if (!x?.employeeId) return done({});
      const empId = x.employeeId;
      return done({
        shifts: s.shifts.map((y) => (y.id === x.id ? { ...y, employeeId: null, locked: false, vacatedBy: { employeeId: empId, reason: 'other', at: now } } : y)),
        incidents: [...s.incidents, incident({ date: x.date, type: 'no_show', shiftId: x.id, employeeId: empId, summary: `${name(s, empId)} did not show up — ${where(s, x)}`, note: cmd.note })],
      });
    }
    case 'applyMove': {
      const x = shiftById(cmd.vacantShiftId);
      if (!x) return done({});
      const log = logIfPublished(x.date, { date: x.date, type: 'reassign', shiftId: x.id, employeeId: cmd.moverId, otherEmployeeId: x.vacatedBy?.employeeId, summary: cmd.text });
      return done({
        shifts: s.shifts.map((y) => {
          if (y.id === cmd.vacantShiftId) return { ...y, employeeId: cmd.moverId, source: 'replacement', locked: true, tempWorker: undefined };
          if (y.id === cmd.fromShiftId)
            return cmd.backfillId
              ? { ...y, employeeId: cmd.backfillId, source: 'replacement', locked: true }
              : { ...y, employeeId: null, locked: false, vacatedBy: { employeeId: cmd.moverId, reason: 'other', at: now } };
          return y;
        }),
        incidents: [...s.incidents, ...log],
      });
    }
    case 'addNote':
      return done({ incidents: [...s.incidents, incident({ date: cmd.date, type: 'note', employeeId: cmd.employeeId, summary: cmd.text })] });
    case 'addTrainee': {
      const x = shiftById(cmd.shiftId);
      const emp = s.employees.find((e) => e.id === cmd.employeeId);
      if (!x || !emp) return done({});
      if (x.training) throw new CommandError('Trainees can only shadow a regular shift');
      if (x.employeeId === emp.id) throw new CommandError(`${emp.name} already works this shift`);
      const trainee: Shift = {
        id: uid('sh'),
        date: x.date,
        positionId: x.positionId,
        templateId: x.templateId,
        start: x.start,
        end: x.end,
        breakMinutes: x.breakMinutes,
        employeeId: emp.id,
        source: 'manual',
        locked: true,
        training: { trainerShiftId: x.id },
      };
      const learning = !emp.skills.includes(x.positionId) && !emp.trainingFor?.includes(x.positionId);
      const employees = learning ? s.employees.map((e) => (e.id === emp.id ? { ...e, trainingFor: [...(e.trainingFor ?? []), x.positionId] } : e)) : s.employees;
      const trainer = x.employeeId ? name(s, x.employeeId) : x.tempWorker;
      const log = logIfPublished(x.date, {
        date: x.date,
        type: 'training',
        shiftId: trainee.id,
        employeeId: emp.id,
        otherEmployeeId: x.employeeId ?? undefined,
        summary: `${emp.name} trains on ${where(s, x)}${trainer ? ` with ${trainer}` : ''}`,
      });
      return done({ shifts: [...s.shifts, trainee], employees, incidents: [...s.incidents, ...log] }, trainee.id);
    }
    case 'completeTraining': {
      const emp = s.employees.find((e) => e.id === cmd.employeeId);
      if (!emp) return done({});
      const trained = s.shifts.filter((x) => x.training && x.employeeId === emp.id && x.positionId === cmd.positionId && x.date <= now.slice(0, 10));
      const hours = trained.reduce((a, x) => a + shiftHours(x), 0);
      // Someone already limited to some slots of the position gains the slots they trained on;
      // otherwise they become trained for the whole position.
      const only = emp.skills.includes(cmd.positionId) ? emp.skillSlots?.[cmd.positionId] : undefined;
      const skillSlots = only
        ? { ...emp.skillSlots, [cmd.positionId]: [...new Set([...only, ...trained.flatMap((x) => (x.templateId ? [x.templateId] : []))])] }
        : (({ [cmd.positionId]: _, ...rest }) => rest)(emp.skillSlots ?? {});
      const updated = normalizeSkillSlots(
        {
          ...emp,
          skills: emp.skills.includes(cmd.positionId) ? emp.skills : [...emp.skills, cmd.positionId],
          trainingFor: (emp.trainingFor ?? []).filter((p) => p !== cmd.positionId),
          skillSlots,
        },
        s.positions,
      );
      const employees = s.employees.map((e) => (e.id === emp.id ? updated : e));
      const pos = s.positions.find((p) => p.id === cmd.positionId)?.name ?? '?';
      const log = incident({ date: now.slice(0, 10), type: 'training', employeeId: emp.id, summary: `${emp.name} is now trained for ${pos} (${Math.round(hours * 10) / 10}h of training shifts)` });
      return done({ employees, incidents: [...s.incidents, log] });
    }
    case 'deleteIncident':
      return done({ incidents: s.incidents.filter((i) => i.id !== cmd.id) });

    case 'reportSick': {
      const empId = ctx.employeeId ?? cmd.employeeId;
      const emp = s.employees.find((e) => e.id === empId);
      if (!emp) throw new CommandError(ctx.employeeId !== undefined || !cmd.employeeId ? 'Your account is not linked to an employee' : 'Unknown employee');
      const today = now.slice(0, 10);
      if (!cmd.from || !cmd.to || cmd.to < cmd.from) throw new CommandError('Choose the first and last day of the absence');
      if (diffDays(cmd.to, cmd.from) > 30) throw new CommandError('Report at most 31 days at a time');
      if (ctx.employeeId && cmd.from < addDays(today, -14)) throw new CommandError('Absences older than two weeks have to be recorded by a supervisor');
      const days = diffDays(cmd.to, cmd.from) + 1;
      const minDays = s.settings.sickCertificateDays;
      const leave: Leave = {
        id: uid('lv'),
        employeeId: emp.id,
        type: 'personal',
        start: cmd.from,
        end: cmd.to,
        note: cmd.note?.trim() || undefined,
        createdAt: now,
        ...(cmd.attachments?.length ? { attachments: cmd.attachments } : {}),
        ...(minDays > 0 && days >= minDays ? { certificateRequired: true } : {}),
        ...(ctx.employeeId ? { reportedBy: ctx.user ?? emp.name } : {}),
      };
      const vacated: string[] = [];
      const shifts = s.shifts.map((x) => {
        if (x.employeeId !== emp.id || !leaveBlocksShift(leave, x)) return x;
        if (!x.training) vacated.push(x.id);
        return { ...x, employeeId: null, locked: false, vacatedBy: { employeeId: emp.id, reason: 'personal' as LeaveType, at: now } };
      });
      const range = days > 1 ? `${fmtDay(cmd.from)} → ${fmtDay(cmd.to)} (${days} days)` : fmtDay(cmd.from);
      const docs = cmd.attachments?.length ? ` · ${cmd.attachments.length} document${cmd.attachments.length === 1 ? '' : 's'} attached` : leave.certificateRequired ? ' · medical certificate pending' : '';
      const log = incident({
        date: cmd.from,
        type: 'absence',
        employeeId: emp.id,
        shiftId: vacated[0],
        summary: `${emp.name} — sick${ctx.employeeId ? ' (reported by the employee)' : ''}: ${range}. ${vacated.length} shift${vacated.length === 1 ? '' : 's'} left to cover${docs}`,
        note: leave.note,
      });
      return done({ leaves: [...s.leaves, leave], shifts, incidents: [...s.incidents, log] }, { leaveId: leave.id, vacated });
    }
    case 'offerShift': {
      const x = shiftById(cmd.shiftId);
      if (!x || x.training) throw new CommandError('Shift not found');
      if (x.employeeId || x.tempWorker) throw new CommandError('This shift is already covered');
      const people = [...new Set(cmd.employeeIds)].map((id) => s.employees.find((e) => e.id === id && e.active)).filter((e) => !!e);
      if (!people.length) throw new CommandError('Choose who to offer the shift to');
      const offer = { at: now, ...(ctx.user ? { by: ctx.user } : {}), to: people.map((e) => e.id) };
      const log = incident({
        date: x.date,
        type: 'note',
        shiftId: x.id,
        summary: `${where(s, x)} offered to ${people.length === 1 ? people[0].name : `${people.length} people (${people.map((e) => e.name).join(', ')})`}`,
      });
      return done({ shifts: s.shifts.map((y) => (y.id === x.id ? { ...y, offer } : y)), incidents: [...s.incidents, log] });
    }
    case 'reportCourseBreak': {
      // Students register their own course breaks; no approval: the visa limit lifts on those days.
      const empId = ctx.employeeId ?? cmd.employeeId;
      const emp = s.employees.find((e) => e.id === empId);
      if (!emp) throw new CommandError(ctx.employeeId !== undefined || !cmd.employeeId ? 'Your account is not linked to an employee' : 'Unknown employee');
      if (!emp.student) throw new CommandError('Course breaks are only for staff on a student visa');
      const today = now.slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(cmd.start ?? '') || !/^\d{4}-\d{2}-\d{2}$/.test(cmd.end ?? '') || cmd.end < cmd.start)
        throw new CommandError('Choose the first and last day of the break');
      if (cmd.end < today) throw new CommandError('That break is already over');
      if (diffDays(cmd.end, cmd.start) > 185) throw new CommandError('A course break can be at most 6 months');
      const brk: CourseBreak = { start: cmd.start, end: cmd.end, note: cmd.note?.trim().slice(0, 100) || undefined, ...(ctx.employeeId ? { reportedBy: ctx.user ?? emp.name, reportedAt: now } : {}) };
      const updated = withStudent({ ...emp, student: { ...emp.student, breaks: [...emp.student.breaks, brk] } });
      return done({ employees: upsert(s.employees, updated) }, brk);
    }
    case 'dismissAlert': {
      // Kept for 120 days: by then the period is long past.
      const cutoff = new Date(Date.parse(now) - 120 * 86_400_000).toISOString();
      const kept = (s.settings.dismissedAlerts ?? []).filter((d) => d.key !== cmd.key && d.at > cutoff);
      const dismissedAlerts = cmd.undo ? kept : [...kept, { key: String(cmd.key).slice(0, 500), by: ctx.user, at: now }];
      return done({ settings: { ...s.settings, dismissedAlerts } });
    }
    case 'requestAvailability': {
      // Employees set their own availability; it starts with the first period that has no roster yet.
      const empId = ctx.employeeId ?? cmd.employeeId;
      const emp = s.employees.find((e) => e.id === empId);
      if (!emp) throw new CommandError(ctx.employeeId !== undefined || !cmd.employeeId ? 'Your account is not linked to an employee' : 'Unknown employee');
      const availability = validAvailability(cmd.availability);
      const today = now.slice(0, 10);
      const from = availabilityStart(s, today);
      const updated: Employee =
        from <= today
          ? { ...emp, availability, availabilityChange: undefined }
          : { ...emp, availabilityChange: { from, availability, requestedAt: now, requestedBy: ctx.user ?? emp.name } };
      const log = incident({
        date: today,
        type: 'note',
        employeeId: emp.id,
        summary: `${emp.name} changed their availability${from <= today ? '' : ` from ${fmtDay(from)}`}: ${describeAvailability(availability)}`,
      });
      return done({ employees: upsert(s.employees, updated), incidents: [...s.incidents, log] }, { from });
    }
    case 'acceptOffer': {
      const x = shiftById(cmd.shiftId);
      const me = s.employees.find((e) => e.id === ctx.employeeId);
      if (!x || !me || !x.offer?.to.includes(me.id)) throw new CommandError('This shift is no longer offered to you');
      if (x.employeeId || x.tempWorker) throw new CommandError('Someone else already took this shift');
      const ev = new RosterIndex(s).evaluate(me, { ...x, employeeId: null }, 'max');
      const blocked = [...ev.hard, ...ev.soft];
      if (blocked.length) throw new CommandError(`You can't take this shift: ${blocked[0]}`);
      const absent = x.vacatedBy?.employeeId;
      const log = incident({
        date: x.date,
        type: 'cover',
        shiftId: x.id,
        employeeId: me.id,
        otherEmployeeId: absent,
        summary: `${me.name} accepted the offered shift ${where(s, x)}${absent ? ` (instead of ${name(s, absent)})` : ''}`,
      });
      return done(
        {
          shifts: s.shifts.map((y) => (y.id === x.id ? { ...y, employeeId: me.id, source: 'replacement' as const, locked: true, tempWorker: undefined } : y)),
          incidents: [...s.incidents, log],
        },
        { shiftId: x.id },
      );
    }
    case 'declineOffer': {
      const x = shiftById(cmd.shiftId);
      const me = ctx.employeeId;
      if (!x?.offer || !me || !x.offer.to.includes(me)) throw new CommandError('This shift is no longer offered to you');
      const declined = [...new Set([...(x.offer.declined ?? []), me])];
      return done({ shifts: s.shifts.map((y) => (y.id === x.id ? { ...y, offer: { ...x.offer!, declined } } : y)) });
    }
    case 'attachToLeave': {
      const l = s.leaves.find((x) => x.id === cmd.leaveId);
      if (!l || (ctx.employeeId !== undefined && l.employeeId !== ctx.employeeId)) throw new CommandError('Leave record not found');
      if (!cmd.attachments.length) return done({});
      const leave = { ...l, attachments: [...(l.attachments ?? []), ...cmd.attachments] };
      const log = incident({
        date: l.start,
        type: 'note',
        employeeId: l.employeeId,
        summary: `${name(s, l.employeeId)} — ${cmd.attachments.length === 1 ? `document added (${cmd.attachments[0].name})` : `${cmd.attachments.length} documents added`} to ${LEAVE_INFO[l.type].label} from ${fmtDay(l.start)}`,
      });
      return done({ leaves: s.leaves.map((x) => (x.id === l.id ? leave : x)), incidents: [...s.incidents, log] });
    }

    case 'importEmployees': {
      const positions = mergeById(s.positions, cmd.newPositions);
      const ids = new Set(positions.map((p) => p.id));
      const employees = mergeById(
        s.employees,
        withNormalizedSkills(
          cmd.employees.map((e) => ({ ...e, skills: e.skills.filter((k) => ids.has(k)), ...(e.trainingFor ? { trainingFor: e.trainingFor.filter((k) => ids.has(k)) } : {}) })),
          positions,
        ),
      );
      assertUniqueExternalIds(employees, 'employee');
      const added = cmd.employees.filter((e) => !s.employees.some((x) => x.id === e.id)).length;
      const log = incident({
        date: now.slice(0, 10),
        type: 'import',
        summary: `Imported employees: ${added} new, ${cmd.employees.length - added} updated${cmd.newPositions.length ? `, ${cmd.newPositions.length} new positions` : ''}${cmd.fileName ? ` — ${cmd.fileName}` : ''}`,
      });
      return done({ employees, positions, incidents: [...s.incidents, log] }, { added, updated: cmd.employees.length - added });
    }
    case 'importPositions': {
      const positions = mergeById(s.positions, cmd.positions);
      assertUniqueExternalIds(positions, 'position');
      const added = cmd.positions.filter((p) => !s.positions.some((x) => x.id === p.id)).length;
      const log = incident({
        date: now.slice(0, 10),
        type: 'import',
        summary: `Imported positions: ${added} new, ${cmd.positions.length - added} updated${cmd.fileName ? ` — ${cmd.fileName}` : ''}`,
      });
      return done({ positions, incidents: [...s.incidents, log] }, { added, updated: cmd.positions.length - added });
    }
    case 'importLeave': {
      const known = new Set(s.employees.map((e) => e.id));
      const unknown = cmd.leaves.find((l) => !known.has(l.employeeId));
      if (unknown) throw new CommandError(`Leave for an unknown employee (${unknown.employeeId})`);
      const leaves = mergeById(s.leaves, cmd.leaves);
      assertUniqueExternalIds(leaves, 'leave request');
      let shifts = s.shifts;
      let released = 0;
      if (cmd.release) {
        shifts = s.shifts.map((x) => {
          const l = cmd.leaves.find((lv) => lv.employeeId === x.employeeId && leaveBlocksShift(lv, x));
          if (!l) return x;
          if (!x.training) released++;
          return { ...x, employeeId: null, locked: false, vacatedBy: { employeeId: l.employeeId, reason: l.type, at: now } };
        });
      }
      const added = cmd.leaves.filter((l) => !s.leaves.some((x) => x.id === l.id)).length;
      const log = incident({
        date: now.slice(0, 10),
        type: 'import',
        summary: `Imported leave: ${added} new, ${cmd.leaves.length - added} updated${released ? `, ${released} rostered shifts released` : ''}${cmd.fileName ? ` — ${cmd.fileName}` : ''}`,
      });
      return done({ leaves, shifts, incidents: [...s.incidents, log] }, { added, updated: cmd.leaves.length - added, released });
    }

    case 'importData':
      return { data: withDefaults(cmd.data) };
    case 'resetDemo':
      return { data: demoData() };
    case 'clearAll':
      return { data: emptyData() };
  }
}
