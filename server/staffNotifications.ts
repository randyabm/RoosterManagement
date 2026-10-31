import { uid } from '../src/domain/uid';
import type { User } from './auth';
import type { Db } from './db';
import { sendPush, type Audience, type PushMessage } from './push';

export type NotificationKind = 'sick' | 'absence' | 'no_show' | 'availability' | 'course_break' | 'offer_taken' | 'sms';

/** Where a notification leads in the app. */
export interface NotificationLink {
  view: 'roster' | 'employees' | 'leave' | 'messages';
  employeeId?: string;
  date?: string;
  /** Opens this shift's panel (finding cover) on the roster. */
  shiftId?: string;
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

/**
 * Keeps a staff notification for the bell: for roles, and for particular people by their employee record (the
 * supervisor on duty). With `deliverAt` it stays hidden, and unpushed, until then.
 */
export async function saveStaffNotification(db: Db, to: Audience, message: PushMessage, kind: NotificationKind, link?: NotificationLink, deliverAt?: string) {
  if (!to.roles?.length && !to.employeeIds?.length) return;
  await db.query(
    `INSERT INTO staff_notifications (id, kind, title, body, roles, employee_ids, except_user, link, deliver_at, pushed)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [uid('ntf'), kind, message.title, message.body ?? '', to.roles ?? [], to.employeeIds ?? [], to.except ?? null, link ? JSON.stringify(link) : null, deliverAt ?? null, !deliverAt],
  );
  if (!deliverAt) for (const fn of listeners) fn();
}

/** Pushes held notifications whose time has come; returns how many. */
export async function releaseHeldNotifications(db: Db): Promise<number> {
  const due = (
    await db.query<{ id: string; title: string; body: string; roles: string[]; employee_ids: string[]; except_user: string | null }>(
      `UPDATE staff_notifications SET pushed = true WHERE NOT pushed AND deliver_at <= now() RETURNING id, title, body, roles, employee_ids, except_user`,
    )
  ).rows;
  for (const n of due)
    await sendPush(db, { roles: n.roles as Audience['roles'], employeeIds: n.employee_ids, except: n.except_user ?? undefined }, { title: n.title, body: n.body, url: '/', tag: n.id });
  if (due.length) for (const fn of listeners) fn();
  return due.length;
}

/**
 * The last 30 days of notifications for this person: by their account role (whatever profile they're using, so a
 * supervisor sees them in the employee view too) or addressed to them as the supervisor on duty. Newest first.
 */
export async function notificationsOf(db: Db, user: User): Promise<StaffNotification[]> {
  return (
    await db.query<StaffNotification>(
      `SELECT n.id, coalesce(n.deliver_at, n.created_at) AS "createdAt", n.kind, n.title, n.body, n.link, (r.user_id IS NOT NULL) AS read
       FROM staff_notifications n LEFT JOIN notification_reads r ON r.notification_id = n.id AND r.user_id = $1
       WHERE ($2 = ANY(n.roles) OR ($2 = 'supervisor' AND $3::text IS NOT NULL AND $3 = ANY(n.employee_ids)))
         AND (n.except_user IS NULL OR n.except_user <> $1)
         AND (n.deliver_at IS NULL OR n.deliver_at <= now())
         AND n.created_at > now() - interval '30 days'
       ORDER BY coalesce(n.deliver_at, n.created_at) DESC LIMIT 100`,
      [user.id, user.accountRole ?? user.role, user.employeeId],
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
