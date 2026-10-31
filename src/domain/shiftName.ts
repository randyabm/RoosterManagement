import type { Position, Shift } from './types';

/**
 * What a shift is called everywhere: the position and, when the position has slots, which one
 * ("Early (E) · E1"), so it's always clear which of a position's shifts is meant.
 */
export function shiftName(positions: Position[] | Map<string, Position>, s: Pick<Shift, 'positionId' | 'templateId'>): string {
  const p = positions instanceof Map ? positions.get(s.positionId) : positions.find((x) => x.id === s.positionId);
  if (!p) return '?';
  const slot = p.shifts.find((t) => t.id === s.templateId)?.name;
  return slot && slot !== p.name ? `${p.name} · ${slot}` : p.name;
}
