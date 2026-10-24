import { withDefaults } from '../src/domain/commands';
import { emptyData } from '../src/domain/seed';
import type { AppData, Employee, Holiday, Incident, Leave, Position, RecurringAssignment, RosterVersion, Shift } from '../src/domain/types';
import type { Tx } from './db';

type Row = { id: string; data: unknown };

/** How each collection of AppData maps to a table: its id plus the queryable columns. */
const COLLECTIONS = {
  employees: { table: 'employees', id: (e: Employee) => e.id, cols: (e: Employee) => ({ name: e.name, contract_type: e.contractType, active: e.active }) },
  positions: { table: 'positions', id: (p: Position) => p.id, cols: (p: Position) => ({ name: p.name, active: p.active }) },
  recurring: { table: 'recurring', id: (r: RecurringAssignment) => r.id, cols: (r: RecurringAssignment) => ({ employee_id: r.employeeId, position_id: r.positionId }) },
  leaves: {
    table: 'leaves',
    id: (l: Leave) => l.id,
    cols: (l: Leave) => ({ employee_id: l.employeeId, type: l.type, start_date: l.start, end_date: l.end }),
  },
  shifts: { table: 'shifts', id: (s: Shift) => s.id, cols: (s: Shift) => ({ date: s.date, position_id: s.positionId, employee_id: s.employeeId }) },
  holidays: { table: 'holidays', id: (h: Holiday) => h.date, cols: () => ({}) },
  incidents: {
    table: 'incidents',
    id: (i: Incident) => i.id,
    cols: (i: Incident) => ({ at: i.at, date: i.date, type: i.type, employee_id: i.employeeId ?? null, shift_id: i.shiftId ?? null }),
  },
  versions: {
    table: 'roster_versions',
    id: (v: RosterVersion) => v.id,
    cols: (v: RosterVersion) => ({ period_start: v.periodStart, version: v.version, published_at: v.publishedAt }),
  },
} as const;

export type CollectionName = keyof typeof COLLECTIONS;
export const COLLECTION_NAMES = Object.keys(COLLECTIONS) as CollectionName[];

// Loose accessors: each collection's helpers are typed for its own item type.
type AnyCollection = { table: string; id: (x: never) => string; cols: (x: never) => Record<string, unknown> };
const coll = (n: CollectionName) => COLLECTIONS[n] as unknown as AnyCollection;
const idOf = (n: CollectionName, x: unknown) => coll(n).id(x as never);

/** What a command changed, sent to the browser so it can update without reloading everything. */
export interface Patch {
  settings?: AppData['settings'];
  upserts: Partial<Record<CollectionName, unknown[]>>;
  deletes: Partial<Record<CollectionName, string[]>>;
}

export async function ensureMeta(c: Tx): Promise<void> {
  await c.query('INSERT INTO app_meta (id, settings) VALUES (1, $1) ON CONFLICT (id) DO NOTHING', [JSON.stringify(emptyData().settings)]);
}

export async function loadState(c: Tx): Promise<{ revision: number; data: AppData }> {
  const meta = (await c.query<{ revision: string; settings: AppData['settings'] }>('SELECT revision, settings FROM app_meta WHERE id = 1')).rows[0];
  const data = withDefaults({ settings: meta?.settings });
  for (const n of COLLECTION_NAMES) {
    const rows = (await c.query<Row>(`SELECT id, data FROM ${coll(n).table}`)).rows;
    (data[n] as unknown[]) = rows.map((r) => r.data);
  }
  sortState(data);
  return { revision: Number(meta?.revision ?? 0), data };
}

/** Stable order so every client sees the same lists (insertion order is lost in the database). */
function sortState(d: AppData) {
  d.shifts.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
  d.incidents.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
  d.versions.sort((a, b) => a.periodStart.localeCompare(b.periodStart) || a.version - b.version);
  d.holidays.sort((a, b) => a.date.localeCompare(b.date));
  d.leaves.sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
  d.employees.sort((a, b) => a.name.localeCompare(b.name));
}

export function diffState(before: AppData, after: AppData): Patch {
  const patch: Patch = { upserts: {}, deletes: {} };
  if (JSON.stringify(before.settings) !== JSON.stringify(after.settings)) patch.settings = after.settings;
  for (const n of COLLECTION_NAMES) {
    const old = new Map((before[n] as unknown[]).map((x) => [idOf(n, x), JSON.stringify(x)]));
    const next = new Set<string>();
    const up: unknown[] = [];
    for (const x of after[n] as unknown[]) {
      const id = idOf(n, x);
      next.add(id);
      if (old.get(id) !== JSON.stringify(x)) up.push(x);
    }
    const del = [...old.keys()].filter((id) => !next.has(id));
    if (up.length) patch.upserts[n] = up;
    if (del.length) patch.deletes[n] = del;
  }
  return patch;
}

export function isEmptyPatch(p: Patch): boolean {
  return !p.settings && !Object.keys(p.upserts).length && !Object.keys(p.deletes).length;
}

export async function savePatch(c: Tx, patch: Patch): Promise<void> {
  if (patch.settings) await c.query('UPDATE app_meta SET settings = $1 WHERE id = 1', [JSON.stringify(patch.settings)]);
  for (const n of COLLECTION_NAMES) {
    const { table } = coll(n);
    const del = patch.deletes[n];
    if (del?.length) await c.query(`DELETE FROM ${table} WHERE id = ANY($1)`, [del]);
    for (const item of patch.upserts[n] ?? []) {
      const cols = { id: idOf(n, item), ...coll(n).cols(item as never), data: JSON.stringify(item) };
      const names = Object.keys(cols);
      const values = Object.values(cols);
      const updates = names.filter((k) => k !== 'id').map((k) => `${k} = EXCLUDED.${k}`);
      await c.query(
        `INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')})
         ON CONFLICT (id) DO UPDATE SET ${updates.join(', ')}, updated_at = now()`,
        values,
      );
    }
  }
}

export async function bumpRevision(c: Tx): Promise<number> {
  const r = await c.query<{ revision: string }>('UPDATE app_meta SET revision = revision + 1 WHERE id = 1 RETURNING revision');
  return Number(r.rows[0].revision);
}
