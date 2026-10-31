import { CommandError, type Command } from '../src/domain/commands';
import { fmtDay, fromISO, todayISO, weekdayOf } from '../src/domain/dates';
import type { ISODate } from '../src/domain/types';
import { uid } from '../src/domain/uid';
import { USER_COLUMNS, type User } from './auth';
import { activeAiConfig } from './aiConfig';
import type { Db } from './db';
import { interpretAbsence } from './interpret';
import { normalizePhone } from './phone';
import { sendPush, type Audience } from './push';
import { saveStaffNotification } from './staffNotifications';
import { smsGateway, smsGatewayConfigured, type SmsMessage } from './smsGateway';

const STAFF: Audience['roles'] = ['admin', 'manager', 'supervisor'];
/** How long a "Reply YES to confirm" stays open. */
const CONFIRM_HOURS = 24;

type Lang = 'en' | 'es';
type SickData = { from: ISODate; to: ISODate; note?: string; lang: Lang; leaveId?: string };

/** Lower case, no accents or punctuation: "¡Sí!" → "si". */
const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const YES = new Set(['yes', 'y', 'si', 's', 'ok', 'okay', 'confirm', 'confirmo', 'confirmar', 'vale', 'dale', 'correcto']);
const NO = new Set(['no', 'n', 'cancel', 'cancelar', 'cancela', 'cancelo']);

const SPANISH = /\b(estoy|enferm[oa]|hoy|manana|puedo|voy|gracias|hola|trabajo|turno|fiebre|gripe|medico|tengo|hasta|por favor|dolor)\b/;
const langOf = (text: string): Lang => (SPANISH.test(plain(text)) ? 'es' : 'en');

/** The built-in rules read any text as an absence, so without AI a message must also mention being unwell or away. */
const SICK_WORDS =
  /\b(enferm\w*|malo|mala|fiebre|gripe|resfri\w*|covid|vomit\w*|dolor|medico|doctor|hospital|urgencias|sick|ill|unwell|flu|fever|migraine|migrana|no (puedo|voy|podre|ire)|cant (come|make|work)|can t (come|make|work)|won t (be|make)|not (coming|come))\b/;

const ES_DAY = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];
const ES_MONTH = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const day = (iso: ISODate, lang: Lang) => (lang === 'es' ? `${ES_DAY[weekdayOf(iso)]} ${fromISO(iso).getDate()} ${ES_MONTH[fromISO(iso).getMonth()]}` : fmtDay(iso));
const range = (d: SickData) => (d.from === d.to ? day(d.from, d.lang) : `${day(d.from, d.lang)} – ${day(d.to, d.lang)}`);

const TEXT = {
  confirm: (d: SickData) =>
    d.lang === 'es'
      ? `Roster: baja por enfermedad ${range(d)}${d.note ? ` (${d.note})` : ''}. Responde SI para confirmar o NO para cancelar.`
      : `Roster: sick leave ${range(d)}${d.note ? ` (${d.note})` : ''}. Reply YES to confirm or NO to cancel.`,
  recorded: (d: SickData) => (d.lang === 'es' ? `Roster: registrado, baja ${range(d)}. Que te mejores.` : `Roster: recorded, sick leave ${range(d)}. Get well soon.`),
  cancelled: (lang: Lang) => (lang === 'es' ? 'Roster: vale, no se registró nada.' : 'Roster: OK, nothing was recorded.'),
  failed: (lang: Lang, why: string) =>
    lang === 'es' ? `Roster: no se pudo registrar (${why}). Llama a tu supervisor.` : `Roster: it couldn't be recorded (${why}). Please call your supervisor.`,
};

export type Incoming = Pick<SmsMessage, 'id' | 'phone' | 'body' | 'createdAt'>;

export interface InboxDeps {
  db: Db;
  /** Runs a command as a user, exactly like the API does (saves, broadcasts, notifies). */
  run: (command: Command, user: User) => Promise<{ result: unknown }>;
}

/** Sends an SMS (through the gateway, or to the log in development) and keeps it in the conversation. */
export async function sendAndStore(db: Db, phone: string, body: string, opts: { userId?: string | null; sentBy?: string | null } = {}) {
  let id = uid('sms');
  if (smsGatewayConfigured()) id = (await smsGateway.send(phone, body)).id;
  else console.log(`[sms] (no SMS gateway configured) to ${phone}: ${body}`);
  await db.query('INSERT INTO sms_messages (id, direction, phone, user_id, body, sent_by) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO NOTHING', [
    id,
    'out',
    phone,
    opts.userId ?? null,
    body,
    opts.sentBy ?? null,
  ]);
  return id;
}

/** The active person whose verified mobile is this number (compared on the last 8 digits, like the gateway). */
async function senderOf(db: Db, phone: string): Promise<User | null> {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 8) return null;
  return (
    (
      await db.query<User>(
        `SELECT ${USER_COLUMNS} FROM users u
         WHERE u.active AND u.phone_verified_at IS NOT NULL AND right(regexp_replace(u.phone, '\\D', '', 'g'), 8) = $1
         ORDER BY u.phone_verified_at DESC LIMIT 1`,
        [digits.slice(-8)],
      )
    ).rows[0] ?? null
  );
}

