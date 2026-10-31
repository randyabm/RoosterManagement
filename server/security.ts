import { createHash } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { newToken } from './auth';
import type { Db } from './db';

/**
 * The visitor's IP. Behind the Cloudflare tunnel every request comes from cloudflared, so with
 * TRUST_PROXY=cloudflare the address Cloudflare saw is used instead.
 */
export function clientIp(req: FastifyRequest): string {
  if (process.env.TRUST_PROXY === 'cloudflare') {
    const ip = req.headers['cf-connecting-ip'];
    if (typeof ip === 'string' && ip) return ip;
  }
  return req.ip;
}

/**
 * Locks out repeated failed sign-ins, like fail2ban does for SSH: 5 failures for one account from one
 * address lock that pair for 15 minutes; 20 failures from one address lock the address for an hour.
 * Kept in memory: a restart clears it, which only ever helps the real person.
 */
export class LoginGuard {
  private failures = new Map<string, number[]>();
  private locked = new Map<string, number>();

  private static RULES = [
    { scope: 'pair', max: 5, windowMs: 15 * 60_000, lockMs: 15 * 60_000 },
    { scope: 'ip', max: 20, windowMs: 60 * 60_000, lockMs: 60 * 60_000 },
  ] as const;

  private keys(ip: string, account: string) {
    return { pair: `pair:${ip}:${account.toLowerCase()}`, ip: `ip:${ip}` };
  }

  /** Minutes left on a lock, or 0 when sign-in may be tried. */
  lockedFor(ip: string, account: string): number {
    const now = Date.now();
    const until = Math.max(...Object.values(this.keys(ip, account)).map((k) => this.locked.get(k) ?? 0));
    return until > now ? Math.ceil((until - now) / 60_000) : 0;
  }

  /** Records a failure; returns true when it caused a lock. */
  fail(ip: string, account: string): boolean {
    const now = Date.now();
    const keys = this.keys(ip, account);
    let lockedNow = false;
    for (const rule of LoginGuard.RULES) {
      const k = keys[rule.scope];
      const recent = (this.failures.get(k) ?? []).filter((t) => now - t < rule.windowMs);
      recent.push(now);
      this.failures.set(k, recent);
      if (recent.length >= rule.max) {
        this.locked.set(k, now + rule.lockMs);
        this.failures.delete(k);
        lockedNow = true;
      }
    }
    if (this.failures.size > 10_000) this.prune(now);
    return lockedNow;
  }

  /** A successful sign-in clears the account's failures from that address. */
  succeed(ip: string, account: string) {
    this.failures.delete(this.keys(ip, account).pair);
  }

  private prune(now: number) {
    for (const [k, ts] of this.failures) if (!ts.some((t) => now - t < 60 * 60_000)) this.failures.delete(k);
    for (const [k, until] of this.locked) if (until < now) this.locked.delete(k);
  }
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
export const TRUST_DAYS = 180;

/** Whether this browser passed the SMS code for this user recently (it may then sign in with their PIN). */
export async function isTrustedDevice(db: Db, userId: string, token: string | undefined): Promise<boolean> {
  if (!token) return false;
  return ((await db.query('SELECT 1 FROM trusted_devices WHERE token_hash = $1 AND user_id = $2 AND expires_at > now()', [sha(token), userId])).rowCount ?? 0) > 0;
}

export async function trustDevice(db: Db, userId: string, userAgent?: string): Promise<{ token: string; expires: Date }> {
  const token = newToken();
  const expires = new Date(Date.now() + TRUST_DAYS * 86_400_000);
  await db.query('INSERT INTO trusted_devices (token_hash, user_id, expires_at, user_agent) VALUES ($1, $2, $3, $4)', [sha(token), userId, expires, userAgent?.slice(0, 300) ?? null]);
  await db.query('DELETE FROM trusted_devices WHERE expires_at < now()');
  return { token, expires };
}

/** Browser security headers; the content policy only in production, where no dev tooling injects scripts. */
export function securityHeaders(production: boolean): Record<string, string> {
  return {
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    ...(production
      ? {
          'strict-transport-security': 'max-age=31536000; includeSubDomains',
          'content-security-policy':
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; frame-src 'self' blob:; object-src 'self' blob:; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
        }
      : {}),
  };
}
