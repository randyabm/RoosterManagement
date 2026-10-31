import { CalendarPlus, ChevronLeft, ChevronRight, Copy, History, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../../api';
import { addDays, fmtDay, fmtHours, fmtShort, mondayOf, todayISO } from '../../domain/dates';
import { isPublished, periodEnd, periodOf } from '../../domain/history';
import { portalSettings, portalWindowStart, type PortalSettings } from '../../domain/portal';
import { shiftHours, sortShifts, weeklyMax, weeklyTarget } from '../../domain/rules';
import { studying, studyLimit } from '../../domain/student';
import type { AppData, Employee, ISODate, Position, Shift } from '../../domain/types';
import { Badge, Button, Empty } from '../../components/ui';
import { shiftCode } from '../roster/SheetGrid';
import { holidayOn } from '../roster/shared';
import { shiftName } from '../../domain/shiftName';

const nowHM = () => new Date().toTimeString().slice(0, 5);
const daysFrom = (from: ISODate, n: number) => Array.from({ length: n }, (_, i) => addDays(from, i));
/** On Android, subscribing goes through Google Calendar. */
const android = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);

/** An employee's shifts, one roster period at a time, with what admins chose to show. */
export function MyShifts({ data, me }: { data: AppData; me: Employee }) {
  const today = todayISO();
  const cfg = portalSettings(data.settings);
  const days = data.settings.periodDays;
  const current = periodOf(data, today);
  const windowStart = portalWindowStart(data, today);
  const mine = data.shifts.filter((s) => s.employeeId === me.id);
  // The last period with shifts they can see (a published next roster), at least the current one.
  const last = mine.reduce((p, s) => (s.date > p ? periodOf(data, s.date) : p), current);
  const [period, setPeriod] = useState(current);
  const [older, setOlder] = useState<Record<ISODate, Shift[] | 'loading' | string>>({});
  const pos = new Map(data.positions.map((p) => [p.id, p]));

  const isOld = period < windowStart;
  const loaded = isOld ? older[period] : undefined;
  useEffect(() => {
    if (!isOld || older[period]) return;
    setOlder((o) => ({ ...o, [period]: 'loading' }));
    api<{ shifts: Shift[] }>(`/api/me/shifts?period=${period}`).then(
      (r) => setOlder((o) => ({ ...o, [period]: r.shifts })),
      (e) => setOlder((o) => ({ ...o, [period]: (e as Error).message })),
    );
  }, [isOld, period, older]);

  const end = periodEnd(data, period);
  const shifts = sortShifts(isOld ? (Array.isArray(loaded) ? loaded : []) : mine.filter((s) => s.date >= period && s.date <= end));
  const canPrev = cfg.allowOlder || addDays(period, -days) >= windowStart;
  const canNext = period < last;
  // A calendar file served by the server: phones offer to add the events to their calendar.
  const addShift = (s: Shift) => (window.location.href = `/api/me/calendar.ics?shift=${encodeURIComponent(s.id)}`);

  // Periods shown as dots: the window they carry, plus the upcoming ones.
  const dots: ISODate[] = [];
  for (let p = windowStart; p <= last; p = addDays(p, days)) dots.push(p);

  return (
    <section className="space-y-3">
      <h2 className="text-sm font-semibold text-slate-900">My shifts</h2>

      {cfg.nextShift && <NextShift shifts={mine} today={today} pos={pos} onCalendar={cfg.calendar ? addShift : undefined} />}

      <div className="rounded-xl border border-slate-200 bg-white px-3 py-2.5">
        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" disabled={!canPrev} onClick={() => setPeriod(addDays(period, -days))} aria-label="Previous period">
            <ChevronLeft size={16} />
          </Button>
          <div className="min-w-0 flex-1 text-center">
            <div className="text-sm font-semibold text-slate-900">
              {fmtShort(period)} – {fmtShort(end)}
            </div>
            <div className="mt-0.5 flex flex-wrap justify-center gap-1">
              {period === current ? <Badge color="blue">Current period</Badge> : <Badge>{period < current ? 'Past period' : 'Next period'}</Badge>}
              {isPublished(data, period) ? <Badge color="green">Published</Badge> : period >= current && <Badge color="amber">Draft — may change</Badge>}
            </div>
          </div>
          <Button size="sm" variant="ghost" disabled={!canNext} onClick={() => setPeriod(addDays(period, days))} aria-label="Next period">
            <ChevronRight size={16} />
          </Button>
        </div>
        <div className="mt-2 flex items-center justify-center gap-1.5">
          {isOld && <History size={11} className="text-slate-400" />}
          {dots.map((p) => (
            <button
              key={p}
              onClick={() => setPeriod(p)}
              aria-label={`Period from ${fmtShort(p)}`}
              className={`rounded-full ${p === period ? 'h-2.5 w-2.5 bg-blue-600' : p === current ? 'h-2 w-2 bg-blue-300' : p > current ? 'h-2 w-2 border border-slate-400' : 'h-2 w-2 bg-slate-300'}`}
            />
          ))}
        </div>
        {period !== current && (
          <div className="mt-1 text-center">
            <button className="text-xs text-blue-600 hover:underline" onClick={() => setPeriod(current)}>
              Back to the current period
            </button>
          </div>
        )}
      </div>

      {cfg.calendar && <CalendarSync />}

      {cfg.hoursCard && (!isOld || Array.isArray(loaded)) && <HoursCard data={data} me={me} period={period} shifts={shifts} cfg={cfg} />}

      {loaded === 'loading' ? (
        <Empty>Loading older shifts…</Empty>
      ) : typeof loaded === 'string' ? (
        <Empty>{loaded}</Empty>
      ) : !shifts.length ? (
        <Empty>No shifts in this period.</Empty>
      ) : (
        <>
          <ShiftList data={data} shifts={shifts} today={today} pos={pos} />
          {cfg.calendar && shifts.some((s) => s.date >= today) && (
            <Button className="w-full" onClick={() => (window.location.href = `/api/me/calendar.ics?from=${period > today ? period : today}&to=${end}`)}>
              <CalendarPlus size={15} /> Add this period to my calendar
            </Button>
          )}
        </>
      )}
    </section>
  );
}

