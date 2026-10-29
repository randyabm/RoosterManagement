import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Db } from './db';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

import type { Role } from '../src/domain/permissions';

export { ROLES, type Role } from '../src/domain/permissions';

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  active: boolean;
  /** The employee record of an employee account. */
  employeeId: string | null;
  /** Verified mobile number (E.164), used to recognise messages from this person. */
  phone: string | null;
}

/** Columns that make up a `User`. */
export const USER_COLUMNS = `u.id, u.email, u.name, u.role, u.active, u.employee_id AS "employeeId",
  CASE WHEN u.phone_verified_at IS NOT NULL THEN u.phone END AS phone`;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algo, salt, key] = stored.split('$');
  if (algo !== 'scrypt' || !salt || !key) return false;
  const expected = Buffer.from(key, 'base64');
  const actual = await scrypt(password, Buffer.from(salt, 'base64'), expected.length);
  return timingSafeEqual(actual, expected);
}

export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

export async function createSession(db: Db, userId: string, days: number): Promise<{ token: string; expires: Date }> {
  const token = newToken();
  const expires = new Date(Date.now() + days * 86_400_000);
  await db.query('INSERT INTO sessions (token, user_id, expires_at) VALUES ($1, $2, $3)', [token, userId, expires]);
  // Opportunistic cleanup of expired sessions.
  await db.query('DELETE FROM sessions WHERE expires_at < now()');
  return { token, expires };
}

export async function userForToken(db: Db, token: string | undefined): Promise<User | null> {
  if (!token) return null;
  const r = await db.query<User>(
    `SELECT ${USER_COLUMNS} FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token = $1 AND s.expires_at > now() AND u.active`,
    [token],
  );
  return r.rows[0] ?? null;
}


