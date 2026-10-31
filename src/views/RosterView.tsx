import { CalendarDays, ChevronLeft, ChevronRight, Eraser, GitCompare, LayoutGrid, Send, Sheet, Sparkles, TriangleAlert, Users } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { STUDENT_LIMIT } from '../domain/student';
import { addDays, fmtDay, fmtHours, fmtShort, inRange, periodStartFor, rangeDays, todayISO } from '../domain/dates';
import type { GenerationReport } from '../domain/generator';
import { latestVersion } from '../domain/history';
import { ISSUE_LABEL, findIssues, issueKey, sortIssues, type Issue } from '../domain/issues';
import { RosterIndex, isOk, shiftHours, timeLabel } from '../domain/rules';
import type { ISODate } from '../domain/types';
import { trainedFor } from '../domain/skills';
import { ShiftPanel } from '../components/ShiftPanel';
import { Badge, Button, Modal } from '../components/ui';
import { useData, useIndex } from '../store/hooks';
import { useStore } from '../store/useStore';
import { useUi } from '../store/ui';
import { useCan } from '../store/auth';
import { PlanVsActual } from './roster/PlanVsActual';
import { DayTimeline } from './roster/DayTimeline';
import { EmployeesGrid } from './roster/EmployeesGrid';
import { PositionsGrid } from './roster/PositionsGrid';
import { SheetGrid } from './roster/SheetGrid';
import { shiftName } from '../domain/shiftName';

type Range = 'week1' | 'week2' | 'all';

