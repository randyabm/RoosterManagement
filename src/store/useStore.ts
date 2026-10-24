import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { generateRoster, type GenerationReport } from '../domain/generator';
import { leaveBlocksShift } from '../domain/rules';
import type { MoveOption } from '../domain/replacement';
import { demoData, emptyData } from '../domain/seed';
import type {
  AppData,
  Employee,
  ISODate,
  Leave,
  LeaveType,
  Position,
  RecurringAssignment,
  Settings,
  Shift,
  ShiftSource,
} from '../domain/types';
import { uid } from '../domain/uid';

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
  addShift(s: Omit<Shift, 'id'>): string;
  updateShift(id: string, patch: Partial<Shift>): void;
  deleteShift(id: string): void;
  assign(shiftId: string, employeeId: string | null, source?: ShiftSource): void;
  setTemp(shiftId: string, name: string): void;
  /** Records leave for the employee on that date and vacates every shift it blocks. Returns vacated shift ids. */
  reportAbsence(shiftId: string, type: LeaveType, note?: string): string[];
  applyMove(vacantShiftId: string, move: MoveOption): void;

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
});

export const useStore = create<Store>()(
  persist(
    (set, get) => ({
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
        const { shifts, report } = generateRoster(dataOf(get()), periodStart);
        set({ shifts });
        return report;
      },
      clearPeriod: (start, end) => set((s) => ({ shifts: s.shifts.filter((x) => x.date < start || x.date > end) })),
      addShift: (shift) => {
        const id = uid('sh');
        set((s) => ({ shifts: [...s.shifts, { ...shift, id }] }));
        return id;
      },
      updateShift: (id, patch) => set((s) => ({ shifts: s.shifts.map((x) => (x.id === id ? { ...x, ...patch } : x)) })),
      deleteShift: (id) => set((s) => ({ shifts: s.shifts.filter((x) => x.id !== id) })),
      assign: (shiftId, employeeId, source = 'manual') =>
        set((s) => ({
          shifts: s.shifts.map((x) =>
            x.id === shiftId ? { ...x, employeeId, tempWorker: undefined, source, locked: employeeId != null } : x,
          ),
        })),
      setTemp: (shiftId, name) =>
        set((s) => ({
          shifts: s.shifts.map((x) =>
            x.id === shiftId ? { ...x, employeeId: null, tempWorker: name || undefined, locked: !!name, source: 'manual' } : x,
          ),
        })),
      reportAbsence: (shiftId, type, note) => {
        const s = get();
        const shift = s.shifts.find((x) => x.id === shiftId);
        if (!shift?.employeeId) return [];
        const empId = shift.employeeId;
        const leave: Leave = {
          id: uid('lv'),
          employeeId: empId,
          type,
          start: shift.date,
          end: shift.date,
          note,
          createdAt: new Date().toISOString(),
        };
        const at = new Date().toISOString();
        const vacated: string[] = [];
        const shifts = s.shifts.map((x) => {
          if (x.employeeId !== empId || !leaveBlocksShift(leave, x)) return x;
          vacated.push(x.id);
          return { ...x, employeeId: null, locked: false, vacatedBy: { employeeId: empId, reason: type, at } };
        });
        set({ leaves: [...s.leaves, leave], shifts });
        return vacated;
      },
      applyMove: (vacantShiftId, move) =>
        set((s) => ({
          shifts: s.shifts.map((x) => {
            if (x.id === vacantShiftId) return { ...x, employeeId: move.mover.id, source: 'replacement', locked: true, tempWorker: undefined };
            if (x.id === move.fromShift.id)
              return move.backfill
                ? { ...x, employeeId: move.backfill.employee.id, source: 'replacement', locked: true }
                : { ...x, employeeId: null, locked: false, vacatedBy: { employeeId: move.mover.id, reason: 'other', at: new Date().toISOString() } };
            return x;
          }),
        })),

      resetDemo: () => set(demoData()),
      clearAll: () => set(emptyData()),
      importData: (d) => set(withDefaults(d)),
    }),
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
