import { CalendarClock, CalendarPlus, FileText, LogOut, MessageSquareText, Repeat2, Sparkles, Thermometer, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { addDays, diffDays, fmtDay, fmtHours, fmtShort, mondayOf, todayISO } from '../domain/dates';
import { LEAVE_INFO, leaveBlocksShift, shiftHours, sortShifts } from '../domain/rules';
import type { Leave, Shift } from '../domain/types';
import { api } from '../api';
import { LeaveDocuments } from '../components/LeaveDocuments';
import { NotificationsCard } from '../components/NotificationsCard';
import { PhoneCard } from '../components/PhoneCard';
import { Badge, Button, Empty, Field, Modal } from '../components/ui';
import { DOCUMENT_ACCEPT, fmtSize, uploadDocuments } from '../lib/documents';
import { profilesOf, useAuth, type User } from '../store/auth';
import { useData } from '../store/hooks';
import { useStore } from '../store/useStore';
import { shiftCode } from './roster/SheetGrid';
import { holidayOn } from './roster/shared';
import { AccountSection } from './UsersSection';

/** What an employee account sees: their own shifts and leave, and a way to report sick. */
export function EmployeePortal({ user }: { user: User }) {
  const data = useData();
  const today = todayISO();
  const me = data.employees.find((e) => e.id === user.employeeId);
  const [range, setRange] = useState<14 | 28>(14);
  const [showPast, setShowPast] = useState(false);
  const [reporting, setReporting] = useState<Prefill | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const pos = new Map(data.positions.map((p) => [p.id, p]));

  const from = showPast ? addDays(today, -7) : today;
  const to = addDays(today, range - 1);
  const mine = data.shifts.filter((s) => s.employeeId === user.employeeId);
  const shifts = sortShifts(mine.filter((s) => s.date >= from && s.date <= to));
  const offers = sortShifts(
    data.shifts.filter((s) => !s.employeeId && s.date >= today && s.offer?.to.includes(user.employeeId ?? '') && !s.offer.declined?.includes(user.employeeId ?? '')),
  );
  const weeks = [...new Set(shifts.map((s) => mondayOf(s.date)))];
  const leaves = [...data.leaves].filter((l) => l.end >= addDays(today, -60)).sort((a, b) => b.start.localeCompare(a.start));
  const pending = leaves.filter((l) => l.certificateRequired && !l.attachments?.length);

  return (
    <div className="min-h-full bg-slate-50">
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-3">
          <CalendarClock className="shrink-0 text-blue-600" size={22} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-bold text-slate-900">My roster</div>
            <div className="truncate text-xs text-slate-500">
              {me?.name ?? user.name} · {data.settings.businessName}
            </div>
          </div>
          {profilesOf(user).length > 1 && (
            <Button size="sm" variant="ghost" onClick={() => useAuth.getState().pickProfile()} title="Switch profile">
              <Repeat2 size={14} /> <span className="hidden sm:inline">Switch profile</span>
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => void useAuth.getState().logout()}>
            <LogOut size={14} /> Sign out
          </Button>
        </div>
      </header>

      <main className="mx-auto max-w-2xl space-y-5 px-4 py-5">
        {!me ? (
          <Empty>Your account isn't linked to an employee record yet. Ask an administrator to link it in Settings → Users.</Empty>
        ) : (
          <>
            <ErrorBanner />
            {done && (
              <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                <span className="flex-1">{done}</span>
                <button onClick={() => setDone(null)} aria-label="Dismiss">
                  <X size={14} />
                </button>
              </div>
            )}
            {pending.length > 0 && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                {pending.length === 1 ? 'A medical certificate is' : `${pending.length} medical certificates are`} still needed — upload {pending.length === 1 ? 'it' : 'them'} under <b>My leave</b>.
              </div>
            )}

            {offers.length > 0 && <Offers shifts={offers} onDone={setDone} />}

            <TellUs onUnderstood={setReporting} />
            <Button variant="warning" className="w-full py-3 text-base" onClick={() => setReporting({})}>
              <Thermometer size={18} /> Report sick
            </Button>

            <section>
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <h2 className="flex-1 text-sm font-semibold text-slate-900">My shifts</h2>
                <label className="flex items-center gap-1.5 text-xs text-slate-600">
                  <input type="checkbox" checked={showPast} onChange={(e) => setShowPast(e.target.checked)} /> Last week
                </label>
                <select value={range} onChange={(e) => setRange(Number(e.target.value) as 14 | 28)} className="text-xs">
                  <option value={14}>Next 2 weeks</option>
                  <option value={28}>Next 4 weeks</option>
                </select>
              </div>
              {!shifts.length ? (
                <Empty>No shifts rostered in these days.</Empty>
              ) : (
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
              )}
            </section>

            <section>
              <h2 className="mb-2 text-sm font-semibold text-slate-900">My leave</h2>
              {!leaves.length ? (
                <Empty>No leave in the last two months.</Empty>
              ) : (
                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                  {leaves.map((l) => (
                    <LeaveRow key={l.id} leave={l} />
                  ))}
                </div>
              )}
            </section>
          </>
        )}
        {me && <NotificationsCard hint="Get notified when your roster is published, a shift is offered to you or your shifts change." />}
        {me && <PhoneCard />}
        <AccountSection />
      </main>

      {reporting && me && (
        <ReportSick
          prefill={reporting}
          onClose={() => setReporting(null)}
          onDone={(msg) => {
            setReporting(null);
            setDone(msg);
          }}
        />
      )}
    </div>
  );
}

function LeaveRow({ leave: l }: { leave: Leave }) {
  const days = diffDays(l.end, l.start) + 1;
  return (
    <div className="flex flex-wrap items-start gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-slate-900">{LEAVE_INFO[l.type].label}</div>
        <div className="text-xs text-slate-500">
          {fmtDay(l.start)}
          {l.end !== l.start && ` → ${fmtDay(l.end)}`} · {days} day{days > 1 ? 's' : ''}
        </div>
        {l.note && <div className="mt-0.5 text-xs text-slate-400">{l.note}</div>}
      </div>
      <LeaveDocuments leave={l} canUpload />
    </div>
  );
}

/** What was understood from a written message, to start the Report sick form with. */
interface Prefill {
  from?: string;
  to?: string;
  note?: string;
  question?: string;
  source?: 'ai' | 'rules';
}

/** "Tell us what's happening": a free-text message, read by AI (or rules) and turned into a sick report to confirm. */
function TellUs({ onUnderstood }: { onUnderstood: (p: Prefill) => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="rounded-xl border border-slate-200 bg-white p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          const r = await api<Prefill & { isAbsence: boolean }>('/api/me/sick/interpret', { text, today: todayISO() });
          if (!r.isAbsence) setError("That doesn't look like an absence. Use Report sick below, or write e.g. \"sick today and tomorrow\".");
          else {
            onUnderstood({ ...r, note: r.note ?? text.trim().slice(0, 200) });
            setText('');
          }
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold text-slate-900">
        <MessageSquareText size={15} /> Can't make it? Just tell us
      </label>
      <div className="flex gap-2">
        <input className="min-w-0 flex-1" value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Estoy enfermo, no puedo ir hoy ni mañana" maxLength={500} />
        <Button type="submit" variant="primary" disabled={busy || !text.trim()}>
          {busy ? 'Reading…' : 'Next'}
        </Button>
      </div>
      <p className="mt-1.5 text-[11px] text-slate-400">You'll confirm the days before anything is sent.</p>
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
    </form>
  );
}

/** Vacant shifts a supervisor offered to this person: the first to accept gets it. */
function Offers({ shifts, onDone }: { shifts: Shift[]; onDone: (msg: string) => void }) {
  const data = useData();
  const pos = new Map(data.positions.map((p) => [p.id, p]));
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const act = async (s: Shift, accept: boolean) => {
    setBusy(s.id);
    setError(null);
    try {
      if (accept) {
        await useStore.getState().acceptOffer(s.id);
        onDone(`The shift on ${fmtDay(s.date)} ${s.start}–${s.end} is yours. Thank you!`);
      } else await useStore.getState().declineOffer(s.id);
    } catch (e) {
      setError((e as Error).message);
      useStore.getState().clearError();
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="rounded-xl border border-blue-200 bg-blue-50 p-4">
      <h2 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-blue-900">
        <CalendarPlus size={15} /> Shifts offered to you
      </h2>
      <div className="space-y-2">
        {shifts.map((s) => {
          const p = pos.get(s.positionId);
          return (
            <div key={s.id} className="flex flex-wrap items-center gap-3 rounded-lg bg-white px-3 py-2.5">
              <span className="h-8 w-1 shrink-0 rounded-full" style={{ background: p?.color ?? '#64748b' }} />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-slate-900">
                  {fmtDay(s.date)} · {s.start}–{s.end}
                </div>
                <div className="text-xs text-slate-500">
                  {p?.name} · {shiftCode(s, p)} · {fmtHours(shiftHours(s))}
                </div>
              </div>
              <div className="flex gap-1.5">
                <Button size="sm" variant="primary" disabled={!!busy} onClick={() => void act(s, true)}>
                  {busy === s.id ? '…' : 'Accept'}
                </Button>
                <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void act(s, false)}>
                  Decline
                </Button>
              </div>
            </div>
          );
        })}
      </div>
      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
    </section>
  );
}

function ReportSick({ prefill, onClose, onDone }: { prefill: Prefill; onClose: () => void; onDone: (message: string) => void }) {
  const data = useData();
  const today = todayISO();
  const [from, setFrom] = useState(prefill.from ?? today);
  const [to, setTo] = useState(prefill.to ?? prefill.from ?? today);
  const [note, setNote] = useState(prefill.note ?? '');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const valid = !!from && !!to && to >= from;
  const days = valid ? diffDays(to, from) + 1 : 0;
  const minDays = data.settings.sickCertificateDays;
  const needsCertificate = minDays > 0 && days >= minDays;
  const probe = { start: from, end: valid ? to : from } as Leave;
  const affected = sortShifts(data.shifts.filter((s) => valid && s.employeeId && leaveBlocksShift(probe, s)));
  const pos = new Map(data.positions.map((p) => [p.id, p]));

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const attachments = files.length ? await uploadDocuments(files) : undefined;
      const r = await useStore.getState().reportSick({ from, to, note: note.trim() || undefined, attachments });
      const n = r?.vacated.length ?? 0;
      onDone(
        `Sick leave recorded${days > 1 ? ` for ${days} days` : ''}. ${n ? `Your ${n} shift${n === 1 ? ' has' : 's have'} been released so a supervisor can cover ${n === 1 ? 'it' : 'them'}.` : 'You had no shifts in those days.'}${
          needsCertificate && !files.length ? ' Remember to upload your medical certificate.' : ''
        } Get well soon!`,
      );
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Report sick"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="warning" disabled={!valid || busy} onClick={() => void submit()}>
            {busy ? 'Sending…' : 'Report sick'}
          </Button>
        </>
      }
    >
      {prefill.source && (
        <div className="mb-3 flex items-start gap-1.5 rounded-md bg-blue-50 px-3 py-2 text-xs text-blue-900">
          <Sparkles size={13} className="mt-0.5 shrink-0" />
          <span>
            {prefill.question ? <b>{prefill.question} </b> : 'Check the days we understood from your message. '}
            Change them below if they're not right.
          </span>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Field label="First day">
          <input
            type="date"
            value={from}
            min={addDays(today, -14)}
            onChange={(e) => {
              setFrom(e.target.value);
              if (e.target.value > to) setTo(e.target.value);
            }}
          />
        </Field>
        <Field label="Last day">
          <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
        </Field>
      </div>
      <Field label="Note (optional)" className="mt-3">
        <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Flu, expect to be back on Monday" />
      </Field>

      <div className="mt-3">
        <div className="mb-1 text-xs font-medium text-slate-600">
          Medical certificate {needsCertificate ? <span className="text-amber-700">(required for {minDays}+ days — you can also upload it later)</span> : '(optional)'}
        </div>
        {files.map((f, i) => (
          <div key={i} className="mb-1 flex items-center gap-2 text-xs text-slate-700">
            <FileText size={13} /> <span className="flex-1 truncate">{f.name}</span> <span className="text-slate-400">{fmtSize(f.size)}</span>
            <button onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`} className="text-slate-400 hover:text-red-600">
              <X size={13} />
            </button>
          </div>
        ))}
        <Button size="sm" onClick={() => fileRef.current?.click()}>
          <FileText size={13} /> Add PDF or photo
        </Button>
        <input
          ref={fileRef}
          type="file"
          multiple
          accept={DOCUMENT_ACCEPT}
          className="hidden"
          onChange={(e) => {
            setFiles([...files, ...(e.target.files ?? [])]);
            e.target.value = '';
          }}
        />
      </div>

      <div className="mt-4 rounded-md bg-slate-50 p-3 text-xs text-slate-600">
        {affected.length ? (
          <>
            <div className="mb-1 font-medium text-slate-700">These shifts will be released to be covered:</div>
            {affected.map((s) => (
              <div key={s.id}>
                {fmtDay(s.date)} · {s.start}–{s.end} · {pos.get(s.positionId)?.name}
              </div>
            ))}
          </>
        ) : (
          'You have no shifts in these days.'
        )}
      </div>
      {error && <p className="mt-3 text-xs text-red-600">{error}</p>}
    </Modal>
  );
}

function ErrorBanner() {
  const error = useStore((s) => s.error);
  if (!error) return null;
  return (
    <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
      <span className="flex-1">{error}</span>
      <button onClick={() => useStore.getState().clearError()} aria-label="Dismiss">
        <X size={14} />
      </button>
    </div>
  );
}
