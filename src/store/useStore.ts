import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { diffDays, fmtDay } from '../domain/dates';
import { generateRoster, type GenerationReport } from '../domain/generator';
import { isPublished, periodEnd, versionsOf } from '../domain/history';
import { LEAVE_INFO, leaveBlocksShift, timeLabel } from '../domain/rules';
import type { MoveOption } from '../domain/replacement';
import { demoData, emptyData } from '../domain/seed';
import type {
  AppData,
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
} from '../domain/types';
import { uid } from '../domain/uid';

export type TimeChange = 'late_start' | 'early_finish' | 'time_change';

interface Actions {
  setSettings(patch: Partial<Settings>): void;
  upsertEmployee(e: Employee): void;
  deleteEmployee(id: string): void;
  upsertPosition(p: Position): void;
  deletePosition(id: string): void;
  upsertRecurring(r: RecurringAssignment): void;
  deleteRecurring(id: string): void;
  upsertLeave(l: Leave): void;
  deleteLeave(id: string): void;
  setHolidays(h: AppData['holidays']): void;

  generate(periodStart: ISODate): GenerationReport;
  clearPeriod(periodStart: ISODate, periodEnd: ISODate): void;
  /** Saves the current roster of the period as the plan (a new version). */
  publish(periodStart: ISODate, note?: string): void;
  addShift(s: Omit<Shift, 'id'>): string;
  /** Plain edit without logging (lock, note). */
  updateShift(id: string, patch: Partial<Shift>): void;
  deleteShift(id: string): void;
  assign(shiftId: string, employeeId: string | null, source?: ShiftSource): void;
  setTemp(shiftId: string, name: string): void;
  /**
   * Records leave from the shift's date to `until` (inclusive) and vacates every shift of that
   * person in the range. Returns the vacated shift ids so they can be covered one by one.
   */
  reportAbsence(shiftId: string, type: LeaveType, note?: string, until?: ISODate): string[];
  /** Late start / early finish / other time change. `gap` adds an uncovered shift for the missing time. */
  changeTimes(shiftId: string, times: { start: HHmm; end: HHmm; breakMinutes: number }, kind: TimeChange, note?: string, gap?: boolean): void;
  reportNoShow(shiftId: string, note?: string): void;
  applyMove(vacantShiftId: string, move: MoveOption): void;
  addNote(date: ISODate, text: string, employeeId?: string): void;
  deleteIncident(id: string): void;

  resetDemo(): void;
  clearAll(): void;
  importData(d: AppData): void;
}

export type Store = AppData & Actions;