function NextShift({ shifts, today, pos, onCalendar }: { shifts: Shift[]; today: ISODate; pos: Map<string, Position>; onCalendar?: (s: Shift) => void }) {
  const now = nowHM();
  const next = sortShifts(shifts).find((s) => s.date > today || (s.date === today && s.end > now));
  if (!next) return null;
  const p = pos.get(next.positionId);
  const when = next.date === today ? 'Today' : next.date === addDays(today, 1) ? 'Tomorrow' : fmtDay(next.date);
  return (
    <div className="flex items-center gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3">
      <span className="h-10 w-1 shrink-0 rounded-full" style={{ background: p?.color ?? '#64748b' }} />
      <div className="min-w-0 flex-1">
        <div className="text-xs font-medium text-blue-700">Next shift</div>
        <div className="text-sm font-semibold text-slate-900">
          {when} · {next.start}–{next.end}
        </div>
        <div className="truncate text-xs text-slate-600">
          {shiftName(pos, next)} · {fmtHours(shiftHours(next))}
        </div>
      </div>
      {onCalendar && (
        <Button size="sm" onClick={() => onCalendar(next)} title="Add to calendar">
          <CalendarPlus size={14} /> <span className="hidden sm:inline">Add to calendar</span>
        </Button>
      )}
    </div>
  );
}

