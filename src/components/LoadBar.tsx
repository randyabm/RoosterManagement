import { fmtHours } from '../domain/dates';
import type { Load } from '../store/hooks';

/**
 * Hours of the week at a glance: solid = already worked, light = still rostered,
 * dark tick = contracted hours, end of track = maximum.
 */
export function LoadBar({ load, compact = false, dense = false, extra = 0 }: { load: Load; compact?: boolean; dense?: boolean; extra?: number }) {
  const total = load.worked + load.scheduled;
  const scale = Math.max(load.max, load.target, total + extra, 1);
  const pct = (h: number) => `${Math.min(100, (h / scale) * 100)}%`;
  const ot = load.overtime ?? 0;
  // Overtime is shown in amber, not as a rule break: it was approved when covering an absence.
  const over = total + extra - ot > load.max + 0.01;
  const remaining = Math.max(0, load.max - total);
  const toTarget = load.target - total;
  const tone = over ? 'bg-red-500' : ot > 0.01 ? 'bg-amber-500' : total >= load.target && load.target > 0 ? 'bg-emerald-500' : 'bg-blue-500';
  const toneLight = over ? 'bg-red-300' : ot > 0.01 ? 'bg-amber-300' : total >= load.target && load.target > 0 ? 'bg-emerald-300' : 'bg-blue-300';

  return (
    <div className="w-full" title={`Worked ${fmtHours(load.worked)} · Rostered ${fmtHours(load.scheduled)} · Contract ${fmtHours(load.target)} · Max ${fmtHours(load.max)}`}>
      <div className={`relative w-full overflow-hidden rounded-full bg-slate-200 ${compact ? 'h-1.5' : 'h-2.5'}`}>
        <div className={`absolute inset-y-0 left-0 ${tone}`} style={{ width: pct(load.worked) }} />
        <div className={`absolute inset-y-0 ${toneLight}`} style={{ left: pct(load.worked), width: pct(load.scheduled) }} />
        {extra > 0 && <div className="hatched absolute inset-y-0 bg-amber-300" style={{ left: pct(total), width: pct(extra) }} />}
        {load.target > 0 && <div className="absolute inset-y-0 w-0.5 bg-slate-700" style={{ left: pct(load.target) }} />}
      </div>
      {dense && (
        <div className="mt-0.5 flex justify-between gap-1 whitespace-nowrap text-[10px] text-slate-500">
          <span>
            <b className="text-slate-700">{fmtHours(total)}</b> / {fmtHours(load.target > 0 ? load.target : load.max)}
          </span>
          <span className={over ? 'font-semibold text-red-600' : toTarget > 0.01 ? 'text-blue-600' : ''}>
            {ot > 0.01 ? <b className="text-amber-600">+{fmtHours(ot)} OT</b> : over ? `+${fmtHours(total + extra - load.max)}` : toTarget > 0.01 ? `−${fmtHours(toTarget)}` : `${fmtHours(remaining)} free`}
          </span>
        </div>
      )}
      {!compact && !dense && (
        <div className="mt-1 flex justify-between text-[11px] text-slate-500">
          <span>
            <b className="text-slate-700">{fmtHours(total)}</b>
            {load.target > 0 ? ` / ${fmtHours(load.target)}` : ''} · max {fmtHours(load.max)}
          </span>
          <span className={over ? 'font-semibold text-red-600' : ''}>
            {ot > 0.01 ? <b className="text-amber-600">+{fmtHours(ot)} overtime</b> : over ? `+${fmtHours(total + extra - load.max)} over max` : toTarget > 0.01 ? `${fmtHours(toTarget)} to contract` : `${fmtHours(remaining)} free`}
          </span>
        </div>
      )}
    </div>
  );
}