export function RosterView() {
  const data = useData();
  const idx = useIndex(data);
  const can = useCan();
  const today = todayISO();
  const { periodAnchor, periodDays } = data.settings;
  const uiPeriod = useUi((u) => u.periodStart);
  const setPeriodStart = useUi((u) => u.setPeriod);
  const mode = useUi((u) => u.rosterMode);
  const setMode = useUi((u) => u.setRosterMode);
  const periodStart = uiPeriod ?? periodStartFor(today, periodAnchor, periodDays);
  const periodEnd = addDays(periodStart, periodDays - 1);
  const published = latestVersion(data, periodStart);
  const [publishing, setPublishing] = useState(false);
  const [publishNote, setPublishNote] = useState('');
  const [range, setRange] = useState<Range>(() => (mode === 'sheet' ? 'all' : inRange(today, addDays(periodStart, 7), periodEnd) ? 'week2' : 'week1'));
  const [day, setDay] = useState<ISODate>(() => (inRange(today, periodStart, periodEnd) ? today : periodStart));
  const [openShift, setOpenShift] = useState<string | null>(null);
  // Opened from a notification: show that shift's panel to find cover.
  const focusShift = useUi((u) => u.focusShift);
  useEffect(() => {
    if (!focusShift) return;
    setOpenShift(focusShift);
    useUi.setState({ focusShift: null });
  }, [focusShift]);
  const [report, setReport] = useState<GenerationReport | null>(null);
  const [confirmGen, setConfirmGen] = useState(false);
  const [quick, setQuick] = useState<{ employeeId: string; date: ISODate } | null>(null);
  const [alertsOpen, setAlertsOpen] = useState(false);

  const allDays = rangeDays(periodStart, periodDays);
  const days = range === 'all' ? allDays : range === 'week1' ? allDays.slice(0, 7) : allDays.slice(7, 14);
  const periodShifts = data.shifts.filter((s) => inRange(s.date, periodStart, periodEnd));
  // Alerts marked as fine and kinds turned off in Settings don't count.
  const { active: issues, dismissed } = useMemo(() => sortIssues(data, findIssues(data, periodStart)), [data, periodStart]);
  const conflicts = useMemo(() => new Set(issues.filter((i) => i.kind !== 'uncovered' && i.shiftId).map((i) => i.shiftId!)), [issues]);
  const vacant = periodShifts.filter((s) => !s.employeeId && !s.tempWorker);
  const hours = periodShifts.reduce((a, s) => a + shiftHours(s), 0);

  const movePeriod = (dir: number) => {
    const next = addDays(periodStart, dir * periodDays);
    setPeriodStart(next);
    setDay(next);
  };

  const generate = async () => {
    setConfirmGen(false);
    setReport(await useStore.getState().generate(periodStart));
  };

  return (
    <div className="flex gap-4">
      <div className="min-w-0 flex-1 space-y-4">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center rounded-lg border border-slate-200 bg-white shadow-sm">
            <button className="p-2 text-slate-500 hover:text-slate-900" onClick={() => movePeriod(-1)} aria-label="Previous period">
              <ChevronLeft size={18} />
            </button>
            <div className="px-2 text-sm font-semibold text-slate-900">
              {fmtShort(periodStart)} – {fmtShort(periodEnd)}
            </div>
            <button className="p-2 text-slate-500 hover:text-slate-900" onClick={() => movePeriod(1)} aria-label="Next period">
              <ChevronRight size={18} />
            </button>
          </div>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              const ps = periodStartFor(today, periodAnchor, periodDays);
              setPeriodStart(ps);
              setDay(today);
            }}
          >
            Today
          </Button>

          <div className="flex rounded-lg border border-slate-200 bg-white p-0.5 shadow-sm">
            {(
              [
                ['positions', 'Positions', LayoutGrid],
                ['employees', 'Employees', Users],
                ['sheet', 'Roster sheet', Sheet],
                ['day', 'Day', CalendarDays],
                ['compare', 'Plan vs actual', GitCompare],
              ] as const
            ).map(([m, label, Icon]) => (
              <button
                key={m}
                onClick={() => {
                  setMode(m);
                  // The sheet reads like the printed roster: the whole fortnight at once.
                  if (m === 'sheet') setRange('all');
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-sm font-medium ${mode === m ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'}`}
              >
                <Icon size={14} /> {label}
              </button>
            ))}
          </div>

          {mode === 'compare' ? null : mode !== 'day' ? (
            <div className="flex rounded-lg border border-slate-200 bg-white p-0.5 shadow-sm">
              {(
                [
                  ['week1', 'Week 1'],
                  ['week2', 'Week 2'],
                  ['all', 'Fortnight'],
                ] as const
              ).map(([r, label]) => (
                <button
                  key={r}
                  onClick={() => setRange(r)}
                  className={`rounded-md px-3 py-1 text-sm font-medium ${range === r ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : (
            <div className="flex items-center rounded-lg border border-slate-200 bg-white shadow-sm">
              <button className="p-2 text-slate-500 hover:text-slate-900" onClick={() => setDay(addDays(day, -1))} aria-label="Previous day">
                <ChevronLeft size={16} />
              </button>
              <div className="w-28 text-center text-sm font-semibold">{fmtDay(day)}</div>
              <button className="p-2 text-slate-500 hover:text-slate-900" onClick={() => setDay(addDays(day, 1))} aria-label="Next day">
                <ChevronRight size={16} />
              </button>
            </div>
          )}

          <div className="ml-auto flex gap-2">
            {can('clearPeriod') && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  if (confirm('Delete all shifts in this period?')) useStore.getState().clearPeriod(periodStart, periodEnd);
                }}
              >
                <Eraser size={14} /> Clear
              </Button>
            )}
            {published ? (
              <Badge color="green" className="self-center">
                Published v{published.version} · {new Date(published.publishedAt).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}
              </Badge>
            ) : (
              periodShifts.length > 0 && (
                <Badge color="amber" className="self-center">
                  Draft
                </Badge>
              )
            )}
            {periodShifts.length > 0 && can('publish') && (
              <Button onClick={() => setPublishing(true)}>
                <Send size={14} /> {published ? 'Publish new version' : 'Publish'}
              </Button>
            )}
            {can('generate') && (
              <Button variant="primary" onClick={() => (periodShifts.length ? setConfirmGen(true) : generate())}>
                <Sparkles size={15} /> {periodShifts.length ? 'Regenerate roster' : 'Generate roster'}
              </Button>
            )}
          </div>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Shifts this fortnight" value={String(periodShifts.filter((s) => !s.training).length)} />
          <Stat label="Rostered hours" value={fmtHours(hours)} />
          <Stat label="Vacant" value={String(vacant.length)} tone={vacant.length ? 'red' : 'green'} />
          <Stat label="Alerts" value={String(issues.filter((i) => i.kind !== 'uncovered').length)} tone={conflicts.size ? 'amber' : 'slate'} />
        </div>

        {mode === 'compare' ? (
          <PlanVsActual data={data} periodStart={periodStart} onOpenShift={setOpenShift} onPublish={can('publish') ? () => setPublishing(true) : undefined} />
        ) : periodShifts.length === 0 && mode !== 'day' ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
            <Sparkles className="mx-auto mb-2 text-blue-500" />
            <p className="text-sm text-slate-600">There is no roster for this fortnight yet.</p>
            {can('generate') && (
              <Button variant="primary" className="mt-3" onClick={generate}>
                Generate automatically
              </Button>
            )}
          </div>
        ) : mode === 'positions' ? (
          <PositionsGrid
            data={data}
            idx={idx}
            days={days}
            today={today}
            conflicts={conflicts}
            onOpenShift={setOpenShift}
            onOpenDay={(d) => {
              setDay(d);
              setMode('day');
            }}
          />
        ) : mode === 'sheet' ? (
          <SheetGrid data={data} idx={idx} days={days} today={today} conflicts={conflicts} onOpenShift={setOpenShift} onEmptyCell={(employeeId, date) => setQuick({ employeeId, date })} />
        ) : mode === 'employees' ? (
          <EmployeesGrid data={data} idx={idx} days={days} today={today} conflicts={conflicts} onOpenShift={setOpenShift} onEmptyCell={(employeeId, date) => setQuick({ employeeId, date })} />
        ) : (
          <DayTimeline data={data} idx={idx} date={day} conflicts={conflicts} onOpenShift={setOpenShift} />
        )}

        <Legend />

        <details className="rounded-xl border border-slate-200 bg-white xl:hidden">
          <summary className="cursor-pointer px-3 py-2.5 text-sm font-semibold text-slate-900">Alerts ({issues.length})</summary>
          <AlertList issues={issues} dismissed={dismissed} onOpenShift={setOpenShift} />
        </details>
      </div>

      {/* Alerts */}
      <aside className={`hidden shrink-0 xl:block ${alertsOpen ? 'w-80' : 'w-10'}`}>
        <div className="sticky top-4 rounded-xl border border-slate-200 bg-white">
          <button
            className={`flex w-full items-center gap-2 border-b border-slate-200 py-2.5 text-sm font-semibold text-slate-900 ${alertsOpen ? 'px-3' : 'flex-col px-0'}`}
            onClick={() => setAlertsOpen((v) => !v)}
            title={alertsOpen ? 'Hide alerts' : `Show alerts (${issues.length})`}
          >
            <TriangleAlert size={16} className={issues.length ? 'text-amber-500' : 'text-slate-400'} />
            {alertsOpen ? (
              <>
                Alerts <Badge color={issues.some((i) => i.severity === 'high') ? 'red' : 'slate'}>{issues.length}</Badge>
              </>
            ) : (
              issues.length > 0 && <span className={`text-[10px] font-bold ${issues.some((i) => i.severity === 'high') ? 'text-red-600' : 'text-slate-500'}`}>{issues.length}</span>
            )}
          </button>
          {alertsOpen && <AlertList issues={issues} dismissed={dismissed} onOpenShift={setOpenShift} />}
        </div>
      </aside>

      {openShift && <ShiftPanel key={openShift} shiftId={openShift} onClose={() => setOpenShift(null)} onOpenShift={setOpenShift} />}
      {publishing && (
        <Modal
          title={published ? `Publish version ${published.version + 1}` : 'Publish roster'}
          onClose={() => setPublishing(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setPublishing(false)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  useStore.getState().publish(periodStart, publishNote || undefined);
                  setPublishing(false);
                  setPublishNote('');
                }}
              >
                <Send size={14} /> Publish
              </Button>
            </>
          }
        >
          <p className="text-sm text-slate-600">
            Saves the roster for {fmtShort(periodStart)} – {fmtShort(periodEnd)} as the <b>plan</b>. From then on, every change (absences, covers, late starts,
            reassignments…) is recorded in the incident log and compared against this plan in <b>Plan vs actual</b>.
          </p>
          {published && <p className="mt-2 text-xs text-amber-700">Version {published.version} stays in the history; comparisons will use the new version by default.</p>}
          <label className="mt-3 flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-600">Note (optional)</span>
            <input value={publishNote} onChange={(e) => setPublishNote(e.target.value)} placeholder="e.g. sent to staff by email" />
          </label>
        </Modal>
      )}
      {report && <ReportModal report={report} onClose={() => setReport(null)} />}
      {confirmGen && (
        <Modal
          title="Regenerate roster"
          onClose={() => setConfirmGen(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirmGen(false)}>
                Cancel
              </Button>
              <Button variant="primary" onClick={generate}>
                Regenerate
              </Button>
            </>
          }
        >
          <p className="text-sm text-slate-600">
            All shifts from {fmtShort(periodStart)} to {fmtShort(periodEnd)} are recalculated. <b>Locked</b> shifts (manual assignments and replacements) are kept; the rest are reassigned using fixed shifts and the priority
            Full time → Part time → Casual.
          </p>
          {published && (
            <p className="mt-2 rounded-md bg-amber-50 p-2 text-xs text-amber-800">
              This period is already published. Regenerating changes the executed roster and will show up as changes in Plan vs actual.
            </p>
          )}
        </Modal>
      )}
      {quick && <QuickAssign {...quick} onClose={() => setQuick(null)} />}
    </div>
  );
}

function Stat({ label, value, tone = 'slate' }: { label: string; value: string; tone?: 'slate' | 'red' | 'green' | 'amber' }) {
  const c = { slate: 'text-slate-900', red: 'text-red-600', green: 'text-emerald-600', amber: 'text-amber-600' }[tone];
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`text-2xl font-semibold ${c}`}>{value}</div>
    </div>
  );
}

function Legend() {
  return (
    <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-500">
      <span className="flex items-center gap-1.5">
        <span className="h-2 w-6 rounded-full bg-blue-500" /> worked
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-2 w-6 rounded-full bg-blue-300" /> rostered
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-3 w-0.5 bg-slate-700" /> contract hours
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-2 w-6 rounded-full bg-emerald-500" /> contract met
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-3 w-6 rounded border-2 border-dashed border-red-300 bg-red-50" /> vacant
      </span>
      <span className="flex items-center gap-1.5">
        <span className="hatched h-3 w-6 rounded border border-slate-200" /> unavailable / not operating
      </span>
    </div>
  );
}

function AlertList({ issues, dismissed, onOpenShift }: { issues: Issue[]; dismissed: { issue: Issue; by?: string; at: string }[]; onOpenShift: (id: string) => void }) {
  const can = useCan();
  const [showDismissed, setShowDismissed] = useState(false);
  const canDismiss = can('dismissAlert');
  const groups = Object.keys(ISSUE_LABEL) as Issue['kind'][];
  return (
    <div className="max-h-[75vh] overflow-y-auto p-2">
      {!issues.length && <p className="p-2 text-sm text-emerald-600">Everything covered, no conflicts ✓</p>}
      {groups.map((k) => {
        const list = issues.filter((i) => i.kind === k);
        if (!list.length) return null;
        return (
          <div key={k} className="mb-2">
            <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              {ISSUE_LABEL[k]} · {list.length}
            </div>
            {list.map((i) => (
              <div key={issueKey(i)} className="group flex items-start gap-1 rounded-md hover:bg-slate-50">
                <button
                  disabled={!i.shiftId}
                  onClick={() => i.shiftId && onOpenShift(i.shiftId)}
                  className="flex min-w-0 flex-1 items-start gap-2 px-2 py-1.5 text-left text-xs text-slate-700 disabled:cursor-default"
                >
                  <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${i.severity === 'high' ? 'bg-red-500' : i.severity === 'medium' ? 'bg-amber-500' : 'bg-slate-300'}`} />
                  <span>{i.text}</span>
                </button>
                {canDismiss && (
                  <button
                    onClick={() => void useStore.getState().dismissAlert(issueKey(i))}
                    className="shrink-0 rounded px-1.5 py-1 text-[11px] font-medium text-slate-500 hover:bg-emerald-50 hover:text-emerald-700"
                    title="Mark as fine: it stops showing until something changes"
                  >
                    It&apos;s fine
                  </button>
                )}
              </div>
            ))}
          </div>
        );
      })}
      {dismissed.length > 0 && (
        <div className="mt-1 border-t border-slate-100 pt-1">
          <button className="px-2 py-1 text-[11px] font-medium text-slate-500 hover:text-slate-800" onClick={() => setShowDismissed((v) => !v)}>
            {showDismissed ? 'Hide' : 'Show'} {dismissed.length} marked as fine
          </button>
          {showDismissed &&
            dismissed.map(({ issue: i, by, at }) => (
              <div key={issueKey(i)} className="flex items-start gap-1 px-2 py-1 text-xs text-slate-400">
                <span className="min-w-0 flex-1">
                  {i.text}
                  <span className="block text-[11px]">
                    {by ? `${by} · ` : ''}
                    {fmtDay(at.slice(0, 10))}
                  </span>
                </span>
                {canDismiss && (
                  <button className="shrink-0 text-[11px] font-medium text-blue-600 hover:underline" onClick={() => void useStore.getState().dismissAlert(issueKey(i), true)}>
                    Restore
                  </button>
                )}
              </div>
            ))}
        </div>
      )}
    </div>
  );
}

