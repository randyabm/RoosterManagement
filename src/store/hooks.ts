import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { absoluteSpan, addDays, mondayOf } from '../domain/dates';
import { RosterIndex, shiftHours, weeklyMax, weeklyTarget } from '../domain/rules';
import type { AppData, Employee, ISODate } from '../domain/types';
import { selectData, useStore } from './useStore';

export function useData(): AppData {
  return useStore(useShallow(selectData));
}

export interface Load {
  worked: number;
  scheduled: number;
  target: number;
  max: number;
  overtime: number;
}

/** Worked = shifts already finished; scheduled = shifts still to come in that week. */
export function weekLoad(data: AppData, idx: RosterIndex, emp: Employee, anyDateInWeek: ISODate, now = Date.now()): Load {
  const ws = mondayOf(anyDateInWeek);
  const we = addDays(ws, 7);
  const nowMin = now / 60_000;
  let worked = 0;
  let scheduled = 0;
  for (const s of idx.shiftsOf(emp.id)) {
    if (s.date < ws || s.date >= we) continue;
    const [, end] = absoluteSpan(s.date, s.start, s.end);
    if (end <= nowMin) worked += shiftHours(s);
    else scheduled += shiftHours(s);
  }
  return { worked, scheduled, target: weeklyTarget(data, emp, ws), max: weeklyMax(data, emp, ws), overtime: idx.overtimeHours(emp.id, ws) };
}

export function useIndex(data: AppData): RosterIndex {
  return useMemo(() => new RosterIndex(data), [data]);
}
