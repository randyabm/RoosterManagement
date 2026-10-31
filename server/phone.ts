import { createHash, randomInt } from 'node:crypto';
import type { Db } from './db';
import { SmsGatewayError, smsGateway, smsGatewayConfigured } from './smsGateway';

/**
 * Mobile numbers in E.164 (+61412345678). Australian local formats are accepted:
 * 0412 345 678, 61412345678, +61 412 345 678.
 */
export function normalizePhone(input: string): string | null {
  let p = String(input ?? '').replace(/[\s().-]/g, '');
  if (/^04\d{8}$/.test(p)) p = `+61${p.slice(1)}`;
  else if (/^614\d{8}$/.test(p)) p = `+${p}`;
  return /^\+[1-9]\d{7,14}$/.test(p) ? p : null;
}

export const maskPhone = (p: string) => `${p.slice(0, -6)}•••${p.slice(-3)}`;

const hash = (userId: string, code: string) => createHash('sha256').update(`${userId}:${code}`).digest('hex');

const CODE_MINUTES = 10;

export class PhoneError extends Error {}

/** Gateway errors as messages people understand; anything unexpected is logged and reported as unavailable. */
function phoneErrorFrom(e: unknown): PhoneError {
  if (e instanceof SmsGatewayError) {
    if (e.code === 'otp_cooldown') return new PhoneError(e.message);
    if (e.code === 'invalid_phone') return new PhoneError('That mobile number is not valid.');
    if (e.code === 'rate_limited' || e.code === 'phone_rate_limited') return new PhoneError('Too many messages right now. Try again later.');
  }
  console.error('[sms]', e);
  return new PhoneError('The SMS service is not available right now. Try again later.');
}

/** Sends an SMS through the SMS gateway when it's configured; otherwise (development) writes it to the server log. */
export async function sendSms(to: string, body: string): Promise<'sent' | 'logged'> {
  if (!smsGatewayConfigured()) {
    console.log(`[sms] (no SMS gateway configured) to ${to}: ${body}`);
    return 'logged';
  }
  await smsGateway.send(to, body);
  return 'sent';
}

/** SMS to people with a verified mobile, by user or by linked employee; failures are logged. Never throws. */
export async function sendSmsTo(db: Db, to: { userIds?: string[]; employeeIds?: string[]; except?: string }, body: string): Promise<number> {
  try {
    const phones = (
      await db.query<{ phone: string }>(
        `SELECT DISTINCT u.phone FROM users u
         WHERE u.active AND u.phone_verified_at IS NOT NULL AND ($3::text IS NULL OR u.id <> $3)
           AND (u.id = ANY($1) OR u.employee_id = ANY($2))`,
        [to.userIds ?? [], to.employeeIds ?? [], to.except ?? null],
      )
    ).rows.map((r) => r.phone);
    let sent = 0;
    for (const phone of phones) {
      try {
        await sendSms(phone, body);
        sent++;
      } catch (e) {
        console.error(`[sms] to ${maskPhone(phone)} failed:`, (e as Error).message);
      }
    }
    return sent;
  } catch {
    return 0;
  }
}

/**
 * Starts verifying a number: a 6-digit code valid for 10 minutes, at most 5 codes per hour.
 * With the gateway, the gateway creates, sends and checks the code; we never see it.
 */
export async function startVerification(db: Db, userId: string, phone: string): Promise<{ delivery: 'sent' | 'logged'; devCode?: string }> {
  const existing = (await db.query<{ sent_count: number; window_start: Date }>('SELECT sent_count, window_start FROM phone_codes WHERE user_id = $1', [userId])).rows[0];
  const freshWindow = !existing || Date.now() - existing.window_start.getTime() > 60 * 60_000;
  if (!freshWindow && existing.sent_count >= 5) throw new PhoneError('Too many codes requested. Try again in an hour.');

  let code: string | null = null;
  let delivery: 'sent' | 'logged';
  if (smsGatewayConfigured()) {
    try {
      await smsGateway.sendOtp(phone, { template: `Your Roster Manager code is {code}. It expires in {minutes} minutes.`, ttlSeconds: CODE_MINUTES * 60 });
    } catch (e) {
      throw phoneErrorFrom(e);
    }
    delivery = 'sent';
  } else {
    code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    delivery = await sendSms(phone, `Your Roster Manager code is ${code}. It expires in ${CODE_MINUTES} minutes.`);
  }

  await db.query(
    `INSERT INTO phone_codes (user_id, phone, code_hash, expires_at, attempts, sent_count, window_start)
     VALUES ($1, $2, $3, now() + make_interval(mins => $5), 0, 1, now())
     ON CONFLICT (user_id) DO UPDATE SET phone = EXCLUDED.phone, code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at, attempts = 0,
       sent_count = CASE WHEN $4 THEN 1 ELSE phone_codes.sent_count + 1 END,
       window_start = CASE WHEN $4 THEN now() ELSE phone_codes.window_start END`,
    [userId, phone, code ? hash(userId, code) : null, freshWindow, CODE_MINUTES],
  );
  // Without an SMS gateway (local development) the code is returned so the flow can be tested.
  return { delivery, ...(code && process.env.NODE_ENV !== 'production' ? { devCode: code } : {}) };
}

