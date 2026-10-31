import { ArrowRightLeft, Clock, GraduationCap, History, Lock, LockOpen, LogOut, Phone, Search, Send, Trash2, TriangleAlert, UserMinus, UserPlus, UserX, XCircle } from 'lucide-react';
import { useMemo, useState } from 'react';
import { addDays, diffDays, fmtDay, fmtHours } from '../domain/dates';
import { INCIDENT_LABEL } from '../domain/history';
import { CATEGORY_LABEL, suggestAdjustments, suggestReplacements, type Candidate } from '../domain/replacement';
import { LEAVE_INFO, shiftHours, sortShifts, timeLabel } from '../domain/rules';
import type { LeaveType, Shift } from '../domain/types';
import { trainedFor } from '../domain/skills';
import { useData, useIndex, weekLoad } from '../store/hooks';
import { useStore } from '../store/useStore';
import { formatPhone } from '../domain/phone';
import { STUDENT_LIMIT } from '../domain/student';
import { useCan } from '../store/auth';
import { LoadBar } from './LoadBar';
import { Badge, Button, ContractBadge, Drawer, Field, LazyInput } from './ui';
import { shiftName } from '../domain/shiftName';

const SOURCE_LABEL = { recurring: 'Fixed shift', auto: 'Auto', manual: 'Manual', replacement: 'Replacement' };

type Action = 'absence' | 'late_start' | 'early_finish' | 'no_show';

