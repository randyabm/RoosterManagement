import { CalendarClock, FileText, LogOut, Thermometer, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { addDays, diffDays, fmtDay, fmtHours, fmtShort, mondayOf, todayISO } from '../domain/dates';
import { LEAVE_INFO, leaveBlocksShift, shiftHours, sortShifts } from '../domain/rules';
import type { Leave } from '../domain/types';
import { LeaveDocuments } from '../components/LeaveDocuments';
import { Badge, Button, Empty, Field, Modal } from '../components/ui';
import { DOCUMENT_ACCEPT, fmtSize, uploadDocuments } from '../lib/documents';
import { useAuth, type User } from '../store/auth';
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
  const [reporting, setReporting] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const pos = new Map(data.positions.map((p) => [p.id, p]));

  const from = showPast ? addDays(today, -7) : today;
  const to = addDays(today, range - 1);
  const shifts = sortShifts(data.shifts.filter((s) => s.date >= from && s.date <= to));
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

            <Button variant="warning" className="w-full py-3 text-base" onClick={() => setReporting(true)}>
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
        <AccountSection />
      </main>

      {reporting && me && (
        <ReportSick
          onClose={() => setReporting(false)}
          onDone={(msg) => {
            setReporting(false);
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

function ReportSick({ onClose, onDone }: { onClose: () => void; onDone: (message: string) => void }) {
  const data = useData();
  const today = todayISO();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [note, setNote] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const valid = !!from && !!to && to >= from;
  const days = valid ? diffDays(to, from) + 1 : 0;
  const minDays = data.settings.sickCertificateDays;
  const needsCertificate = minDays > 0 && days >= minDays;
  const probe = { start: from, end: valid ? to : from } as Leave;
  const affected = sortShifts(data.shifts.filter((s) => valid && leaveBlocksShift(probe, s)));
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
