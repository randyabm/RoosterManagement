import webpush from 'web-push';
import type { Role } from '../src/domain/permissions';
import type { Db } from './db';

/** What a notification shows; `url` is opened when it's tapped. */
export interface PushMessage {
  title: string;
  body: string;
  url?: string;
  /** Notifications with the same tag replace each other on the device. */
  tag?: string;
}

/** Who gets a notification: roles, employees (through their linked accounts) and/or users; `except` leaves out the person who acted. */
export interface Audience {
  roles?: Role[];
  employeeIds?: string[];
  userIds?: string[];
  except?: string;
}

let vapid: { publicKey: string; privateKey: string } | null = null;

/** The VAPID key pair is created once and kept in the database, so nothing needs configuring. */
export async function vapidKeys(db: Db) {
  if (vapid) return vapid;
  const row = (await db.query<{ value: { publicKey: string; privateKey: string } }>("SELECT value FROM server_keys WHERE name = 'vapid'")).rows[0];
  if (row) vapid = row.value;
  else {
    const keys = webpush.generateVAPIDKeys();
    await db.query("INSERT INTO server_keys (name, value) VALUES ('vapid', $1) ON CONFLICT (name) DO NOTHING", [JSON.stringify(keys)]);
    vapid = (await db.query<{ value: typeof keys }>("SELECT value FROM server_keys WHERE name = 'vapid'")).rows[0].value;
  }
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:roster-manager@example.com', vapid.publicKey, vapid.privateKey);
  return vapid;
}

export async function saveSubscription(db: Db, userId: string, sub: { endpoint: string; keys: { p256dh: string; auth: string } }, userAgent?: string) {
  await db.query(
    `INSERT INTO push_subscriptions (endpoint, user_id, keys, user_agent) VALUES ($1, $2, $3, $4)
     ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, keys = EXCLUDED.keys, user_agent = EXCLUDED.user_agent`,
    [sub.endpoint, userId, JSON.stringify(sub.keys), userAgent ?? null],
  );
}

/** Sends to everyone in the audience; dead subscriptions are removed. Never throws. */
export async function sendPush(db: Db, to: Audience, message: PushMessage): Promise<number> {
  try {
    await vapidKeys(db);
    const rows = (
      await db.query<{ endpoint: string; keys: { p256dh: string; auth: string } }>(
        `SELECT DISTINCT p.endpoint, p.keys FROM push_subscriptions p JOIN users u ON u.id = p.user_id
         WHERE u.active AND ($4::text IS NULL OR u.id <> $4)
           AND (u.role = ANY($1) OR u.employee_id = ANY($2) OR u.id = ANY($3))`,
        [to.roles ?? [], to.employeeIds ?? [], to.userIds ?? [], to.except ?? null],
      )
    ).rows;
    const payload = JSON.stringify(message);
    let sent = 0;
    await Promise.all(
      rows.map(async (r) => {
        try {
          await webpush.sendNotification({ endpoint: r.endpoint, keys: r.keys }, payload, { TTL: 60 * 60 * 12 });
          sent++;
        } catch (e) {
          const status = (e as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) await db.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [r.endpoint]);
        }
      }),
    );
    return sent;
  } catch {
    return 0;
  }
}
