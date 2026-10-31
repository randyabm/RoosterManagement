import { WEEKDAY_LONG } from '../domain/dates';
import type { DayAvailability } from '../domain/types';

/** Monday to Sunday: available or not, with an optional time window (empty = all day). */
export function AvailabilityEditor({ value, onChange }: { value: DayAvailability[]; onChange: (v: DayAvailability[]) => void }) {
  return (
    <div className="space-y-1">
      {WEEKDAY_LONG.map((d, i) => {
        const a = value[i] ?? { available: false };
        const upd = (patch: Partial<DayAvailability>) => onChange(value.map((x, j) => (j === i ? { ...x, ...patch } : x)));
        return (
          <div key={d} className="flex flex-wrap items-center gap-2">
            <label className="flex w-28 items-center gap-2 text-sm">
              <input type="checkbox" checked={a.available} onChange={(ev) => upd({ available: ev.target.checked })} /> {d}
            </label>
            {a.available ? (
              <>
                <input type="time" className="w-24" value={a.from ?? ''} onChange={(ev) => upd({ from: ev.target.value || undefined })} aria-label={`${d} from`} />
                <span className="text-xs text-slate-400">to</span>
                <input type="time" className="w-24" value={a.to ?? ''} onChange={(ev) => upd({ to: ev.target.value || undefined })} aria-label={`${d} to`} />
                {!a.from && !a.to && <span className="text-[11px] text-slate-400">all day</span>}
              </>
            ) : (
              <span className="text-xs text-slate-400">Unavailable</span>
            )}
          </div>
        );
      })}
    </div>
  );
}
