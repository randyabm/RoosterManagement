import { portalSettings } from '../src/domain/portal';
import { businessTimeZone, localNow, remindersDue } from '../src/domain/reminders';
import type { Settings } from '../src/domain/types';
import type { Db } from './db';
import { sendPush } from './push';
import { loadState } from './repo';

/** After the reminder time the roster is checked again at most this often, for shifts published late. */
const RECHECK_MS = 15 * 60_000;
let lastCheck = 0;

/** Sends the shift reminders that are due and not sent yet; returns how many employees got one. */
export async function runReminders(db: Db, now = new Date(), force = false): Promise<number> {
  // Cheap check first: before the reminder time there is nothing to do.
  const settings = (await db.query<{ settings: Settings }>('SELECT settings FROM app_meta WHERE id = 1')).rows[0]?.settings;
  if (!settings) return 0;
  const cfg = portalSettings(settings);
  if (!cfg.shiftReminder || localNow(now, businessTimeZone(settings)).time < cfg.reminderTime) return 0;
  if (!force && now.getTime() - lastCheck < RECHECK_MS) return 0;
  lastCheck = now.getTime();

  const c = await db.connect();
  let data;
  try {
    ({ data } = await loadState(c));
  } finally {
    c.release();
  }
  let sent = 0;
  for (const r of remindersDue(data, now)) {
    // Claim it first: only one server (or one run) sends each reminder.
    const claimed = await db.query('INSERT INTO shift_reminders (employee_id, date) VALUES ($1, $2) ON CONFLICT DO NOTHING', [r.employeeId, r.date]);
    if (!claimed.rowCount) continue;
    await sendPush(db, { employeeIds: [r.employeeId] }, { title: r.title, body: r.body, url: '/', tag: `reminder-${r.date}` });
    sent++;
  }
  await db.query("DELETE FROM shift_reminders WHERE date < now() - interval '60 days'");
  return sent;
}