export function ShiftPanel({ shiftId, onClose, onOpenShift }: { shiftId: string; onClose: () => void; onOpenShift?: (id: string) => void }) {
  const data = useData();
  const idx = useIndex(data);
  const can = useCan();
  const { assign, setTemp, reportAbsence, applyMove, updateShift, deleteShift, changeTimes, reportNoShow } = useStore.getState();
  const shift = data.shifts.find((s) => s.id === shiftId);
  const [action, setAction] = useState<Action | null>(null);
  const [absence, setAbsence] = useState<LeaveType>('personal');
  const [until, setUntil] = useState(shift?.date ?? '');
  const [newTime, setNewTime] = useState('');
  const [gap, setGap] = useState(false);
  const [note, setNote] = useState('');
  const [edit, setEdit] = useState(() => ({ start: shift?.start ?? '', end: shift?.end ?? '', breakMinutes: shift?.breakMinutes ?? 0 }));
  const [search, setSearch] = useState(false);
  const [temp, setTempName] = useState('');
  const [showFlexible, setShowFlexible] = useState(false);

  const vacant = !!shift && !shift.employeeId;
  const suggestions = useMemo(
    () => (shift && (vacant || search) ? suggestReplacements(data, shift.id) : null),
    [data, shift, vacant, search],
  );
  const adjustments = useMemo(() => (shift?.employeeId ? suggestAdjustments(data, shift.id) : []), [data, shift]);

  if (!shift) return null;
  const pos = data.positions.find((p) => p.id === shift.positionId);
  const emp = shift.employeeId ? idx.empById.get(shift.employeeId) : undefined;
  const vacatedBy = shift.vacatedBy ? idx.empById.get(shift.vacatedBy.employeeId) : undefined;
  const hours = shiftHours(shift);

  // Shifts vacated by the same absence report (e.g. 4 days of sick leave).
  const siblings = shift.vacatedBy
    ? sortShifts(data.shifts.filter((s) => s.vacatedBy?.employeeId === shift.vacatedBy!.employeeId && s.vacatedBy.at === shift.vacatedBy!.at))
    : [];
  const history = data.incidents.filter((i) => i.shiftId === shift.id).sort((a, b) => a.at.localeCompare(b.at));
  const closeAction = () => {
    setAction(null);
    setNote('');
    setGap(false);
  };
  const editChanged = edit.start !== shift.start || edit.end !== shift.end || edit.breakMinutes !== shift.breakMinutes;

  const trainerShift = shift.training ? data.shifts.find((s) => s.id === shift.training!.trainerShiftId) : undefined;

  const doAssign = (empId: string) => {
    assign(shift.id, empId, vacant ? 'replacement' : 'manual');
    setSearch(false);
  };

  return (
    <Drawer
      onClose={onClose}
      title={
        <div className="flex items-center gap-2">
          <span className="h-3 w-3 rounded-full" style={{ background: pos?.color }} />
          {shiftName(data.positions, shift)} · {fmtDay(shift.date)}
          {shift.training && (
            <Badge color="violet">
              <GraduationCap size={12} /> Trainee
            </Badge>
          )}
        </div>
      }
    >
      <div className="space-y-5">
        <section className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
          <span className="font-semibold text-slate-900">{timeLabel(shift)}</span>
          <span>· {fmtHours(hours)} paid</span>
          {shift.breakMinutes > 0 && <span>· {shift.breakMinutes} min break</span>}
          <Badge>{SOURCE_LABEL[shift.source]}</Badge>
          <button
            className="ml-auto inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800 disabled:cursor-default disabled:hover:text-slate-500"
            disabled={!can('updateShift')}
            onClick={() => updateShift(shift.id, { locked: !shift.locked })}
            title="Locked shifts are kept when the roster is regenerated"
          >
            {shift.locked ? <Lock size={14} /> : <LockOpen size={14} />} {shift.locked ? 'Locked' : 'Unlocked'}
          </button>
        </section>

        {/* Current assignment */}
        {emp ? (
          <section className="rounded-lg border border-slate-200 p-3">
            <div className="flex items-center gap-2">
              <span className="h-8 w-8 shrink-0 rounded-full" style={{ background: emp.color }} />
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-slate-900">{emp.name}</div>
                {shift.training && (
                  <div className="text-xs text-violet-700">
                    Training — shadowing{' '}
                    {trainerShift?.employeeId ? (
                      <button className="font-semibold underline" onClick={() => onOpenShift?.(trainerShift.id)}>
                        {idx.empById.get(trainerShift.employeeId)?.name}
                      </button>
                    ) : (
                      <b className="text-red-600">nobody trained at the moment</b>
                    )}{' '}
                    · doesn't count as cover
                  </div>
                )}
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <ContractBadge type={emp.contractType} />
                  {emp.phone && (
                    <a className="inline-flex items-center gap-1 hover:text-blue-600" href={`tel:${emp.phone}`}>
                      <Phone size={12} /> {formatPhone(emp.phone)}
                    </a>
                  )}
                </div>
              </div>
            </div>
            <div className="mt-3">
              <LoadBar load={weekLoad(data, idx, emp, shift.date)} />
            </div>
            {adjustments.length > 0 && (
              <div className="mt-3 rounded-md bg-amber-50 p-2 text-xs text-amber-900">
                <div className="mb-1 font-semibold">Over contract hours — suggested adjustments:</div>
                {adjustments.map((h) => (
                  <div key={h.shift.id} className="flex items-center justify-between gap-2 py-0.5">
                    <span>{h.text}</span>
                    <Button size="sm" onClick={() => assign(h.shift.id, h.toEmployee.id, 'replacement')}>
                      Apply
                    </Button>
                  </div>
                ))}
              </div>
            )}
            {action === null && (
              <div className="mt-3 flex flex-wrap gap-2">
                <Button variant="warning" size="sm" onClick={() => setAction('absence')}>
                  <UserX size={14} /> Report absence / sick
                </Button>
                <Button size="sm" onClick={() => (setNewTime(shift.start), setAction('late_start'))}>
                  <Clock size={14} /> Late start
                </Button>
                <Button size="sm" onClick={() => (setNewTime(shift.end), setAction('early_finish'))}>
                  <LogOut size={14} /> Left early
                </Button>
                <Button size="sm" onClick={() => setAction('no_show')}>
                  <XCircle size={14} /> No-show
                </Button>
                {shift.training ? (
                  can('deleteShift') && <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      deleteShift(shift.id);
                      onClose();
                    }}
                  >
                    <UserMinus size={14} /> Remove trainee
                  </Button>
                ) : (
                  <>
                    <Button size="sm" onClick={() => setSearch((v) => !v)}>
                      <Search size={14} /> {search ? 'Hide options' : 'Find replacement'}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => assign(shift.id, null)}>
                      <UserMinus size={14} /> Unassign
                    </Button>
                  </>
                )}
              </div>
            )}
            {action === 'absence' && (
              <div className="mt-3 space-y-2 rounded-md bg-amber-50 p-3">
                <Field label="Absence type">
                  <select value={absence} onChange={(e) => setAbsence(e.target.value as LeaveType)}>
                    {Object.entries(LEAVE_INFO).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Last day of absence" hint={`${diffDays(until || shift.date, shift.date) + 1} day(s) — every shift of ${emp.name.split(' ')[0]} in this range is released`}>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <input type="date" min={shift.date} value={until} onChange={(e) => setUntil(e.target.value || shift.date)} />
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setUntil(addDays(shift.date, n - 1))}
                        className={`rounded px-2 py-1 text-xs font-medium ${diffDays(until || shift.date, shift.date) + 1 === n ? 'bg-amber-500 text-white' : 'bg-white text-slate-600 hover:bg-amber-100'}`}
                      >
                        {n}d
                      </button>
                    ))}
                  </div>
                </Field>
                <Field label="Note (optional)">
                  <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. called in at 5:30am, medical certificate to follow" />
                </Field>
                <div className="flex gap-2">
                  <Button
                    variant="warning"
                    size="sm"
                    onClick={() => {
                      reportAbsence(shift.id, absence, note || undefined, until);
                      closeAction();
                    }}
                  >
                    Record & find replacement
                  </Button>
                  <Button size="sm" variant="ghost" onClick={closeAction}>
                    Cancel
                  </Button>
                </div>
              </div>
            )}
            {(action === 'late_start' || action === 'early_finish') && (
              <div className="mt-3 space-y-2 rounded-md bg-slate-50 p-3">
                <Field label={action === 'late_start' ? 'Actual start time' : 'Actual finish time'}>
                  <input type="time" value={newTime} onChange={(e) => setNewTime(e.target.value)} />
                </Field>
                <label className="flex items-center gap-2 text-xs text-slate-600">
                  <input type="checkbox" checked={gap} onChange={(e) => setGap(e.target.checked)} />
                  Add an uncovered shift for the missing time ({action === 'late_start' ? `${shift.start}–${newTime}` : `${newTime}–${shift.end}`}) to find cover
                </label>
                <Field label="Note (optional)">
                  <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. covering for Jack, can only start at 7" />
                </Field>
                <div className="flex gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={!newTime || (action === 'late_start' ? newTime === shift.start : newTime === shift.end)}
                    onClick={() => {
                      const times = action === 'late_start' ? { start: newTime, end: shift.end } : { start: shift.start, end: newTime };
                      changeTimes(shift.id, { ...times, breakMinutes: shift.breakMinutes }, action, note || undefined, gap);
                      setEdit({ ...times, breakMinutes: shift.breakMinutes });
                      closeAction();
                    }}
                  >
                    Record
                  </Button>
                  <Button size="sm" variant="ghost" onClick={closeAction}>
                    Cancel
                  </Button>
                </div>
              </div>
            )}
            {action === 'no_show' && (
              <div className="mt-3 space-y-2 rounded-md bg-red-50 p-3">
                <p className="text-xs text-red-800">{emp.name} will be removed from this shift and it will show as vacant so you can find cover.</p>
                <Field label="Note (optional)">
                  <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. not answering the phone" />
                </Field>
                <div className="flex gap-2">
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => {
                      reportNoShow(shift.id, note || undefined);
                      closeAction();
                    }}
                  >
                    Record no-show
                  </Button>
                  <Button size="sm" variant="ghost" onClick={closeAction}>
                    Cancel
                  </Button>
                </div>
              </div>
            )}
          </section>
        ) : (
          <section className="rounded-lg border-2 border-dashed border-red-300 bg-red-50 p-3 text-sm">
            <div className="flex items-center gap-2 font-semibold text-red-700">
              <TriangleAlert size={16} /> {shift.tempWorker ? `Covered by temp: ${shift.tempWorker}` : 'Uncovered shift'}
            </div>
            {vacatedBy && shift.vacatedBy && (
              <div className="mt-1 text-red-700/80">
                {vacatedBy.name} — {LEAVE_INFO[shift.vacatedBy.reason].label}
              </div>
            )}
          </section>
        )}

        {!shift.training && can('addTrainee') && <TraineesSection shiftId={shift.id} onOpenShift={onOpenShift} />}

        {siblings.length > 1 && (
          <section className="rounded-lg border border-amber-200 bg-amber-50/60 p-3">
            <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-amber-800">Same absence · {siblings.length} shifts</div>
            <div className="space-y-1">
              {siblings.map((x) => {
                const cover = x.employeeId ? idx.empById.get(x.employeeId)?.name : x.tempWorker ? `Temp: ${x.tempWorker}` : null;
                return (
                  <div key={x.id} className={`flex items-center gap-2 rounded px-2 py-1 text-xs ${x.id === shift.id ? 'bg-white font-semibold' : ''}`}>
                    <span className="w-24 shrink-0">{fmtDay(x.date)}</span>
                    <span className="flex-1 truncate">
                      {shiftName(data.positions, x)} {timeLabel(x)}
                    </span>
                    {cover ? <Badge color="green">{cover}</Badge> : <Badge color="red">Vacant</Badge>}
                    {x.id !== shift.id && onOpenShift && (
                      <Button size="sm" variant="ghost" onClick={() => onOpenShift(x.id)}>
                        Open
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Suggestions */}
        {suggestions && (
          <section className="space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">Options to cover this shift</h3>

            {vacant && !shift.tempWorker && !shift.training && can('offerShift') && <OfferSection shift={shift} candidates={suggestions.direct} />}

            <div>
              <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Call someone available ({suggestions.direct.length})</div>
              {suggestions.direct.length === 0 && <p className="text-sm text-slate-500">No trained staff available without breaking a rule.</p>}
              <div className="space-y-2">
                {suggestions.direct.slice(0, 8).map((c, i) => (
                  <CandidateCard key={c.employee.id} c={c} best={i === 0} hours={hours} onAssign={() => doAssign(c.employee.id)} />
                ))}
              </div>
            </div>

            {suggestions.moves.length > 0 && (
              <div>
                <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Move staff already rostered that day</div>
                <div className="space-y-2">
                  {suggestions.moves.map((m) => (
                    <div key={m.fromShift.id} className="flex items-start gap-3 rounded-lg border border-slate-200 p-3">
                      <ArrowRightLeft size={16} className="mt-0.5 shrink-0 text-violet-600" />
                      <div className="flex-1 text-sm text-slate-700">{m.text}</div>
                      <Button size="sm" onClick={() => applyMove(shift.id, m)}>
                        Apply
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {suggestions.overtime.length > 0 && (
              <div>
                <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-amber-700">With overtime ({suggestions.overtime.length})</div>
                <p className="mb-2 text-xs text-slate-500">Only if the options above don't work — these hours are paid as overtime.</p>
                <div className="space-y-2">
                  {suggestions.overtime.slice(0, 6).map((c) => (
                    <CandidateCard key={c.employee.id} c={c} hours={hours} onAssign={() => doAssign(c.employee.id)} />
                  ))}
                </div>
              </div>
            )}

            {suggestions.flexible.length > 0 && (
              <div>
                <button className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500 hover:text-slate-800" onClick={() => setShowFlexible((v) => !v)}>
                  {showFlexible ? '▾' : '▸'} Possible with an exception ({suggestions.flexible.length})
                </button>
                {showFlexible && (
                  <div className="space-y-2">
                    {suggestions.flexible.map((c) => (
                      <CandidateCard key={c.employee.id} c={c} hours={hours} onAssign={() => doAssign(c.employee.id)} />
                    ))}
                  </div>
                )}
              </div>
            )}

            {vacant && (
              <div className="rounded-lg bg-slate-50 p-3">
                <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Cover with temp / agency</div>
                <div className="flex gap-2">
                  <input className="flex-1" placeholder="Name or agency" value={temp} onChange={(e) => setTempName(e.target.value)} />
                  <Button size="sm" disabled={!temp.trim()} onClick={() => setTemp(shift.id, temp.trim())}>
                    <UserPlus size={14} /> Assign temp
                  </Button>
                </div>
              </div>
            )}
          </section>
        )}

        {shift.tempWorker && (
          <Button size="sm" variant="ghost" onClick={() => setTemp(shift.id, '')}>
            Remove temp
          </Button>
        )}

        {/* Edit (roster planners only: supervisors record late starts and early finishes above instead) */}
        {can('deleteShift') && <section className="border-t border-slate-200 pt-4">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Edit shift</div>
          <div className="grid grid-cols-3 gap-2">
            <Field label="Start">
              <input type="time" value={edit.start} onChange={(e) => setEdit({ ...edit, start: e.target.value })} />
            </Field>
            <Field label="End">
              <input type="time" value={edit.end} onChange={(e) => setEdit({ ...edit, end: e.target.value })} />
            </Field>
            <Field label="Break (min)">
              <input type="number" min={0} step={5} value={edit.breakMinutes} onChange={(e) => setEdit({ ...edit, breakMinutes: Number(e.target.value) || 0 })} />
            </Field>
          </div>
          {editChanged && (
            <div className="mt-2 flex gap-2">
              <Button size="sm" variant="primary" disabled={!edit.start || !edit.end} onClick={() => changeTimes(shift.id, edit, 'time_change')}>
                Save times
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setEdit({ start: shift.start, end: shift.end, breakMinutes: shift.breakMinutes })}>
                Undo
              </Button>
            </div>
          )}
          <Field label="Note" className="mt-2">
            <LazyInput value={shift.note ?? ''} onCommit={(v) => updateShift(shift.id, { note: v || undefined })} />
          </Field>
          <Button
            variant="danger"
            size="sm"
            className="mt-3"
            onClick={() => {
              deleteShift(shift.id);
              onClose();
            }}
          >
            <Trash2 size={14} /> Delete shift
          </Button>
        </section>}

        {history.length > 0 && (
          <section className="border-t border-slate-200 pt-4">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
              <History size={13} /> Incident history
            </div>
            <ol className="space-y-2 border-l-2 border-slate-200 pl-3">
              {history.map((i) => (
                <li key={i.id} className="text-xs">
                  <div className="text-slate-400">
                    {new Date(i.at).toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' })} · {INCIDENT_LABEL[i.type]}
                    {i.recordedBy ? ` · ${i.recordedBy}` : ''}
                  </div>
                  <div className="text-slate-700">{i.summary}</div>
                  {i.note && <div className="italic text-slate-500">“{i.note}”</div>}
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>
    </Drawer>
  );
}

function CandidateCard({ c, best, hours, onAssign }: { c: Candidate; best?: boolean; hours: number; onAssign: () => void }) {
  const flexible = c.blockers.length > 0;
  const load = { worked: 0, scheduled: c.weekHours, target: c.target, max: c.max, overtime: c.overtime };
  return (
    <div className={`rounded-lg border p-3 ${best ? 'border-emerald-300 bg-emerald-50/50' : 'border-slate-200'}`}>
      <div className="flex items-start gap-2">
        <span className="mt-1 h-3 w-3 shrink-0 rounded-full" style={{ background: c.employee.color }} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold text-slate-900">{c.employee.name}</span>
            <ContractBadge type={c.employee.contractType} />
            {best && <Badge color="green">Best option</Badge>}
            {!flexible && (
              <Badge color={c.category === 'needs_hours' ? 'blue' : c.category === 'casual' ? 'amber' : c.category === 'overtime' ? 'red' : 'violet'}>
                {c.category === 'overtime' ? `Overtime +${fmtHours(c.overtime)}` : CATEGORY_LABEL[c.category]}
              </Badge>
            )}
          </div>
          {c.employee.phone && (
            <a className="mt-0.5 inline-flex items-center gap-1 text-xs text-slate-500 hover:text-blue-600" href={`tel:${c.employee.phone}`}>
              <Phone size={11} /> {formatPhone(c.employee.phone)}
            </a>
          )}
        </div>
        <Button
          size="sm"
          variant={flexible ? 'secondary' : 'primary'}
          onClick={() => {
            const visa = c.blockers.find((b) => b.startsWith(STUDENT_LIMIT));
            if (visa && !confirm(`${c.employee.name} is on a student visa.\n\n${visa}.\n\nAssign anyway?`)) return;
            onAssign();
          }}
        >
          {flexible ? 'Assign anyway' : 'Assign'}
        </Button>
      </div>
      <div className="mt-2">
        <LoadBar load={load} extra={hours} />
      </div>
      <ul className="mt-2 space-y-0.5 text-xs text-slate-600">
        {c.reasons.map((r) => (
          <li key={r}>✓ {r}</li>
        ))}
        {c.warnings.map((r) => (
          <li key={r} className="text-amber-700">
            ⚠ {r}
          </li>
        ))}
        {c.blockers.map((r) => (
          <li key={r} className="text-red-600">
            ✕ {r}
          </li>
        ))}
      </ul>
      {c.rebalance.length > 0 && (
        <div className="mt-2 rounded bg-amber-50 p-2 text-xs text-amber-900">
          <b>To rebalance later:</b>
          {c.rebalance.map((h) => (
            <div key={h.shift.id}>→ {h.text}</div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Offer the vacant shift through the app: the chosen people get a notification and the first one to accept gets it
 * (the rules are checked again when they accept).
 */
function OfferSection({ shift, candidates }: { shift: Shift; candidates: Candidate[] }) {
  const data = useData();
  const name = (id: string) => data.employees.find((e) => e.id === id)?.name ?? '?';
  const offer = shift.offer;
  const [picked, setPicked] = useState<Set<string>>(() => new Set(candidates.slice(0, 5).map((c) => c.employee.id)));
  const [open, setOpen] = useState(!offer);
  const [busy, setBusy] = useState(false);
  const toggle = (id: string) => {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  };
  return (
    <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-3">
      <div className="flex items-center gap-2">
        <Send size={14} className="text-blue-700" />
        <div className="flex-1 text-xs font-semibold uppercase tracking-wide text-blue-900">Offer through the app</div>
        {offer && !open && (
          <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
            Offer to more
          </Button>
        )}
      </div>
      {offer && (
        <div className="mt-2 text-xs text-slate-600">
          Offered {new Date(offer.at).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
          {offer.by ? ` by ${offer.by}` : ''} to{' '}
          {offer.to.map((id, i) => (
            <span key={id}>
              {i > 0 && ', '}
              <span className={offer.declined?.includes(id) ? 'text-slate-400 line-through' : 'font-medium text-slate-800'}>{name(id)}</span>
            </span>
          ))}
          . {offer.declined?.length === offer.to.length ? 'Everyone declined.' : 'Waiting for someone to accept.'}
        </div>
      )}
      {open && (
        <>
          {!candidates.length ? (
            <p className="mt-2 text-xs text-slate-500">Nobody can take this shift without breaking a rule.</p>
          ) : (
            <div className="mt-2 space-y-1">
              {candidates.slice(0, 10).map((c) => (
                <label key={c.employee.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={picked.has(c.employee.id)} onChange={() => toggle(c.employee.id)} />
                  <span className="flex-1">{c.employee.name}</span>
                  <span className="text-xs text-slate-500">{CATEGORY_LABEL[c.category]}</span>
                </label>
              ))}
            </div>
          )}
          {candidates.length > 0 && <div className="mt-2 flex items-center gap-2">
            <Button
              size="sm"
              variant="primary"
              disabled={!picked.size || busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await useStore.getState().offerShift(shift.id, [...new Set([...(offer?.to ?? []), ...picked])]);
                  setOpen(false);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <Send size={13} /> Offer to {picked.size}
            </Button>
            <span className="text-[11px] text-slate-500">They get a notification if they use the app; the first to accept gets the shift.</span>
          </div>}
        </>
      )}
    </div>
  );
}

/** People learning this position by working alongside whoever is on this shift. */
function TraineesSection({ shiftId, onOpenShift }: { shiftId: string; onOpenShift?: (id: string) => void }) {
  const data = useData();
  const idx = useIndex(data);
  const [adding, setAdding] = useState(false);
  const [pick, setPick] = useState('');
  const shift = data.shifts.find((s) => s.id === shiftId)!;
  const trainees = data.shifts.filter((s) => s.training?.trainerShiftId === shiftId);
  const pos = data.positions.find((p) => p.id === shift.positionId);

  const candidates = useMemo(() => {
    const probe: Shift = { ...shift, id: '__trainee', employeeId: null, training: { trainerShiftId: shift.id } };
    return data.employees
      .filter((e) => e.active && !trainedFor(e, shift.positionId, shift.templateId) && e.id !== shift.employeeId && !trainees.some((t) => t.employeeId === e.id))
      .map((e) => ({ e, ev: idx.evaluate(e, probe, 'none'), learning: !!e.trainingFor?.includes(shift.positionId) }))
      .sort((a, b) => Number(b.learning) - Number(a.learning) || a.ev.hard.length - b.ev.hard.length || a.e.name.localeCompare(b.e.name));
  }, [data, idx, shift, trainees]);
  const picked = candidates.find((c) => c.e.id === pick);

  return (
    <section className="rounded-lg border border-violet-200 bg-violet-50/40 p-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-violet-800">
          <GraduationCap size={14} /> Trainees {trainees.length > 0 && `· ${trainees.length}`}
        </div>
        {!adding && (
          <Button size="sm" disabled={!shift.employeeId} title={shift.employeeId ? undefined : 'Assign a trained person first'} onClick={() => setAdding(true)}>
            Add trainee
          </Button>
        )}
      </div>
      {trainees.map((t) => (
        <div key={t.id} className="mt-2 flex items-center gap-2 text-sm">
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: idx.empById.get(t.employeeId!)?.color }} />
          <button className="flex-1 text-left font-medium text-slate-800 hover:underline" onClick={() => onOpenShift?.(t.id)}>
            {idx.empById.get(t.employeeId!)?.name}
          </button>
          <span className="text-xs text-slate-500">{timeLabel(t)}</span>
          <Button size="sm" variant="ghost" onClick={() => useStore.getState().deleteShift(t.id)}>
            Remove
          </Button>
        </div>
      ))}
      {!trainees.length && !adding && (
        <p className="mt-1 text-xs text-slate-500">Someone learning {pos?.name} can work this shift alongside {shift.employeeId ? idx.empById.get(shift.employeeId)?.name : 'the person rostered'}. Trainees don't count as cover.</p>
      )}
      {adding && (
        <div className="mt-2 space-y-2">
          <select className="w-full" value={pick} onChange={(e) => setPick(e.target.value)} autoFocus>
            <option value="">Choose who is training…</option>
            {candidates.map(({ e, ev, learning }) => (
              <option key={e.id} value={e.id} disabled={ev.hard.length > 0}>
                {e.name}
                {learning ? ' · in training' : ''}
                {ev.hard.length ? ` — ${ev.hard[0]}` : ev.soft.length ? ` — ⚠ ${ev.soft[0]}` : ''}
              </option>
            ))}
          </select>
          {picked && (picked.ev.soft.length > 0 || picked.ev.overtime > 0) && (
            <ul className="text-xs text-amber-700">
              {picked.ev.soft.map((m) => (
                <li key={m}>⚠ {m}</li>
              ))}
              {picked.ev.overtime > 0 && <li>⚠ +{fmtHours(picked.ev.overtime)} overtime</li>}
            </ul>
          )}
          {picked && !picked.learning && <p className="text-xs text-slate-500">{pos?.name} will be added to {picked.e.name.split(' ')[0]}'s positions in training.</p>}
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="primary"
              disabled={!picked}
              onClick={() => {
                void useStore.getState().addTrainee(shift.id, pick);
                setAdding(false);
                setPick('');
              }}
            >
              Add trainee
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
