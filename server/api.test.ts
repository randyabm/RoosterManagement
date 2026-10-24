import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { createPool, migrate, type Db } from './db';

const envFile = join(import.meta.dirname, '..', '.env');
if (!process.env.TEST_DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);
const url = process.env.TEST_DATABASE_URL;

// API tests need Postgres (npm run db:up). They are skipped when no test database is configured.
describe.skipIf(!url)('API', () => {
  let db: Db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const sid: Record<string, string> = {};

  const call = async (method: 'GET' | 'POST' | 'PATCH', url: string, as?: string, payload?: object) => {
    const res = await app.inject({ method, url, payload, cookies: as ? { sid: sid[as] } : undefined });
    const cookie = res.cookies.find((c) => c.name === 'sid');
    return { status: res.statusCode, body: res.body ? res.json() : null, cookie: cookie?.value };
  };
  const command = (as: string, command: object) => call('POST', '/api/commands', as, { command });

  beforeAll(async () => {
    db = createPool(url!);
    await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(db);
    app = await buildApp({ db });
  });

  afterAll(async () => {
    await app?.close();
    await db?.end();
  });

  it('asks for setup on an empty database, then creates the first admin once', async () => {
    expect((await call('GET', '/api/auth/me')).body).toEqual({ user: null, needsSetup: true });
    const r = await call('POST', '/api/auth/setup', undefined, { name: 'Admin', email: 'Admin@Example.test', password: 'test-password-1', demo: true });
    expect(r.status).toBe(200);
    expect(r.body.user).toMatchObject({ email: 'admin@example.test', role: 'admin' });
    sid.admin = r.cookie!;
    const again = await call('POST', '/api/auth/setup', undefined, { name: 'X', email: 'x@example.test', password: 'test-password-1' });
    expect(again.status).toBe(409);
  });

  it('requires a session for data', async () => {
    expect((await call('GET', '/api/state')).status).toBe(401);
    const s = await call('GET', '/api/state', 'admin');
    expect(s.status).toBe(200);
    expect(s.body.data.employees).toHaveLength(14);
  });

  it('rejects a wrong password and accepts the right one', async () => {
    expect((await call('POST', '/api/auth/login', undefined, { email: 'admin@example.test', password: 'nope-nope' })).status).toBe(401);
    expect((await call('POST', '/api/auth/login', undefined, { email: 'admin@example.test', password: 'test-password-1' })).status).toBe(200);
  });

  it('persists commands, stamps the user and bumps the revision', async () => {
    const before = (await call('GET', '/api/state', 'admin')).body.revision;
    const r = await command('admin', { type: 'addNote', date: '2026-10-24', text: 'Delivery late' });
    expect(r.status).toBe(200);
    expect(r.body.revision).toBe(before + 1);
    expect(r.body.patch.upserts.incidents[0]).toMatchObject({ summary: 'Delivery late', recordedBy: 'Admin' });
    const after = (await call('GET', '/api/state', 'admin')).body;
    expect(after.data.incidents.some((i: { summary: string }) => i.summary === 'Delivery late')).toBe(true);
  });

  it('returns command results and keeps the database equal to what the client was told', async () => {
    const r = await command('admin', { type: 'generate', periodStart: '2026-11-02' });
    expect(r.body.result.totalSlots).toBeGreaterThan(0);
    const state = (await call('GET', '/api/state', 'admin')).body.data;
    const nov = state.shifts.filter((s: { date: string }) => s.date >= '2026-11-02' && s.date <= '2026-11-15');
    expect(nov).toHaveLength(r.body.result.totalSlots);
  });

  it('enforces roles', async () => {
    expect((await call('POST', '/api/users', 'admin', { name: 'Mia', email: 'mia@example.test', role: 'manager', password: 'test-password-2' })).status).toBe(200);
    expect((await call('POST', '/api/users', 'admin', { name: 'Val', email: 'val@example.test', role: 'viewer', password: 'test-password-3' })).status).toBe(200);
    sid.manager = (await call('POST', '/api/auth/login', undefined, { email: 'mia@example.test', password: 'test-password-2' })).cookie!;
    sid.viewer = (await call('POST', '/api/auth/login', undefined, { email: 'val@example.test', password: 'test-password-3' })).cookie!;

    expect((await command('viewer', { type: 'addNote', date: '2026-10-24', text: 'x' })).status).toBe(403);
    expect((await command('manager', { type: 'addNote', date: '2026-10-24', text: 'by manager' })).status).toBe(200);
    expect((await command('manager', { type: 'clearAll' })).status).toBe(403);
    expect((await command('manager', { type: 'setSettings', patch: { minRestHours: 8 } })).status).toBe(403);
    expect((await call('GET', '/api/users', 'manager')).status).toBe(403);
  });

  it('signs a deactivated user out', async () => {
    const users = (await call('GET', '/api/users', 'admin')).body as { id: string; email: string }[];
    const val = users.find((u) => u.email === 'val@example.test')!;
    await call('PATCH', `/api/users/${val.id}`, 'admin', { active: false });
    expect((await call('GET', '/api/state', 'viewer')).status).toBe(401);
  });

  it('rejects duplicate External IDs with a readable error', async () => {
    const state = (await call('GET', '/api/state', 'admin')).body.data;
    const [a, b] = state.employees;
    expect((await command('admin', { type: 'upsertEmployee', employee: { ...a, externalId: 'E-1' } })).status).toBe(200);
    const r = await command('admin', { type: 'upsertEmployee', employee: { ...b, externalId: 'e-1' } });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/External ID "e-1" is used by more than one employee/);
  });

  it('serialises concurrent commands', async () => {
    const before = (await call('GET', '/api/state', 'admin')).body;
    const n = before.data.incidents.length;
    await Promise.all(Array.from({ length: 8 }, (_, i) => command('admin', { type: 'addNote', date: '2026-10-25', text: `parallel ${i}` })));
    const after = (await call('GET', '/api/state', 'admin')).body;
    expect(after.data.incidents.length).toBe(n + 8);
    expect(after.revision).toBe(before.revision + 8);
  });
});
