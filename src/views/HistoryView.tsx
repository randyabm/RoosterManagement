import { GitCompare, LayoutGrid } from 'lucide-react';
import { fmtHours, fmtShort, periodStartFor, todayISO } from '../domain/dates';
import { diffRoster, knownPeriods, periodEnd, shiftsInPeriod, versionsOf } from '../domain/history';
import { shiftHours } from '../domain/rules';
import type { Shift } from '../domain/types';
import { Badge, Button, Empty, PageHeader } from '../components/ui';
import { useData } from '../store/hooks';
import { useUi } from '../store/ui';

const coveredHours = (list: Shift[]) => list.filter((s) => s.employeeId || s.tempWorker).reduce((a, s) => a + shiftHours(s), 0);

export function HistoryView() {
  const data = useData();
  const openPeriod = useUi((u) => u.openPeriod);
  const current = periodStartFor(todayISO(), data.settings.periodAnchor, data.settings.periodDays);
  const periods = knownPeriods(data);

  return (
    <div>
      <PageHeader title="Roster history" subtitle="Every fortnight with its published plan and what was actually executed." />
      {periods.length === 0 ? (
        <Empty>No rosters yet.</Empty>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-500">
              <tr>
                <th className="px-4 py-2 font-semibold">Fortnight</th>
                <th className="px-4 py-2 font-semibold">Status</th>
                <th className="px-4 py-2 text-right font-semibold">Planned hours</th>
                <th className="px-4 py-2 text-right font-semibold">Actual hours</th>
                <th className="px-4 py-2 text-right font-semibold">Changes</th>
                <th className="px-4 py-2 text-right font-semibold">Incidents</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {periods.map((p) => {
                const end = periodEnd(data, p);
                const versions = versionsOf(data, p);
                const latest = versions.at(-1);
                const actual = shiftsInPeriod(data, p);
                const changes = latest ? diffRoster(latest.shifts, actual).length : null;
                const incidents = data.incidents.filter((i) => i.date >= p && i.date <= end && i.type !== 'roster').length;
                return (
                  <tr key={p} className="border-t border-slate-100">
                    <td className="px-4 py-2.5 font-medium text-slate-900">
                      {fmtShort(p)} – {fmtShort(end)}
                      {p === current && (
                        <Badge color="blue" className="ml-2">
                          Current
                        </Badge>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      {latest ? (
                        <span className="text-xs text-slate-600">
                          <Badge color="green">Published v{latest.version}</Badge>{' '}
                          {new Date(latest.publishedAt).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}
                          {latest.publishedBy ? ` · ${latest.publishedBy}` : ''}
                        </span>
                      ) : (
                        <Badge color="amber">Draft</Badge>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right text-slate-600">{latest ? fmtHours(coveredHours(latest.shifts)) : '—'}</td>
                    <td className="px-4 py-2.5 text-right font-medium">{fmtHours(coveredHours(actual))}</td>
                    <td className="px-4 py-2.5 text-right">{changes == null ? '—' : changes}</td>
                    <td className="px-4 py-2.5 text-right">{incidents}</td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="flex justify-end gap-1">
                        <Button size="sm" variant="ghost" onClick={() => openPeriod(p, 'positions')}>
                          <LayoutGrid size={13} /> Roster
                        </Button>
                        <Button size="sm" onClick={() => openPeriod(p, 'compare')}>
                          <GitCompare size={13} /> Plan vs actual
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
