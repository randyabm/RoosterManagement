import { createHash, randomInt } from 'node:crypto';
import type { Db } from './db';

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
const smsConfigured = () => !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM);

/** Sends an SMS through Twilio when it's configured; otherwise (development) writes it to the server log. */
export async function sendSms(to: string, body: string): Promise<'sent' | 'logged'> {
  if (!smsConfigured()) {
    console.log(`[sms] (no SMS provider configured) to ${to}: ${body}`);
    return 'logged';
  }
  const sid = process.env.TWILIO_ACCOUNT_SID!;
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
    method: 'POST',
    headers: {
      authorization: `Basic ${Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64')}`,
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ To: to, From: process.env.TWILIO_FROM!, Body: body }),
  });
  if (!res.ok) throw new Error(`SMS could not be sent (${res.status})`);
  return 'sent';
}

export class PhoneError extends Error {}

/** Starts verifying a number: a 6-digit code valid for 10 minutes, at most 5 codes per hour. */
export async function startVerification(db: Db, userId: string, phone: string): Promise<{ delivery: 'sent' | 'logged'; devCode?: string }> {
  const existing = (await db.query<{ sent_count: number; window_start: Date }>('SELECT sent_count, window_start FROM phone_codes WHERE user_id = $1', [userId])).rows[0];
  const freshWindow = !existing || Date.now() - existing.window_start.getTime() > 60 * 60_000;
  if (!freshWindow && existing.sent_count >= 5) throw new PhoneError('Too many codes requested. Try again in an hour.');
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await db.query(
    `INSERT INTO phone_codes (user_id, phone, code_hash, expires_at, attempts, sent_count, window_start)
     VALUES ($1, $2, $3, now() + interval '10 minutes', 0, 1, now())
     ON CONFLICT (user_id) DO UPDATE SET phone = EXCLUDED.phone, code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at, attempts = 0,
       sent_count = CASE WHEN $4 THEN 1 ELSE phone_codes.sent_count + 1 END,
       window_start = CASE WHEN $4 THEN now() ELSE phone_codes.window_start END`,
    [userId, phone, hash(userId, code), freshWindow],
  );
  const delivery = await sendSms(phone, `Your Roster Manager code is ${code}. It expires in 10 minutes.`);
  // Without an SMS provider (local development) the code is returned so the flow can be tested.
  return { delivery, ...(delivery === 'logged' && process.env.NODE_ENV !== 'production' ? { devCode: code } : {}) };
}

/** Checks the code; on success the number is saved as the user's verified mobile. */
export async function confirmVerification(db: Db, userId: string, code: string): Promise<string> {
  const row = (await db.query<{ phone: string; code_hash: string; expires_at: Date; attempts: number }>('SELECT phone, code_hash, expires_at, attempts FROM phone_codes WHERE user_id = $1', [userId])).rows[0];
  if (!row || row.expires_at.getTime() < Date.now()) throw new PhoneError('The code has expired. Request a new one.');
  if (row.attempts >= 5) throw new PhoneError('Too many wrong codes. Request a new one.');
  if (row.code_hash !== hash(userId, String(code ?? '').trim())) {
    await db.query('UPDATE phone_codes SET attempts = attempts + 1 WHERE user_id = $1', [userId]);
    throw new PhoneError('That code is not right.');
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
