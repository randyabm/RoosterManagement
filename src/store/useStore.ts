import { create } from 'zustand';
import { api } from '../api';
import type { Command, TimeChange } from '../domain/commands';
import type { GenerationReport } from '../domain/generator';
import type { MoveOption } from '../domain/replacement';
import { emptyData } from '../domain/seed';
import { useAuth } from './auth';
import { useNotifications } from './notifications';
import type {
  DayAvailability,
  AppData,
  AttachmentRef,
  Employee,
  HHmm,
  ISODate,
  Leave,
  LeaveType,
  Position,
  RecurringAssignment,
  Settings,
  Shift,
  ShiftSource,
} from '../domain/types';

export type { TimeChange };

type CollectionName = 'employees' | 'positions' | 'recurring' | 'leaves' | 'shifts' | 'holidays' | 'incidents' | 'versions';

/** What the server says a command changed. */
export interface Patch {
  settings?: Settings;
  upserts: Partial<Record<CollectionName, unknown[]>>;
  deletes: Partial<Record<CollectionName, string[]>>;
}

interface Sync {
  /** Server revision this copy of the data corresponds to. */
  revision: number;
  loaded: boolean;
  /** Commands sent but not answered yet. */
  pending: number;
  error: string | null;
  load(): Promise<void>;
  /** Sends a command to the server; commands are sent one after another, in order. */
  run<T = unknown>(command: Command): Promise<T>;
  clearError(): void;
}

interface Actions {
  setSettings(patch: Partial<Settings>): Promise<unknown>;
  upsertEmployee(e: Employee): Promise<unknown>;
  deleteEmployee(id: string): Promise<unknown>;
  upsertPosition(p: Position): Promise<unknown>;
  deletePosition(id: string): Promise<unknown>;
  upsertRecurring(r: RecurringAssignment): Promise<unknown>;
  deleteRecurring(id: string): Promise<unknown>;
  upsertLeave(l: Leave): Promise<unknown>;
  deleteLeave(id: string): Promise<unknown>;
  releaseLeaveShifts(leaveId: string): Promise<unknown>;
  setHolidays(h: AppData['holidays']): Promise<unknown>;

  generate(periodStart: ISODate): Promise<GenerationReport>;
  clearPeriod(periodStart: ISODate, periodEnd: ISODate): Promise<unknown>;
  publish(periodStart: ISODate, note?: string): Promise<unknown>;
  addShift(s: Omit<Shift, 'id'>): Promise<unknown>;
  updateShift(id: string, patch: Partial<Pick<Shift, 'locked' | 'note'>>): Promise<unknown>;
  deleteShift(id: string): Promise<unknown>;
  assign(shiftId: string, employeeId: string | null, source?: ShiftSource): Promise<unknown>;
  setTemp(shiftId: string, name: string): Promise<unknown>;
  reportAbsence(shiftId: string, type: LeaveType, note?: string, until?: ISODate): Promise<unknown>;
  changeTimes(shiftId: string, times: { start: HHmm; end: HHmm; breakMinutes: number }, kind: TimeChange, note?: string, gap?: boolean): Promise<unknown>;
  reportNoShow(shiftId: string, note?: string): Promise<unknown>;
  applyMove(vacantShiftId: string, move: MoveOption): Promise<unknown>;
  addNote(date: ISODate, text: string, employeeId?: string): Promise<unknown>;
  addTrainee(shiftId: string, employeeId: string): Promise<unknown>;
  completeTraining(employeeId: string, positionId: string): Promise<unknown>;
  deleteIncident(id: string): Promise<unknown>;
  reportSick(r: { employeeId?: string; from: ISODate; to: ISODate; note?: string; attachments?: AttachmentRef[] }): Promise<{ leaveId: string; vacated: string[] }>;
  attachToLeave(leaveId: string, attachments: AttachmentRef[]): Promise<unknown>;
  reportCourseBreak(b: { start: ISODate; end: ISODate; note?: string }): Promise<unknown>;
  requestAvailability(availability: DayAvailability[]): Promise<{ from: ISODate }>;
  dismissAlert(key: string, undo?: boolean): Promise<unknown>;
  offerShift(shiftId: string, employeeIds: string[]): Promise<unknown>;
  acceptOffer(shiftId: string): Promise<unknown>;
  declineOffer(shiftId: string): Promise<unknown>;

  resetDemo(): Promise<unknown>;
  clearAll(): Promise<unknown>;
  importData(d: AppData): Promise<unknown>;
}

export type Store = AppData & Sync & Actions;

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

const keyOf = (c: CollectionName, x: { id?: string; date?: string }) => (c === 'holidays' ? x.date! : x.id!);

function applyPatch(s: AppData, p: Patch): Partial<AppData> {
  const out: Partial<AppData> = {};
  if (p.settings) out.settings = p.settings;
  const names = new Set([...Object.keys(p.upserts), ...Object.keys(p.deletes)]) as Set<CollectionName>;
  for (const c of names) {
    const del = new Set(p.deletes[c] ?? []);
    const up = new Map((p.upserts[c] ?? []).map((x) => [keyOf(c, x as never), x]));
    const list = (s[c] as { id?: string; date?: string }[]).filter((x) => !del.has(keyOf(c, x)));
    const merged = list.map((x) => {
      const k = keyOf(c, x);
      if (!up.has(k)) return x;
      const next = up.get(k);
      up.delete(k);
      return next;
    });
    (out[c] as unknown[]) = [...merged, ...up.values()];
  }
  return out;
}

