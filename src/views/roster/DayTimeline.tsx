import { Plus } from 'lucide-react';
import { useState } from 'react';
import { fmtHours, spanMinutes, todayISO } from '../../domain/dates';
import { LEAVE_INFO, shiftHours, sortShifts, type RosterIndex } from '../../domain/rules';
import type { AppData, ISODate } from '../../domain/types';
import { LoadBar } from '../../components/LoadBar';
import { Button, ContractBadge, Field, Modal } from '../../components/ui';
import { weekLoad } from '../../store/hooks';
import { useStore } from '../../store/useStore';
import { HOLIDAY_HEAD, holidayOn, holidayTitle } from './shared';

export function DayTimeline({
  data,
  idx,
  date,
  conflicts,
  onOpenShift,
}: {
  data: AppData;
  idx: RosterIndex;
  date: ISODate;
  conflicts: Set<string>;
  onOpenShift: (id: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const pos = new Map(data.positions.map((p) => [p.id, p]));
  const order = new Map(data.positions.map((p, i) => [p.id, i]));
  const shifts = sortShifts(data.shifts.filter((s) => s.date === date)).sort((a, b) => (order.get(a.positionId) ?? 0) - (order.get(b.positionId) ?? 0));

  const spans = shifts.map((s) => spanMinutes(s.start, s.end));
  const from = Math.min(6 * 60, ...spans.map((s) => s[0]));
  const to = Math.max(20 * 60, ...spans.map((s) => s[1]));
  const startH = Math.floor(from / 60);
  const endH = Math.ceil(to / 60);
  const total = (endH - startH) * 60;
  const pct = (m: number) => `${((m - startH * 60) / total) * 100}%`;
  const now = new Date();
  const nowMin = date === todayISO() ? now.getHours() * 60 + now.getMinutes() : null;

  const working = [...new Set(shifts.map((s) => s.employeeId).filter(Boolean) as string[])].map((id) => idx.empById.get(id)!).filter(Boolean);
  const onLeave = data.leaves.filter((l) => date >= l.start && date <= l.end);
  const hoursTotal = shifts.reduce((a, s) => a + shiftHours(s), 0);
  const holiday = holidayOn(data, date);

  return (
    <div className="grid gap-4 2xl:grid-cols-[1fr_320px]">
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        {holiday && (
          <div className={`mb-3 rounded-md px-3 py-1.5 text-xs font-medium ${HOLIDAY_HEAD}`}>
            {holidayTitle(holiday)}
          </div>
        )}
        <div className="mb-3 flex items-center justify-between">
          <div className="text-sm text-slate-500">
            {shifts.filter((s) => !s.training).length} shifts · {fmtHours(hoursTotal)} · {shifts.filter((s) => !s.employeeId && !s.tempWorker).length} vacant
            {shifts.some((s) => s.training) && ` · ${shifts.filter((s) => s.training).length} trainee`}
          </div>
          <Button size="sm" onClick={() => setAdding(true)}>
            <Plus size={14} /> Add shift
          </Button>
        </div>
        <div className="relative">
          <div className="ml-36 flex border-b border-slate-200 pb-1 text-[10px] text-slate-400">
            {Array.from({ length: endH - startH }, (_, i) => (
              <div key={i} className="flex-1 border-l border-slate-100 pl-0.5">
                {i % (endH - startH > 12 ? 2 : 1) === 0 ? `${String((startH + i) % 24).padStart(2, '0')}:00` : ''}
              </div>
            ))}
          </div>
          <div className="relative">
            {shifts.map((s, i) => {
              const [a, b] = spans[i];
              const emp = s.employeeId ? idx.empById.get(s.employeeId) : undefined;
              const p = pos.get(s.positionId);
              const vacant = !s.employeeId && !s.tempWorker;
              return (
                <div key={s.id} className="flex h-9 items-center border-b border-slate-50">
                  <div className="w-36 shrink-0 truncate pr-2 text-xs font-medium text-slate-600">
                    <span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: p?.color }} />
                    {p?.name}
                  </div>
                  <div className="relative h-full flex-1">
                    <button
                      onClick={() => onOpenShift(s.id)}
                      className={`absolute top-1 bottom-1 flex items-center truncate rounded px-2 text-[11px] font-semibold shadow-sm hover:brightness-95 ${
                        vacant ? 'border-2 border-dashed border-red-400 bg-red-50 text-red-600' : conflicts.has(s.id) ? 'bg-red-500 text-white' : 'text-white'
                      }`}
                      style={{
                        left: pct(a),
                        width: pct(b - a + startH * 60),
                        background: vacant || conflicts.has(s.id) ? undefined : s.tempWorker ? '#d97706' : p?.color,
                        // Trainees: striped and lighter, they don't count as cover.
                        ...(s.training && !conflicts.has(s.id) ? { opacity: 0.6, backgroundImage: 'repeating-linear-gradient(135deg, rgb(255 255 255 / 0.35) 0 6px, transparent 6px 12px)' } : {}),
                      }}
                    >
                      {vacant ? 'VACANT' : s.tempWorker ? `Temp: ${s.tempWorker}` : emp?.name}
                      {s.training ? ' (trainee)' : ''} · {s.start}–{s.end}
                    </button>
                  </div>
                </div>
              );
            })}
            {nowMin != null && nowMin >= startH * 60 && nowMin <= endH * 60 && (
              <div className="pointer-events-none absolute inset-y-0 ml-36 w-[calc(100%-9rem)]">
                <div className="absolute inset-y-0 w-0.5 bg-red-500" style={{ left: pct(nowMin) }} />
              </div>
            )}
          </div>
          {shifts.length === 0 && <div className="py-10 text-center text-sm text-slate-400">No shifts on this day.</div>}
        </div>
      </div>

      <div className="space-y-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h3 className="mb-3 text-sm font-semibold text-slate-900">Today's staff · weekly load</h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-1">
            {working.map((e) => (
              <div key={e.id}>
                <div className="mb-1 flex items-center gap-1.5 text-xs">
                  <span className="h-2 w-2 rounded-full" style={{ background: e.color }} />
                  <span className="font-medium text-slate-800">{e.name}</span>
                  <ContractBadge type={e.contractType} />
                </div>
                <LoadBar load={weekLoad(data, idx, e, date)} />
              </div>
            ))}
            {!working.length && <p className="text-xs text-slate-400">Nobody assigned.</p>}
          </div>
        </div>
        {onLeave.length > 0 && (
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <h3 className="mb-2 text-sm font-semibold text-slate-900">Absent</h3>
            {onLeave.map((l) => (
              <div key={l.id} className="flex justify-between py-0.5 text-xs">
                <span>{idx.empById.get(l.employeeId)?.name}</span>
                <span className="text-slate-500">{LEAVE_INFO[l.type].short}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      {adding && <AddShiftModal data={data} date={date} onClose={() => setAdding(false)} />}
    </div>
  );
}

function AddShiftModal({ data, date, onClose }: { data: AppData; date: ISODate; onClose: () => void }) {
  const [positionId, setPositionId] = useState(data.positions[0]?.id ?? '');
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('17:00');
  const [breakMinutes, setBreak] = useState(30);
  return (
    <Modal
      title="Add extra shift"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!positionId}
            onClick={() => {
              useStore.getState().addShift({ date, positionId, start, end, breakMinutes, employeeId: null, source: 'manual', locked: true });
              onClose();
            }}
          >
            Add
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Position" className="col-span-2">
          <select value={positionId} onChange={(e) => setPositionId(e.target.value)}>
            {data.positions.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Start">
          <input type="time" value={start} onChange={(e) => setStart(e.target.value)} />
        </Field>
        <Field label="End">
          <input type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
        </Field>
        <Field label="Unpaid break (min)">
          <input type="number" min={0} step={5} value={breakMinutes} onChange={(e) => setBreak(Number(e.target.value) || 0)} />
        </Field>
      </div>
      <p className="mt-3 text-xs text-slate-500">The shift is created vacant; open it to see candidates and assign it.</p>
    </Modal>
  );
}