/** Checks the code; on success the number is saved as the user's verified mobile. */
export async function confirmVerification(db: Db, userId: string, code: string): Promise<string> {
  const row = (await db.query<{ phone: string; code_hash: string | null; expires_at: Date; attempts: number }>('SELECT phone, code_hash, expires_at, attempts FROM phone_codes WHERE user_id = $1', [userId])).rows[0];
  if (!row || row.expires_at.getTime() < Date.now()) throw new PhoneError('The code has expired. Request a new one.');
  const given = String(code ?? '').trim();
  if (row.code_hash == null) {
    // Sent by the gateway: it counts the attempts.
    let check;
    try {
      check = await smsGateway.verifyOtp(row.phone, given);
    } catch (e) {
      throw phoneErrorFrom(e);
    }
    if (!check.valid) {
      if (check.reason === 'too_many_attempts') throw new PhoneError('Too many wrong codes. Request a new one.');
      if (check.reason === 'not_found_or_expired') throw new PhoneError('The code has expired. Request a new one.');
      throw new PhoneError(`That code is not right.${check.attemptsRemaining != null ? ` ${check.attemptsRemaining} tries left.` : ''}`);
    }
  } else {
    if (row.attempts >= 5) throw new PhoneError('Too many wrong codes. Request a new one.');
    if (row.code_hash !== hash(userId, given)) {
      await db.query('UPDATE phone_codes SET attempts = attempts + 1 WHERE user_id = $1', [userId]);
      throw new PhoneError('That code is not right.');
    }
  }
  try {
    await db.query('UPDATE users SET phone = $2, phone_verified_at = now() WHERE id = $1', [userId, row.phone]);
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw new PhoneError('That number is already linked to another account.');
    throw e;
  }
  await db.query('DELETE FROM phone_codes WHERE user_id = $1', [userId]);
  return row.phone;
}

/**
 * Sends a one-time code to `phone` for `key` ('setup', 'login:<challenge>'), replacing any earlier code for that key.
 * With the gateway, the gateway creates and checks the code.
 */
export async function sendCode(db: Db, key: string, phone: string, userId: string | null): Promise<{ delivery: 'sent' | 'logged'; devCode?: string }> {
  let code: string | null = null;
  let delivery: 'sent' | 'logged';
  if (smsGatewayConfigured()) {
    try {
      await smsGateway.sendOtp(phone, { template: `Your Roster Manager sign-in code is {code}. It expires in {minutes} minutes.`, ttlSeconds: CODE_MINUTES * 60 });
    } catch (e) {
      throw phoneErrorFrom(e);
    }
    delivery = 'sent';
  } else {
    code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    delivery = await sendSms(phone, `Your Roster Manager sign-in code is ${code}. It expires in ${CODE_MINUTES} minutes.`);
  }
  await db.query(
    `INSERT INTO sms_codes (key, user_id, phone, code_hash, expires_at) VALUES ($1, $2, $3, $4, now() + make_interval(mins => $5))
     ON CONFLICT (key) DO UPDATE SET user_id = EXCLUDED.user_id, phone = EXCLUDED.phone, code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at, attempts = 0`,
    [key, userId, phone, code ? hash(key, code) : null, CODE_MINUTES],
  );
  return { delivery, ...(code && process.env.NODE_ENV !== 'production' ? { devCode: code } : {}) };
}

/** Checks a code sent with `sendCode`; a right code is used up. */
export async function checkCode(db: Db, key: string, code: string): Promise<{ userId: string | null; phone: string }> {
  const row = (await db.query<{ user_id: string | null; phone: string; code_hash: string | null; expires_at: Date; attempts: number }>('SELECT * FROM sms_codes WHERE key = $1', [key])).rows[0];
  if (!row || row.expires_at.getTime() < Date.now()) throw new PhoneError('The code has expired. Start again to get a new one.');
  if (row.attempts >= 5) throw new PhoneError('Too many wrong codes. Start again to get a new one.');
  const given = String(code ?? '').trim();
  let ok: boolean;
  let left: number | undefined;
  if (row.code_hash == null) {
    let check;
    try {
      check = await smsGateway.verifyOtp(row.phone, given);
    } catch (e) {
      throw phoneErrorFrom(e);
    }
    if (!check.valid && check.reason !== 'invalid_code') {
      await db.query('DELETE FROM sms_codes WHERE key = $1', [key]);
      throw new PhoneError(check.reason === 'too_many_attempts' ? 'Too many wrong codes. Start again to get a new one.' : 'The code has expired. Start again to get a new one.');
    }
    ok = check.valid;
    left = check.attemptsRemaining;
  } else {
    ok = row.code_hash === hash(key, given);
    left = 4 - row.attempts;
  }
  if (!ok) {
    await db.query('UPDATE sms_codes SET attempts = attempts + 1 WHERE key = $1', [key]);
    throw new PhoneError(`That code is not right.${left != null ? ` ${left} tries left.` : ''}`);
  }
  await db.query('DELETE FROM sms_codes WHERE key = $1 OR expires_at < now()', [key]);
  return { userId: row.user_id, phone: row.phone };
}
