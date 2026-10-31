import { describe, expect, it } from 'vitest';
import { applyCommand } from './commands';
import { findIssues, issueKey, sortIssues } from './issues';
import { demoData } from './seed';
import type { AppData } from './types';

const PS = '2026-10-19';
const withOverlap = (): AppData => {
  const data = demoData();
  const s = data.shifts.find((x) => x.employeeId && x.date === '2026-10-22')!;
  // The same person on another shift at the same time.
  data.shifts.push({ ...s, id: 'sh_overlap', positionId: data.positions.find((p) => p.id !== s.positionId)!.id, templateId: undefined });
  return data;
};

describe('roster alerts', () => {
  it('can be marked as fine, come back when they change, and be restored', () => {
    let data = withOverlap();
    const overlap = sortIssues(data, findIssues(data, PS)).active.find((i) => i.kind === 'overlap' && i.shiftId === 'sh_overlap')!;
    expect(overlap).toBeDefined();
    data = applyCommand(data, { type: 'dismissAlert', key: issueKey(overlap) }, { user: 'Mia' }).data;
    const after = sortIssues(data, findIssues(data, PS));
    expect(after.active.some((i) => issueKey(i) === issueKey(overlap))).toBe(false);
    expect(after.dismissed.find((d) => issueKey(d.issue) === issueKey(overlap))).toMatchObject({ by: 'Mia' });

    // Other hours: a different alert, shown again.
    const moved = { ...data, shifts: data.shifts.map((x) => (x.id === 'sh_overlap' ? { ...x, end: addMinutes(x.end) } : x)) };
    expect(sortIssues(moved, findIssues(moved, PS)).active.some((i) => i.shiftId === 'sh_overlap' && i.kind === 'overlap')).toBe(true);

    data = applyCommand(data, { type: 'dismissAlert', key: issueKey(overlap), undo: true }, { user: 'Mia' }).data;
    expect(sortIssues(data, findIssues(data, PS)).active.some((i) => issueKey(i) === issueKey(overlap))).toBe(true);
  });

  it('leaves out the kinds admins turned off', () => {
    const data = withOverlap();
    data.settings = { ...data.settings, disabledAlerts: ['overlap'] };
    const { active, dismissed } = sortIssues(data, findIssues(data, PS));
    expect(active.some((i) => i.kind === 'overlap')).toBe(false);
    expect(dismissed).toEqual([]);
  });
});

function addMinutes(hm: string): string {
  const [h, m] = hm.split(':').map(Number);
  const t = (h * 60 + m + 30) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}
