import type { AppData } from '../src/domain/types';
import type { Db } from './db';

/**
 * Employees trained for a supervising position get the Supervisor profile (their account becomes Supervisor),
 * and lose it when they no longer are. A role an admin set by hand is never changed.
 */
export async function syncSupervisorRoles(db: Db, data: AppData): Promise<void> {
  const supervising = new Set(data.positions.filter((p) => p.supervises && p.active).map((p) => p.id));
  const supervisors = data.employees.filter((e) => e.active && e.skills.some((s) => supervising.has(s))).map((e) => e.id);
  await db.query(
    `UPDATE users SET role = 'supervisor', role_from_position = true
     WHERE role = 'employee' AND employee_id = ANY($1)`,
    [supervisors],
  );
  await db.query(
    `UPDATE users SET role = 'employee', role_from_position = false
     WHERE role = 'supervisor' AND role_from_position AND (employee_id IS NULL OR NOT employee_id = ANY($1))`,
    [supervisors],
  );
}
