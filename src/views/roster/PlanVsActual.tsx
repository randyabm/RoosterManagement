import { ArrowRight, Send } from 'lucide-react';
import { useMemo, useState } from 'react';
import { fmtDay, fmtHours, fmtShort } from '../../domain/dates';
import { CHANGE_LABEL, INCIDENT_LABEL, diffRoster, hoursByEmployee, periodEnd, shiftsInPeriod, versionsOf } from '../../domain/history';
import { CONTRACT_RANK, shiftHours, timeLabel } from '../../domain/rules';
import type { AppData, ISODate, Shift } from '../../domain/types';
import { Badge, Button, ContractBadge } from '../../components/ui';

export function PlanVsActual({
  data,
  periodStart,
  onOpenShift,
  onPublish,
}: {
  data: AppData;
  periodStart: ISODate;
  onOpenShift: (id: string) => void;
  /** Left out for users who can't publish. */
  onPublish?: () => void;
}) {
  const versions = versionsOf(data, periodStart);
  const [picked, setPicked] = useState<number | null>(null);
  const version = versions.find((v) => v.version === picked) ?? versions.at(-1);
  const actual = shiftsInPeriod(data, periodStart);
  const end = periodEnd(data, periodStart);

  const changes = useMemo(() => (version ? diffRoster(version.shifts, actual) : []), [version, actual]);
  const incidents = data.incidents.filter((i) => i.date >= periodStart && i.date <= end).sort((a, b) => b.at.localeCompare(a.at));

  if (!version) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
        <p className="text-sm text-slate-600">This fortnight hasn't been published yet, so there is no plan to compare against.</p>
        <p className="mt-1 text-xs text-slate-400">Publishing saves the current roster as the plan; later changes are tracked as the executed roster.</p>
        {actual.length > 0 && onPublish && (
          <Button variant="primary" className="mt-3" onClick={onPublish}>
            <Send size={14} /> Publish roster
          </Button>
        )}
      </div>
    );
  }

  const pos = new Map(data.positions.map((p) => [p.id, p]));
  const emp = new Map(data.employees.map((e) => [e.id, e]));
  const planHours = hoursByEmployee(version.shifts);
  const actualHours = hoursByEmployee(actual);
  const covered = (list: Shift[]) => list.filter((s) => s.employeeId || s.tempWorker).reduce((a, s) => a + shiftHours(s), 0);
  const people = [...new Set([...planHours.keys(), ...actualHours.keys()])]
    .map((id) => emp.get(id))
    .filter((e) => e != null)
    .sort((a, b) => CONTRACT_RANK[a.contractType] - CONTRACT_RANK[b.contractType] || a.name.localeCompare(b.name));
  const who = (s?: Shift) => (!s ? '—' : s.employeeId ? (emp.get(s.employeeId)?.name ?? '?') : s.tempWorker ? `Temp: ${s.tempWorker}` : 'Vacant');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
        Comparing against
        <select value={version.version} onChange={(e) => setPicked(Number(e.target.value))}>
          {versions.map((v) => (
            <option key={v.id} value={v.version}>
              Version {v.version} · {new Date(v.publishedAt).toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' })}
              {v.publishedBy ? ` · ${v.publishedBy}` : ''}
            </option>
          ))}
        </select>
        {version.note && <span className="italic text-slate-400">“{version.note}”</span>}
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Planned hours (covered)" value={fmtHours(covered(version.shifts))} />
        <Stat label="Actual hours (covered)" value={fmtHours(covered(actual))} />
        <Stat label="Shifts changed" value={String(changes.length)} tone={changes.length ? 'amber' : 'slate'} />
        <Stat label="Incidents recorded" value={String(incidents.length)} />
      </div>

      <div className="grid gap-4 2xl:grid-cols-[1fr_380px]">
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <div className="border-b border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-900">Changes to the plan</div>
          {changes.length === 0 ? (
            <p className="p-4 text-sm text-slate-500">The roster is running exactly as planned.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs text-slate-500">
                <tr>
                  <th className="px-3 py-2 font-semibold">Day</th>
                  <th className="px-3 py-2 font-semibold">Position</th>
                  <th className="px-3 py-2 font-semibold">Planned</th>
                  <th className="px-3 py-2" />
                  <th className="px-3 py-2 font-semibold">Actual</th>
                  <th className="px-3 py-2 font-semibold">Change</th>
                </tr>
              </thead>
              <tbody>
                {changes.map((c) => (
                  <tr
                    key={c.shiftId}
                    className={`border-t border-slate-100 ${c.actual ? 'cursor-pointer hover:bg-slate-50' : ''}`}
                    onClick={() => c.actual && onOpenShift(c.shiftId)}
                  >
                    <td className="whitespace-nowrap px-3 py-2 text-xs">{fmtDay(c.date)}</td>
                    <td className="px-3 py-2 text-xs">
                      <span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: pos.get(c.positionId)?.color }} />
                      {pos.get(c.positionId)?.name}
                    </td>
                    <td className="px-3 py-2 text-xs text-slate-500">
                      {c.planned ? (
                        <>
                          <div className="font-medium text-slate-700">{who(c.planned)}</div>
                          {timeLabel(c.planned)}
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-1 text-slate-300">
                      <ArrowRight size={14} />
                    </td>
                    <td className="px-3 py-2 text-xs text-slate-500">
                      {c.actual ? (
                        <>
                          <div className={`font-medium ${!c.actual.employeeId && !c.actual.tempWorker ? 'text-red-600' : 'text-slate-900'}`}>{who(c.actual)}</div>
                          {timeLabel(c.actual)}
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap gap-1">
                        {c.kinds.map((k) => (
                          <Badge key={k} color={k === 'now_uncovered' || k === 'removed' ? 'red' : k === 'added' ? 'blue' : 'amber'}>
                            {CHANGE_LABEL[k]}
                          </Badge>
                        ))}
                        {Math.abs(c.hoursDelta) > 0.01 && (
                          <span className={`text-[11px] font-semibold ${c.hoursDelta < 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                            {c.hoursDelta > 0 ? '+' : ''}
                            {fmtHours(c.hoursDelta)}
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white">
            <div className="border-b border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-900">Hours per person · planned → actual</div>
            <div className="max-h-[420px] overflow-y-auto">
              <table className="w-full text-xs">
                <tbody>
                  {people.map((e) => {
                    const p = planHours.get(e.id) ?? 0;
                    const a = actualHours.get(e.id) ?? 0;
                    const d = a - p;
                    return (
                      <tr key={e.id} className="border-t border-slate-100 first:border-t-0">
                        <td className="px-3 py-1.5">
                          <span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: e.color }} />
                          {e.name} <ContractBadge type={e.contractType} />
                        </td>
                        <td className="px-2 py-1.5 text-right text-slate-500">{fmtHours(p)}</td>
                        <td className="px-2 py-1.5 text-right font-medium text-slate-900">{fmtHours(a)}</td>
                        <td className={`w-14 px-3 py-1.5 text-right font-semibold ${Math.abs(d) < 0.01 ? 'text-slate-300' : d < 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                          {Math.abs(d) < 0.01 ? '=' : `${d > 0 ? '+' : ''}${fmtHours(d)}`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white">
            <div className="border-b border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-900">
              Incidents {fmtShort(periodStart)} – {fmtShort(end)}
            </div>
            <ol className="max-h-[360px] space-y-2 overflow-y-auto p-3">
              {incidents.map((i) => (
                <li key={i.id} className="text-xs">
                  <div className="text-slate-400">
                    {fmtDay(i.date)} · <b className="text-slate-600">{INCIDENT_LABEL[i.type]}</b>
                    {i.recordedBy ? ` · ${i.recordedBy}` : ''}
                  </div>
                  <div className="text-slate-700">{i.summary}</div>
                  {i.note && <div className="italic text-slate-500">“{i.note}”</div>}
                </li>
              ))}
              {!incidents.length && <li className="text-xs text-slate-400">No incidents recorded.</li>}
            </ol>
          </div>
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, tone = 'slate' }: { label: string; value: string; tone?: 'slate' | 'amber' }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`text-2xl font-semibold ${tone === 'amber' ? 'text-amber-600' : 'text-slate-900'}`}>{value}</div>
    </div>
  );
}
