import { fmtShort, mondayOf, WEEKDAY_SHORT, weekdayOf } from '../../domain/dates';
import { availabilityOn } from '../../domain/availability';
import { CONTRACT_LABEL, CONTRACT_RANK, LEAVE_INFO, leavesFor, type RosterIndex } from '../../domain/rules';
import { skillLabel } from '../../domain/skills';
import type { AppData, ContractType, ISODate } from '../../domain/types';
import { LoadBar } from '../../components/LoadBar';
import { weekLoad } from '../../store/hooks';
import { HOLIDAY_CELL, HOLIDAY_HEAD, holidayOn, holidayTitle, ShiftChip } from './shared';
import { shiftName } from '../../domain/shiftName';

interface Props {
  data: AppData;
  idx: RosterIndex;
  days: ISODate[];
  today: ISODate;
  conflicts: Set<string>;
  onOpenShift: (id: string) => void;
  onEmptyCell: (employeeId: string, date: ISODate) => void;
}

export function EmployeesGrid({ data, idx, days, today, conflicts, onOpenShift, onEmptyCell }: Props) {
  const weeks = [...new Set(days.map(mondayOf))];
  const pos = new Map(data.positions.map((p) => [p.id, p]));
  const cols = `190px repeat(${weeks.length}, 140px) repeat(${days.length}, minmax(84px, 1fr))`;
  const groups: ContractType[] = ['full_time', 'part_time', 'casual'];
  const employees = data.employees
    .filter((e) => e.active)
    .sort((a, b) => CONTRACT_RANK[a.contractType] - CONTRACT_RANK[b.contractType] || a.name.localeCompare(b.name));

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <div className="min-w-fit">
        <div className="sticky top-0 z-10 grid border-b border-slate-200 bg-slate-50" style={{ gridTemplateColumns: cols }}>
          <div className="px-3 py-2 text-xs font-semibold text-slate-500">Employee</div>
          {weeks.map((w) => (
            <div key={w} className="border-l border-slate-200 px-2 py-2 text-xs font-semibold text-slate-500">
              Hours wk {fmtShort(w)}
            </div>
          ))}
          {days.map((d) => {
            const holiday = holidayOn(data, d);
            return (
              <div
                key={d}
                title={holiday ? holidayTitle(holiday) : undefined}
                className={`border-l border-slate-200 px-2 py-2 text-xs font-semibold ${holiday ? HOLIDAY_HEAD : d === today ? 'bg-blue-50 text-blue-700' : 'text-slate-700'}`}
              >
                {WEEKDAY_SHORT[weekdayOf(d)]} {fmtShort(d)}
                {holiday && <div className="truncate text-[10px] font-medium">{holiday.name}</div>}
              </div>
            );
          })}
        </div>

        {groups.map((g) => {
          const list = employees.filter((e) => e.contractType === g);
          if (!list.length) return null;
          return (
            <div key={g}>
              <div className="border-b border-slate-200 bg-slate-50/60 px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                {CONTRACT_LABEL[g]} · {list.length}
              </div>
              {list.map((e) => (
                <div key={e.id} className="grid border-b border-slate-100" style={{ gridTemplateColumns: cols }}>
                  <div className="flex items-center gap-2 px-3 py-1.5">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: e.color }} />
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium text-slate-800">{e.name}</div>
                      <div className="truncate text-[10px] text-slate-400">{e.skills.flatMap((s) => (pos.get(s) ? [skillLabel(e, pos.get(s)!)] : [])).join(' · ')}</div>
                    </div>
                  </div>
                  {weeks.map((w) => (
                    <div key={w} className="flex items-center border-l border-slate-100 px-2">
                      <LoadBar dense load={weekLoad(data, idx, e, w)} />
                    </div>
                  ))}
                  {days.map((d) => {
                    const shifts = idx.shiftsOf(e.id).filter((s) => s.date === d);
                    const leave = leavesFor(data, e.id, d)[0];
                    const unavailable = !availabilityOn(e, d)?.available;
                    return (
                      <div
                        key={d}
                        onClick={() => !shifts.length && !leave && onEmptyCell(e.id, d)}
                        className={`flex min-h-10 flex-col gap-1 border-l border-slate-100 p-1 ${d < today ? 'opacity-60' : ''} ${
                          holidayOn(data, d) ? HOLIDAY_CELL : d === today ? 'bg-blue-50/40' : ''
                        } ${unavailable && !shifts.length ? 'hatched' : ''} ${!shifts.length && !leave ? 'cursor-pointer hover:bg-slate-50' : ''}`}
                        title={unavailable ? 'Not available this day' : undefined}
                      >
                        {leave && (
                          <div className="rounded bg-slate-700 px-1.5 py-0.5 text-[10px] font-semibold text-white" title={LEAVE_INFO[leave.type].label}>
                            {LEAVE_INFO[leave.type].short}
                            {leave.from ? ` ${leave.from}–${leave.to}` : ''}
                          </div>
                        )}
                        {shifts.map((s) => (
                          <ShiftChip
                            key={s.id}
                            shift={s}
                            emp={e}
                            position={pos.get(s.positionId)}
                            conflict={conflicts.has(s.id)}
                            onClick={() => onOpenShift(s.id)}
                            label={`${shiftName(pos, s)}${s.training ? ' (training)' : ''}`}
                            sub={`${s.start}–${s.end}`}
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