function ReportModal({ report, onClose }: { report: GenerationReport; onClose: () => void }) {
  const data = useData();
  const name = (id: string) => data.employees.find((e) => e.id === id)?.name ?? id;
  return (
    <Modal title="Roster generated" onClose={onClose} footer={<Button variant="primary" onClick={onClose}>View roster</Button>}>
      <div className="grid grid-cols-3 gap-3 text-center">
        <div className="rounded-lg bg-slate-50 p-3">
          <div className="text-2xl font-semibold">{report.totalSlots}</div>
          <div className="text-xs text-slate-500">shifts</div>
        </div>
        <div className="rounded-lg bg-emerald-50 p-3">
          <div className="text-2xl font-semibold text-emerald-700">{report.filled}</div>
          <div className="text-xs text-slate-500">covered</div>
        </div>
        <div className="rounded-lg bg-red-50 p-3">
          <div className="text-2xl font-semibold text-red-600">{report.unfilled}</div>
          <div className="text-xs text-slate-500">vacant</div>
        </div>
      </div>
      <div className="mt-4 space-y-1 text-sm text-slate-600">
        <div>
          Assigned: <b>{report.byContract.full_time}</b> Full time · <b>{report.byContract.part_time}</b> Part time · <b>{report.byContract.casual}</b> Casual
        </div>
        <div>
          Fixed shifts applied: <b>{report.recurringApplied}</b> · Locked shifts kept: <b>{report.keptLocked}</b>
        </div>
      </div>
      {report.unfilled > 0 && (
        <p className="mt-3 rounded-md bg-red-50 p-2 text-xs text-red-700">
          {report.unfilled} shifts could not be covered with available staff. Open them from the alerts panel to see options, move staff or assign a temp.
        </p>
      )}
      {report.recurringIssues.length > 0 && (
        <div className="mt-3">
          <div className="text-xs font-semibold text-slate-700">Fixed shifts that could not be applied</div>
          <ul className="mt-1 list-disc pl-5 text-xs text-slate-600">
            {report.recurringIssues.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>
      )}
      {report.underTarget.length > 0 && (
        <div className="mt-3">
          <div className="text-xs font-semibold text-slate-700">FT/PT below their contract hours</div>
          <ul className="mt-1 list-disc pl-5 text-xs text-slate-600">
            {report.underTarget.map((u) => (
              <li key={u.employeeId + u.weekStart}>
                {name(u.employeeId)} — week of {fmtShort(u.weekStart)}: {fmtHours(u.hours)} of {fmtHours(u.target)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  );
}

/** Click on an empty cell of the employee grid: vacant shifts that person could take that day. */
function QuickAssign({ employeeId, date, onClose }: { employeeId: string; date: ISODate; onClose: () => void }) {
  const data = useData();
  const emp = data.employees.find((e) => e.id === employeeId)!;
  const idx = new RosterIndex(data);
  const pos = new Map(data.positions.map((p) => [p.id, p]));
  const options = data.shifts
    .filter((s) => s.date === date && !s.employeeId && !s.tempWorker && trainedFor(emp, s.positionId, s.templateId))
    .map((s) => ({ s, ev: idx.evaluate(emp, s, 'max') }));
  return (
    <Modal title={`${emp.name} · ${fmtDay(date)}`} onClose={onClose}>
      {options.length === 0 ? (
        <p className="text-sm text-slate-500">No vacant shifts that day in positions {emp.name.split(' ')[0]} is trained for.</p>
      ) : (
        <div className="space-y-2">
          {options.map(({ s, ev }) => (
            <div key={s.id} className="flex items-center gap-3 rounded-lg border border-slate-200 p-3">
              <span className="h-3 w-3 rounded-full" style={{ background: pos.get(s.positionId)?.color }} />
              <div className="flex-1 text-sm">
                <div className="font-medium">
                  {shiftName(pos, s)} · {timeLabel(s)}
                </div>
                {[...ev.hard, ...ev.soft].map((r) => (
                  <div key={r} className="text-xs text-red-600">
                    ✕ {r}
                  </div>
                ))}
                {ev.warnings.map((r) => (
                  <div key={r} className="text-xs text-amber-700">
                    ⚠ {r}
                  </div>
                ))}
              </div>
              <Button
                size="sm"
                variant={isOk(ev) ? 'primary' : 'secondary'}
                disabled={ev.hard.length > 0}
                onClick={() => {
                  const visa = ev.soft.find((m) => m.startsWith(STUDENT_LIMIT));
                  if (visa && !confirm(`${emp.name} is on a student visa.\n\n${visa}.\n\nAssign anyway?`)) return;
                  useStore.getState().assign(s.id, emp.id);
                  onClose();
                }}
              >
                Assign
              </Button>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}
