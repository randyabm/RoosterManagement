import cookie from '@fastify/cookie';
import { createHmac, timingSafeEqual } from 'node:crypto';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { CommandError, applyCommand, type Command } from '../src/domain/commands';
import { canRun, profilesFor, readsAllDocuments, seesEverything } from '../src/domain/permissions';
import type { AppData, AttachmentRef } from '../src/domain/types';
import { shiftsCalendar } from '../src/domain/calendar';
import { addDays, todayISO } from '../src/domain/dates';
import { periodEnd, periodOf } from '../src/domain/history';
import { portalSettings } from '../src/domain/portal';
import { uid } from '../src/domain/uid';
import { ROLES, USER_COLUMNS, createSession, hashPassword, newToken, renewSession, userForToken, verifyPassword, type Role, type User } from './auth';
import { tx, type Db } from './db';
import { bumpRevision, diffState, ensureMeta, isEmptyPatch, loadState, savePatch } from './repo';
import { AiConfigError, activeAiConfig, aiConfigView, saveAiConfig } from './aiConfig';
import { interpretAbsence, providerInfo, tryInterpret } from './interpret';
import { pollSms, receiveSms, sendAndStore, type Incoming } from './inbox';
import { runReminders } from './reminders';
import { markRead, notificationsOf, onStaffNotification, releaseHeldNotifications, saveStaffNotification } from './staffNotifications';
import { syncSupervisorRoles } from './roles';
import { notificationsFor } from './notify';
import { PhoneError, checkCode, confirmVerification, maskPhone, normalizePhone, sendCode, sendSmsTo, startVerification } from './phone';
import { saveSubscription, sendPush, vapidKeys } from './push';
import { LoginGuard, clientIp, isTrustedDevice, securityHeaders, trustDevice } from './security';
import { shownToEmployee, visibleTo } from './visibility';

export interface AppOptions {
  db: Db;
  cookieSecure?: boolean;
  sessionDays?: number;
  logger?: boolean;
  /** Fetch incoming SMS from the gateway this often, for when it can't reach our webhook (local development). */
  smsPollSeconds?: number;
  /** Check every minute for evening shift reminders to send (off in tests). */
  reminders?: boolean;
  /** Email and password sign-in. Off: everyone signs in with their mobile and a code (tests turn it on to make sessions). */
  passwordLogin?: boolean;
}

const COOKIE = 'sid';
/** Marks a browser that passed the SMS code at sign-in. */
const DEVICE_COOKIE = 'dev';

/** Documents people can upload: PDFs and photos of a certificate. */
const DOCUMENT_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

/** The slice of the data a user may see. */
const viewFor = (user: User, data: AppData) => (seesEverything(user.role) ? data : visibleTo(data, user.employeeId));

declare module 'fastify' {
  interface FastifyRequest {
    user?: User;
  }
}

/** Live update channel: every open browser gets the new revision after each change. */
class EventHub {
  private clients = new Set<FastifyReply>();
  add(reply: FastifyReply) {
    this.clients.add(reply);
    reply.raw.on('close', () => this.clients.delete(reply));
  }
  broadcast(event: object) {
    const line = `data: ${JSON.stringify(event)}\n\n`;
    for (const c of this.clients) c.raw.write(line);
  }
  ping() {
    for (const c of this.clients) c.raw.write(': ping\n\n');
  }
  close() {
    for (const c of this.clients) c.raw.end();
    this.clients.clear();
  }
}

