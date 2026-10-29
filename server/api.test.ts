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

  it('lets supervisors handle absences but no administrative tasks', async () => {
    expect((await call('POST', '/api/users', 'admin', { name: 'Sam', email: 'sam@example.test', role: 'supervisor', password: 'test-password-4' })).status).toBe(200);
    sid.supervisor = (await call('POST', '/api/auth/login', undefined, { email: 'sam@example.test', password: 'test-password-4' })).cookie!;
    const state = (await call('GET', '/api/state', 'supervisor')).body.data;
    expect(state.employees.length).toBeGreaterThan(1);
    const shift = state.shifts.find((x: { employeeId: string | null; date: string }) => x.employeeId && x.date === '2026-11-03');
    const r = await command('supervisor', { type: 'reportAbsence', shiftId: shift.id, leaveType: 'personal' });
    expect(r.status).toBe(200);
    const other = state.employees.find((e: { id: string; skills: string[] }) => e.id !== shift.employeeId && e.skills.includes(shift.positionId));
    expect((await command('supervisor', { type: 'assign', shiftId: shift.id, employeeId: other.id })).status).toBe(200);
    for (const forbidden of [
      { type: 'generate', periodStart: '2026-11-02' },
      { type: 'publish', periodStart: '2026-11-02' },
      { type: 'deleteShift', id: shift.id },
      { type: 'upsertEmployee', employee: state.employees[0] },
      { type: 'setHolidays', holidays: [] },
      { type: 'deleteIncident', id: 'x' },
    ])
      expect((await command('supervisor', forbidden)).status).toBe(403);
    expect((await call('GET', '/api/users', 'supervisor')).status).toBe(403);
  });

  it('shows employees only their own records and lets them report sick with a certificate', async () => {
    const all = (await call('GET', '/api/state', 'admin')).body.data;
    const me = all.shifts.find((x: { employeeId: string | null; date: string }) => x.employeeId && x.date === '2026-11-05').employeeId as string;
    expect((await call('POST', '/api/users', 'admin', { name: 'Emp', email: 'emp@example.test', role: 'employee', password: 'test-password-5' })).status).toBe(400);
    expect((await call('POST', '/api/users', 'admin', { name: 'Emp', email: 'emp@example.test', role: 'employee', password: 'test-password-5', employeeId: me })).status).toBe(200);
    const dup = await call('POST', '/api/users', 'admin', { name: 'Emp2', email: 'emp2@example.test', role: 'employee', password: 'test-password-5', employeeId: me });
    expect(dup.status).toBe(409);
    expect(dup.body.error).toMatch(/already has an account/);
    const login = await call('POST', '/api/auth/login', undefined, { email: 'emp@example.test', password: 'test-password-5' });
    expect(login.body.user).toMatchObject({ role: 'employee', employeeId: me });
    sid.employee = login.cookie!;

    const mine = (await call('GET', '/api/state', 'employee')).body.data;
    expect(mine.employees.map((e: { id: string }) => e.id)).toEqual([me]);
    expect(mine.shifts.length).toBeGreaterThan(0);
    expect(mine.shifts.every((x: { employeeId: string }) => x.employeeId === me)).toBe(true);
    expect(mine.versions).toEqual([]);
    expect((await command('employee', { type: 'addNote', date: '2026-11-05', text: 'x' })).status).toBe(403);

    // Upload a certificate, then report two days sick with it.
    const pdf = Buffer.from('%PDF-1.4 test certificate').toString('base64');
    expect((await call('POST', '/api/attachments', 'employee', { name: 'x.exe', type: 'application/x-msdownload', data: pdf })).status).toBe(400);
    const up = await call('POST', '/api/attachments', 'employee', { name: 'certificate.pdf', type: 'application/pdf', data: pdf });
    expect(up.status).toBe(200);
    const r = await command('employee', { type: 'reportSick', employeeId: 'someone-else', from: '2026-11-05', to: '2026-11-06', attachments: [{ id: up.body.id, name: 'renamed.pdf', type: 'text/html', size: 1 }] });
    expect(r.status).toBe(200);
    const leave = r.body.patch.upserts.leaves[0];
    expect(leave).toMatchObject({ employeeId: me, type: 'personal', start: '2026-11-05', end: '2026-11-06', certificateRequired: true, reportedBy: 'Emp' });
    expect(leave.attachments[0]).toMatchObject({ id: up.body.id, name: 'certificate.pdf', type: 'application/pdf', uploadedBy: 'Emp' });
    // The released shifts are no longer theirs, so the patch removes them from the employee's view.
    expect(r.body.patch.deletes.shifts.length).toBe(r.body.result.vacated.length);
    expect(r.body.result.vacated.length).toBeGreaterThan(0);

    const doc = await app.inject({ method: 'GET', url: `/api/attachments/${up.body.id}`, cookies: { sid: sid.employee } });
    expect(doc.statusCode).toBe(200);
    expect(doc.headers['content-type']).toBe('application/pdf');
    expect((await app.inject({ method: 'GET', url: `/api/attachments/${up.body.id}`, cookies: { sid: sid.supervisor } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: `/api/attachments/${up.body.id}`, cookies: { sid: sid.manager } })).statusCode).toBe(200);

    // Someone else's document can't be seen or attached.
    const other = await call('POST', '/api/attachments', 'supervisor', { name: 'note.pdf', type: 'application/pdf', data: pdf });
    expect((await app.inject({ method: 'GET', url: `/api/attachments/${other.body.id}`, cookies: { sid: sid.employee } })).statusCode).toBe(404);
    expect((await command('employee', { type: 'attachToLeave', leaveId: leave.id, attachments: [{ id: other.body.id }] })).status).toBe(400);
    // Once a supervisor attaches it to the employee's leave, they can open it.
    expect((await command('supervisor', { type: 'attachToLeave', leaveId: leave.id, attachments: [{ id: other.body.id }] })).status).toBe(200);
    expect((await app.inject({ method: 'GET', url: `/api/attachments/${other.body.id}`, cookies: { sid: sid.employee } })).statusCode).toBe(200);
    // And nobody else's leave is reachable.
    const foreign = all.leaves.find((l: { employeeId: string }) => l.employeeId !== me);
    if (foreign) expect((await command('employee', { type: 'attachToLeave', leaveId: foreign.id, attachments: [{ id: up.body.id }] })).status).toBe(400);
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
