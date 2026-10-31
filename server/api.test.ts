import { createHmac } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { RosterIndex, isOk } from '../src/domain/rules';
import { addDays, todayISO } from '../src/domain/dates';
import { isPublished, periodEnd, periodOf } from '../src/domain/history';
import { portalWindowStart } from '../src/domain/portal';
import type { AppData, Employee, Shift } from '../src/domain/types';
import { buildApp } from './app';
import { runReminders } from './reminders';
import { releaseHeldNotifications, saveStaffNotification } from './staffNotifications';
import { createPool, migrate, type Db } from './db';

const envFile = join(import.meta.dirname, '..', '.env');
if (!process.env.TEST_DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);
const url = process.env.TEST_DATABASE_URL;
// Tests use the built-in rules to read sick messages, never a paid AI service.
process.env.SICK_INTERPRETER = 'rules';
// Never text real phones from tests: the gateway is only used where a test stubs it.
for (const k of ['SMSGW_URL', 'SMSGW_API_KEY', 'SMSGW_WEBHOOK_SECRET', 'SMSGW_POLL_SECONDS']) delete process.env[k];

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
    app = await buildApp({ db, passwordLogin: true });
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
    // Someone not trained for the supervising position, who stays an Employee account.
    const supervisors = new Set((all.employees as Employee[]).filter((e) => e.skills.includes('pos_sup')).map((e) => e.id));
    const me = all.shifts.find((x: { employeeId: string | null; date: string }) => x.employeeId && x.date === '2026-11-05' && !supervisors.has(x.employeeId)).employeeId as string;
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
    // Which periods are published, never anyone's shifts.
    expect(mine.versions.every((v: { shifts: unknown[] }) => v.shifts.length === 0)).toBe(true);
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
    // The released shifts are no longer theirs, so the patch removes those they could see from their view.
    const seen = new Set(mine.shifts.map((x: { id: string }) => x.id));
    expect([...(r.body.patch.deletes.shifts ?? [])].sort()).toEqual(r.body.result.vacated.filter((id: string) => seen.has(id)).sort());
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

  it('offers a shift to an employee, who sees it and accepts it', async () => {
    const all = (await call('GET', '/api/state', 'admin')).body.data;
    // Someone who could take a shift without breaking a rule (once it's vacant).
    const idx = new RosterIndex(all);
    let pick: { emp: Employee; x: Shift } | undefined;
    for (const emp of all.employees as Employee[])
      for (const x of all.shifts as Shift[])
        if (!pick && x.employeeId && x.employeeId !== emp.id && !x.training && isOk(idx.evaluate(emp, { ...x, employeeId: null }, 'max'))) pick = { emp, x };
    expect(pick).toBeDefined();
    const { emp, x } = pick!;
    const linked = (await call('GET', '/api/users', 'admin')).body.some((u: { employeeId: string | null }) => u.employeeId === emp.id);
    if (!linked) expect((await call('POST', '/api/users', 'admin', { name: emp.name, email: 'taker@example.test', role: 'employee', password: 'test-password-6', employeeId: emp.id })).status).toBe(200);
    sid.taker = (await call('POST', '/api/auth/login', undefined, { email: linked ? 'emp@example.test' : 'taker@example.test', password: linked ? 'test-password-5' : 'test-password-6' })).cookie!;

    expect((await command('supervisor', { type: 'assign', shiftId: x.id, employeeId: null })).status).toBe(200);
    expect((await command('taker', { type: 'offerShift', shiftId: x.id, employeeIds: [emp.id] })).status).toBe(403);
    expect((await command('supervisor', { type: 'offerShift', shiftId: x.id, employeeIds: [emp.id] })).status).toBe(200);

    const mine = (await call('GET', '/api/state', 'taker')).body.data;
    expect(mine.shifts.find((s: { id: string }) => s.id === x.id)).toMatchObject({ employeeId: null, offer: { to: [emp.id] } });
    const r = await command('taker', { type: 'acceptOffer', shiftId: x.id });
    expect(r.body.error).toBeUndefined();
    expect(r.body.patch.upserts.shifts[0]).toMatchObject({ id: x.id, employeeId: emp.id });
    expect((await command('taker', { type: 'acceptOffer', shiftId: x.id })).status).toBe(400);
  });

  it('verifies a mobile number with a code', async () => {
    expect((await call('POST', '/api/me/phone', 'employee', { phone: '12' })).status).toBe(400);
    const start = await call('POST', '/api/me/phone', 'employee', { phone: '0412 345 678' });
    expect(start.status).toBe(200);
    expect(start.body.phone).toBe('+61412•••678');
    expect(start.body.devCode).toMatch(/^\d{6}$/);
    const wrong = start.body.devCode === '000000' ? '111111' : '000000';
    expect((await call('POST', '/api/me/phone/verify', 'employee', { code: wrong })).body.error).toMatch(/not right/);
    const ok = await call('POST', '/api/me/phone/verify', 'employee', { code: start.body.devCode });
    expect(ok.body.phone).toBe('+61412345678');
    expect((await call('GET', '/api/auth/me', 'employee')).body.user.phone).toBe('+61412345678');
    // The same number can't be verified on another account.
    const other = await call('POST', '/api/me/phone', 'supervisor', { phone: '+61412345678' });
    expect((await call('POST', '/api/me/phone/verify', 'supervisor', { code: other.body.devCode })).body.error).toMatch(/another account/);
  });

  it('verifies through the SMS gateway when it is configured', async () => {
    const calls: { path: string; body: { to: string; code?: string; template?: string } }[] = [];
    const reply = (status: number, body: object) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    vi.stubEnv('SMSGW_URL', 'https://sms-gateway.example.test/');
    vi.stubEnv('SMSGW_API_KEY', 'sk_test');
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname;
      const body = JSON.parse(String(init.body));
      calls.push({ path, body });
      expect(new Headers(init.headers).get('authorization')).toBe('Bearer sk_test');
      if (path === '/v1/otp/send') return calls.filter((c) => c.path === path).length > 1 ? reply(429, { error: { code: 'otp_cooldown', message: 'Espera 18 s' } }) : reply(202, { id: 'otp_1', expiresAt: '' });
      return reply(200, body.code === '482913' ? { valid: true } : { valid: false, reason: 'invalid_code', attemptsRemaining: 3 });
    });
    try {
      const start = await call('POST', '/api/me/phone', 'supervisor', { phone: '0498 765 432' });
      expect(start.body).toEqual({ phone: '+61498•••432', delivery: 'sent' });
      expect(calls[0]).toMatchObject({ path: '/v1/otp/send', body: { to: '+61498765432' } });
      expect(calls[0].body.template).toContain('{code}');
      expect((await call('POST', '/api/me/phone', 'supervisor', { phone: '0498 765 432' })).body.error).toBe('Espera 18 s');
      expect((await call('POST', '/api/me/phone/verify', 'supervisor', { code: '000000' })).body.error).toMatch(/not right.*3 tries left/);
      expect((await call('POST', '/api/me/phone/verify', 'supervisor', { code: '482913' })).body.phone).toBe('+61498765432');
      expect(calls.at(-1)).toMatchObject({ path: '/v1/otp/verify', body: { to: '+61498765432', code: '482913' } });
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  it('takes sick reports by SMS through the gateway webhook, confirmed with YES', async () => {
    const sent: { to: string; body: string }[] = [];
    vi.stubEnv('SMSGW_URL', 'https://sms-gateway.example.test');
    vi.stubEnv('SMSGW_API_KEY', 'sk_test');
    vi.stubEnv('SMSGW_WEBHOOK_SECRET', 'whsec_test');
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      sent.push(body);
      return new Response(JSON.stringify({ id: `msg_out_${sent.length}` }), { status: 202, headers: { 'content-type': 'application/json' } });
    });
    const sign = (raw: string, secret = 'whsec_test') => 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex');
    const hook = (data: object, secret?: string) => {
      const raw = JSON.stringify({ event: 'sms.received', data: { direction: 'inbound', status: 'received', createdAt: new Date().toISOString(), ...data }, timestamp: '' });
      return app.inject({ method: 'POST', url: '/api/webhooks/sms', payload: raw, headers: { 'content-type': 'application/json', 'x-smsgw-signature': sign(raw, secret) } });
    };
    const statusOf = async (id: string) => (await db.query<{ status: string }>('SELECT status FROM sms_messages WHERE id = $1', [id])).rows[0]?.status;
    const until = async (check: () => Promise<boolean>) => {
      for (let i = 0; i < 100 && !(await check()); i++) await new Promise((r) => setTimeout(r, 20));
    };
    try {
      expect((await hook({ id: 'in_bad', phone: '+61412345678', body: 'hola' }, 'wrong')).statusCode).toBe(401);

      // The employee's verified number (0412 345 678), written in the gateway's own format.
      expect((await hook({ id: 'in_1', phone: '0412345678', body: 'Estoy enfermo, no puedo ir hoy ni mañana' })).statusCode).toBe(200);
      await until(async () => (await statusOf('in_1')) === 'awaiting');
      expect(await statusOf('in_1')).toBe('awaiting');
      await until(async () => sent.length === 1);
      expect(sent[0].to).toBe('+61412345678');
      expect(sent[0].body).toMatch(/^Roster: baja por enfermedad .* Responde SI/);

      // Webhook retries are ignored.
      await hook({ id: 'in_1', phone: '0412345678', body: 'Estoy enfermo, no puedo ir hoy ni mañana' });
      expect(sent).toHaveLength(1);

      const employeeId = (await call('GET', '/api/auth/me', 'employee')).body.user.employeeId;
      const leavesBefore = (await db.query('SELECT 1 FROM leaves WHERE employee_id = $1', [employeeId])).rowCount!;
      await hook({ id: 'in_2', phone: '+61412345678', body: 'Sí' });
      await until(async () => (await statusOf('in_1')) === 'recorded');
      expect(await statusOf('in_1')).toBe('recorded');
      expect((await db.query('SELECT 1 FROM leaves WHERE employee_id = $1', [employeeId])).rowCount).toBe(leavesBefore + 1);
      await until(async () => sent.length === 2);
      expect(sent[1].body).toMatch(/^Roster: registrado/);

      // Strangers are kept for staff, without a reply.
      await hook({ id: 'in_3', phone: '+61400000001', body: 'Who is this?' });
      await until(async () => (await statusOf('in_3')) === 'unknown_sender');
      expect(await statusOf('in_3')).toBe('unknown_sender');
      expect(sent).toHaveLength(2);

      const convos = await call('GET', '/api/sms/conversations', 'supervisor');
      expect(convos.body.map((m: { id: string }) => m.id)).toEqual(expect.arrayContaining(['in_1', 'in_2', 'in_3', 'msg_out_1', 'msg_out_2']));
      expect((await call('GET', '/api/sms/conversations', 'employee')).status).toBe(403);
      expect((await call('POST', '/api/sms/send', 'supervisor', { phone: '+61400000001', body: 'This is the roster line' })).body).toEqual({ ok: true });
      expect(sent[2]).toEqual({ to: '+61400000001', body: 'This is the roster line' });
      expect((await call('POST', '/api/sms/send', 'supervisor', { phone: '+61499999999', body: 'hi' })).status).toBe(400);
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  it('reads the days from a free-text sick message', async () => {
    const r = await call('POST', '/api/me/sick/interpret', 'employee', { text: 'Estoy enfermo, no voy hoy ni mañana', today: '2026-10-29' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ from: '2026-10-29', to: '2026-10-30', isAbsence: true });
    expect((await call('POST', '/api/me/sick/interpret', 'viewer', { text: 'sick' })).status).toBe(401);
  });

  it('lets admins set the AI service and key from the app, without ever returning the key', async () => {
    expect((await call('GET', '/api/ai/config', 'supervisor')).status).toBe(403);
    expect((await app.inject({ method: 'PUT', url: '/api/ai/config', payload: { provider: 'rules' }, cookies: { sid: sid.supervisor } })).statusCode).toBe(403);
    const save = async (body: object) => {
      const r = await app.inject({ method: 'PUT', url: '/api/ai/config', payload: body, cookies: { sid: sid.admin } });
      return { status: r.statusCode, body: r.json() };
    };
    expect((await call('GET', '/api/ai/config', 'admin')).body).toMatchObject({ source: 'environment', provider: 'rules' });
    expect((await save({ provider: 'openai', model: '', baseUrl: 'https://api.deepseek.com' })).body.error).toMatch(/model/);
    expect((await save({ provider: 'openai', model: 'deepseek-chat', baseUrl: 'http://evil.example.com' })).body.error).toMatch(/https/);

    process.env.APP_SECRET = 'test-secret';
    const saved = await save({ provider: 'openai', model: 'deepseek-chat', baseUrl: 'https://api.deepseek.com', apiKey: 'sk-test-1234567890abcd' });
    expect(saved.body).toMatchObject({ source: 'settings', provider: 'openai', model: 'deepseek-chat', hasKey: true, keyHint: 'abcd', encrypted: true, updatedBy: 'Admin' });
    expect(JSON.stringify(saved.body)).not.toContain('sk-test');
    const raw = (await db.query("SELECT value::text AS v FROM server_keys WHERE name = 'ai_config'")).rows[0].v as string;
    expect(raw).not.toContain('sk-test');
    expect((await call('GET', '/api/ai/status', 'employee')).body).toEqual({ provider: 'openai', model: 'deepseek-chat', host: 'api.deepseek.com' });

    // The test button and the employees' interpreter use the saved key.
    const seen: { url: string; auth?: string }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      seen.push({ url, auth: (init.headers as Record<string, string>).authorization });
      const content = JSON.stringify({ is_absence: true, first_day: '2026-10-29', last_day: '2026-10-30', reason: 'gripe', clear: true, question: '' });
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
    });
    try {
      const t = await call('POST', '/api/ai/test', 'admin', {});
      expect(t.body.result).toMatchObject({ source: 'ai', note: 'gripe' });
      expect(seen[0]).toEqual({ url: 'https://api.deepseek.com/chat/completions', auth: 'Bearer sk-test-1234567890abcd' });
      const r = await call('POST', '/api/me/sick/interpret', 'employee', { text: 'con gripe hoy y mañana', today: '2026-10-29' });
      expect(r.body).toMatchObject({ source: 'ai', from: '2026-10-29', to: '2026-10-30' });
    } finally {
      vi.unstubAllGlobals();
    }

    // Keeping the key on re-save; dropping it when the service changes; removing it explicitly.
    expect((await save({ provider: 'openai', model: 'deepseek-reasoner', baseUrl: 'https://api.deepseek.com' })).body.hasKey).toBe(true);
    expect((await save({ provider: 'openai', model: 'x/y', baseUrl: 'https://openrouter.ai/api/v1' })).body.hasKey).toBe(false);
    expect((await save({ provider: 'anthropic', apiKey: 'sk-ant-zzzz9999' })).body).toMatchObject({ provider: 'anthropic', keyHint: '9999' });
    expect((await save({ provider: 'anthropic', apiKey: '' })).body.hasKey).toBe(false);
    expect((await save({ reset: true })).body).toMatchObject({ source: 'environment', provider: 'rules' });
    delete process.env.APP_SECRET;
  });

  it('serves the push key and validates subscriptions', async () => {
    const cfg = await call('GET', '/api/push/config', 'employee');
    expect(cfg.body.publicKey).toMatch(/^[A-Za-z0-9_-]{80,}$/);
    expect((await call('POST', '/api/push/subscribe', 'employee', { subscription: { endpoint: 'http://evil', keys: {} } })).status).toBe(400);
    const ok = await call('POST', '/api/push/subscribe', 'employee', { subscription: { endpoint: 'https://push.example.test/abc', keys: { p256dh: 'x', auth: 'y' } } });
    expect(ok.status).toBe(200);
  });

  it('serialises concurrent commands', async () => {
    const before = (await call('GET', '/api/state', 'admin')).body;
    const n = before.data.incidents.length;
    await Promise.all(Array.from({ length: 8 }, (_, i) => command('admin', { type: 'addNote', date: '2026-10-25', text: `parallel ${i}` })));
    const after = (await call('GET', '/api/state', 'admin')).body;
    expect(after.data.incidents.length).toBe(n + 8);
    expect(after.revision).toBe(before.revision + 8);
  });

  it('asks for an SMS code when someone with a verified mobile signs in on a new device', async () => {
    const login = () => app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'emp@example.test', password: 'test-password-5' }, cookies });
    let cookies: Record<string, string> = {};
    const first = await login();
    expect(first.json()).toMatchObject({ needsCode: true, phone: '+61412•••678' });
    expect(first.cookies.find((c) => c.name === 'sid')).toBeUndefined();
    const { challenge, devCode } = first.json();
    const verify = (code: string) => app.inject({ method: 'POST', url: '/api/auth/login/verify', payload: { challenge, code } });
    expect((await verify(devCode === '000000' ? '111111' : '000000')).json().error).toMatch(/not right/);
    const ok = await verify(devCode);
    expect(ok.json().user.email).toBe('emp@example.test');
    expect((await verify(devCode)).statusCode).toBe(400); // used up
    cookies = { dev: ok.cookies.find((c) => c.name === 'dev')!.value };
    // The remembered browser goes straight in.
    const again = await login();
    expect(again.json().user.email).toBe('emp@example.test');
    expect(again.cookies.find((c) => c.name === 'sid')).toBeDefined();
  });

  /** Employees not linked to any account yet. */
  const unlinkedEmployees = async () => {
    const linked = new Set((await call('GET', '/api/users', 'admin')).body.map((u: { employeeId: string | null }) => u.employeeId));
    return ((await call('GET', '/api/state', 'admin')).body.data.employees as Employee[]).filter((e) => e.active && !linked.has(e.id));
  };
  const phoneSignIn = async (phone: string) => {
    const start = await call('POST', '/api/auth/phone', undefined, { phone });
    const verify = await app.inject({ method: 'POST', url: '/api/auth/phone/verify', payload: { challenge: start.body.challenge, code: start.body.devCode ?? '000000' } });
    return { start: start.body, status: verify.statusCode, body: verify.json(), cookie: verify.cookies.find((c) => c.name === 'sid')?.value };
  };

  it('signs an employee in with only their mobile, making their account the first time', async () => {
    const [emp] = await unlinkedEmployees();
    expect((await command('admin', { type: 'upsertEmployee', employee: { ...emp, phone: '0412 000 111' } })).status).toBe(200);
    const r = await phoneSignIn('+61 412 000 111');
    expect(r.start).toMatchObject({ needsCode: true, phone: '+61412•••111' });
    expect(r.status).toBe(200);
    expect(r.body.user).toMatchObject({ role: 'employee', employeeId: emp.id, name: emp.name, phone: '+61412000111' });
    sid.phoneEmp = r.cookie!;
    expect((await call('GET', '/api/auth/me', 'phoneEmp')).body.user).toMatchObject({ role: 'employee', employeeId: emp.id });
    // The second time the same account is used.
    expect((await phoneSignIn('0412000111')).body.user.id).toBe(r.body.user.id);
  });

  it('signs in with a PIN, without texting a code, only on a device that passed the code before', async () => {
    const [emp] = await unlinkedEmployees();
    expect((await command('admin', { type: 'upsertEmployee', employee: { ...emp, phone: '0412 000 555' } })).status).toBe(200);
    const post = (url: string, payload: object, cookies: Record<string, string> = {}) => app.inject({ method: 'POST', url, payload, cookies });
    const first = await phoneSignIn('0412000555');
    expect(first.body.pinSet).toBe(false);
    const sidCookie = first.cookie!;

    // Passing the code remembers the browser; a PIN is set while signed in.
    const start = await post('/api/auth/phone', { phone: '0412000555' });
    const verify = await post('/api/auth/phone/verify', { challenge: start.json().challenge, code: start.json().devCode });
    const device = { dev: verify.cookies.find((c) => c.name === 'dev')!.value };
    expect((await post('/api/auth/pin', { pin: '111111' }, { sid: sidCookie })).statusCode).toBe(400);
    expect((await post('/api/auth/pin', { pin: '123456' }, { sid: sidCookie })).statusCode).toBe(400);
    expect((await post('/api/auth/pin', { pin: '4821' }, { sid: sidCookie })).statusCode).toBe(400);
    expect((await post('/api/auth/pin', { pin: '482193' })).statusCode).toBe(401);
    expect((await post('/api/auth/pin', { pin: '482193' }, { sid: sidCookie })).statusCode).toBe(200);

    // On that device: asked for the PIN, nothing texted.
    const again = await post('/api/auth/phone', { phone: '0412000555' }, device);
    expect(again.json()).toEqual({ needsPin: true, phone: '+61412•••555' });
    expect((await post('/api/auth/phone/pin', { phone: '0412000555', pin: '000000' }, device)).statusCode).toBe(400);
    const ok = await post('/api/auth/phone/pin', { phone: '0412 000 555', pin: '482193' }, device);
    expect(ok.statusCode).toBe(200);
    expect(ok.json().user).toMatchObject({ employeeId: emp.id });
    expect(ok.cookies.find((c) => c.name === 'sid')).toBeDefined();
    // A forgotten PIN: a code anyway, and the answer says a PIN is set.
    expect((await post('/api/auth/phone', { phone: '0412000555', sms: true }, device)).json()).toMatchObject({ needsCode: true });
    expect((await phoneSignIn('0412000555')).body.pinSet).toBe(true);

    // Anywhere else the PIN is useless: a code is texted, and the PIN is refused.
    expect((await post('/api/auth/phone', { phone: '0412000555' })).json()).toMatchObject({ needsCode: true });
    expect((await post('/api/auth/phone/pin', { phone: '0412000555', pin: '482193' })).statusCode).toBe(400);
  });

  it('keeps a session in use from expiring', async () => {
    await db.query("UPDATE sessions SET expires_at = now() + interval '2 days' WHERE token = $1", [sid.phoneEmp]);
    const me = await call('GET', '/api/auth/me', 'phoneEmp');
    expect(me.cookie).toBe(sid.phoneEmp);
    const left = (await db.query<{ days: number }>('SELECT extract(day FROM expires_at - now())::int AS days FROM sessions WHERE token = $1', [sid.phoneEmp])).rows[0];
    expect(left.days).toBeGreaterThanOrEqual(89);
    // Renewed at most once a day.
    expect((await call('GET', '/api/auth/me', 'phoneEmp')).cookie).toBeUndefined();
  });

  it('answers the same for unknown mobiles and never signs them in', async () => {
    const r = await phoneSignIn('0499 999 999');
    expect(r.start).toMatchObject({ needsCode: true, phone: '+61499•••999' });
    expect(r.start.devCode).toBeUndefined();
    expect(r.status).toBe(400);
    expect(r.cookie).toBeUndefined();
    expect((await call('POST', '/api/auth/phone', undefined, { phone: 'abc' })).status).toBe(400);
  });

  it('signs staff in with their mobile too, with all their profiles', async () => {
    const [emp] = await unlinkedEmployees();
    const mia = (await call('GET', '/api/users', 'admin')).body.find((u: { email: string }) => u.email === 'mia@example.test');
    expect((await call('PATCH', `/api/users/${mia.id}`, 'admin', { employeeId: emp.id })).status).toBe(200);
    expect((await command('admin', { type: 'upsertEmployee', employee: { ...emp, phone: '0412 000 222' } })).status).toBe(200);

    const login = await call('POST', '/api/auth/login', undefined, { email: 'mia@example.test', password: 'test-password-2' });
    expect(login.body.user).toMatchObject({ role: 'manager', employeeId: emp.id });
    sid.mia = login.cookie!;
    const asEmployee = await call('POST', '/api/auth/profile', 'mia', { role: 'employee' });
    expect(asEmployee.body.user).toMatchObject({ role: 'employee', accountRole: 'manager' });
    expect((await command('mia', { type: 'addNote', date: '2026-10-24', text: 'x' })).status).toBe(403);
    expect((await call('POST', '/api/auth/profile', 'mia', { role: 'admin' })).status).toBe(403);
    expect((await call('POST', '/api/auth/profile', 'mia', { role: 'manager' })).body.user.role).toBe('manager');
    expect((await command('mia', { type: 'addNote', date: '2026-10-24', text: 'back as manager' })).status).toBe(200);

    const phone = await phoneSignIn('0412000222');
    expect(phone.body.user).toMatchObject({ id: mia.id, role: 'manager', employeeId: emp.id });
    expect(phone.body.user.phoneOnly).toBeUndefined();
    sid.miaPhone = phone.cookie!;
    expect((await call('POST', '/api/auth/profile', 'miaPhone', { role: 'employee' })).body.user.role).toBe('employee');
    expect((await call('POST', '/api/auth/profile', 'miaPhone', { role: 'manager' })).body.user.role).toBe('manager');

    // An admin adds a staff member with only a mobile: they sign in with it, which verifies it.
    expect((await call('POST', '/api/users', 'admin', { name: 'Sky', email: 'sky@example.test', role: 'supervisor', phone: '0412 000 333' })).status).toBe(200);
    const sky = await phoneSignIn('0412000333');
    expect(sky.body.user).toMatchObject({ name: 'Sky', role: 'supervisor', phone: '+61412000333' });
    const listed = (await call('GET', '/api/users', 'admin')).body.find((u: { email: string }) => u.email === 'sky@example.test');
    expect(listed).toMatchObject({ mobile: '+61412000333', phone: '+61412000333' });
  });

  it('gives employees their published periods from the window admins chose, and older ones on request', async () => {
    const full = (await call('GET', '/api/state', 'admin')).body.data as AppData;
    const me = (await call('GET', '/api/auth/me', 'employee')).body.user.employeeId as string;
    const expected = (d: AppData) => {
      const from = portalWindowStart(d, todayISO());
      return d.shifts.filter((s) => s.employeeId === me && s.date >= from && isPublished(d, s.date)).map((s) => s.id).sort();
    };
    const mine = async () => ((await call('GET', '/api/state', 'employee')).body.data as AppData).shifts.filter((s) => s.employeeId === me).map((s) => s.id).sort();
    expect(await mine()).toEqual(expected(full));
    const view = (await call('GET', '/api/state', 'employee')).body.data as AppData;
    expect(view.versions.every((v) => v.shifts.length === 0)).toBe(true);

    // A shift in an unpublished period stays hidden until admins show drafts.
    const unpublished = addDays(periodOf(full, todayISO()), full.settings.periodDays * 6);
    const pos = full.positions[0].id;
    const added = await command('admin', { type: 'addShift', shift: { date: unpublished, start: '09:00', end: '13:00', positionId: pos, employeeId: me } });
    expect(added.status).toBe(200);
    const draft = (added.body.patch.upserts.shifts as Shift[]).find((s) => s.date === unpublished)!.id;
    expect(await mine()).not.toContain(draft);
    await command('admin', { type: 'setSettings', patch: { portal: { showDrafts: true } } });
    expect(await mine()).toContain(draft);

    // Older periods come from /api/me/shifts, only their own and only while admins allow it.
    const old = addDays(portalWindowStart(full, todayISO()), -full.settings.periodDays);
    const r = await call('GET', `/api/me/shifts?period=${old}`, 'employee');
    expect(r.status).toBe(200);
    expect(r.body.shifts.every((s: Shift) => s.employeeId === me && s.date >= old && s.date <= periodEnd(full, old))).toBe(true);
    expect((await call('GET', '/api/me/shifts?period=yesterday', 'employee')).status).toBe(400);
    await command('admin', { type: 'setSettings', patch: { portal: { allowOlder: false } } });
    expect((await call('GET', `/api/me/shifts?period=${old}`, 'employee')).status).toBe(403);
    await command('admin', { type: 'setSettings', patch: { portal: {} } });
  });

  it('lets a student report a course break from their account', async () => {
    const me = (await call('GET', '/api/auth/me', 'employee')).body.user.employeeId as string;
    const start = addDays(todayISO(), 7);
    const end = addDays(start, 14);
    const notStudent = await command('employee', { type: 'reportCourseBreak', start, end });
    expect(notStudent.status).toBe(400);
    expect(notStudent.body.error).toMatch(/student visa/);
    const emp = ((await call('GET', '/api/state', 'admin')).body.data as AppData).employees.find((e) => e.id === me)!;
    expect((await command('admin', { type: 'upsertEmployee', employee: { ...emp, student: { breaks: [] } } })).status).toBe(200);
    const r = await command('employee', { type: 'reportCourseBreak', employeeId: 'someone-else', start, end, note: 'Uni break' });
    expect(r.status).toBe(200);
    const saved = ((await call('GET', '/api/state', 'admin')).body.data as AppData).employees.find((e) => e.id === me)!.student!.breaks;
    expect(saved).toEqual([expect.objectContaining({ start, end, note: 'Uni break', reportedBy: 'Emp' })]);
    // Supervisors don't report breaks for people; staff edit them in the employee form.
    expect((await command('supervisor', { type: 'reportCourseBreak', employeeId: me, start, end })).status).toBe(403);
    expect((await command('admin', { type: 'upsertEmployee', employee: { ...emp, student: undefined } })).status).toBe(200);
  });

  it('serves employees their shifts as calendar files and a private feed', async () => {
    const file = await app.inject({ method: 'GET', url: '/api/me/calendar.ics?from=2026-01-01', cookies: { sid: sid.employee } });
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toMatch(/^text\/calendar/);
    expect(file.headers['content-disposition']).toMatch(/^inline/);
    expect(file.body).toContain('BEGIN:VEVENT');
    expect((await app.inject({ method: 'GET', url: '/api/me/calendar.ics' })).statusCode).toBe(401);

    const { url } = (await call('POST', '/api/me/calendar-link', 'employee', {})).body;
    expect(url).toMatch(/\/api\/calendar\/[\w-]+\.ics$/);
    expect((await call('POST', '/api/me/calendar-link', 'employee', {})).body.url).toBe(url);
    const path = new URL(url).pathname;
    const feed = await app.inject({ method: 'GET', url: path });
    expect(feed.statusCode).toBe(200);
    expect(feed.body).toContain('X-WR-CALNAME:My shifts');
    // Resetting the link turns the old one off.
    const fresh = (await call('POST', '/api/me/calendar-link', 'employee', { reset: true })).body.url;
    expect(fresh).not.toBe(url);
    expect((await app.inject({ method: 'GET', url: path })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/calendar/nope.ics' })).statusCode).toBe(404);
  });

  it('lets employees change their availability and tells admins and managers', async () => {
    const days = [0, 1, 2, 3, 4, 5, 6].map((d) => (d < 5 ? { available: true } : { available: false }));
    const r = await command('employee', { type: 'requestAvailability', availability: days });
    expect(r.status).toBe(200);
    expect(r.body.result.from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect((await command('supervisor', { type: 'requestAvailability', availability: days })).status).toBe(403);
  });

  it('sends each evening shift reminder once', async () => {
    const full = (await call('GET', '/api/state', 'admin')).body.data as AppData;
    // The evening before a published day with shifts, at 19:30 in the business time zone.
    const day = full.shifts.find((s) => s.employeeId && isPublished(full, s.date) && s.date > '2026-10-19')!.date;
    const before = new Date(`${addDays(day, -1)}T19:30:00+11:00`);
    const first = await runReminders(db, before, true);
    expect(first).toBeGreaterThan(0);
    expect(await runReminders(db, before, true)).toBe(0);
    const rows = (await db.query('SELECT count(*)::int AS n FROM shift_reminders WHERE date = $1', [day])).rows[0].n;
    expect(rows).toBe(first);
    // Before the reminder time nothing happens.
    expect(await runReminders(db, new Date(`${addDays(day, -1)}T10:00:00+11:00`), true)).toBe(0);
  });

  it('keeps staff notifications for the bell, by role, with read state', async () => {
    const days = [0, 1, 2, 3, 4, 5, 6].map(() => ({ available: true }));
    expect((await command('employee', { type: 'requestAvailability', availability: days })).status).toBe(200);
    // Saved after the response: give it a moment.
    await new Promise((r) => setTimeout(r, 100));
    const mine = (await call('GET', '/api/notifications', 'admin')).body as { id: string; kind: string; read: boolean; link: { view: string } }[];
    const n = mine.find((x) => x.kind === 'availability')!;
    expect(n).toMatchObject({ read: false, link: { view: 'employees' } });
    // Availability changes are for admins and managers, not supervisors; employees have no bell.
    expect(((await call('GET', '/api/notifications', 'supervisor')).body as { id: string }[]).some((x) => x.id === n.id)).toBe(false);
    expect((await call('GET', '/api/notifications', 'employee')).status).toBe(403);

    expect((await call('POST', '/api/notifications/read', 'admin', { ids: [n.id] })).status).toBe(200);
    expect(((await call('GET', '/api/notifications', 'admin')).body as { id: string; read: boolean }[]).find((x) => x.id === n.id)!.read).toBe(true);
    // Read is per person.
    expect(((await call('GET', '/api/notifications', 'manager')).body as { id: string; read: boolean }[]).find((x) => x.id === n.id)!.read).toBe(false);
    await call('POST', '/api/notifications/read', 'manager', {});
    expect(((await call('GET', '/api/notifications', 'manager')).body as { read: boolean }[]).every((x) => x.read)).toBe(true);
  });

  it('has no password sign-in outside tests: everyone uses their mobile', async () => {
    const prod = await buildApp({ db });
    try {
      const login = await prod.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'admin@example.test', password: 'test-password-1' } });
      expect(login.statusCode).toBe(410);
      expect(login.cookies.find((c) => c.name === 'sid')).toBeUndefined();
      expect((await prod.inject({ method: 'POST', url: '/api/auth/password', payload: { current: 'test-password-1', next: 'something-new' }, cookies: { sid: sid.admin } })).statusCode).toBe(410);
    } finally {
      await prod.close();
    }
  });

  it('makes people trained for a supervising position supervisors, and leaves roles set by hand alone', async () => {
    const full = (await call('GET', '/api/state', 'admin')).body.data as AppData;
    const linked = new Set(((await call('GET', '/api/users', 'admin')).body as { employeeId: string | null }[]).map((u) => u.employeeId));
    const emp = full.employees.find((e) => e.active && !linked.has(e.id) && !e.skills.includes('pos_sup'))!;
    expect((await command('admin', { type: 'upsertEmployee', employee: { ...emp, phone: '0412 000 444' } })).status).toBe(200);
    const first = await phoneSignIn('0412000444');
    expect(first.body.user.role).toBe('employee');
    const roleOf = async () => ((await call('GET', '/api/users', 'admin')).body as { employeeId: string; role: string }[]).find((u) => u.employeeId === emp.id)!.role;
    // Trained as supervisor: the account becomes Supervisor; untrained again: back to Employee.
    expect((await command('admin', { type: 'upsertEmployee', employee: { ...emp, phone: '0412 000 444', skills: [...emp.skills, 'pos_sup'] } })).status).toBe(200);
    expect(await roleOf()).toBe('supervisor');
    expect((await command('admin', { type: 'upsertEmployee', employee: { ...emp, phone: '0412 000 444' } })).status).toBe(200);
    expect(await roleOf()).toBe('employee');
    // A role set by an admin stays.
    const user = ((await call('GET', '/api/users', 'admin')).body as { id: string; employeeId: string }[]).find((u) => u.employeeId === emp.id)!;
    expect((await call('PATCH', `/api/users/${user.id}`, 'admin', { role: 'supervisor' })).status).toBe(200);
    expect((await command('admin', { type: 'upsertEmployee', employee: { ...emp, phone: '0412 000 444', notes: 'x' } })).status).toBe(200);
    expect(await roleOf()).toBe('supervisor');
  });

  it('holds news for the next supervisor until their time, then pushes it and shows it', async () => {
    const msg = { title: 'Held test', body: 'x', url: '/' };
    const sup = ((await call('GET', '/api/auth/me', 'supervisor')).body.user) as { employeeId: string | null };
    const target = sup.employeeId ?? 'emp_nobody';
    if (!sup.employeeId) {
      const u = ((await call('GET', '/api/users', 'admin')).body as { id: string; email: string }[]).find((x) => x.email === 'sam@example.test')!;
      expect((await call('PATCH', `/api/users/${u.id}`, 'admin', { employeeId: target === 'emp_nobody' ? null : target })).status).toBe(200);
    }
    const later = new Date(Date.now() + 3_600_000).toISOString();
    await saveStaffNotification(db, { employeeIds: [target] }, msg, 'sick', undefined, later);
    const titles = async (who: string) => ((await call('GET', '/api/notifications', who)).body as { title: string }[]).map((n) => n.title);
    expect(await titles('admin')).not.toContain('Held test');
    expect(await releaseHeldNotifications(db)).toBe(0);
    await db.query(`UPDATE staff_notifications SET deliver_at = now() - interval '1 minute' WHERE title = 'Held test'`);
    expect(await releaseHeldNotifications(db)).toBe(1);
    expect(await releaseHeldNotifications(db)).toBe(0);
  });

  it('locks sign-in after repeated wrong passwords', async () => {
    const attempt = (password: string) => call('POST', '/api/auth/login', undefined, { email: 'mia@example.test', password });
    for (let i = 0; i < 5; i++) expect((await attempt('wrong-password')).status).toBe(401);
    const locked = await attempt('test-password-2');
    expect(locked.status).toBe(429);
    expect(locked.body.error).toMatch(/Try again in 15 minutes/);
  });

  it('sends security headers', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/health' });
    expect(r.headers['x-frame-options']).toBe('DENY');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
  });
});
