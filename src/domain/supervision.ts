import { addDays } from './dates';
import { businessTimeZone, localNow, zonedToUtc } from './timezone';
import type { AppData, Settings, Shift } from './types';

/** When supervisors are around, and how early before their shift held news reaches them (admins set these). */
export interface SupervisionSettings {
  /** HH:MM, business time. Outside these hours news waits for the next supervisor on duty. */
  start: string;
  end: string;
  /** Minutes before their shift starts that held news is sent to them. */
  leadMinutes: number;
}

export const DEFAULT_SUPERVISION: SupervisionSettings = { start: '06:00', end: '20:30', leadMinutes: 30 };
export const supervisionSettings = (s: Settings): SupervisionSettings => ({ ...DEFAULT_SUPERVISION, ...s.supervision });

const supervisingPositions = (data: AppData) => new Set(data.positions.filter((p) => p.supervises).map((p) => p.id));

/** When a shift starts and ends, as instants (shifts past midnight end the next day). */
function span(data: AppData, s: Shift): [number, number] {
  const tz = businessTimeZone(data.settings);
  return [zonedToUtc(s.date, s.start, tz).getTime(), zonedToUtc(s.end <= s.start ? addDays(s.date, 1) : s.date, s.end, tz).getTime()];
}

/** Who supervises while these shifts happen: people working a supervising position at an overlapping time. */
export function supervisorsDuring(data: AppData, shifts: Shift[]): string[] {
  const sup = supervisingPositions(data);
  const spans = shifts.map((s) => span(data, s));
  const ids = new Set<string>();
  for (const s of data.shifts) {
    if (!s.employeeId || !sup.has(s.positionId)) continue;
    const [a, b] = span(data, s);
    if (spans.some(([x, y]) => a < y && x < b)) ids.add(s.employeeId);
  }
  return [...ids];
}

/** The next supervisors to start a shift after `now`, and when they start. */
export function nextSupervisors(data: AppData, now: Date): { employeeIds: string[]; startsAt: Date } | null {
  const sup = supervisingPositions(data);
  let first = Infinity;
  const at = new Map<number, Set<string>>();
  for (const s of data.shifts) {
    if (!s.employeeId || !sup.has(s.positionId) || s.date < addDays(now.toISOString().slice(0, 10), -1)) continue;
    const [start] = span(data, s);
    if (start <= now.getTime()) continue;
    first = Math.min(first, start);
    at.set(start, (at.get(start) ?? new Set()).add(s.employeeId));
  }
  return first === Infinity ? null : { employeeIds: [...at.get(first)!], startsAt: new Date(first) };
}

/**
 * Which supervisors hear about trouble with these shifts (a sick report, a no-show), and when. During supervision
 * hours: whoever supervises while the shifts happen, straight away. Outside them: the next supervisor to start,
 * a set time before their shift. Null when nobody fits: then every supervisor is told.
 */
export function routeToSupervisors(data: AppData, shifts: Shift[], now: Date): { employeeIds: string[]; deliverAt?: string } | null {
  const cfg = supervisionSettings(data.settings);
  const { time } = localNow(now, businessTimeZone(data.settings));
  const open = cfg.start <= cfg.end ? time >= cfg.start && time < cfg.end : time >= cfg.start || time < cfg.end;
  if (open) {
    const ids = supervisorsDuring(data, shifts);
    return ids.length ? { employeeIds: ids } : null;
  }
  const next = nextSupervisors(data, now);
  if (!next) return null;
  const at = next.startsAt.getTime() - cfg.leadMinutes * 60_000;
  return { employeeIds: next.employeeIds, ...(at > now.getTime() ? { deliverAt: new Date(at).toISOString() } : {}) };
}
