import { GraduationCap, Plus } from 'lucide-react';
import { useState } from 'react';
import { addDays, diffDays, fmtDay, todayISO } from '../../domain/dates';
import { STUDENT_DEFAULT_LIMIT } from '../../domain/student';
import type { Employee } from '../../domain/types';
import { Badge, Button, Field, Modal } from '../../components/ui';
import { useStore } from '../../store/useStore';

/** Students see their course breaks and add new ones; they count straight away (no approval). */
export function CourseBreaks({ me, onDone }: { me: Employee; onDone: (msg: string) => void }) {
  const [reporting, setReporting] = useState(false);
  if (!me.student) return null;
  const today = todayISO();
  const limit = me.student.maxHoursFortnight ?? STUDENT_DEFAULT_LIMIT;
  const breaks = me.student.breaks.filter((b) => b.end >= addDays(today, -30));
  const now = breaks.find((b) => b.start <= today && today <= b.end);

  return (
    <section>
      <div className="mb-2 flex items-center gap-2">
        <h2 className="flex-1 text-sm font-semibold text-slate-900">My course breaks</h2>
        <Button size="sm" onClick={() => setReporting(true)}>
          <Plus size={14} /> Report course break
        </Button>
      </div>
      <div className="rounded-xl border border-slate-200 bg-white">
        <div className="flex items-start gap-2 border-b border-slate-100 px-4 py-2.5 text-xs text-slate-600">
          <GraduationCap size={15} className="mt-0.5 shrink-0 text-violet-600" />
          {now ? (
            <span>
              You&apos;re on a course break until {fmtDay(now.end)}: no student visa limit, you can be rostered more hours.
            </span>
          ) : (
            <span>
              While studying you can work up to {limit}h in any fortnight. Add your course breaks so you can be rostered more hours then.
            </span>
          )}
        </div>
        {breaks.length === 0 ? (
          <p className="px-4 py-3 text-sm text-slate-500">No course breaks recorded yet.</p>
        ) : (
          breaks.map((b) => (
            <div key={`${b.start}-${b.end}`} className="flex items-center gap-3 border-t border-slate-100 px-4 py-2.5 first:border-t-0">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-slate-900">
                  {fmtDay(b.start)} → {fmtDay(b.end)}
                </div>
                <div className="text-xs text-slate-500">
                  {b.note ?? 'Course break'} · {diffDays(b.end, b.start) + 1} days
                </div>
              </div>
              {b === now ? <Badge color="green">Now</Badge> : b.end < today ? <Badge>Past</Badge> : <Badge color="blue">Upcoming</Badge>}
            </div>
          ))
        )}
      </div>
      {reporting && (
        <ReportBreak
          onClose={() => setReporting(false)}
          onDone={(msg) => {
            setReporting(false);
            onDone(msg);
          }}
        />
      )}
    </section>
  );
}

function ReportBreak({ onClose, onDone }: { onClose: () => void; onDone: (msg: string) => void }) {
  const today = todayISO();
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState(addDays(today, 27));
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = !!start && !!end && end >= start && end >= today;
  const days = valid ? diffDays(end, start) + 1 : 0;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await useStore.getState().reportCourseBreak({ start, end, note: note.trim() || undefined });
      onDone(`Course break saved: ${fmtDay(start)} → ${fmtDay(end)}. You can be rostered without the student visa limit on those days.`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
      setConfirming(false);
    }
  };

  return (
    <Modal
      title="Report course break"
      onClose={onClose}
      footer={
        confirming ? (
          <>
            <Button variant="ghost" onClick={() => setConfirming(false)} disabled={busy}>
              Back
            </Button>
            <Button variant="primary" onClick={() => void submit()} disabled={busy}>
              Yes, save it
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" disabled={!valid} onClick={() => setConfirming(true)}>
              Continue
            </Button>
          </>
        )
      }
    >
      {confirming ? (
        <div className="space-y-2 text-sm text-slate-700">
          <p>Please confirm your course break:</p>
          <p className="rounded-lg bg-slate-50 px-3 py-2 font-medium text-slate-900">
            {fmtDay(start)} → {fmtDay(end)} · {days} days{note.trim() ? ` · ${note.trim()}` : ''}
          </p>
          <p className="text-xs text-slate-500">
            On these days the student visa limit won&apos;t apply and you may be rostered more hours. Only report the official breaks of your course.
          </p>
          {error && <p className="text-sm text-red-600">{error}</p>}
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-slate-600">The official break dates of your course (semester or holiday break).</p>
          <div className="grid grid-cols-2 gap-2">
            <Field label="First day">
              <input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
            </Field>
            <Field label="Last day">
              <input type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} />
            </Field>
          </div>
          <Field label="Note (optional)">
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Summer break" maxLength={100} />
          </Field>
          {start && end && end < start && <p className="text-xs text-red-600">The last day is before the first day.</p>}
          {end && end < today && <p className="text-xs text-red-600">That break is already over.</p>}
          {error && <p className="text-sm text-red-600">{error}</p>}
        </div>
      )}
    </Modal>
  );
}