/**
 * Handles one incoming SMS. Employees can report sick by text: the app reads the days, asks them to reply YES,
 * and then records it as if they had reported it in the app. Every message is kept for staff to read.
 * Returns false for a message that was already handled.
 */
export async function receiveSms({ db, run }: InboxDeps, msg: Incoming): Promise<boolean> {
  const text = String(msg.body ?? '').trim();
  const sender = await senderOf(db, msg.phone);
  // One conversation per person, whatever format the gateway wrote the number in.
  const phone = sender?.phone ?? normalizePhone(msg.phone) ?? msg.phone;
  const inserted = await db.query(
    `INSERT INTO sms_messages (id, direction, phone, user_id, body, created_at, status) VALUES ($1, 'in', $2, $3, $4, coalesce($5::timestamptz, now()), 'message')
     ON CONFLICT (id) DO NOTHING`,
    [msg.id, phone, sender?.id ?? null, text, msg.createdAt || null],
  );
  if (!inserted.rowCount) return false;
  const setStatus = (status: string, data?: SickData) => db.query('UPDATE sms_messages SET status = $2, data = coalesce($3, data) WHERE id = $1', [msg.id, status, data ? JSON.stringify(data) : null]);
  const reply = (body: string) => sendAndStore(db, phone, body, { userId: sender?.id });
  const tellStaff = async (title: string) => {
    const message = { title, body: text.slice(0, 140), url: '/', tag: `sms-${phone}` };
    await saveStaffNotification(db, { roles: STAFF }, message, 'sms', { view: 'messages' });
    return sendPush(db, { roles: STAFF }, message);
  };

  if (!sender) {
    await setStatus('unknown_sender');
    void tellStaff(`SMS from ${phone}`);
    return true;
  }

  // A YES/NO answers the last "Reply YES to confirm" this person got.
  const word = plain(text);
  if (YES.has(word) || NO.has(word)) {
    const awaiting = (
      await db.query<{ id: string; data: SickData }>(
        `SELECT id, data FROM sms_messages WHERE user_id = $1 AND direction = 'in' AND status = 'awaiting' AND created_at > now() - make_interval(hours => $2)
         ORDER BY created_at DESC LIMIT 1`,
        [sender.id, CONFIRM_HOURS],
      )
    ).rows[0];
    if (awaiting) {
      await setStatus('reply');
      const d = awaiting.data;
      if (NO.has(word)) {
        await db.query("UPDATE sms_messages SET status = 'cancelled' WHERE id = $1", [awaiting.id]);
        await reply(TEXT.cancelled(d.lang));
        return true;
      }
      try {
        const { result } = await run({ type: 'reportSick', ...(sender.role === 'employee' ? {} : { employeeId: sender.employeeId ?? undefined }), from: d.from, to: d.to, note: d.note }, sender);
        const leaveId = (result as { leaveId: string }).leaveId;
        await db.query("UPDATE sms_messages SET status = 'recorded', data = data || $2 WHERE id = $1", [awaiting.id, JSON.stringify({ leaveId })]);
        await reply(TEXT.recorded(d));
      } catch (e) {
        if (!(e instanceof CommandError)) throw e;
        await db.query("UPDATE sms_messages SET status = 'failed' WHERE id = $1", [awaiting.id]);
        await reply(TEXT.failed(d.lang, e.message));
      }
      return true;
    }
  }

  void tellStaff(`SMS from ${sender.name}`);
  if (!sender.employeeId) return true;

  const read = await interpretAbsence(text, todayISO(), await activeAiConfig(db));
  const unwell = read.source === 'ai' || SICK_WORDS.test(plain(text));
  if (!read.isAbsence || !unwell) return true;
  const lang = langOf(text);
  if (read.question) {
    // The rules ask about anything they can't place; only the AI's questions are worth sending.
    if (read.source !== 'ai') return true;
    await setStatus('asked');
    await reply(`Roster: ${read.question}`);
    return true;
  }
  // A newer report replaces one still waiting for an answer.
  await db.query("UPDATE sms_messages SET status = 'cancelled' WHERE user_id = $1 AND direction = 'in' AND status = 'awaiting' AND id <> $2", [sender.id, msg.id]);
  const data: SickData = { from: read.from, to: read.to, ...(read.note ? { note: read.note } : {}), lang };
  await setStatus('awaiting', data);
  await reply(TEXT.confirm(data));
  return true;
}

/** Fetches messages from the gateway that arrived since the last one stored (for when it can't reach our webhook). */
export async function pollSms(deps: InboxDeps, startedAt: Date): Promise<number> {
  const last = (await deps.db.query<{ at: Date | null }>("SELECT max(created_at) AS at FROM sms_messages WHERE direction = 'in'")).rows[0].at;
  // Catches up after a restart, but never further back than an hour before it.
  const floor = new Date(startedAt.getTime() - 60 * 60_000);
  const since = last && last > floor ? last : startedAt;
  const { data } = await smsGateway.inbox(since);
  let handled = 0;
  for (const m of [...data].reverse()) if (await receiveSms(deps, m)) handled++;
  return handled;
}
