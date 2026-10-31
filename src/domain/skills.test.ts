import { describe, expect, it } from 'vitest';
import { applyCommand } from './commands';
import { generateRoster } from './generator';
import { findIssues } from './issues';
import { autoMap, exportSheet, findHeaderRow, previewEmployees, type Sheet } from './imports';
import { suggestReplacements } from './replacement';
import { RosterIndex } from './rules';
import { demoData } from './seed';
import { normalizeSkillSlots, setWholePosition, skillLabel, toggleSlot, trainedFor, trainedSlots } from './skills';
import type { AppData, Employee } from './types';

const PS = '2026-10-19';
/** Front of House has three slots: Breakfast, Lunch and Weekend support. */
const BREAKFAST_ONLY = ['emp_jack', 'emp_lucas', 'emp_chloe', 'emp_isabella'];

function limited(): AppData {
  const data = demoData();
  data.employees = data.employees.map((e) => (BREAKFAST_ONLY.includes(e.id) ? { ...e, skillSlots: { pos_foh: ['tpl_foh_bf'] } } : e));
  data.shifts = generateRoster({ ...data, shifts: [] }, PS).shifts;
  return data;
}
const foh = (data: AppData) => data.positions.find((p) => p.id === 'pos_foh')!;
const emp = (data: AppData, id: string) => data.employees.find((e) => e.id === id)!;

describe('slot skills', () => {
  it('old data without slot limits means every slot of the position', () => {
    const data = demoData();
    const jack = emp(data, 'emp_jack');
    expect(trainedFor(jack, 'pos_foh', 'tpl_foh_lu')).toBe(true);
    expect(trainedSlots(jack, foh(data))).toEqual(['tpl_foh_bf', 'tpl_foh_lu', 'tpl_foh_we']);
    expect(skillLabel(jack, foh(data))).toBe('Front of House');
  });

  it('toggling slots narrows the position, and all slots or the shortcut give the whole group', () => {
    const data = demoData();
    const p = foh(data);
    let e: Employee = emp(data, 'emp_jack');
    e = toggleSlot(e, p, 'tpl_foh_lu');
    expect(e.skillSlots).toEqual({ pos_foh: ['tpl_foh_bf', 'tpl_foh_we'] });
    expect(trainedFor(e, 'pos_foh', 'tpl_foh_lu')).toBe(false);
    expect(trainedFor(e, 'pos_foh')).toBe(true);
    expect(skillLabel(e, p)).toBe('Front of House (Breakfast, Weekend support)');
    e = toggleSlot(e, p, 'tpl_foh_lu');
    expect(e.skillSlots).toBeUndefined();
    e = toggleSlot(toggleSlot(toggleSlot(e, p, 'tpl_foh_bf'), p, 'tpl_foh_lu'), p, 'tpl_foh_we');
    expect(e.skills).not.toContain('pos_foh');
    e = toggleSlot(e, p, 'tpl_foh_lu');
    expect(e.skills).toContain('pos_foh');
    expect(e.skillSlots).toEqual({ pos_foh: ['tpl_foh_lu'] });
    e = setWholePosition(e, 'pos_foh', true);
    expect(e.skillSlots).toBeUndefined();
    expect(trainedSlots(e, p)).toHaveLength(3);
  });

  it('a person whose only slots are deleted loses the position instead of gaining all of it', () => {
    const data = demoData();
    const e = { ...emp(data, 'emp_jack'), skillSlots: { pos_foh: ['gone'] } };
    expect(normalizeSkillSlots(e, data.positions).skills).not.toContain('pos_foh');
    const keep = normalizeSkillSlots({ ...e, skillSlots: { pos_foh: ['gone', 'tpl_foh_lu'] } }, data.positions);
    expect(keep.skillSlots).toEqual({ pos_foh: ['tpl_foh_lu'] });
  });

  it('the generator only uses people trained for the exact slot', () => {
    const data = limited();
    const idx = new RosterIndex(data);
    let breakfastByLimited = 0;
    for (const s of data.shifts) {
      if (!s.employeeId) continue;
      const e = emp(data, s.employeeId);
      expect(trainedFor(e, s.positionId, s.templateId)).toBe(true);
      expect(idx.evaluate(e, s, 'none').hard).toEqual([]);
      if (BREAKFAST_ONLY.includes(e.id) && s.templateId === 'tpl_foh_bf') breakfastByLimited++;
    }
    expect(breakfastByLimited).toBeGreaterThan(0);
  });

  it('rules, issues and replacement suggestions respect slots', () => {
    const data = limited();
    const lunch = data.shifts.find((s) => s.templateId === 'tpl_foh_lu' && s.date === '2026-10-28')!;
    const idx = new RosterIndex(data);
    expect(idx.evaluate(emp(data, 'emp_jack'), lunch, 'none').hard).toContain('Not trained for this slot');

    const vacated = { ...data, shifts: data.shifts.map((s) => (s.id === lunch.id ? { ...s, employeeId: null } : s)) };
    const sug = suggestReplacements(vacated, lunch.id)!;
    const offered = [...sug.direct, ...sug.overtime, ...sug.flexible].map((c) => c.employee.id);
    for (const id of BREAKFAST_ONLY) expect(offered).not.toContain(id);
    for (const m of sug.moves) expect(trainedFor(m.mover, 'pos_foh', 'tpl_foh_lu')).toBe(true);

    const forced = { ...data, shifts: data.shifts.map((s) => (s.id === lunch.id ? { ...s, employeeId: 'emp_jack' } : s)) };
    expect(findIssues(forced, PS).some((i) => i.kind === 'skill' && i.shiftId === lunch.id)).toBe(true);
  });

  it('an offered shift cannot be accepted by someone not trained for its slot', () => {
    let data = limited();
    const lunch = data.shifts.find((s) => s.templateId === 'tpl_foh_lu' && s.date === '2026-10-28')!;
    data = { ...data, shifts: data.shifts.map((s) => (s.id === lunch.id ? { ...s, employeeId: null } : s)) };
    data = applyCommand(data, { type: 'offerShift', shiftId: lunch.id, employeeIds: ['emp_jack'] }, { user: 'Randy' }).data;
    expect(() => applyCommand(data, { type: 'acceptOffer', shiftId: lunch.id }, { employeeId: 'emp_jack' })).toThrow(/slot/);
  });

  it('removing a slot from a position drops it from the people limited to it', () => {
    const data = limited();
    const p = foh(data);
    const out = applyCommand(data, { type: 'upsertPosition', position: { ...p, shifts: p.shifts.filter((t) => t.id !== 'tpl_foh_bf') } }, { user: 'Randy' }).data;
    expect(emp(out, 'emp_jack').skills).not.toContain('pos_foh');
    expect(emp(out, 'emp_sophie').skills).toContain('pos_foh');
  });

  it('saving an employee with every slot ticked stores the whole position', () => {
    const data = demoData();
    const e = { ...emp(data, 'emp_jack'), skillSlots: { pos_foh: ['tpl_foh_bf', 'tpl_foh_lu', 'tpl_foh_we'] } };
    const out = applyCommand(data, { type: 'upsertEmployee', employee: e }, { user: 'Randy' }).data;
    expect(emp(out, 'emp_jack').skillSlots).toBeUndefined();
  });

  it('completing training adds the trained slots for someone already limited to some', () => {
    let data = limited();
    const lunch = data.shifts.find((s) => s.templateId === 'tpl_foh_lu' && s.date === '2026-10-20' && s.employeeId)!;
    data = applyCommand(data, { type: 'addTrainee', shiftId: lunch.id, employeeId: 'emp_jack' }, { user: 'Randy' }).data;
    data = applyCommand(data, { type: 'completeTraining', employeeId: 'emp_jack', positionId: 'pos_foh' }, { user: 'Randy', now: '2026-10-30T00:00:00Z' }).data;
    expect(emp(data, 'emp_jack').skillSlots).toEqual({ pos_foh: ['tpl_foh_bf', 'tpl_foh_lu'] });
  });
});