export const useStore = create<Store>()((set) => {
  let queue: Promise<unknown> = Promise.resolve();

  const run = <T,>(command: Command): Promise<T> => {
    set((s) => ({ pending: s.pending + 1 }));
    const p = queue.then(async () => {
      try {
        const out = await api<{ revision: number; patch: Patch; result: T }>('/api/commands', { command });
        set((s) => ({ ...applyPatch(dataOf(s), out.patch), revision: Math.max(s.revision, out.revision) }));
        return out.result;
      } catch (e) {
        set({ error: (e as Error).message });
        throw e;
      } finally {
        set((s) => ({ pending: s.pending - 1 }));
      }
    });
    // Keep the queue going even if one command fails.
    queue = p.catch(() => undefined);
    return p;
  };

  return {
    ...emptyData(),
    revision: 0,
    loaded: false,
    pending: 0,
    error: null,

    load: async () => {
      const { revision, data } = await api<{ revision: number; data: AppData }>('/api/state');
      set({ ...data, revision, loaded: true });
    },
    run,
    clearError: () => set({ error: null }),

    setSettings: (patch) => run({ type: 'setSettings', patch }),
    upsertEmployee: (employee) => run({ type: 'upsertEmployee', employee }),
    deleteEmployee: (id) => run({ type: 'deleteEmployee', id }),
    upsertPosition: (position) => run({ type: 'upsertPosition', position }),
    deletePosition: (id) => run({ type: 'deletePosition', id }),
    upsertRecurring: (recurring) => run({ type: 'upsertRecurring', recurring }),
    deleteRecurring: (id) => run({ type: 'deleteRecurring', id }),
    upsertLeave: (leave) => run({ type: 'upsertLeave', leave }),
    deleteLeave: (id) => run({ type: 'deleteLeave', id }),
    releaseLeaveShifts: (leaveId) => run({ type: 'releaseLeaveShifts', leaveId }),
    setHolidays: (holidays) => run({ type: 'setHolidays', holidays }),

    generate: (periodStart) => run<GenerationReport>({ type: 'generate', periodStart }),
    clearPeriod: (periodStart, periodEnd) => run({ type: 'clearPeriod', periodStart, periodEnd }),
    publish: (periodStart, note) => run({ type: 'publish', periodStart, note }),
    addShift: (shift) => run({ type: 'addShift', shift }),
    updateShift: (id, patch) => run({ type: 'updateShift', id, patch }),
    deleteShift: (id) => run({ type: 'deleteShift', id }),
    assign: (shiftId, employeeId, source) => run({ type: 'assign', shiftId, employeeId, source }),
    setTemp: (shiftId, name) => run({ type: 'setTemp', shiftId, name }),
    reportAbsence: (shiftId, leaveType, note, until) => run({ type: 'reportAbsence', shiftId, leaveType, note, until }),
    changeTimes: (shiftId, times, kind, note, gap) => run({ type: 'changeTimes', shiftId, times, kind, note, gap }),
    reportNoShow: (shiftId, note) => run({ type: 'reportNoShow', shiftId, note }),
    applyMove: (vacantShiftId, move) =>
      run({ type: 'applyMove', vacantShiftId, moverId: move.mover.id, fromShiftId: move.fromShift.id, backfillId: move.backfill?.employee.id, text: move.text }),
    addNote: (date, text, employeeId) => run({ type: 'addNote', date, text, employeeId }),
    addTrainee: (shiftId, employeeId) => run({ type: 'addTrainee', shiftId, employeeId }),
    completeTraining: (employeeId, positionId) => run({ type: 'completeTraining', employeeId, positionId }),
    deleteIncident: (id) => run({ type: 'deleteIncident', id }),
    reportSick: (r) => run({ type: 'reportSick', ...r }),
    attachToLeave: (leaveId, attachments) => run({ type: 'attachToLeave', leaveId, attachments }),
    reportCourseBreak: (b) => run({ type: 'reportCourseBreak', ...b }),
    requestAvailability: (availability) => run({ type: 'requestAvailability', availability }),
    dismissAlert: (key, undo) => run({ type: 'dismissAlert', key, ...(undo ? { undo } : {}) }),
    offerShift: (shiftId, employeeIds) => run({ type: 'offerShift', shiftId, employeeIds }),
    acceptOffer: (shiftId) => run({ type: 'acceptOffer', shiftId }),
    declineOffer: (shiftId) => run({ type: 'declineOffer', shiftId }),

    resetDemo: () => run({ type: 'resetDemo' }),
    clearAll: () => run({ type: 'clearAll' }),
    importData: (data) => run({ type: 'importData', data }),
  };
});

/** Staff who get notifications in the app (not viewers or employees). */
const staffRole = () => {
  const u = useAuth.getState().user;
  // Staff accounts get their news in any profile, the employee view included.
  return ['admin', 'manager', 'supervisor'].includes(u?.accountRole ?? u?.role ?? '');
};

/** Live updates: reload when someone else changes the data. Returns a function that stops listening. */
export function subscribeToChanges(myUserId: string): () => void {
  const es = new EventSource('/api/events');
  es.onopen = () => {
    void useStore.getState().load().catch(() => undefined);
    if (staffRole()) void useNotifications.getState().load().catch(() => undefined);
  };
  es.onmessage = (e) => {
    const ev = JSON.parse(e.data) as { revision?: number; by?: string; notification?: boolean };
    if (ev.notification) {
      if (staffRole()) void useNotifications.getState().load().catch(() => undefined);
      return;
    }
    if (ev.revision == null) return;
    const s = useStore.getState();
    // Our own commands already updated the store from the response.
    if (ev.by === myUserId && s.pending > 0) return;
    if (ev.revision > s.revision) void s.load().catch(() => undefined);
  };
  return () => es.close();
}

export const selectData = dataOf;
