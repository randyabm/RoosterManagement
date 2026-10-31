import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Db } from './db';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

import { profilesFor, type Role } from '../src/domain/permissions';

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
  /** The account's own role when the session works as another profile (`role`). */
  accountRole?: Role;
  /** Signed in with only their mobile: only the Employee profile. */
  phoneOnly?: true;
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

export async function createSession(db: Db, userId: string, days: number, phoneOnly = false): Promise<{ token: string; expires: Date }> {
  const token = newToken();
  const expires = new Date(Date.now() + days * 86_400_000);
  await db.query('INSERT INTO sessions (token, user_id, expires_at, acting_role, phone_only) VALUES ($1, $2, $3, $4, $5)', [
    token,
    userId,
    expires,
    phoneOnly ? 'employee' : null,
    phoneOnly,
  ]);
  // Opportunistic cleanup of expired sessions.
  await db.query('DELETE FROM sessions WHERE expires_at < now()');
  return { token, expires };
}

/**
 * Keeps a session in use from expiring: pushes its expiry back to `days` from now, at most once a day.
 * Returns the new expiry, or null when nothing changed.
 */
export async function renewSession(db: Db, token: string | undefined, days: number): Promise<Date | null> {
  if (!token) return null;
  const expires = new Date(Date.now() + days * 86_400_000);
  const r = await db.query('UPDATE sessions SET expires_at = $2 WHERE token = $1 AND expires_at > now() AND expires_at < $3', [
    token,
    expires,
    new Date(expires.getTime() - 86_400_000),
  ]);
  return r.rowCount ? expires : null;
}

export async function userForToken(db: Db, token: string | undefined): Promise<User | null> {
  if (!token) return null;
  const r = await db.query<User & { acting_role: Role | null; phone_only: boolean }>(
    `SELECT ${USER_COLUMNS}, s.acting_role, s.phone_only FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token = $1 AND s.expires_at > now() AND u.active`,
    [token],
  );
  const row = r.rows[0];
  if (!row) return null;
  const { acting_role: acting, phone_only: phoneOnly, ...user } = row;
  if (!phoneOnly) return asProfile(user, acting);
  // A phone sign-in never reaches a staff profile, even if the account changed since.
  const employee = asProfile(user, 'employee');
  return employee.role === 'employee' ? { ...employee, phoneOnly: true } : null;
}

/** The user working as `profile`, when it is one of theirs; otherwise as their own role. */
export function asProfile(user: User, profile: Role | null | undefined): User {
  if (!profile || profile === user.role || !profilesFor(user.role, user.employeeId).includes(profile)) return user;
  return { ...user, role: profile, accountRole: user.role };
}