function withDefaults(d: Partial<AppData>): AppData {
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

const dataOf = (s: Store): AppData => ({
  settings: s.settings,
  employees: s.employees,
  positions: s.positions,
  recurring: s.recurring,
  leaves: s.leaves,
  shifts: s.shifts,
  holidays: s.holidays,
  incidents: s.incidents,
  versions: s.versions,
});

const name = (s: AppData, id?: string | null) => s.employees.find((e) => e.id === id)?.name ?? '?';
const where = (s: AppData, x: Shift) => `${s.positions.find((p) => p.id === x.positionId)?.name ?? '?'} ${fmtDay(x.date)} ${timeLabel(x)}`;

function incident(s: AppData, i: Omit<Incident, 'id' | 'at' | 'recordedBy'>): Incident {
  return { ...i, id: uid('inc'), at: new Date().toISOString(), recordedBy: s.settings.currentUser || undefined };
}

export const useStore = create<Store>()(
  persist(
    (set, get) => {
      /** Log only once the period is published: before that, edits are just planning. */
      const logIfPublished = (date: ISODate, i: Omit<Incident, 'id' | 'at' | 'recordedBy'>): Incident[] =>
        isPublished(get(), date) ? [incident(get(), i)] : [];

      return {
        ...demoData(),

        setSettings: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),
        upsertEmployee: (e) => set((s) => ({ employees: upsert(s.employees, e) })),
        deleteEmployee: (id) =>
          set((s) => ({
            employees: s.employees.filter((e) => e.id !== id),
            recurring: s.recurring.filter((r) => r.employeeId !== id),
            leaves: s.leaves.filter((l) => l.employeeId !== id),
            shifts: s.shifts.map((x) => (x.employeeId === id ? { ...x, employeeId: null } : x)),
          })),
        upsertPosition: (p) => set((s) => ({ positions: upsert(s.positions, p) })),
        deletePosition: (id) =>
          set((s) => ({
            positions: s.positions.filter((p) => p.id !== id),
            recurring: s.recurring.filter((r) => r.positionId !== id),
            shifts: s.shifts.filter((x) => x.positionId !== id),
            employees: s.employees.map((e) => ({ ...e, skills: e.skills.filter((k) => k !== id) })),
          })),
        upsertRecurring: (r) => set((s) => ({ recurring: upsert(s.recurring, r) })),
        deleteRecurring: (id) => set((s) => ({ recurring: s.recurring.filter((r) => r.id !== id) })),
        upsertLeave: (l) => set((s) => ({ leaves: upsert(s.leaves, l) })),
        deleteLeave: (id) => set((s) => ({ leaves: s.leaves.filter((l) => l.id !== id) })),
        setHolidays: (holidays) => set({ holidays }),

        generate: (periodStart) => {
          const s = get();
          const { shifts, report } = generateRoster(dataOf(s), periodStart);
          const log = logIfPublished(periodStart, { date: periodStart, type: 'roster', summary: 'Roster regenerated after publishing' });
          set({ shifts, incidents: [...s.incidents, ...log] });
          return report;
        },
        clearPeriod: (start, end) => set((s) => ({ shifts: s.shifts.filter((x) => x.date < start || x.date > end) })),
        publish: (periodStart, note) => {
          const s = get();
          const end = periodEnd(s, periodStart);
          const version = (versionsOf(s, periodStart).at(-1)?.version ?? 0) + 1;
          const snapshot = s.shifts.filter((x) => x.date >= periodStart && x.date <= end).map((x) => structuredClone(x));
          set({
            versions: [
              ...s.versions,
              { id: uid('ver'), periodStart, version, publishedAt: new Date().toISOString(), publishedBy: s.settings.currentUser || undefined, note, shifts: snapshot },
            ],
            incidents: [...s.incidents, incident(s, { date: periodStart, type: 'roster', summary: `Roster published (version ${version})`, note })],
          });
        },
        addShift: (shift) => {
          const id = uid('sh');
          const s = get();
          const log = logIfPublished(shift.date, { date: shift.date, type: 'shift_added', shiftId: id, summary: `Extra shift added: ${where(s, { ...shift, id })}` });
          set({ shifts: [...s.shifts, { ...shift, id }], incidents: [...s.incidents, ...log] });
          return id;
        },
        updateShift: (id, patch) => set((s) => ({ shifts: s.shifts.map((x) => (x.id === id ? { ...x, ...patch } : x)) })),
        deleteShift: (id) => {
          const s = get();
          const x = s.shifts.find((y) => y.id === id);
          if (!x) return;
          const log = logIfPublished(x.date, { date: x.date, type: 'shift_removed', shiftId: id, employeeId: x.employeeId ?? undefined, summary: `Shift removed: ${where(s, x)}` });
          set({ shifts: s.shifts.filter((y) => y.id !== id), incidents: [...s.incidents, ...log] });
        },
        assign: (shiftId, employeeId, source = 'manual') => {
          const s = get();
          const x = s.shifts.find((y) => y.id === shiftId);
          if (!x || x.employeeId === employeeId) return;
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
          set({
            shifts: s.shifts.map((y) => (y.id === shiftId ? { ...y, employeeId, tempWorker: undefined, source, locked: employeeId != null } : y)),
            incidents: [...s.incidents, ...log],
          });
        },
        setTemp: (shiftId, tempName) => {
          const s = get();
          const x = s.shifts.find((y) => y.id === shiftId);
          if (!x) return;
          const log = tempName ? logIfPublished(x.date, { date: x.date, type: 'temp', shiftId, otherEmployeeId: x.vacatedBy?.employeeId, summary: `Temp ${tempName} covers ${where(s, x)}` }) : [];
          set({
            shifts: s.shifts.map((y) => (y.id === shiftId ? { ...y, employeeId: null, tempWorker: tempName || undefined, locked: !!tempName, source: 'manual' } : y)),
            incidents: [...s.incidents, ...log],
          });
        },
        reportAbsence: (shiftId, type, note, until) => {
          const s = get();
          const shift = s.shifts.find((x) => x.id === shiftId);
          if (!shift?.employeeId) return [];
          const empId = shift.employeeId;
          const end = until && until > shift.date ? until : shift.date;
          const at = new Date().toISOString();
          const leave: Leave = { id: uid('lv'), employeeId: empId, type, start: shift.date, end, note, createdAt: at };
          const vacated: string[] = [];
          const shifts = s.shifts.map((x) => {
            if (x.employeeId !== empId || !leaveBlocksShift(leave, x)) return x;
            vacated.push(x.id);
            return { ...x, employeeId: null, locked: false, vacatedBy: { employeeId: empId, reason: type, at } };
          });
          const days = diffDays(end, shift.date) + 1;
          const range = days > 1 ? `${fmtDay(shift.date)} → ${fmtDay(end)} (${days} days)` : fmtDay(shift.date);
          const log = incident(s, {
            date: shift.date,
            type: 'absence',
            employeeId: empId,
            shiftId,
            summary: `${name(s, empId)} — ${LEAVE_INFO[type].label}: ${range}. ${vacated.length} shift${vacated.length === 1 ? '' : 's'} left to cover`,
            note,
          });
          set({ leaves: [...s.leaves, leave], shifts, incidents: [...s.incidents, log] });
          return vacated;
        },
        changeTimes: (shiftId, times, kind, note, gap) => {
          const s = get();
          const x = s.shifts.find((y) => y.id === shiftId);
          if (!x) return;
          const extra: Shift[] = [];
          if (gap && kind === 'late_start' && times.start !== x.start)
            extra.push({ id: uid('sh'), date: x.date, positionId: x.positionId, start: x.start, end: times.start, breakMinutes: 0, employeeId: null, source: 'manual', locked: true, note: 'Gap from late start' });
          if (gap && kind === 'early_finish' && times.end !== x.end)
            extra.push({ id: uid('sh'), date: x.date, positionId: x.positionId, start: times.end, end: x.end, breakMinutes: 0, employeeId: null, source: 'manual', locked: true, note: 'Gap from early finish' });
          const who = x.employeeId ? name(s, x.employeeId) : x.tempWorker ?? 'Vacant shift';
          const label = kind === 'late_start' ? `starts late at ${times.start}` : kind === 'early_finish' ? `leaves early at ${times.end}` : `times changed to ${times.start}–${times.end}`;
          const entry = { date: x.date, type: kind, shiftId, employeeId: x.employeeId ?? undefined, summary: `${who} ${label} (${where(s, x)})${extra.length ? ' — gap left uncovered' : ''}`, note };
          // Late starts and early finishes are always incidents; a plain time edit only once published.
          const log = kind === 'time_change' ? logIfPublished(x.date, entry) : [incident(s, entry)];
          set({
            shifts: [...s.shifts.map((y) => (y.id === shiftId ? { ...y, ...times, locked: true } : y)), ...extra],
            incidents: [...s.incidents, ...log],
          });
        },
        reportNoShow: (shiftId, note) => {
          const s = get();
          const x = s.shifts.find((y) => y.id === shiftId);
          if (!x?.employeeId) return;
          const at = new Date().toISOString();
          set({
            shifts: s.shifts.map((y) => (y.id === shiftId ? { ...y, employeeId: null, locked: false, vacatedBy: { employeeId: x.employeeId!, reason: 'other', at } } : y)),
            incidents: [...s.incidents, incident(s, { date: x.date, type: 'no_show', shiftId, employeeId: x.employeeId, summary: `${name(s, x.employeeId)} did not show up — ${where(s, x)}`, note })],
          });
        },
        applyMove: (vacantShiftId, move) => {
          const s = get();
          const x = s.shifts.find((y) => y.id === vacantShiftId);
          if (!x) return;
          const log = logIfPublished(x.date, { date: x.date, type: 'reassign', shiftId: vacantShiftId, employeeId: move.mover.id, otherEmployeeId: x.vacatedBy?.employeeId, summary: move.text });
          set({
            shifts: s.shifts.map((y) => {
              if (y.id === vacantShiftId) return { ...y, employeeId: move.mover.id, source: 'replacement', locked: true, tempWorker: undefined };
              if (y.id === move.fromShift.id)
                return move.backfill
                  ? { ...y, employeeId: move.backfill.employee.id, source: 'replacement', locked: true }
                  : { ...y, employeeId: null, locked: false, vacatedBy: { employeeId: move.mover.id, reason: 'other', at: new Date().toISOString() } };
              return y;
            }),
            incidents: [...s.incidents, ...log],
          });
        },
        addNote: (date, text, employeeId) =>
          set((s) => ({ incidents: [...s.incidents, incident(s, { date, type: 'note', employeeId, summary: text })] })),
        deleteIncident: (id) => set((s) => ({ incidents: s.incidents.filter((i) => i.id !== id) })),

        resetDemo: () => set(demoData()),
        clearAll: () => set(emptyData()),
        importData: (d) => set(withDefaults(d)),
      };
    },
    {
      name: 'roster-manager-v2',
      version: 1,
      partialize: (s) => dataOf(s),
      // Data saved by older versions lacks newer settings; fill them with defaults.
      merge: (persisted, current) => ({ ...current, ...withDefaults(persisted as Partial<AppData>) }),
    },
  ),
);

export const selectData = dataOf;