export async function buildApp(opts: AppOptions) {
  const { db } = opts;
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 20 * 1024 * 1024 });
  await app.register(cookie);
  const hub = new EventHub();
  const ping = setInterval(() => hub.ping(), 25_000);
  app.addHook('onClose', async () => {
    clearInterval(ping);
    hub.close();
  });
  await tx(db, ensureMeta);

  const headers = securityHeaders(process.env.NODE_ENV === 'production');
  app.addHook('onSend', async (_req, reply) => {
    for (const [k, v] of Object.entries(headers)) if (!reply.hasHeader(k)) reply.header(k, v);
  });

  const sessionDays = opts.sessionDays ?? 90;
  const setSessionCookie = (reply: FastifyReply, token: string, expires: Date) =>
    reply.setCookie(COOKIE, token, { path: '/', httpOnly: true, sameSite: 'lax', secure: !!opts.cookieSecure, expires });

  const guard = new LoginGuard();
  /** 429 while this address (or this account from this address) is locked out. */
  const lockedOut = (req: FastifyRequest, reply: FastifyReply, account: string) => {
    const minutes = guard.lockedFor(clientIp(req), account);
    if (minutes) reply.code(429).send({ error: `Too many failed attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.` });
    return minutes > 0;
  };
  const failed = (req: FastifyRequest, account: string) => {
    if (guard.fail(clientIp(req), account)) req.log.warn({ ip: clientIp(req), account }, 'sign-in locked after repeated failures');
    else req.log.info({ ip: clientIp(req), account }, 'sign-in failed');
  };

  /** Signs the user in; a browser that just passed the SMS code is remembered so it isn't asked again. */
  const signIn = async (req: FastifyRequest, reply: FastifyReply, userId: string, trust: boolean, phoneOnly = false) => {
    const s = await createSession(db, userId, sessionDays, phoneOnly);
    setSessionCookie(reply, s.token, s.expires);
    if (trust) {
      const d = await trustDevice(db, userId, req.headers['user-agent']);
      reply.setCookie(DEVICE_COOKIE, d.token, { path: '/api/auth', httpOnly: true, sameSite: 'strict', secure: !!opts.cookieSecure, expires: d.expires });
    }
  };

  const userCount = async () => Number((await db.query<{ n: string }>('SELECT count(*) AS n FROM users')).rows[0].n);

  /** A session in use doesn't expire: people who open the app now and then never sign in again. */
  const keepSession = async (req: FastifyRequest, reply: FastifyReply) => {
    const expires = await renewSession(db, req.cookies[COOKIE], sessionDays);
    if (expires) setSessionCookie(reply, req.cookies[COOKIE]!, expires);
  };
  const requireUser = async (req: FastifyRequest, reply: FastifyReply) => {
    req.user = (await userForToken(db, req.cookies[COOKIE])) ?? undefined;
    if (!req.user) return reply.code(401).send({ error: 'Not signed in' });
    await keepSession(req, reply);
  };
  /** Staff who handle the day (not viewers: messages can be about people's health). */
  const requireStaff = async (req: FastifyRequest, reply: FastifyReply) => {
    await requireUser(req, reply);
    if (req.user && !['admin', 'manager', 'supervisor'].includes(req.user.role)) return reply.code(403).send({ error: 'Staff only' });
  };
  /** Staff accounts, whatever profile they're using (a supervisor in the employee view still gets their news). */
  const requireStaffAccount = async (req: FastifyRequest, reply: FastifyReply) => {
    await requireUser(req, reply);
    if (req.user && !['admin', 'manager', 'supervisor'].includes(req.user.accountRole ?? req.user.role)) return reply.code(403).send({ error: 'Staff only' });
  };
  const requireAdmin = async (req: FastifyRequest, reply: FastifyReply) => {
    await requireUser(req, reply);
    if (req.user && req.user.role !== 'admin') return reply.code(403).send({ error: 'Admins only' });
  };

  app.get('/api/health', async () => ({ ok: true }));

  // ---------- Auth ----------
  app.get('/api/auth/me', async (req, reply) => {
    const user = await userForToken(db, req.cookies[COOKIE]);
    if (user) await keepSession(req, reply);
    return { user, needsSetup: user ? false : (await userCount()) === 0 };
  });

  /**
   * First run only: creates the first admin account, who then signs in with their mobile like everyone.
   * On a server with ADMIN_EMAIL set only that email can be the first admin, and ADMIN_PHONE fixes the mobile.
   * Two calls: without `code` it sends a code to the mobile, with `code` it creates the account.
   */
  app.post<{ Body: { name: string; email: string; phone?: string; password?: string; demo?: boolean; code?: string } }>('/api/auth/setup', async (req, reply) => {
    const { name, email, password, demo, code } = req.body ?? ({} as never);
    if (!name?.trim() || !email?.includes('@')) return reply.code(400).send({ error: 'Your name and a valid email are required' });
    if ((await userCount()) > 0) return reply.code(409).send({ error: 'Setup already done' });
    const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    if (adminEmail && email.trim().toLowerCase() !== adminEmail) return reply.code(403).send({ error: 'This server is reserved for its owner. Use the admin email it was set up with.' });
    const adminPhone = normalizePhone(process.env.ADMIN_PHONE ?? req.body?.phone ?? '');
    // Without a mobile nobody could sign in again (tests with password sign-in on are the exception).
    if (!adminPhone && !opts.passwordLogin) return reply.code(400).send({ error: 'Enter a valid mobile number: you will sign in with it.' });
    if (adminPhone) {
      if (lockedOut(req, reply, 'setup')) return;
      try {
        if (!code) return { needsCode: true, phone: maskPhone(adminPhone), ...(await sendCode(db, 'setup', adminPhone, null)) };
        await checkCode(db, 'setup', code);
      } catch (e) {
        if (e instanceof PhoneError) {
          if (code) failed(req, 'setup');
          return reply.code(400).send({ error: e.message });
        }
        throw e;
      }
    }
    const user = await tx(db, async (c) => {
      // Lock so two simultaneous setups can't both create an admin.
      await c.query('SELECT pg_advisory_xact_lock(1)');
      if (Number((await c.query<{ n: string }>('SELECT count(*) AS n FROM users')).rows[0].n) > 0) return null;
      const u: User = { id: uid('usr'), email: email.trim().toLowerCase(), name: name.trim(), role: 'admin', active: true, employeeId: null, phone: adminPhone };
      await c.query(
        `INSERT INTO users (id, email, name, password_hash, role, phone, phone_verified_at) VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $6::text IS NULL THEN NULL ELSE now() END)`,
        [u.id, u.email, u.name, await hashPassword(password || newToken()), u.role, adminPhone],
      );
      return u;
    });
    if (!user) return reply.code(409).send({ error: 'Setup already done' });
    if (demo) await runCommand({ type: 'resetDemo' }, user);
    await signIn(req, reply, user.id, !!adminPhone);
    return { user };
  });

  /**
   * Password sign-in. People with a verified mobile also need a code by SMS the first time on each
   * browser: the answer is then `{ needsCode, challenge }` and `/api/auth/login/verify` finishes it.
   */
  app.post<{ Body: { email: string; password: string } }>('/api/auth/login', async (req, reply) => {
    if (!opts.passwordLogin) return reply.code(410).send({ error: 'Sign in with your mobile number.' });
    const { password } = req.body ?? ({} as never);
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    if (lockedOut(req, reply, email)) return;
    const row = (await db.query<User & { password_hash: string }>(`SELECT ${USER_COLUMNS}, u.password_hash FROM users u WHERE u.email = $1`, [email])).rows[0];
    if (!row || !row.active || !(await verifyPassword(String(password ?? ''), row.password_hash))) {
      failed(req, email);
      return reply.code(401).send({ error: 'Wrong email or password' });
    }
    guard.succeed(clientIp(req), email);
    const { password_hash: _, ...user } = row;
    if (user.phone && !(await isTrustedDevice(db, user.id, req.cookies[DEVICE_COOKIE]))) {
      const challenge = uid('lgn');
      try {
        const sent = await sendCode(db, `login:${challenge}`, user.phone, user.id);
        return { needsCode: true, challenge, phone: maskPhone(user.phone), ...sent };
      } catch (e) {
        if (e instanceof PhoneError) return reply.code(503).send({ error: e.message });
        throw e;
      }
    }
    await signIn(req, reply, user.id, false);
    return { user };
  });

  app.post<{ Body: { challenge: string; code: string } }>('/api/auth/login/verify', async (req, reply) => {
    if (!opts.passwordLogin) return reply.code(410).send({ error: 'Sign in with your mobile number.' });
    const key = `login:${String(req.body?.challenge ?? '')}`;
    if (lockedOut(req, reply, key)) return;
    let userId: string | null;
    try {
      ({ userId } = await checkCode(db, key, req.body?.code));
    } catch (e) {
      if (e instanceof PhoneError) {
        failed(req, key);
        return reply.code(400).send({ error: e.message });
      }
      throw e;
    }
    const user = (await db.query<User>(`SELECT ${USER_COLUMNS} FROM users u WHERE u.id = $1 AND u.active`, [userId])).rows[0];
    if (!user) return reply.code(401).send({ error: 'This account is no longer active' });
    await signIn(req, reply, user.id, true);
    return { user };
  });

  /**
   * Who signs in with this mobile: the account with it verified, the account an admin entered it for, or the
   * active employee record with it on file (with its account, or none yet: one is made at the first sign-in).
   */
  const accountForPhone = async (phone: string): Promise<{ user: User | null; employee: { id: string; name: string } | null } | null> => {
    const byPhone = (await db.query<User>(`SELECT ${USER_COLUMNS} FROM users u WHERE u.phone = $1 ORDER BY u.phone_verified_at IS NULL, u.created_at LIMIT 1`, [phone])).rows[0];
    if (byPhone) return byPhone.active ? { user: byPhone, employee: null } : null;
    const emps = (await db.query<{ id: string; name: string; phone: string | null }>(`SELECT id, name, data->>'phone' AS phone FROM employees WHERE active AND data->>'phone' <> ''`)).rows;
    const emp = emps.find((e) => e.phone && normalizePhone(e.phone) === phone);
    if (!emp) return null;
    const user = (await db.query<User>(`SELECT ${USER_COLUMNS} FROM users u WHERE u.employee_id = $1`, [emp.id])).rows[0];
    if (user && !user.active) return null;
    return { user: user ?? null, employee: { id: emp.id, name: emp.name } };
  };

  /** The PIN of the account behind this mobile, when this browser passed its SMS code before. */
  const pinOnThisDevice = async (req: FastifyRequest, userId: string): Promise<string | null> => {
    if (!(await isTrustedDevice(db, userId, req.cookies[DEVICE_COOKIE]))) return null;
    return (await db.query<{ pin_hash: string | null }>('SELECT pin_hash FROM users WHERE id = $1', [userId])).rows[0]?.pin_hash ?? null;
  };

  /**
   * Sign-in for everyone: their mobile and a code by SMS, then `/api/auth/phone/verify`. The answer is the
   * same whether or not the number belongs to someone, so numbers can't be probed; unknown numbers count as failures.
   * On a browser that passed this person's code before and with a PIN set, it asks for the PIN instead
   * (`/api/auth/phone/pin`) and sends nothing; `sms` asks for a code anyway (a forgotten PIN).
   */
  app.post<{ Body: { phone: string; sms?: boolean } }>('/api/auth/phone', async (req, reply) => {
    const phone = normalizePhone(String(req.body?.phone ?? ''));
    if (!phone) return reply.code(400).send({ error: 'Enter a valid mobile number.' });
    const account = `phone:${phone}`;
    if (lockedOut(req, reply, account)) return;
    const challenge = uid('lgn');
    const found = await accountForPhone(phone);
    if (!found) {
      failed(req, account);
      return { needsCode: true, challenge, phone: maskPhone(phone) };
    }
    if (found.user && !req.body?.sms && (await pinOnThisDevice(req, found.user.id))) return { needsPin: true, phone: maskPhone(phone) };
    try {
      const sent = await sendCode(db, `phone:${challenge}`, phone, found.user?.id ?? null);
      return { needsCode: true, challenge, phone: maskPhone(phone), ...sent };
    } catch (e) {
      if (e instanceof PhoneError) return reply.code(503).send({ error: e.message });
      throw e;
    }
  });

  app.post<{ Body: { challenge: string; code: string } }>('/api/auth/phone/verify', async (req, reply) => {
    const key = `phone:${String(req.body?.challenge ?? '')}`;
    if (lockedOut(req, reply, key)) return;
    let phone: string;
    try {
      ({ phone } = await checkCode(db, key, req.body?.code));
    } catch (e) {
      if (e instanceof PhoneError) {
        failed(req, key);
        return reply.code(400).send({ error: e.message });
      }
      throw e;
    }
    // Looked up again: the account may have changed while the code was on its way.
    const found = await accountForPhone(phone);
    if (!found) return reply.code(401).send({ error: 'This mobile can no longer sign in. Ask your manager.' });
    let userId = found.user?.id;
    if (!userId && found.employee) {
      // First sign-in of an employee without an account: one is made, linked to their record (no password).
      userId = uid('usr');
      await db.query('INSERT INTO users (id, email, name, password_hash, role, employee_id) VALUES ($1, $2, $3, $4, $5, $6)', [
        userId,
        `${found.employee.id}@phone.invalid`,
        found.employee.name,
        await hashPassword(newToken()),
        'employee',
        found.employee.id,
      ]);
    }
    if (!userId) return reply.code(401).send({ error: 'This mobile can no longer sign in. Ask your manager.' });
    if (!found.user) {
      // A new account: trained for a supervising position means Supervisor from the start.
      const c = await db.connect();
      try {
        await syncSupervisorRoles(db, (await loadState(c)).data);
      } finally {
        c.release();
      }
    }
    // The code proved the number is theirs.
    try {
      await db.query('UPDATE users SET phone = $2, phone_verified_at = now() WHERE id = $1', [userId, phone]);
    } catch (e) {
      if ((e as { code?: string }).code === '23505') return reply.code(409).send({ error: 'That number is already linked to another account. Ask your manager.' });
      throw e;
    }
    const user = (await db.query<User & { pinSet: boolean }>(`SELECT ${USER_COLUMNS}, u.pin_hash IS NOT NULL AS "pinSet" FROM users u WHERE u.id = $1`, [userId])).rows[0];
    const { pinSet, ...rest } = user;
    // This browser is remembered: next time the PIN is enough.
    await signIn(req, reply, rest.id, true);
    return { user: rest, pinSet };
  });

  /** Sign-in with the PIN, only on a browser that passed this person's SMS code before. */
  app.post<{ Body: { phone: string; pin: string } }>('/api/auth/phone/pin', async (req, reply) => {
    const phone = normalizePhone(String(req.body?.phone ?? ''));
    if (!phone) return reply.code(400).send({ error: 'Enter a valid mobile number.' });
    const account = `phone:${phone}`;
    if (lockedOut(req, reply, account)) return;
    const found = await accountForPhone(phone);
    const hash = found?.user ? await pinOnThisDevice(req, found.user.id) : null;
    if (!found?.user || !hash || !(await verifyPassword(String(req.body?.pin ?? ''), hash))) {
      failed(req, account);
      return reply.code(400).send({ error: 'Wrong PIN.' });
    }
    guard.succeed(clientIp(req), account);
    await signIn(req, reply, found.user.id, false);
    return { user: found.user };
  });

  /** Sets (or changes) the signed-in person's PIN: 6 digits. */
  app.post<{ Body: { pin: string } }>('/api/auth/pin', { preHandler: requireUser }, async (req, reply) => {
    const pin = String(req.body?.pin ?? '');
    if (!/^\d{6}$/.test(pin)) return reply.code(400).send({ error: 'The PIN must be 6 digits.' });
    if (/^(\d)\1{5}$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin)) {
      return reply.code(400).send({ error: 'Too easy to guess: avoid repeated or consecutive digits.' });
    }
    await db.query('UPDATE users SET pin_hash = $2 WHERE id = $1', [req.user!.id, await hashPassword(pin)]);
    return { ok: true };
  });

  /** Switches the session to another of the person's profiles (see `profilesFor`). */
  app.post<{ Body: { role: Role } }>('/api/auth/profile', { preHandler: requireUser }, async (req, reply) => {
    const own = req.user!.accountRole ?? req.user!.role;
    const role = req.body?.role;
    if (!profilesFor(own, req.user!.employeeId).includes(role)) return reply.code(403).send({ error: 'That profile is not yours' });
    if (req.user!.phoneOnly && role !== 'employee') return reply.code(403).send({ error: 'Sign in with your email and password to use this profile' });
    await db.query('UPDATE sessions SET acting_role = $2 WHERE token = $1', [req.cookies[COOKIE], role === own ? null : role]);
    return { user: await userForToken(db, req.cookies[COOKIE]) };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const token = req.cookies[COOKIE];
    if (token) await db.query('DELETE FROM sessions WHERE token = $1', [token]);
    reply.clearCookie(COOKIE, { path: '/' });
    return { ok: true };
  });

  app.post<{ Body: { current: string; next: string } }>('/api/auth/password', { preHandler: requireUser }, async (req, reply) => {
    if (!opts.passwordLogin) return reply.code(410).send({ error: 'Accounts sign in with their mobile number; there are no passwords.' });
    const { current, next } = req.body ?? ({} as never);
    if ((next ?? '').length < 8) return reply.code(400).send({ error: 'The new password needs at least 8 characters' });
    const row = (await db.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [req.user!.id])).rows[0];
    if (!(await verifyPassword(String(current ?? ''), row.password_hash))) return reply.code(400).send({ error: 'Current password is wrong' });
    await db.query('UPDATE users SET password_hash = $1 WHERE id = $2', [await hashPassword(next), req.user!.id]);
    return { ok: true };
  });

  // ---------- Users (admin) ----------
  app.get('/api/users', { preHandler: requireAdmin }, async () => {
    // `mobile`: the number on file, verified or not (it's verified at their first sign-in).
    return (await db.query<User>(`SELECT ${USER_COLUMNS}, u.phone AS mobile FROM users u ORDER BY u.name`)).rows;
  });

  /** Unique-constraint errors as messages people understand. */
  const duplicate = (e: unknown) => {
    if ((e as { code?: string }).code !== '23505') return null;
    return (e as { constraint?: string }).constraint === 'users_employee_idx' ? 'That employee already has an account' : 'That email is already used';
  };

  app.post<{ Body: { name: string; email: string; role: Role; phone?: string; password?: string; employeeId?: string | null } }>('/api/users', { preHandler: requireAdmin }, async (req, reply) => {
    const { name, email, role, password, employeeId } = req.body ?? ({} as never);
    if (!name?.trim() || !email?.includes('@') || !ROLES.includes(role)) return reply.code(400).send({ error: 'Name, valid email and role are required' });
    if (role === 'employee' && !employeeId) return reply.code(400).send({ error: 'Choose the employee this account belongs to' });
    const phone = req.body?.phone ? normalizePhone(req.body.phone) : null;
    if (req.body?.phone && !phone) return reply.code(400).send({ error: 'That mobile number is not valid' });
    const id = uid('usr');
    try {
      // No password: they sign in with this mobile (verified by the code the first time).
      await db.query('INSERT INTO users (id, email, name, password_hash, role, employee_id, phone) VALUES ($1, $2, $3, $4, $5, $6, $7)', [
        id,
        email.trim().toLowerCase(),
        name.trim(),
        await hashPassword(opts.passwordLogin && password ? password : newToken()),
        role,
        employeeId || null,
        phone,
      ]);
    } catch (e) {
      const msg = duplicate(e);
      if (msg) return reply.code(409).send({ error: msg });
      throw e;
    }
    return { id };
  });

  app.patch<{ Params: { id: string }; Body: { name?: string; role?: Role; active?: boolean; password?: string; phone?: string; employeeId?: string | null } }>(
    '/api/users/:id',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { name, role, active, password, employeeId } = req.body ?? {};
      if (req.body?.phone !== undefined) {
        const phone = normalizePhone(req.body.phone);
        if (!phone) return reply.code(400).send({ error: 'That mobile number is not valid' });
        // A new number is verified again at their next sign-in.
        try {
          await db.query('UPDATE users SET phone = $2, phone_verified_at = CASE WHEN phone = $2 THEN phone_verified_at END WHERE id = $1', [req.params.id, phone]);
        } catch (e) {
          if ((e as { code?: string }).code === '23505') return reply.code(409).send({ error: 'That number is already linked to another account' });
          throw e;
        }
      }
      if (role && !ROLES.includes(role)) return reply.code(400).send({ error: 'Unknown role' });
      if (password != null && password.length < 8) return reply.code(400).send({ error: 'Password needs at least 8 characters' });
      if (req.params.id === req.user!.id && (role && role !== 'admin' || active === false))
        return reply.code(400).send({ error: "You can't remove your own admin access" });
      try {
        await db.query(
          `UPDATE users SET name = coalesce($2, name), role = coalesce($3, role), role_from_position = CASE WHEN $3::text IS NULL THEN role_from_position ELSE false END, active = coalesce($4, active),
             password_hash = coalesce($5, password_hash), employee_id = CASE WHEN $6 THEN $7 ELSE employee_id END WHERE id = $1`,
          [req.params.id, name?.trim() || null, role ?? null, active ?? null, password ? await hashPassword(password) : null, employeeId !== undefined, employeeId || null],
        );
      } catch (e) {
        const msg = duplicate(e);
        if (msg) return reply.code(409).send({ error: msg });
        throw e;
      }
      // Signed-in sessions pick up a new role or link on their next request; a deactivated or reset account signs out.
      if (active === false || password) await db.query('DELETE FROM sessions WHERE user_id = $1', [req.params.id]);
      return { ok: true };
    },
  );

  // ---------- Roster data ----------
  app.get('/api/state', { preHandler: requireUser }, async (req) => {
    const c = await db.connect();
    try {
      const { revision, data } = await loadState(c);
      return { revision, data: viewFor(req.user!, data) };
    } finally {
      c.release();
    }
  });

  /** An employee's own shifts in an older period than their roster carries, when admins allow it. */
  app.get<{ Querystring: { period?: string } }>('/api/me/shifts', { preHandler: requireUser }, async (req, reply) => {
    const user = req.user!;
    if (!user.employeeId) return reply.code(403).send({ error: 'Your account is not linked to an employee' });
    const period = String(req.query.period ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(period)) return reply.code(400).send({ error: 'Give the period as YYYY-MM-DD' });
    const c = await db.connect();
    try {
      const { data } = await loadState(c);
      if (!portalSettings(data.settings).allowOlder) return reply.code(403).send({ error: 'Older periods are not available' });
      const start = periodOf(data, period);
      const end = periodEnd(data, start);
      return { shifts: data.shifts.filter((s) => s.employeeId === user.employeeId && s.date >= start && s.date <= end && shownToEmployee(data, s)) };
    } finally {
      c.release();
    }
  });

  /** Loads the roster and gives the employee's shifts they may see, from `from` on. */
  const calendarShifts = async (employeeId: string, from: string, to?: string) => {
    const c = await db.connect();
    try {
      const { data } = await loadState(c);
      return { data, shifts: data.shifts.filter((s) => s.employeeId === employeeId && s.date >= from && (!to || s.date <= to) && shownToEmployee(data, s)) };
    } finally {
      c.release();
    }
  };
  const sendCalendar = (reply: FastifyReply, ics: string, filename: string) =>
    reply
      .header('content-type', 'text/calendar; charset=utf-8')
      // inline: phones offer to add the events instead of only saving a file.
      .header('content-disposition', `inline; filename="${filename}"`)
      .header('cache-control', 'no-store')
      .send(ics);

  /** One shift (`shift`) or a period (`from`, `to`) of the signed-in employee, to add to a calendar. */
  app.get<{ Querystring: { shift?: string; from?: string; to?: string } }>('/api/me/calendar.ics', { preHandler: requireUser }, async (req, reply) => {
    const user = req.user!;
    if (!user.employeeId) return reply.code(403).send({ error: 'Your account is not linked to an employee' });
    const { shift, from = todayISO(), to } = req.query;
    const { data, shifts } = await calendarShifts(user.employeeId, shift ? '0000-00-00' : from, to);
    if (!portalSettings(data.settings).calendar) return reply.code(403).send({ error: 'Calendar files are turned off' });
    const list = shift ? shifts.filter((s) => s.id === shift) : shifts;
    return sendCalendar(reply, shiftsCalendar(data, list), shift ? 'shift.ics' : 'shifts.ics');
  });

  /** The employee's private calendar link; `reset` replaces it so an old shared link stops working. */
  app.post<{ Body: { reset?: boolean } }>('/api/me/calendar-link', { preHandler: requireUser }, async (req, reply) => {
    const user = req.user!;
    if (!user.employeeId) return reply.code(403).send({ error: 'Your account is not linked to an employee' });
    let token = (await db.query<{ calendar_token: string | null }>('SELECT calendar_token FROM users WHERE id = $1', [user.id])).rows[0]?.calendar_token;
    if (!token || req.body?.reset) {
      token = newToken();
      await db.query('UPDATE users SET calendar_token = $2 WHERE id = $1', [user.id, token]);
    }
    const proto = String(req.headers['x-forwarded-proto'] ?? req.protocol).split(',')[0];
    return { url: `${proto}://${req.headers.host}/api/calendar/${token}.ics` };
  });

  /** Calendar feed for subscriptions: no sign-in, the secret link is the key. Recent and upcoming shifts. */
  app.get<{ Params: { file: string } }>('/api/calendar/:file', async (req, reply) => {
    const token = req.params.file.replace(/\.ics$/, '');
    const row = (await db.query<{ employee_id: string | null }>('SELECT employee_id FROM users WHERE calendar_token = $1 AND active', [token])).rows[0];
    if (!row?.employee_id) return reply.code(404).send({ error: 'Calendar not found' });
    const { data, shifts } = await calendarShifts(row.employee_id, addDays(todayISO(), -60));
    if (!portalSettings(data.settings).calendar) return reply.code(404).send({ error: 'Calendar not found' });
    // Calendar apps fetch on their own schedule; this shows when they did and what they got.
    req.log.info({ events: shifts.length, agent: req.headers['user-agent'] }, 'calendar feed served');
    return sendCalendar(reply, shiftsCalendar(data, shifts, `My shifts · ${data.settings.businessName}`), 'shifts.ics');
  });

  async function runCommand(command: Command, user: User) {
    const out = await tx(db, async (c) => {
      // One command at a time: commands read the whole roster, so they must not interleave.
      await c.query('SELECT pg_advisory_xact_lock(42)');
      const { data: before } = await loadState(c);
      const ctx = { user: user.name, ...(user.role === 'employee' ? { employeeId: user.employeeId ?? '' } : {}) };
      const { data: after, result } = applyCommand(before, command, ctx);
      const patch = diffState(before, after);
      // The browser gets the change to what it can see, so employees never receive other people's records.
      const visible = seesEverything(user.role) ? patch : diffState(viewFor(user, before), viewFor(user, after));
      if (isEmptyPatch(patch)) return { revision: null as number | null, patch: visible, result, notifications: [] };
      await savePatch(c, patch);
      // Who is trained for a supervising position may have changed.
      const people = !!(patch.upserts.employees || patch.upserts.positions || patch.deletes.employees || patch.deletes.positions);
      return {
        revision: await bumpRevision(c),
        patch: visible,
        result,
        notifications: notificationsFor(command, before, after, result, user),
        ...(people ? { rolesFrom: after } : {}),
      };
    });
    if (out.revision != null) hub.broadcast({ revision: out.revision, by: user.id, command: command.type });
    if ('rolesFrom' in out && out.rolesFrom) await syncSupervisorRoles(db, out.rolesFrom);
    // Notifications go out after the change is saved, without holding up the response.
    for (const n of out.notifications) {
      // Held ones (for the next supervisor on duty) are pushed by the minute loop when their time comes.
      if (!n.deliverAt) void sendPush(db, n.to, n.message);
      if (n.kind) void saveStaffNotification(db, n.to, n.message, n.kind, n.link, n.deliverAt).catch((e) => app.log.warn(`Saving a notification failed: ${(e as Error).message}`));
      if (n.sms) void sendSmsTo(db, n.to, n.sms);
    }
    const { notifications: _, rolesFrom: __, ...response } = out as typeof out & { rolesFrom?: unknown };
    return response;
  }

  app.post<{ Body: { command: Command } }>('/api/commands', { preHandler: requireUser }, async (req, reply) => {
    const command = req.body?.command;
    if (!command || typeof command.type !== 'string') return reply.code(400).send({ error: 'Missing command' });
    if (!canRun(req.user!.role, command.type)) return reply.code(403).send({ error: `Your role (${req.user!.role}) can't do this` });
    if (command.type === 'reportSick' || command.type === 'attachToLeave') {
      // Documents are described by the server, not the browser, and employees can only attach their own uploads.
      const ids = (command.attachments ?? []).map((a) => a.id);
      const rows = ids.length
        ? (
            await db.query<{ id: string; name: string; type: string; size: number; created_at: Date; uploaded_by: string | null; user_id: string | null }>(
              `SELECT a.id, a.name, a.type, a.size, a.created_at, a.user_id, u.name AS uploaded_by FROM attachments a LEFT JOIN users u ON u.id = a.user_id WHERE a.id = ANY($1)`,
              [ids],
            )
          ).rows
        : [];
      const own = rows.filter((r) => readsAllDocuments(req.user!.role) || r.user_id === req.user!.id);
      if (own.length !== new Set(ids).size) return reply.code(400).send({ error: 'One of the documents was not found' });
      command.attachments = own.map(
        (r): AttachmentRef => ({ id: r.id, name: r.name, type: r.type, size: r.size, uploadedAt: r.created_at.toISOString(), ...(r.uploaded_by ? { uploadedBy: r.uploaded_by } : {}) }),
      );
    }
    let out;
    try {
      out = await runCommand(command, req.user!);
    } catch (e) {
      if (e instanceof CommandError) return reply.code(400).send({ error: e.message });
      throw e;
    }
    if (out.revision == null) {
      const c = await db.connect();
      try {
        out.revision = (await c.query<{ revision: string }>('SELECT revision FROM app_meta WHERE id = 1')).rows.map((r) => Number(r.revision))[0];
      } finally {
        c.release();
      }
    }
    return out;
  });

  // ---------- Documents ----------
  /** Uploads one document (base64 in JSON). It is linked to a leave record by a later command. */
  app.post<{ Body: { name: string; type: string; data: string } }>('/api/attachments', { preHandler: requireUser }, async (req, reply) => {
    const user = req.user!;
    if (!canRun(user.role, 'attachToLeave')) return reply.code(403).send({ error: `Your role (${user.role}) can't upload documents` });
    const { name, type, data } = req.body ?? ({} as never);
    if (!DOCUMENT_TYPES.includes(type)) return reply.code(400).send({ error: 'Upload a PDF or a photo (JPG, PNG, HEIC)' });
    const content = Buffer.from(String(data ?? ''), 'base64');
    if (!content.length) return reply.code(400).send({ error: 'The file is empty' });
    if (content.length > MAX_DOCUMENT_BYTES) return reply.code(400).send({ error: 'Files can be up to 10 MB' });
    const clean = String(name ?? 'document').replace(/[\\/\r\n"]/g, '_').slice(0, 150) || 'document';
    const id = uid('doc');
    await db.query('INSERT INTO attachments (id, user_id, employee_id, name, type, size, content) VALUES ($1, $2, $3, $4, $5, $6, $7)', [
      id,
      user.id,
      user.employeeId,
      clean,
      type,
      content.length,
      content,
    ]);
    return { id, name: clean, type, size: content.length };
  });

  app.get<{ Params: { id: string }; Querystring: { download?: string } }>('/api/attachments/:id', { preHandler: requireUser }, async (req, reply) => {
    const user = req.user!;
    const row = (
      await db.query<{ name: string; type: string; content: Buffer; user_id: string | null; employee_id: string | null }>(
        'SELECT name, type, content, user_id, employee_id FROM attachments WHERE id = $1',
        [req.params.id],
      )
    ).rows[0];
    // Employees open what they uploaded, and documents a supervisor attached to their own leave.
    const onMyLeave = async () =>
      !!user.employeeId &&
      (await db.query(`SELECT 1 FROM leaves WHERE employee_id = $1 AND data->'attachments' @> jsonb_build_array(jsonb_build_object('id', $2::text))`, [user.employeeId, req.params.id])).rowCount! > 0;
    const allowed = row && (readsAllDocuments(user.role) || row.user_id === user.id || (!!user.employeeId && row.employee_id === user.employeeId) || (await onMyLeave()));
    if (!allowed) return reply.code(404).send({ error: 'Document not found' });
    return reply
      .header('content-type', row.type)
      .header('content-disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${encodeURIComponent(row.name)}"`)
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'private, no-store')
      .send(row.content);
  });

  // ---------- Push notifications ----------
  app.get('/api/push/config', { preHandler: requireUser }, async () => ({ publicKey: (await vapidKeys(db)).publicKey }));

  app.post<{ Body: { subscription: { endpoint: string; keys: { p256dh: string; auth: string } } } }>('/api/push/subscribe', { preHandler: requireUser }, async (req, reply) => {
    const sub = req.body?.subscription;
    if (!sub?.endpoint?.startsWith('https://') || !sub.keys?.p256dh || !sub.keys?.auth) return reply.code(400).send({ error: 'Invalid subscription' });
    await saveSubscription(db, req.user!.id, sub, req.headers['user-agent']);
    return { ok: true };
  });

  app.post<{ Body: { endpoint: string } }>('/api/push/unsubscribe', { preHandler: requireUser }, async (req) => {
    await db.query('DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2', [req.body?.endpoint ?? '', req.user!.id]);
    return { ok: true };
  });

  app.post('/api/push/test', { preHandler: requireUser }, async (req) => {
    const sent = await sendPush(db, { userIds: [req.user!.id] }, { title: 'Notifications are on', body: "You'll be notified here about your roster.", url: '/', tag: 'test' });
    return { sent };
  });

  // ---------- My mobile number ----------
  app.post<{ Body: { phone: string } }>('/api/me/phone', { preHandler: requireUser }, async (req, reply) => {
    const phone = normalizePhone(req.body?.phone);
    if (!phone) return reply.code(400).send({ error: 'Enter a mobile number, e.g. 0412 345 678' });
    try {
      const r = await startVerification(db, req.user!.id, phone);
      return { phone: maskPhone(phone), ...r };
    } catch (e) {
      if (e instanceof PhoneError) return reply.code(400).send({ error: e.message });
      throw e;
    }
  });

  app.post<{ Body: { code: string } }>('/api/me/phone/verify', { preHandler: requireUser }, async (req, reply) => {
    try {
      return { phone: await confirmVerification(db, req.user!.id, req.body?.code) };
    } catch (e) {
      if (e instanceof PhoneError) return reply.code(400).send({ error: e.message });
      throw e;
    }
  });

  app.delete('/api/me/phone', { preHandler: requireUser }, async (req) => {
    await db.query('UPDATE users SET phone = NULL, phone_verified_at = NULL WHERE id = $1', [req.user!.id]);
    return { ok: true };
  });

  // ---------- Free-text sick reports ----------
  /** Reads the days of an absence from a message; the person confirms before it's recorded with `reportSick`. */
  app.post<{ Body: { text: string; today?: string } }>('/api/me/sick/interpret', { preHandler: requireUser }, async (req, reply) => {
    if (!canRun(req.user!.role, 'reportSick')) return reply.code(403).send({ error: `Your role (${req.user!.role}) can't report sick leave` });
    const text = String(req.body?.text ?? '').trim();
    if (!text) return reply.code(400).send({ error: 'Write a short message, e.g. "Sick today and tomorrow"' });
    // The browser's date, so "today" means the person's today; the server's date otherwise.
    const today = /^\d{4}-\d{2}-\d{2}$/.test(req.body?.today ?? '') ? req.body!.today! : new Date().toISOString().slice(0, 10);
    return interpretAbsence(text, today, await activeAiConfig(db));
  });

  /** Which service reads free-text sick messages (never includes keys). */
  app.get('/api/ai/status', { preHandler: requireUser }, async () => providerInfo(await activeAiConfig(db)));

  // ---------- AI service settings (admin) ----------
  app.get('/api/ai/config', { preHandler: requireAdmin }, async () => aiConfigView(db));

  app.put<{ Body: { provider?: string; model?: string; baseUrl?: string; apiKey?: string; reset?: boolean } }>('/api/ai/config', { preHandler: requireAdmin }, async (req, reply) => {
    try {
      await saveAiConfig(db, req.body ?? {}, req.user!.name);
    } catch (e) {
      if (e instanceof AiConfigError) return reply.code(400).send({ error: e.message });
      throw e;
    }
    return aiConfigView(db);
  });

  /** Tries the saved service with a sample message, saying what went wrong if it fails. */
  app.post<{ Body: { text?: string } }>('/api/ai/test', { preHandler: requireAdmin }, async (req) => {
    const today = new Date().toISOString().slice(0, 10);
    const text = String(req.body?.text ?? '').trim() || 'Estoy enfermo, no puedo ir hoy ni mañana';
    const started = Date.now();
    const out = await tryInterpret(text, today, await activeAiConfig(db));
    return { ...out, text, ms: Date.now() - started };
  });

  // ---------- SMS from people (through the SMS gateway) ----------
  const inbox = { db, run: (command: Command, user: User) => runCommand(command, user) };
  const receive = (m: Incoming) =>
    receiveSms(inbox, m)
      .then((isNew) => isNew && hub.broadcast({ sms: true }))
      .catch((e) => app.log.error(e, 'incoming SMS failed'));

  /** The gateway posts here; the signature is an HMAC of the raw body, so this route keeps the body unparsed. */
  await app.register(async (r) => {
    r.removeContentTypeParser('application/json');
    r.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));
    r.post<{ Body: Buffer }>('/api/webhooks/sms', async (req, reply) => {
      const secret = process.env.SMSGW_WEBHOOK_SECRET;
      if (!secret) return reply.code(503).send({ error: 'SMS webhook is not configured' });
      const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
      const expected = Buffer.from('sha256=' + createHmac('sha256', secret).update(raw).digest('hex'));
      const given = Buffer.from(String(req.headers['x-smsgw-signature'] ?? ''));
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return reply.code(401).send({ error: 'Invalid signature' });
      let event: { event?: string; data?: Incoming & { direction?: string } };
      try {
        event = JSON.parse(raw.toString('utf8'));
      } catch {
        return reply.code(400).send({ error: 'Invalid JSON' });
      }
      // Answer fast; the gateway retries anything slower than 10 s.
      if (event.event === 'sms.received' && event.data?.id && event.data.phone) void receive(event.data);
      return { ok: true };
    });
  });

  if (opts.smsPollSeconds && opts.smsPollSeconds > 0) {
    const startedAt = new Date();
    let busy = false;
    const poll = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        if ((await pollSms(inbox, startedAt)) > 0) hub.broadcast({ sms: true });
      } catch (e) {
        app.log.warn(`SMS polling failed: ${(e as Error).message}`);
      } finally {
        busy = false;
      }
    }, opts.smsPollSeconds * 1000);
    app.addHook('onClose', async () => clearInterval(poll));
  }

  if (opts.reminders) {
    let busy = false;
    const tick = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        const n = await runReminders(db);
        if (n) app.log.info(`Shift reminders sent to ${n} employee${n === 1 ? '' : 's'}`);
        const held = await releaseHeldNotifications(db);
        if (held) app.log.info(`${held} held notification${held === 1 ? '' : 's'} sent`);
      } catch (e) {
        app.log.warn(`Shift reminders failed: ${(e as Error).message}`);
      } finally {
        busy = false;
      }
    }, 60_000);
    app.addHook('onClose', async () => clearInterval(tick));
  }

  /** Conversations from the last 30 days, oldest message first. */
  app.get('/api/sms/conversations', { preHandler: requireStaff }, async () => {
    return (
      await db.query(
        `SELECT m.id, m.direction, m.phone, m.body, m.created_at AS "createdAt", m.status, m.data, m.sent_by AS "sentBy",
                u.name AS "userName", u.employee_id AS "employeeId"
         FROM sms_messages m LEFT JOIN users u ON u.id = m.user_id
         WHERE m.created_at > now() - interval '30 days' ORDER BY m.created_at LIMIT 1000`,
      )
    ).rows;
  });

  /** Staff reply to someone who texted in. */
  app.post<{ Body: { phone: string; body: string } }>('/api/sms/send', { preHandler: requireStaff }, async (req, reply) => {
    const phone = String(req.body?.phone ?? '');
    const body = String(req.body?.body ?? '').trim();
    if (!body) return reply.code(400).send({ error: 'Write a message' });
    if (body.length > 1600) return reply.code(400).send({ error: 'Messages can be up to 1600 characters' });
    const convo = (await db.query<{ user_id: string | null }>("SELECT user_id FROM sms_messages WHERE phone = $1 AND direction = 'in' ORDER BY created_at DESC LIMIT 1", [phone])).rows[0];
    if (!convo) return reply.code(400).send({ error: 'You can only reply to people who texted in' });
    try {
      await sendAndStore(db, phone, body, { userId: convo.user_id, sentBy: req.user!.name });
    } catch (e) {
      app.log.error(e, 'SMS reply failed');
      return reply.code(502).send({ error: `The SMS could not be sent: ${(e as Error).message}` });
    }
    hub.broadcast({ sms: true });
    return { ok: true };
  });

  // Open browsers fetch new notifications as soon as one is saved.
  const stopNotifications = onStaffNotification(() => hub.broadcast({ notification: true }));
  app.addHook('onClose', async () => void stopNotifications());

  app.get('/api/notifications', { preHandler: requireStaffAccount }, async (req) => notificationsOf(db, req.user!));
  app.post<{ Body: { ids?: string[] } }>('/api/notifications/read', { preHandler: requireStaffAccount }, async (req) => {
    await markRead(db, req.user!, Array.isArray(req.body?.ids) ? req.body.ids : undefined);
    return { ok: true };
  });

  app.get('/api/events', { preHandler: requireUser }, async (req, reply) => {
    reply.raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    reply.raw.write(': connected\n\n');
    hub.add(reply);
    req.raw.on('close', () => reply.raw.end());
    return reply;
  });

  return app;
}
