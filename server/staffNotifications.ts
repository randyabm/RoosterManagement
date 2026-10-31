import { uid } from '../src/domain/uid';
import type { User } from './auth';
import type { Db } from './db';
import type { Audience, PushMessage } from './push';

export type NotificationKind = 'sick' | 'absence' | 'no_show' | 'availability' | 'course_break' | 'offer_taken' | 'sms';

/** Where a notification leads in the app. */
export interface NotificationLink {
  view: 'roster' | 'employees' | 'leave' | 'messages';
  employeeId?: string;
  date?: string;
}

export interface StaffNotification {
  id: string;
  createdAt: string;
  kind: NotificationKind;
  title: string;
  body: string;
  link: NotificationLink | null;
  read: boolean;
}

/** Called after a notification is saved (the app tells open browsers to fetch it). */
const listeners = new Set<() => void>();
export const onStaffNotification = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** Keeps a staff notification for the bell; notifications for employees only go by push. */
export async function saveStaffNotification(db: Db, to: Audience, message: PushMessage, kind: NotificationKind, link?: NotificationLink) {
  if (!to.roles?.length) return;
  await db.query('INSERT INTO staff_notifications (id, kind, title, body, roles, except_user, link) VALUES ($1, $2, $3, $4, $5, $6, $7)', [
    uid('ntf'),
    kind,
    message.title,
    message.body ?? '',
    to.roles,
    to.except ?? null,
    link ? JSON.stringify(link) : null,
  ]);
  for (const fn of listeners) fn();
}

/** The last 30 days of notifications this user's role sees, newest first. */
export async function notificationsOf(db: Db, user: User): Promise<StaffNotification[]> {
  return (
    await db.query<StaffNotification>(
      `SELECT n.id, n.created_at AS "createdAt", n.kind, n.title, n.body, n.link, (r.user_id IS NOT NULL) AS read
       FROM staff_notifications n LEFT JOIN notification_reads r ON r.notification_id = n.id AND r.user_id = $1
       WHERE $2 = ANY(n.roles) AND (n.except_user IS NULL OR n.except_user <> $1) AND n.created_at > now() - interval '30 days'
       ORDER BY n.created_at DESC LIMIT 100`,
      [user.id, user.role],
    )
  ).rows;
}

/** Marks some (or, without ids, all visible) notifications as read for this user. */
export async function markRead(db: Db, user: User, ids?: string[]) {
  const visible = (await notificationsOf(db, user)).filter((n) => !n.read && (!ids || ids.includes(n.id))).map((n) => n.id);
  if (visible.length)
    await db.query('INSERT INTO notification_reads (user_id, notification_id) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING', [user.id, visible]);
  await db.query("DELETE FROM staff_notifications WHERE created_at < now() - interval '90 days'");
}
