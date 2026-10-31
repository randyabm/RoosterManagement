import { GraduationCap, Search, X } from 'lucide-react';
import { availabilityOn } from '../../domain/availability';
import { useState } from 'react';
import { fmtHours, mondayOf, WEEKDAY_SHORT, weekdayOf, fmtShort, fromISO } from '../../domain/dates';
import { CONTRACT_SHORT, LEAVE_INFO, leavesFor, shiftHours, type RosterIndex } from '../../domain/rules';
import type { AppData, ContractType, Employee, ISODate, Leave, Position, Shift } from '../../domain/types';
import { useUi } from '../../store/ui';
import { HOLIDAY_CELL, HOLIDAY_HEAD, holidayOn, holidayTitle } from './shared';
import { weekLoad, type Load } from '../../store/hooks';

interface Props {
  data: AppData;
  idx: RosterIndex;
  days: ISODate[];
  today: ISODate;
  conflicts: Set<string>;
  onOpenShift: (id: string) => void;
  onEmptyCell: (employeeId: string, date: ISODate) => void;
}

/** Short code the roster uses for a shift: the template name (E1, L4, MM3…), plus the hours when it was shortened. */
export function shiftCode(s: Shift, position?: Position): string {
  const t = position?.shifts.find((x) => x.id === s.templateId);
  const base = t?.name ?? position?.name ?? '?';
  return t && (t.start !== s.start || t.end !== s.end) ? `${base} (${fmtHours(shiftHours(s)).toUpperCase()})` : base;
}

const leaveCode = (l: Leave) => (l.type === 'unavailable' ? 'N/A' : LEAVE_INFO[l.type].short);
const tint = (hex: string) => `${hex}22`;

/** Hours still free this week before the person's weekly maximum. */
const available = (l: Load) => l.max - l.worked - l.scheduled;

