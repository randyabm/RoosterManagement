import { create } from 'zustand';
import type { ISODate } from '../domain/types';

export type View = 'roster' | 'planning' | 'log' | 'history' | 'employees' | 'positions' | 'recurring' | 'leave' | 'holidays' | 'messages' | 'coverage' | 'settings';
export type RosterMode = 'positions' | 'employees' | 'sheet' | 'day' | 'compare';
export type SheetDetail = 'compact' | 'detailed';

/** Navigation state shared between pages (not persisted). */
interface Ui {
  view: View;
  /** null = the period containing today. */
  periodStart: ISODate | null;
  rosterMode: RosterMode;
  /** How much the roster sheet shows in each cell. */
  sheetDetail: SheetDetail;
  /** Left navigation shrunk to icons only. */
  navCollapsed: boolean;
  /** An employee to open in the Employees page (e.g. from a notification). */
  focusEmployee: string | null;
  /** A shift to open on the roster (its panel, to find cover), e.g. from a notification. */
  focusShift: string | null;
  setView(v: View): void;
  setPeriod(p: ISODate | null): void;
  setRosterMode(m: RosterMode): void;
  setSheetDetail(d: SheetDetail): void;
  toggleNav(): void;
  openPeriod(p: ISODate, mode: RosterMode): void;
}

const NAV_KEY = 'navCollapsed';

/** The menu starts as icons on phones and small screens (it would take half the screen); a choice made with the button is remembered. */
function initialNavCollapsed(): boolean {
  try {
    const saved = localStorage.getItem(NAV_KEY);
    if (saved) return saved === 'collapsed';
  } catch {
    // Storage may be blocked.
  }
  return typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px), (max-height: 600px), (pointer: coarse)').matches;
}

export const useUi = create<Ui>()((set) => ({
  view: 'roster',
  periodStart: null,
  rosterMode: 'sheet',
  sheetDetail: 'compact',
  navCollapsed: initialNavCollapsed(),
  focusEmployee: null,
  focusShift: null,
  setView: (view) => set({ view }),
  setPeriod: (periodStart) => set({ periodStart }),
  setRosterMode: (rosterMode) => set({ rosterMode }),
  setSheetDetail: (sheetDetail) => set({ sheetDetail }),
  toggleNav: () =>
    set((u) => {
      try {
        localStorage.setItem(NAV_KEY, u.navCollapsed ? 'open' : 'collapsed');
      } catch {
        // Storage may be blocked: the choice just isn't remembered.
      }
      return { navCollapsed: !u.navCollapsed };
    }),
  openPeriod: (periodStart, rosterMode) => set({ view: 'roster', periodStart, rosterMode }),
}));
