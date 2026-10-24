import cookie from '@fastify/cookie';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { CommandError, DESTRUCTIVE_COMMANDS, applyCommand, type Command } from '../src/domain/commands';
import { uid } from '../src/domain/uid';
import { ROLES, canRun, createSession, hashPassword, userForToken, verifyPassword, type Role, type User } from './auth';
import { tx, type Db } from './db';
import { bumpRevision, diffState, ensureMeta, isEmptyPatch, loadState, savePatch } from './repo';

export interface AppOptions {
  db: Db;
  cookieSecure?: boolean;
  sessionDays?: number;
  logger?: boolean;
}

const COOKIE = 'sid';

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

  const sessionDays = opts.sessionDays ?? 14;
  const setSessionCookie = (reply: FastifyReply, token: string, expires: Date) =>
    reply.setCookie(COOKIE, token, { path: '/', httpOnly: true, sameSite: 'lax', secure: !!opts.cookieSecure, expires });

  const userCount = async () => Number((await db.query<{ n: string }>('SELECT count(*) AS n FROM users')).rows[0].n);

  const requireUser = async (req: FastifyRequest, reply: FastifyReply) => {
    req.user = (await userForToken(db, req.cookies[COOKIE])) ?? undefined;
    if (!req.user) return reply.code(401).send({ error: 'Not signed in' });
  };
  const requireAdmin = async (req: FastifyRequest, reply: FastifyReply) => {
    await requireUser(req, reply);
    if (req.user && req.user.role !== 'admin') return reply.code(403).send({ error: 'Admins only' });
  };

  app.get('/api/health', async () => ({ ok: true }));

  // ---------- Auth ----------
  app.get('/api/auth/me', async (req) => {
    const user = await userForToken(db, req.cookies[COOKIE]);
    return { user, needsSetup: user ? false : (await userCount()) === 0 };
  });

  /** First run only: creates the first admin account. */
  app.post<{ Body: { name: string; email: string; password: string; demo?: boolean } }>('/api/auth/setup', async (req, reply) => {
    const { name, email, password, demo } = req.body ?? ({} as never);
    if (!name?.trim() || !email?.includes('@') || (password ?? '').length < 8)
      return reply.code(400).send({ error: 'Name, a valid email and a password of at least 8 characters are required' });
    const user = await tx(db, async (c) => {
      // Lock so two simultaneous setups can't both create an admin.
      await c.query('SELECT pg_advisory_xact_lock(1)');
      if (Number((await c.query<{ n: string }>('SELECT count(*) AS n FROM users')).rows[0].n) > 0) return null;
      const u: User = { id: uid('usr'), email: email.trim().toLowerCase(), name: name.trim(), role: 'admin', active: true };
      await c.query('INSERT INTO users (id, email, name, password_hash, role) VALUES ($1, $2, $3, $4, $5)', [u.id, u.email, u.name, await hashPassword(password), u.role]);
      return u;
    });
    if (!user) return reply.code(409).send({ error: 'Setup already done' });
    if (demo) await runCommand({ type: 'resetDemo' }, user);
    const s = await createSession(db, user.id, sessionDays);
    setSessionCookie(reply, s.token, s.expires);
    return { user };
  });

  app.post<{ Body: { email: string; password: string } }>('/api/auth/login', async (req, reply) => {
    const { email, password } = req.body ?? ({} as never);
    const row = (
      await db.query<User & { password_hash: string }>('SELECT id, email, name, role, active, password_hash FROM users WHERE email = $1', [String(email ?? '').trim().toLowerCase()])
    ).rows[0];
    if (!row || !row.active || !(await verifyPassword(String(password ?? ''), row.password_hash))) return reply.code(401).send({ error: 'Wrong email or password' });
    const s = await createSession(db, row.id, sessionDays);
    setSessionCookie(reply, s.token, s.expires);
    const { password_hash: _, ...user } = row;
    return { user };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const token = req.cookies[COOKIE];
    if (token) await db.query('DELETE FROM sessions WHERE token = $1', [token]);
    reply.clearCookie(COOKIE, { path: '/' });
    return { ok: true };
  });

  app.post<{ Body: { current: string; next: string } }>('/api/auth/password', { preHandler: requireUser }, async (req, reply) => {
    const { current, next } = req.body ?? ({} as never);
    if ((next ?? '').length < 8) return reply.code(400).send({ error: 'The new password needs at least 8 characters' });
    const row = (await db.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [req.user!.id])).rows[0];
    if (!(await verifyPassword(String(current ?? ''), row.password_hash))) return reply.code(400).send({ error: 'Current password is wrong' });
    await db.query('UPDATE users SET password_hash = $1 WHERE id = $2', [await hashPassword(next), req.user!.id]);
    return { ok: true };
  });

  // ---------- Users (admin) ----------
  app.get('/api/users', { preHandler: requireAdmin }, async () => {
    return (await db.query<User>('SELECT id, email, name, role, active FROM users ORDER BY name')).rows;
  });

  app.post<{ Body: { name: string; email: string; role: Role; password: string } }>('/api/users', { preHandler: requireAdmin }, async (req, reply) => {
    const { name, email, role, password } = req.body ?? ({} as never);
    if (!name?.trim() || !email?.includes('@') || !ROLES.includes(role) || (password ?? '').length < 8)
      return reply.code(400).send({ error: 'Name, valid email, role and a password of at least 8 characters are required' });
    const id = uid('usr');
    try {
      await db.query('INSERT INTO users (id, email, name, password_hash, role) VALUES ($1, $2, $3, $4, $5)', [id, email.trim().toLowerCase(), name.trim(), await hashPassword(password), role]);
    } catch (e) {
      if ((e as { code?: string }).code === '23505') return reply.code(409).send({ error: 'That email is already used' });
      throw e;
    }
    return { id };
  });

  app.patch<{ Params: { id: string }; Body: { name?: string; role?: Role; active?: boolean; password?: string } }>(
    '/api/users/:id',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { name, role, active, password } = req.body ?? {};
      if (role && !ROLES.includes(role)) return reply.code(400).send({ error: 'Unknown role' });
      if (password != null && password.length < 8) return reply.code(400).send({ error: 'Password needs at least 8 characters' });
      if (req.params.id === req.user!.id && (role && role !== 'admin' || active === false))
        return reply.code(400).send({ error: "You can't remove your own admin access" });
      await db.query(
        `UPDATE users SET name = coalesce($2, name), role = coalesce($3, role), active = coalesce($4, active),
           password_hash = coalesce($5, password_hash) WHERE id = $1`,
        [req.params.id, name?.trim() || null, role ?? null, active ?? null, password ? await hashPassword(password) : null],
      );
      if (active === false || password) await db.query('DELETE FROM sessions WHERE user_id = $1', [req.params.id]);
      return { ok: true };
    },
  );

  // ---------- Roster data ----------
  app.get('/api/state', { preHandler: requireUser }, async () => {
    const c = await db.connect();
    try {
      return await loadState(c);
    } finally {
      c.release();
    }
  });

  async function runCommand(command: Command, user: User) {
    const out = await tx(db, async (c) => {
      // One command at a time: commands read the whole roster, so they must not interleave.
      await c.query('SELECT pg_advisory_xact_lock(42)');
      const { data: before } = await loadState(c);
      const { data: after, result } = applyCommand(before, command, { user: user.name });
      const patch = diffState(before, after);
      if (isEmptyPatch(patch)) return { revision: null as number | null, patch, result };
      await savePatch(c, patch);
      return { revision: await bumpRevision(c), patch, result };
    });
    if (out.revision != null) hub.broadcast({ revision: out.revision, by: user.id, command: command.type });
    return out;
  }

  app.post<{ Body: { command: Command } }>('/api/commands', { preHandler: requireUser }, async (req, reply) => {
    const command = req.body?.command;
    if (!command || typeof command.type !== 'string') return reply.code(400).send({ error: 'Missing command' });
    if (!canRun(req.user!.role, command.type, DESTRUCTIVE_COMMANDS)) return reply.code(403).send({ error: `Your role (${req.user!.role}) can't do this` });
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
        out.revision = (await loadState(c)).revision;
      } finally {
        c.release();
      }
    }
    return out;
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
