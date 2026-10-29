import { GraduationCap, Lock } from 'lucide-react';
import type { AppData, Employee, Holiday, ISODate, Position, Shift } from '../../domain/types';
import { firstName } from '../../components/ui';

export function ShiftChip({
  shift,
  emp,
  conflict,
  onClick,
  label,
  sub,
  position,
}: {
  shift: Shift;
  emp?: Employee;
  conflict?: boolean;
  onClick: () => void;
  /** Override text (e.g. position name in the employee grid). */
  label?: string;
  /** Second line, e.g. the shift times. */
  sub?: string;
  position?: Position;
}) {
  if (!shift.employeeId && !shift.tempWorker) {
    return (
      <button
        onClick={onClick}
        className="w-full rounded border-2 border-dashed border-red-300 bg-red-50 px-1.5 py-1 text-left text-[11px] font-semibold text-red-600 hover:bg-red-100"
      >
        Vacant{shift.offer ? ' · offered' : shift.vacatedBy ? ' (absence)' : ''}
      </button>
    );
  }
  if (shift.tempWorker) {
    return (
      <button onClick={onClick} className="w-full truncate rounded border border-amber-300 bg-amber-50 px-1.5 py-1 text-left text-[11px] font-medium text-amber-800 hover:bg-amber-100">
        Temp: {shift.tempWorker}
      </button>
    );
  }
  if (shift.training) {
    return (
      <button
        onClick={onClick}
        title={`${emp?.name ?? ''} — trainee ${shift.start}–${shift.end} (doesn't count as cover)`}
        className={`flex w-full items-center gap-1 truncate rounded border border-dashed px-1.5 py-1 text-left text-[11px] font-medium hover:brightness-95 ${
          conflict ? 'border-red-400 bg-red-50 text-red-700' : 'border-violet-300 bg-violet-50 text-violet-800'
        }`}
      >
        <GraduationCap size={11} className="shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="block truncate">{label ?? (emp ? firstName(emp.name) : '?')}</span>
          {sub && <span className="block truncate text-[10px] font-normal opacity-70">{sub}</span>}
        </span>
      </button>
    );
  }
  const color = position?.color ?? emp?.color ?? '#64748b';
  return (
    <button
      onClick={onClick}
      title={`${emp?.name ?? ''} ${shift.start}–${shift.end}`}
      className={`flex w-full items-center gap-1 truncate rounded border-l-[3px] px-1.5 py-1 text-left text-[11px] font-medium shadow-sm hover:brightness-95 ${
        conflict ? 'bg-red-100 text-red-800 ring-1 ring-red-400' : 'bg-white text-slate-700'
      }`}
      style={{ borderLeftColor: color }}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate">{label ?? (emp ? firstName(emp.name) : '?')}</span>
        {sub && <span className="block truncate text-[10px] font-normal text-slate-500">{sub}</span>}
      </span>
      {shift.locked && <Lock size={9} className="ml-auto shrink-0 text-slate-400" />}
    </button>
  );
}

export const holidayOn = (data: AppData, date: ISODate): Holiday | undefined => data.holidays.find((h) => h.date === date);

/** Public holiday columns stand out in every roster grid: a tinted header and a lighter tint down the column. */
export const HOLIDAY_HEAD = 'bg-amber-100 text-amber-900';
export const HOLIDAY_CELL = 'bg-amber-50';
export const holidayTitle = (h: Holiday) => `Public holiday: ${h.name}${h.closed ? ' (closed)' : ''}`;
