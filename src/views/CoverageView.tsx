import { CheckCircle2, CircleDashed, Send } from 'lucide-react';
import { useMemo, useState } from 'react';
import { addDays, fmtDay, todayISO } from '../domain/dates';
import { coverageRows, type CoverageStatus as Status } from '../domain/coverage';
import { LEAVE_INFO, timeLabel } from '../domain/rules';
import { ShiftPanel } from '../components/ShiftPanel';
import { Badge, Empty, PageHeader } from '../components/ui';
import { useData } from '../store/hooks';
import { shiftName } from '../domain/shiftName';

const STATUS: Record<Status, { label: string; hint: string; icon: typeof Send; color: string }> = {
  pending: { label: 'Needs cover', hint: 'Nobody has acted on these yet', icon: CircleDashed, color: 'text-red-600' },
  offered: { label: 'Offered', hint: 'Waiting for someone to accept', icon: Send, color: 'text-amber-600' },
  covered: { label: 'Covered', hint: 'Someone else took the shift', icon: CheckCircle2, color: 'text-emerald-600' },
};

export function CoverageView() {
  const data = useData();
  const today = todayISO();
  const [day, setDay] = useState<string>('');
  const [open, setOpen] = useState<string | null>(null);
  const rows = useMemo(() => coverageRows(data, addDays(today, -1), addDays(today, 13)), [data, today]);
  const shown = day ? rows.filter((r) => r.shift.date === day) : rows;
  const days = [...new Set(rows.map((r) => r.shift.date))];
  const name = (id?: string | null) => data.employees.find((e) => e.id === id)?.name ?? '—';
  const pos = new Map(data.positions.map((p) => [p.id, p]));

  return (
    <div>
      <PageHeader title="Coverage" subtitle="Shifts that need cover and what has been done about them, live." />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select value={day} onChange={(e) => setDay(e.target.value)} className="text-sm">
          <option value="">Next two weeks</option>
          {days.map((d) => (
            <option key={d} value={d}>
              {fmtDay(d)}
            </option>
          ))}
        </select>
        {(Object.keys(STATUS) as Status[]).map((k) => (
          <Badge key={k} color={k === 'pending' ? 'red' : k === 'offered' ? 'amber' : 'green'}>
            {STATUS[k].label}: {shown.filter((r) => r.status === k).length}
          </Badge>
        ))}
      </div>
      {!shown.length ? (
        <Empty>Nothing needs cover. Sick reports, no-shows and offered shifts show up here.</Empty>
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          {(Object.keys(STATUS) as Status[]).map((k) => {
            const { label, hint, icon: Icon, color } = STATUS[k];
            const list = shown.filter((r) => r.status === k);
            return (
              <section key={k} className="rounded-xl border border-slate-200 bg-white">
                <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-2.5">
                  <Icon size={16} className={color} />
                  <h2 className="flex-1 text-sm font-semibold text-slate-900">{label}</h2>
                  <span className="text-xs text-slate-500">{list.length}</span>
                </div>
                <p className="px-4 pt-2 text-[11px] text-slate-400">{hint}</p>
                {list.length === 0 ? (
                  <p className="px-4 py-4 text-sm text-slate-400">None</p>
                ) : (
                  list.map(({ shift: s, cover }) => {
                    const p = pos.get(s.positionId);
                    const waiting = s.offer ? s.offer.to.filter((id) => !s.offer!.declined?.includes(id)) : [];
                    return (
                      <button key={s.id} onClick={() => setOpen(s.id)} className="block w-full border-t border-slate-100 px-4 py-2.5 text-left first:border-t-0 hover:bg-slate-50">
                        <div className="flex items-center gap-2">
                          <span className="h-3 w-1 shrink-0 rounded-full" style={{ background: p?.color ?? '#64748b' }} />
                          <span className="text-sm font-medium text-slate-900">
                            {fmtDay(s.date)} · {timeLabel(s)}
                          </span>
                        </div>
                        <div className="ml-3 text-xs text-slate-500">
                          {shiftName(pos, s)}
                          {s.vacatedBy && ` · ${name(s.vacatedBy.employeeId)} (${LEAVE_INFO[s.vacatedBy.reason]?.short ?? s.vacatedBy.reason})`}
                        </div>
                        {k === 'offered' && s.offer && (
                          <div className="mt-1 ml-3 space-y-0.5 text-xs">
                            <div className="text-slate-600">
                              Sent {fmtDay(s.offer.at.slice(0, 10))} {s.offer.at.slice(11, 16)}
                              {s.offer.by && ` by ${s.offer.by}`} to {s.offer.to.length} {s.offer.to.length === 1 ? 'person' : 'people'}
                            </div>
                            {waiting.length > 0 && <div className="text-amber-700">Waiting: {waiting.map(name).join(', ')}</div>}
                            {!!s.offer.declined?.length && <div className="text-slate-400">Declined: {s.offer.declined.map(name).join(', ')}</div>}
                          </div>
                        )}
                        {k === 'covered' && (
                          <div className="mt-1 ml-3 text-xs text-emerald-700">
                            {s.tempWorker ? `Temp: ${s.tempWorker}` : name(s.employeeId)}
                            {cover && (
                              <span className="text-slate-400">
                                {' '}
                                · {fmtDay(cover.at.slice(0, 10))} {cover.at.slice(11, 16)}
                                {cover.recordedBy && ` by ${cover.recordedBy}`}
                              </span>
                            )}
                          </div>
                        )}
                      </button>
                    );
                  })
                )}
              </section>
            );
          })}
        </div>
      )}
      {open && <ShiftPanel key={open} shiftId={open} onClose={() => setOpen(null)} onOpenShift={setOpen} />}
    </div>
  );
}
