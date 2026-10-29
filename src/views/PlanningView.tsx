import { CalendarRange, Send, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { addDays, fmtHours, fmtShort, inRange, periodStartFor, todayISO } from '../domain/dates';
import type { GenerationReport } from '../domain/generator';
import { latestVersion } from '../domain/history';
import { shiftHours } from '../domain/rules';
import type { AppData, ISODate } from '../domain/types';
import { Badge, Button, PageHeader } from '../components/ui';
import { useCan } from '../store/auth';
import { useData } from '../store/hooks';
import { useStore } from '../store/useStore';
import { useUi } from '../store/ui';

interface PeriodSummary {
  start: ISODate;
  end: ISODate;
  shifts: number;
  vacant: number;
  hours: number;
  published?: number;
  holidays: AppData['holidays'];
  onLeave: number;
}

function summarise(data: AppData, start: ISODate): PeriodSummary {
  const end = addDays(start, data.settings.periodDays - 1);
  const shifts = data.shifts.filter((s) => inRange(s.date, start, end) && !s.training);
  return {
    start,
    end,
    shifts: shifts.length,
    vacant: shifts.filter((s) => !s.employeeId && !s.tempWorker).length,
    hours: shifts.reduce((a, s) => a + shiftHours(s), 0),
    published: latestVersion(data, start)?.version,
    holidays: data.holidays.filter((h) => inRange(h.date, start, end)),
    onLeave: new Set(data.leaves.filter((l) => l.start <= end && l.end >= start && l.type !== 'unavailable').map((l) => l.employeeId)).size,
  };
}

/** Upcoming roster periods at a glance, to generate them ahead of time and open them for review. */
export function PlanningView() {
  const data = useData();
  const can = useCan();
  const canEdit = can('generate');
  const { periodAnchor, periodDays } = data.settings;
  const current = periodStartFor(todayISO(), periodAnchor, periodDays);
  const [ahead, setAhead] = useState(6);
  const [busy, setBusy] = useState<string | null>(null);
  const [reports, setReports] = useState<Record<ISODate, GenerationReport>>({});

  const periods = Array.from({ length: ahead + 1 }, (_, i) => summarise(data, addDays(current, i * periodDays)));
  const empty = periods.filter((p) => p.shifts === 0 && p.start > current);

  const generate = async (list: PeriodSummary[]) => {
    for (const [i, p] of list.entries()) {
      setBusy(list.length > 1 ? `Generating ${i + 1} of ${list.length}…` : p.start);
      const report = await useStore.getState().generate(p.start);
      if (report) setReports((r) => ({ ...r, [p.start]: report }));
    }
    setBusy(null);
  };

  return (
    <div className="max-w-6xl">
      <PageHeader
        title="Planning"
        subtitle="Generate the coming rosters ahead of time. Generation uses positions and their shifts, fixed shifts, leave and public holidays; locked shifts are kept."
        actions={
          <>
            <select value={ahead} onChange={(e) => setAhead(Number(e.target.value))} className="text-sm">
              {[3, 6, 9, 13, 26].map((n) => (
                <option key={n} value={n}>
                  Next {n} periods
                </option>
              ))}
            </select>
            <Button variant="primary" disabled={!canEdit || !!busy || !empty.length} onClick={() => generate(empty)}>
              <Sparkles size={15} /> {busy && busy.startsWith('Generating') ? busy : `Generate ${empty.length} empty period${empty.length === 1 ? '' : 's'}`}
            </Button>
          </>
        }
      />

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs text-slate-500">
            <tr>
              <th className="px-4 py-2 font-semibold">Period</th>
              <th className="px-4 py-2 font-semibold">Status</th>
              <th className="px-4 py-2 text-right font-semibold">Shifts</th>
              <th className="px-4 py-2 text-right font-semibold">Vacant</th>
              <th className="px-4 py-2 text-right font-semibold">Hours</th>
              <th className="px-4 py-2 font-semibold">Public holidays</th>
              <th className="px-4 py-2 text-right font-semibold">On leave</th>
              <th className="px-4 py-2" />
            </tr>
          </thead>
          <tbody>
            {periods.map((p) => {
              const report = reports[p.start];
              return (
                <tr key={p.start} className="border-t border-slate-100 align-top">
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    <div className="font-medium text-slate-900">
                      {fmtShort(p.start)} – {fmtShort(p.end)} {p.end.slice(0, 4)}
                    </div>
                    {p.start === current && <div className="text-xs text-blue-600">Current period</div>}
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    {p.published ? <Badge color="green">Published v{p.published}</Badge> : p.shifts ? <Badge color="amber">Draft</Badge> : <Badge>Not generated</Badge>}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{p.shifts || '—'}</td>
                  <td className={`px-4 py-2.5 text-right tabular-nums ${p.vacant ? 'font-semibold text-red-600' : 'text-slate-400'}`}>{p.shifts ? p.vacant : '—'}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{p.shifts ? fmtHours(p.hours) : '—'}</td>
                  <td className="px-4 py-2.5">
                    <div className="flex flex-wrap gap-1">
                      {p.holidays.map((h) => (
                        <span key={h.date} className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-900" title={h.name}>
                          {fmtShort(h.date)} · {h.name.length > 22 ? `${h.name.slice(0, 22)}…` : h.name}
                          {h.closed ? ' (closed)' : ''}
                        </span>
                      ))}
                      {!p.holidays.length && <span className="text-slate-400">—</span>}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{p.onLeave || '—'}</td>
                  <td className="px-4 py-2.5">
                    <div className="flex justify-end gap-1.5">
                      <Button size="sm" variant="ghost" onClick={() => useUi.getState().openPeriod(p.start, 'sheet')}>
                        <CalendarRange size={13} /> Open
                      </Button>
                      <Button
                        size="sm"
                        disabled={!canEdit || !!busy}
                        onClick={() => {
                          if (p.shifts && !confirm(`Regenerate ${fmtShort(p.start)} – ${fmtShort(p.end)}? Unlocked shifts are reassigned${p.published ? ' and the changes show up against the published plan' : ''}.`)) return;
                          void generate([p]);
                        }}
                      >
                        <Sparkles size={13} /> {busy === p.start ? 'Generating…' : p.shifts ? 'Regenerate' : 'Generate'}
                      </Button>
                      {p.shifts > 0 && (
                        <Button size="sm" disabled={!can('publish') || !!busy} onClick={() => useStore.getState().publish(p.start)}>
                          <Send size={13} /> {p.published ? 'Republish' : 'Publish'}
                        </Button>
                      )}
                    </div>
                    {report && (
                      <div className={`mt-1 text-right text-[11px] ${report.unfilled ? 'text-red-600' : 'text-emerald-600'}`}>
                        {report.filled} covered · {report.unfilled} vacant
                        {report.underTarget.length ? ` · ${report.underTarget.length} FT/PT under contract` : ''}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-slate-500">
        Open a period to review it on the roster sheet; publish it when it's final so later changes are tracked against it. Leave and public holidays added later are respected the next time a period is regenerated.
      </p>
    </div>
  );
}
