import { describe, expect, it } from 'vitest';
import { canRun } from './permissions';

describe('roles', () => {
  it('gives each role its commands', () => {
    expect(canRun('admin', 'clearAll')).toBe(true);
    expect(canRun('manager', 'generate')).toBe(true);
    expect(canRun('manager', 'setSettings')).toBe(false);
    for (const c of ['reportAbsence', 'assign', 'applyMove', 'setTemp', 'reportNoShow', 'changeTimes', 'addNote', 'attachToLeave'] as const) expect(canRun('supervisor', c)).toBe(true);
    for (const c of ['generate', 'publish', 'deleteShift', 'upsertEmployee', 'upsertPosition', 'setHolidays', 'importLeave', 'deleteIncident', 'setSettings'] as const)
      expect(canRun('supervisor', c)).toBe(false);
    expect(canRun('employee', 'reportSick')).toBe(true);
    expect(canRun('employee', 'reportAbsence')).toBe(false);
    expect(canRun('viewer', 'addNote')).toBe(false);
    expect(canRun(undefined, 'addNote')).toBe(false);
  });
});
