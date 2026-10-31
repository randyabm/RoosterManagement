import type { Employee, Position } from './types';

/**
 * Skills are kept per position (the group, e.g. "Early") in `skills`. A person may be limited to
 * some of the group's slots (its shift templates, e.g. E1, E3) through `skillSlots`; without an
 * entry they can do every slot of the group, including slots added later.
 */

/** Is the employee trained for this position, and for this slot of it when one is given? */
export function trainedFor(emp: Employee, positionId: string, templateId?: string): boolean {
  if (!emp.skills.includes(positionId)) return false;
  const only = emp.skillSlots?.[positionId];
  // Shifts without a template (extra shifts) only need the position.
  return !templateId || !only || only.includes(templateId);
}

/** True when the person only does some slots of the position. */
export function limitedSlots(emp: Employee, position: Position): boolean {
  const only = emp.skillSlots?.[position.id];
  return !!only && position.shifts.some((t) => !only.includes(t.id));
}

/** Template ids of the position the employee can do. */
export function trainedSlots(emp: Employee, position: Position): string[] {
  if (!emp.skills.includes(position.id)) return [];
  const only = emp.skillSlots?.[position.id];
  return position.shifts.map((t) => t.id).filter((id) => !only || only.includes(id));
}

/**
 * Drops slot limits for positions the person no longer has, unknown slots, and limits that cover
 * every slot. When none of the person's slots exist any more, they lose the position rather than
 * silently gaining the whole group.
 */
export function normalizeSkillSlots(emp: Employee, positions: Position[]): Employee {
  if (!emp.skillSlots) return emp;
  const out: Record<string, string[]> = {};
  let skills = emp.skills;
  for (const [pid, ids] of Object.entries(emp.skillSlots)) {
    const p = positions.find((x) => x.id === pid);
    if (!p || !skills.includes(pid)) continue;
    const valid = ids.filter((id) => p.shifts.some((t) => t.id === id));
    if (!valid.length && p.shifts.length) skills = skills.filter((s) => s !== pid);
    else if (valid.length < p.shifts.length) out[pid] = valid;
  }
  const { skillSlots: _, ...rest } = emp;
  return { ...rest, skills, ...(Object.keys(out).length ? { skillSlots: out } : {}) };
}

export const withNormalizedSkills = (employees: Employee[], positions: Position[]) => employees.map((e) => (e.skillSlots ? normalizeSkillSlots(e, positions) : e));

/** Turns one slot of a position on or off. All slots on = the whole group; none = not trained for it. */
export function toggleSlot(emp: Employee, position: Position, templateId: string): Employee {
  const current = trainedSlots(emp, position);
  const next = current.includes(templateId) ? current.filter((id) => id !== templateId) : [...current, templateId];
  const skills = next.length === 0 ? emp.skills.filter((s) => s !== position.id) : emp.skills.includes(position.id) ? emp.skills : [...emp.skills, position.id];
  const slots = { ...emp.skillSlots };
  if (next.length === 0 || next.length === position.shifts.length) delete slots[position.id];
  else slots[position.id] = position.shifts.map((t) => t.id).filter((id) => next.includes(id));
  const { skillSlots: _, ...rest } = emp;
  return { ...rest, skills, ...(Object.keys(slots).length ? { skillSlots: slots } : {}) };
}

/** Grants or removes a whole position (all of its slots). */
export function setWholePosition(emp: Employee, positionId: string, on: boolean): Employee {
  const slots = { ...emp.skillSlots };
  delete slots[positionId];
  const { skillSlots: _, ...rest } = emp;
  const skills = on ? (emp.skills.includes(positionId) ? emp.skills : [...emp.skills, positionId]) : emp.skills.filter((s) => s !== positionId);
  return { ...rest, skills, ...(Object.keys(slots).length ? { skillSlots: slots } : {}) };
}

/** "Early" or "Early (E1, E3)" when the person only does some slots. */
export function skillLabel(emp: Employee, position: Position): string {
  if (!limitedSlots(emp, position)) return position.name;
  const names = position.shifts.filter((t) => emp.skillSlots![position.id].includes(t.id)).map((t) => t.name);
  return `${position.name} (${names.join(', ')})`;
}
