import { create } from 'zustand';
import type { ISODate } from '../domain/types';

export type View = 'roster' | 'log' | 'history' | 'employees' | 'positions' | 'recurring' | 'leave' | 'settings';
export type RosterMode = 'positions' | 'employees' | 'day' | 'compare';

/** Navigation state shared between pages (not persisted). */
interface Ui {
  view: View;
  /** null = the period containing today. */
  periodStart: ISODate | null;
  rosterMode: RosterMode;
  setView(v: View): void;
  setPeriod(p: ISODate | null): void;
  setRosterMode(m: RosterMode): void;
  openPeriod(p: ISODate, mode: RosterMode): void;
}

export const useUi = create<Ui>()((set) => ({
  view: 'roster',
  periodStart: null,
  rosterMode: 'positions',
  setView: (view) => set({ view }),
  setPeriod: (periodStart) => set({ periodStart }),
  setRosterMode: (rosterMode) => set({ rosterMode }),
  openPeriod: (periodStart, rosterMode) => set({ view: 'roster', periodStart, rosterMode }),
}));