/** Hours of the period, against their contract (or maximum for casuals) when admins show it. */
function HoursCard({ data, me, period, shifts, cfg }: { data: AppData; me: Employee; period: ISODate; shifts: Shift[]; cfg: PortalSettings }) {
  const weeks: ISODate[] = [];
  for (let w = mondayOf(period); w <= periodEnd(data, period); w = addDays(w, 7)) weeks.push(w);
  const hoursIn = (w: ISODate) => shifts.filter((s) => mondayOf(s.date) === w).reduce((a, s) => a + shiftHours(s), 0);
  const assigned = shifts.reduce((a, s) => a + shiftHours(s), 0);
  const contracted = weeks.reduce((a, w) => a + weeklyTarget(data, me, w), 0);
  // Casuals have no contracted hours: their maximum is the useful comparison.
  const usual = contracted > 0 ? contracted : weeks.reduce((a, w) => a + weeklyMax(data, me, w), 0);
  // Students in a period with study days: the visa limit comes first.
  const limit = studyLimit(me);
  const studyCapped = limit != null && limit < usual && daysFrom(period, data.settings.periodDays).some((d) => studying(me, d));
  const target = studyCapped ? limit : usual;
  const targetLabel = studyCapped ? 'student limit' : contracted > 0 ? 'contracted' : 'max';
  const compare = cfg.compareContract && target > 0;
  const pct = compare ? Math.round((assigned / target) * 100) : 0;
  const gap = Math.round((target - assigned) * 10) / 10;
  const big = !compare || cfg.hoursFormat === 'hours' ? fmtHours(assigned) : cfg.hoursFormat === 'percent' ? `${pct}%` : `${fmtHours(assigned)} · ${pct}%`;

  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs font-medium text-slate-500">Hours this period</div>
        {compare && contracted > 0 && !studyCapped && gap > 0 && <Badge color="amber">{fmtHours(gap)} to contract</Badge>}
        {compare && gap < 0 && <Badge color="red">{fmtHours(-gap)} over</Badge>}
      </div>
      <div className="mt-0.5 flex items-baseline gap-1.5">
        <span className="text-2xl font-bold text-slate-900">{big}</span>
        <span className="text-sm text-slate-500">{compare ? `of ${fmtHours(target)} ${targetLabel}` : 'assigned'}</span>
      </div>
      {compare && (
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100">
          <div className={`h-full rounded-full ${pct > 100 ? 'bg-red-500' : 'bg-blue-600'}`} style={{ width: `${Math.min(100, pct)}%` }} />
        </div>
      )}
      {cfg.weekBreakdown && (
        <div className="mt-3 flex gap-2">
          {weeks.map((w, i) => (
            <div key={w} className="flex-1 rounded-lg bg-slate-50 px-2.5 py-1.5">
              <div className="text-[11px] text-slate-500">Week {i + 1}</div>
              <div className="text-sm font-semibold text-slate-900">{fmtHours(hoursIn(w))}</div>
            </div>
          ))}
          <div className="flex-1 rounded-lg bg-slate-50 px-2.5 py-1.5">
            <div className="text-[11px] text-slate-500">Shifts</div>
            <div className="text-sm font-semibold text-slate-900">{shifts.filter((s) => !s.training).length}</div>
          </div>
        </div>
      )}
    </div>
  );
}

