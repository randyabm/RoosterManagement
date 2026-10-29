import { fmtShort, WEEKDAY_SHORT, weekdayOf } from '../../domain/dates';
import type { RosterIndex } from '../../domain/rules';
import type { AppData, ISODate, Shift } from '../../domain/types';
import { HOLIDAY_CELL, HOLIDAY_HEAD, holidayOn, holidayTitle, ShiftChip } from './shared';

interface Props {
  data: AppData;
  idx: RosterIndex;
  days: ISODate[];
  today: ISODate;
  conflicts: Set<string>;
  onOpenShift: (id: string) => void;
  onOpenDay: (d: ISODate) => void;
}

export function PositionsGrid({ data, idx, days, today, conflicts, onOpenShift, onOpenDay }: Props) {
  const byDay = new Map<ISODate, Shift[]>();
  for (const d of days) byDay.set(d, []);
  for (const s of data.shifts) byDay.get(s.date)?.push(s);

  const cols = `180px repeat(${days.length}, minmax(96px, 1fr))`;

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <div className="min-w-fit">
        {/* Header */}
        <div className="sticky top-0 z-10 grid border-b border-slate-200 bg-slate-50" style={{ gridTemplateColumns: cols }}>
          <div className="px-3 py-2 text-xs font-semibold text-slate-500">Position / shift</div>
          {days.map((d) => {
            // Trainees are extra people: they don't count as needed or covered.
            const list = byDay.get(d)!.filter((s) => !s.training);
            const covered = list.filter((s) => s.employeeId || s.tempWorker).length;
            const holiday = holidayOn(data, d);
            return (
              <button
                key={d}
                onClick={() => onOpenDay(d)}
                title={holiday ? holidayTitle(holiday) : undefined}
                className={`border-l border-slate-200 px-2 py-1.5 text-left hover:brightness-95 ${holiday ? HOLIDAY_HEAD : d === today ? 'bg-blue-50' : ''}`}
              >
                <div className={`text-xs font-semibold ${holiday ? '' : d === today ? 'text-blue-700' : 'text-slate-700'}`}>
                  {WEEKDAY_SHORT[weekdayOf(d)]} {fmtShort(d)}
                </div>
                <div className={`truncate text-[10px] ${covered < list.length ? 'font-semibold text-red-600' : holiday ? 'font-medium' : 'text-slate-400'}`}>
                  {holiday ? `${holiday.name}${holiday.closed ? ' · closed' : ''}` : `${covered}/${list.length} covered`}
                </div>
              </button>
            );
          })}
        </div>

        {data.positions.map((p) => {
          const templateIds = new Set(p.shifts.map((t) => t.id));
          const extra = days.some((d) => byDay.get(d)!.some((s) => s.positionId === p.id && (!s.templateId || !templateIds.has(s.templateId))));
          if (!p.active && !days.some((d) => byDay.get(d)!.some((s) => s.positionId === p.id))) return null;
          const rows = [
            ...p.shifts.map((t) => ({ key: t.id, label: t.name, sub: `${t.start}–${t.end} · ×${t.headcount}`, tpl: t })),
            ...(extra ? [{ key: '__extra', label: 'Extra', sub: 'additional shifts', tpl: undefined }] : []),
          ];
          return (
            <div key={p.id} className="border-b border-slate-200 last:border-b-0">
              <div className="flex items-center gap-2 bg-slate-50/60 px-3 py-1.5 text-xs font-semibold text-slate-800">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: p.color }} />
                {p.name}
                {p.priority === 1 && <span className="text-[10px] font-medium text-red-500">critical</span>}
              </div>
              {rows.map((r) => (
                <div key={r.key} className="grid border-t border-slate-100" style={{ gridTemplateColumns: cols }}>
                  <div className="px-3 py-1.5">
                    <div className="text-xs font-medium text-slate-700">{r.label}</div>
                    <div className="text-[10px] text-slate-400">{r.sub}</div>
                  </div>
                  {days.map((d) => {
                    const list = byDay
                      .get(d)!
                      .filter((s) => s.positionId === p.id && (r.tpl ? s.templateId === r.tpl.id : !s.templateId || !templateIds.has(s.templateId)));
                    const scheduledDay = r.tpl ? r.tpl.days.includes(weekdayOf(d)) : true;
                    return (
                      <div
                        key={d}
                        className={`flex flex-col gap-1 border-l border-slate-100 p-1 ${d < today ? 'opacity-60' : ''} ${holidayOn(data, d) ? HOLIDAY_CELL : d === today ? 'bg-blue-50/40' : ''} ${
                          !scheduledDay && list.length === 0 ? 'hatched' : ''
                        }`}
                      >
                        {list.map((s) => (
                          <ShiftChip
                            key={s.id}
                            shift={s}
                            emp={s.employeeId ? idx.empById.get(s.employeeId) : undefined}
                            conflict={conflicts.has(s.id)}
                            onClick={() => onOpenShift(s.id)}
                            label={!r.tpl && s.employeeId ? `${idx.empById.get(s.employeeId)?.name.split(' ')[0]} ${s.start}` : undefined}
                          />
                        ))}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