describe('slot skills in import/export', () => {
  const ctx = (sheet: Sheet) => {
    const headerRow = findHeaderRow(sheet);
    return { sheet, headerRow, mapping: autoMap('employees', sheet[headerRow]) };
  };

  it('exports limited positions with their slots and reads them back', () => {
    const data = limited();
    const sheet = exportSheet('employees', data);
    const col = sheet[0].indexOf('Positions');
    const jackRow = sheet.find((r) => r[1] === 'Jack Thompson')!;
    expect(jackRow[col]).toBe('Barista, Front of House (Breakfast)');

    const p = previewEmployees(data, ctx(sheet));
    const jack = p.entries.find((r) => r.item?.id === 'emp_jack')!;
    expect(jack.status).toBe('unchanged');
    expect(jack.item!.skillSlots).toEqual({ pos_foh: ['tpl_foh_bf'] });
  });

  it('a plain position name grants the whole group, and unknown slots are warned about', () => {
    const data = limited();
    const sheet: Sheet = [
      ['Name', 'Positions'],
      ['Jack Thompson', 'Front of House, Barista'],
      ['Emma Wilson', 'Front of House (Lunch; Brunch), Supervisor'],
    ];
    const [jack, emma] = previewEmployees(data, ctx(sheet)).entries;
    expect(jack.item!.skillSlots).toBeUndefined();
    expect(jack.item!.skills).toEqual(['pos_foh', 'pos_bar']);
    expect(emma.item!.skills).toEqual(['pos_foh', 'pos_sup']);
    expect(emma.item!.skillSlots).toEqual({ pos_foh: ['tpl_foh_lu'] });
    expect(emma.warnings.join()).toMatch(/no slot "Brunch"/);
  });
});