function ShiftList({ data, shifts, today, pos }: { data: AppData; shifts: Shift[]; today: ISODate; pos: Map<string, Position> }) {
  const weeks = [...new Set(shifts.map((s) => mondayOf(s.date)))];
  return (
    <div className="space-y-3">
      {weeks.map((w) => {
        const list = shifts.filter((s) => mondayOf(s.date) === w);
        return (
          <div key={w} className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="flex justify-between bg-slate-50 px-4 py-1.5 text-xs font-semibold text-slate-500">
              <span>Week of {fmtShort(w)}</span>
              <span>
                {list.filter((s) => !s.training).length} shifts · {fmtHours(list.reduce((a, s) => a + shiftHours(s), 0))}
              </span>
            </div>
            {list.map((s) => {
              const p = pos.get(s.positionId);
              const holiday = holidayOn(data, s.date);
              return (
                <div key={s.id} className={`flex items-center gap-3 border-t border-slate-100 px-4 py-2.5 ${s.date < today ? 'opacity-50' : ''}`}>
                  <div className="w-20 shrink-0">
                    <div className={`text-sm font-semibold ${s.date === today ? 'text-blue-700' : 'text-slate-900'}`}>{fmtDay(s.date).split(' ')[0]}</div>
                    <div className="text-xs text-slate-500">{fmtShort(s.date)}</div>
                  </div>
                  <span className="h-8 w-1 shrink-0 rounded-full" style={{ background: p?.color ?? '#64748b' }} />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-slate-900">
                      {s.start}–{s.end} <span className="font-normal text-slate-500">· {fmtHours(shiftHours(s))}</span>
                    </div>
                    <div className="truncate text-xs text-slate-500">
                      {p?.name} · {shiftCode(s, p)}
                      {s.breakMinutes ? ` · ${s.breakMinutes} min break` : ''}
                      {s.training ? ' · training' : ''}
                      {s.note ? ` · ${s.note}` : ''}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {s.date === today && <Badge color="blue">Today</Badge>}
                    {holiday && <Badge color="amber">{holiday.name.length > 18 ? 'Public holiday' : holiday.name}</Badge>}
                  </div>
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

/**
 * A private link to their shifts as a calendar: added once, the calendar app keeps it up to date
 * (new rosters, changes, cancelled shifts). Google Calendar refreshes it every few hours.
 */
function CalendarSync() {
  const [url, setUrl] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  // Fetched up front: copying to the clipboard has to happen right in the tap.
  useEffect(() => {
    api<{ url: string }>('/api/me/calendar-link', {}).then(
      (r) => setUrl(r.url),
      (e) => setMsg((e as Error).message),
    );
  }, []);
  const copy = async () => {
    if (!url) return false;
    try {
      await navigator.clipboard.writeText(url);
      return true;
    } catch {
      setMsg(`Copy this link: ${url}`);
      return false;
    }
  };
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
      <div className="flex items-start gap-3">
        <RefreshCw size={16} className="mt-0.5 shrink-0 text-blue-600" />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium text-slate-900">Sync my shifts to my calendar</div>
          <div className="text-xs text-slate-500">Add it once: new rosters and changes show up by themselves.</div>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {android ? (
          <Button
            size="sm"
            variant="primary"
            disabled={!url}
            onClick={async () => {
              // Google only fetches calendars added on its "From URL" page: the link is copied to paste there.
              // Copy first, while this page still has the focus; the tap still allows opening a tab right after.
              if (!(await copy())) return;
              setMsg('Link copied. In Google Calendar, paste it under "URL of calendar" and tap "Add calendar".');
              const page = 'https://calendar.google.com/calendar/u/0/r/settings/addbyurl';
              if (!window.open(page, '_blank')) window.location.href = page;
            }}
          >
            <CalendarPlus size={14} /> Add to Google Calendar
          </Button>
        ) : (
          <Button size="sm" variant="primary" disabled={!url} onClick={() => url && (window.location.href = url.replace(/^https?:/, 'webcal:'))}>
            <CalendarPlus size={14} /> Subscribe in my calendar
          </Button>
        )}
        <Button size="sm" variant="ghost" disabled={!url} onClick={() => void copy().then((ok) => ok && setMsg('Link copied. Keep it private: anyone with it can see your shifts.'))}>
          <Copy size={14} /> Copy link
        </Button>
      </div>
      {android && (
        <p className="mt-2 text-[11px] text-slate-500">
          Opens Google Calendar&apos;s &quot;From URL&quot; page: paste the link there. New shifts can take a few hours to show up in Google. To add them right now, use &quot;Add this period to
          my calendar&quot;.
        </p>
      )}
      {msg && <p className="mt-2 text-xs text-slate-700">{msg}</p>}
    </div>
  );
}
