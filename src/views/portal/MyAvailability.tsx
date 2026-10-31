import { CalendarCheck, Pencil } from 'lucide-react';
import { useState } from 'react';
import { describeAvailability } from '../../domain/availability';
import { WEEKDAY_SHORT, fmtDay, todayISO } from '../../domain/dates';
import type { DayAvailability, Employee, ISODate } from '../../domain/types';
import { AvailabilityEditor } from '../../components/AvailabilityEditor';
import { Badge, Button, Modal } from '../../components/ui';
import { useStore } from '../../store/useStore';

const label = (d: DayAvailability) => (!d.available ? 'Not available' : d.from ? `${d.from}–${d.to}` : 'All day');

/** Employees keep their own availability up to date; changes start with the next roster that isn't made yet. */
export function MyAvailability({ me, onDone }: { me: Employee; onDone: (msg: string) => void }) {
  const [editing, setEditing] = useState(false);
  const change = me.availabilityChange;
  return (
    <section>
      <div className="mb-2 flex items-center gap-2">
        <h2 className="flex-1 text-sm font-semibold text-slate-900">My availability</h2>
        <Button size="sm" onClick={() => setEditing(true)}>
          <Pencil size={13} /> Change
        </Button>
      </div>
      <div className="rounded-xl border border-slate-200 bg-white">
        {change && (
          <div className="flex items-start gap-2 border-b border-slate-100 bg-blue-50 px-4 py-2.5 text-xs text-blue-900">
            <CalendarCheck size={15} className="mt-0.5 shrink-0" />
            <span>
              Your new availability starts on <b>{fmtDay(change.from)}</b> (sent {fmtDay(change.requestedAt.slice(0, 10))}). Until then rosters use the days below.
            </span>
          </div>
        )}
        <div className="grid grid-cols-7 divide-x divide-slate-100 text-center">
          {(change ? [me.availability, change.availability] : [me.availability]).map((list, row) => (
            <Row key={row} list={list} tag={change ? (row === 0 ? 'Now' : `From ${fmtDay(change.from)}`) : undefined} />
          ))}
        </div>
      </div>
      {editing && (
        <EditAvailability
          initial={change?.availability ?? me.availability}
          onClose={() => setEditing(false)}
          onDone={(from) => {
            setEditing(false);
            onDone(
              from <= todayISO()
                ? 'Availability updated. Your manager has been told.'
                : `Availability saved. It applies from ${fmtDay(from)}, the next roster that isn't made yet. Your manager has been told.`,
            );
          }}
        />
      )}
    </section>
  );
}

function Row({ list, tag }: { list: DayAvailability[]; tag?: string }) {
  return (
    <>
      {tag && (
        <div className="col-span-7 border-t border-slate-100 px-3 pt-2 text-left first:border-t-0">
          <Badge color={tag === 'Now' ? 'slate' : 'blue'}>{tag}</Badge>
        </div>
      )}
      {WEEKDAY_SHORT.map((d, i) => {
        const a = list[i] ?? { available: false };
        return (
          <div key={d} className="px-1 py-2">
            <div className="text-[11px] font-semibold text-slate-500">{d}</div>
            <div className={`text-[11px] ${a.available ? 'font-medium text-emerald-700' : 'text-slate-400'}`}>{a.available ? (a.from ? `${a.from}–${a.to}` : 'All day') : '—'}</div>
          </div>
        );
      })}
    </>
  );
}

function EditAvailability({ initial, onClose, onDone }: { initial: DayAvailability[]; onClose: () => void; onDone: (from: ISODate) => void }) {
  const [value, setValue] = useState(initial);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const incomplete = value.some((d) => d.available && !!d.from !== !!d.to);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = (await useStore.getState().requestAvailability(value)) as { from: ISODate };
      onDone(r.from);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
      setConfirming(false);
    }
  };

  return (
    <Modal
      title="Change my availability"
      onClose={onClose}
      footer={
        confirming ? (
          <>
            <Button variant="ghost" onClick={() => setConfirming(false)} disabled={busy}>
              Back
            </Button>
            <Button variant="primary" onClick={() => void submit()} disabled={busy}>
              Yes, send it
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" disabled={incomplete} onClick={() => setConfirming(true)}>
              Continue
            </Button>
          </>
        )
      }
    >
      {confirming ? (
        <div className="space-y-2 text-sm text-slate-700">
          <p>Please confirm your new availability:</p>
          <ul className="rounded-lg bg-slate-50 px-3 py-2 text-sm">
            {value.map((d, i) => (
              <li key={i} className="flex justify-between">
                <span className="font-medium text-slate-900">{WEEKDAY_SHORT[i]}</span>
                <span className={d.available ? 'text-slate-900' : 'text-slate-400'}>{label(d)}</span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-slate-500">
            If your current roster is already made, this applies from the next roster period. Your manager will be told: {describeAvailability(value)}.
          </p>
          {error && <p className="text-sm text-red-600">{error}</p>}
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-slate-600">Tick the days you can work. Leave the times empty if you can work all day.</p>
          <AvailabilityEditor value={value} onChange={setValue} />
          {incomplete && <p className="text-xs text-red-600">Give both times, or leave both empty for all day.</p>}
          {error && <p className="text-sm text-red-600">{error}</p>}
        </div>
      )}
    </Modal>
  );
}