function loadTitle(e: Employee, l: Load, shifts: number): string {
  const assigned = l.worked + l.scheduled;
  return [
    `${e.name} — ${shifts} shifts`,
    `Assigned ${fmtHours(assigned)} (worked ${fmtHours(l.worked)}, still rostered ${fmtHours(l.scheduled)})`,
    l.target > 0 ? `Contract ${fmtHours(l.target)}${assigned < l.target ? ` — ${fmtHours(l.target - assigned)} short` : ''}` : '',
    `Max ${fmtHours(l.max)} — ${available(l) >= 0 ? `${fmtHours(available(l))} available` : `${fmtHours(-available(l))} over`}`,
    l.overtime > 0.01 ? `Overtime ${fmtHours(l.overtime)}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * The roster as it is printed: one row per employee, one column per day with the shift code,
 * and the number of shifts per week at the end.
 */
export function SheetGrid({ data, idx, days, today, conflicts, onOpenShift, onEmptyCell }: Props) {
  const detail = useUi((u) => u.sheetDetail);
  const setDetail = useUi((u) => u.setSheetDetail);
  const [query, setQuery] = useState('');
  const [positionId, setPositionId] = useState('');
  const [contract, setContract] = useState<ContractType | ''>('');
  const [selected, setSelected] = useState<string | null>(null);
  const [sort, setSort] = useState<'name' | 'available'>('name');

  const pos = new Map(data.positions.map((p) => [p.id, p]));
  const weeks = [...new Set(days.map(mondayOf))];
  const inDays = new Set(days);
  const shiftsOn = (employeeId: string, d: ISODate) => idx.shiftsOf(employeeId).filter((s) => s.date === d);
  const rangeShifts = (employeeId: string) => idx.shiftsOf(employeeId).filter((s) => inDays.has(s.date));

  const q = query.trim().toLowerCase();
  const free = (loads: Load[]) => loads.reduce((a, l) => a + Math.max(0, available(l)), 0);
  const employees = data.employees
    .filter((e) => e.active)
    .filter((e) => !selected || e.id === selected)
    .filter((e) => !q || e.name.toLowerCase().includes(q))
    .filter((e) => !contract || e.contractType === contract)
    .filter((e) => !positionId || rangeShifts(e.id).some((s) => s.positionId === positionId))
    .map((e) => ({ e, loads: weeks.map((w) => weekLoad(data, idx, e, w)) }))
    .sort((a, b) => (sort === 'available' ? free(b.loads) - free(a.loads) : 0) || a.e.name.localeCompare(b.e.name));
  const selectedEmp = selected ? data.employees.find((e) => e.id === selected) : undefined;

  const compact = detail === 'compact';
  const cellW = compact ? 'min-w-14' : 'min-w-24';

  return (
    <div className="space-y-3">
      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative">
          <Search size={14} className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-slate-400" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search employee" className="w-48 text-sm" style={{ paddingLeft: 26 }} />
        </label>
        <select value={positionId} onChange={(e) => setPositionId(e.target.value)} className="text-sm">
          <option value="">All positions</option>
          {data.positions
            .filter((p) => p.active)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
        </select>
        <select value={contract} onChange={(e) => setContract(e.target.value as ContractType | '')} className="text-sm">
          <option value="">All contracts</option>
          <option value="full_time">Full time</option>
          <option value="part_time">Part time</option>
          <option value="casual">Casual</option>
        </select>
        {selectedEmp && (
          <button onClick={() => setSelected(null)} className="inline-flex items-center gap-1 rounded-full bg-slate-900 px-2.5 py-1 text-xs font-medium text-white">
            {selectedEmp.name} <X size={12} />
          </button>
        )}
        <select value={sort} onChange={(e) => setSort(e.target.value as 'name' | 'available')} className="text-sm">
          <option value="name">Sort by name</option>
          <option value="available">Most hours available</option>
        </select>
        <span className="text-xs text-slate-500">{employees.length} employees</span>
        <div className="ml-auto flex rounded-lg border border-slate-200 bg-white p-0.5 shadow-sm">
          {(
            [
              ['compact', 'Compact'],
              ['detailed', 'Detailed'],
            ] as const
          ).map(([d, label]) => (
            <button
              key={d}
              onClick={() => setDetail(d)}
              className={`rounded-md px-3 py-1 text-sm font-medium ${detail === d ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="max-h-[75vh] overflow-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full border-separate border-spacing-0 text-xs">
          <thead className="sticky top-0 z-20 bg-slate-50">
            <tr>
              <th className="sticky left-0 z-30 border-b border-slate-200 bg-slate-50 px-3 py-2 text-left font-semibold text-slate-500">Employee</th>
              {days.map((d) => {
                const holiday = holidayOn(data, d);
                return (
                  <th
                    key={d}
                    title={holiday ? holidayTitle(holiday) : undefined}
                    className={`border-b border-l border-slate-200 px-1 py-2 text-center font-semibold whitespace-nowrap ${cellW} ${
                      holiday ? HOLIDAY_HEAD : d === today ? 'bg-blue-50 text-blue-700' : 'text-slate-700'
                    } ${weekdayOf(d) === 0 && d !== days[0] ? 'border-l-2 border-l-slate-300' : ''}`}
                  >
                    {WEEKDAY_SHORT[weekdayOf(d)]} {fromISO(d).getDate()}-{fmtShort(d).split(' ')[1]}
                    {holiday && <div className="mx-auto max-w-24 truncate text-[10px] font-medium">{holiday.name}</div>}
                  </th>
                );
              })}
              {weeks.map((w, i) => (
                <th key={w} className={`border-b border-l border-slate-200 px-2 py-2 text-center font-semibold whitespace-nowrap text-slate-500 ${i === 0 ? 'border-l-2 border-l-slate-300' : ''}`}>
                  Hours wk {weeks.length > 1 ? i + 1 : ''}
                  <div className="text-[10px] font-normal">assigned · available / max</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {employees.map(({ e, loads }) => (
              <tr key={e.id} className="group">
                <td className="sticky left-0 z-10 border-b border-slate-100 bg-white px-3 py-1 group-hover:bg-slate-50">
                  <button
                    onClick={() => setSelected(selected === e.id ? null : e.id)}
                    className="flex max-w-56 items-center gap-2 text-left hover:text-blue-700"
                    title={`${selected === e.id ? 'Show everyone' : `Show only ${e.name}`}\n${weeks.map((w, i) => `Week of ${fmtShort(w)}: ${fmtHours(loads[i].worked + loads[i].scheduled)} assigned, ${fmtHours(Math.max(0, available(loads[i])))} available`).join('\n')}`}
                  >
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: e.color }} />
                    <span className="truncate font-medium text-slate-800">{e.name}</span>
                    <span className="text-[10px] text-slate-400">{CONTRACT_SHORT[e.contractType]}</span>
                  </button>
                </td>
                {days.map((d) => {
                  const shifts = shiftsOn(e.id, d);
                  const leave = leavesFor(data, e.id, d)[0];
                  const unavailable = !availabilityOn(e, d)?.available;
                  const empty = !shifts.length && !leave;
                  return (
                    <td
                      key={d}
                      onClick={() => empty && onEmptyCell(e.id, d)}
                      className={`border-b border-l border-slate-100 p-0.5 text-center align-middle ${holidayOn(data, d) ? HOLIDAY_CELL : d === today ? 'bg-blue-50/40' : ''} ${
                        weekdayOf(d) === 0 && d !== days[0] ? 'border-l-2 border-l-slate-300' : ''
                      } ${empty ? 'cursor-pointer hover:bg-slate-50' : ''} ${empty && unavailable ? 'hatched' : ''}`}
                      title={empty && unavailable ? 'Not available this day' : undefined}
                    >
                      <div className="flex flex-col gap-0.5">
                        {leave && (
                          <span className="rounded bg-slate-700 px-1 py-0.5 text-[10px] font-semibold text-white" title={LEAVE_INFO[leave.type].label}>
                            {leaveCode(leave)}
                            {!compact && leave.from ? ` ${leave.from}–${leave.to}` : ''}
                          </span>
                        )}
                        {shifts.map((s) => {
                          const p = pos.get(s.positionId);
                          const color = p?.color ?? '#64748b';
                          const dim = positionId && s.positionId !== positionId;
                          return (
                            <button
                              key={s.id}
                              onClick={() => onOpenShift(s.id)}
                              title={`${p?.name ?? '?'} · ${s.start}–${s.end} · ${fmtHours(shiftHours(s))}${s.note ? `\n${s.note}` : ''}`}
                              className={`rounded px-1 py-0.5 font-semibold whitespace-nowrap hover:brightness-95 ${dim ? 'opacity-25' : ''} ${
                                conflicts.has(s.id) ? 'ring-1 ring-red-500' : ''
                              } ${s.training ? 'border border-dashed border-violet-400' : ''}`}
                              style={{ background: tint(color), color: '#0f172a', borderLeft: s.training ? undefined : `3px solid ${color}` }}
                            >
                              <span className="inline-flex items-center gap-0.5 text-[11px]">
                                {s.training && <GraduationCap size={10} />}
                                {shiftCode(s, p)}
                                {s.note && <span className="text-amber-600">•</span>}
                              </span>
                              {!compact && (
                                <>
                                  <span className="block text-[10px] font-normal text-slate-600">
                                    {s.start}–{s.end}
                                  </span>
                                  <span className="block truncate text-[10px] font-normal text-slate-500">{p?.name}</span>
                                </>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </td>
                  );
                })}
                {weeks.map((w, i) => {
                  const l = loads[i];
                  const shifts = new Set(rangeShifts(e.id).filter((s) => mondayOf(s.date) === w && !s.training).map((s) => s.date)).size;
                  const left = available(l);
                  const short = l.target - l.worked - l.scheduled;
                  return (
                    <td
                      key={w}
                      title={loadTitle(e, l, shifts)}
                      className={`cursor-help border-b border-l border-slate-100 px-2 text-center whitespace-nowrap ${i === 0 ? 'border-l-2 border-l-slate-300' : ''}`}
                    >
                      <div className="font-semibold text-slate-800">{fmtHours(l.worked + l.scheduled)}</div>
                      <div className={`text-[10px] ${left < -0.01 ? 'font-semibold text-red-600' : left > 0.01 ? 'font-semibold text-emerald-600' : 'text-slate-400'}`}>
                        {left < -0.01 ? `+${fmtHours(-left)} over` : fmtHours(left)} / {fmtHours(l.max)}
                      </div>
                      {!compact && (
                        <div className="text-[10px] text-slate-500">
                          {shifts} shifts{short > 0.01 ? <span className="text-blue-600"> · −{fmtHours(short)} contract</span> : ''}
                        </div>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
            {!employees.length && (
              <tr>
                <td colSpan={days.length + weeks.length + 1} className="p-6 text-center text-sm text-slate-500">
                  No employees match these filters.
                </td>
              </tr>
            )}
          </tbody>
          {!selected && employees.length > 0 && (
            <tfoot className="sticky bottom-0 z-20 bg-slate-50">
              <tr>
                <td className="sticky left-0 z-30 border-t border-slate-200 bg-slate-50 px-3 py-1.5 font-semibold text-slate-500">Shifts per day</td>
                {days.map((d) => (
                  <td key={d} className={`border-t border-l border-slate-200 text-center font-semibold text-slate-600 ${weekdayOf(d) === 0 && d !== days[0] ? 'border-l-2 border-l-slate-300' : ''}`}>
                    {employees.reduce((a, { e }) => a + shiftsOn(e.id, d).filter((s) => !s.training && (!positionId || s.positionId === positionId)).length, 0)}
                  </td>
                ))}
                {weeks.map((w, i) => (
                  <td key={w} className={`border-t border-l border-slate-200 ${i === 0 ? 'border-l-2 border-l-slate-300' : ''}`} />
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {selectedEmp && <ByPosition data={data} shifts={rangeShifts(selectedEmp.id)} name={selectedEmp.name} onOpenShift={onOpenShift} />}
    </div>
  );
}

/** What one person works in the visible days, grouped by position. */
function ByPosition({ data, shifts, name, onOpenShift }: { data: AppData; shifts: Shift[]; name: string; onOpenShift: (id: string) => void }) {
  const groups = data.positions
    .map((p) => ({ p, list: shifts.filter((s) => s.positionId === p.id).sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start)) }))
    .filter((g) => g.list.length)
    .sort((a, b) => b.list.length - a.list.length);
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <h3 className="mb-3 text-sm font-semibold text-slate-900">{name} · by position</h3>
      {!groups.length ? (
        <p className="text-sm text-slate-500">No shifts in these days.</p>
      ) : (
        <div className="space-y-3">
          {groups.map(({ p, list }) => (
            <div key={p.id}>
              <div className="mb-1 flex items-center gap-2 text-xs">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: p.color }} />
                <span className="font-semibold text-slate-800">{p.name}</span>
                <span className="text-slate-500">
                  {list.length} shifts · {fmtHours(list.reduce((a, s) => a + shiftHours(s), 0))}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {list.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => onOpenShift(s.id)}
                    className="rounded border-l-[3px] bg-slate-50 px-2 py-1 text-left text-[11px] hover:bg-slate-100"
                    style={{ borderLeftColor: p.color }}
                  >
                    <span className="font-semibold">{shiftCode(s, p)}</span> <span className="text-slate-500">{WEEKDAY_SHORT[weekdayOf(s.date)]} {fmtShort(s.date)}</span>
                    <span className="block text-[10px] text-slate-500">
                      {s.start}–{s.end}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
