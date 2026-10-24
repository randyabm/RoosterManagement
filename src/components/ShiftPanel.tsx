import { ArrowRightLeft, Lock, LockOpen, Phone, Search, Trash2, TriangleAlert, UserMinus, UserPlus, UserX } from 'lucide-react';
import { useMemo, useState } from 'react';
import { fmtDay, fmtHours } from '../domain/dates';
import { CATEGORY_LABEL, suggestAdjustments, suggestReplacements, type Candidate } from '../domain/replacement';
import { LEAVE_INFO, shiftHours, timeLabel } from '../domain/rules';
import type { LeaveType } from '../domain/types';
import { useData, useIndex, weekLoad } from '../store/hooks';
import { useStore } from '../store/useStore';
import { LoadBar } from './LoadBar';
import { Badge, Button, ContractBadge, Drawer, Field } from './ui';

const SOURCE_LABEL = { recurring: 'Fixed shift', auto: 'Auto', manual: 'Manual', replacement: 'Replacement' };

export function ShiftPanel({ shiftId, onClose }: { shiftId: string; onClose: () => void }) {
  const data = useData();
  const idx = useIndex(data);
  const { assign, setTemp, reportAbsence, applyMove, updateShift, deleteShift } = useStore.getState();
  const shift = data.shifts.find((s) => s.id === shiftId);
  const [absence, setAbsence] = useState<LeaveType | null>(null);
  const [note, setNote] = useState('');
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
          {pos?.name} · {fmtDay(shift.date)}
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
            className="ml-auto inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800"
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
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <ContractBadge type={emp.contractType} />
                  {emp.phone && (
                    <a className="inline-flex items-center gap-1 hover:text-blue-600" href={`tel:${emp.phone}`}>
                      <Phone size={12} /> {emp.phone}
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
            {absence === null ? (
              <div className="mt-3 flex flex-wrap gap-2">
                <Button variant="warning" size="sm" onClick={() => setAbsence('personal')}>
                  <UserX size={14} /> Report absence / sick
                </Button>
                <Button size="sm" onClick={() => setSearch((v) => !v)}>
                  <Search size={14} /> {search ? 'Hide options' : 'Find replacement'}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => assign(shift.id, null)}>
                  <UserMinus size={14} /> Unassign
                </Button>
              </div>
            ) : (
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
                <Field label="Note (optional)">
                  <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. called in at 5:30am" />
                </Field>
                <div className="flex gap-2">
                  <Button
                    variant="warning"
                    size="sm"
                    onClick={() => {
                      reportAbsence(shift.id, absence, note || undefined);
                      setAbsence(null);
                      setNote('');
                    }}
                  >
                    Record & find replacement
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setAbsence(null)}>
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

        {/* Suggestions */}
        {suggestions && (
          <section className="space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">Options to cover this shift</h3>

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

        {/* Edit */}
        <section className="border-t border-slate-200 pt-4">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Edit shift</div>
          <div className="grid grid-cols-3 gap-2">
            <Field label="Start">
              <input type="time" value={shift.start} onChange={(e) => updateShift(shift.id, { start: e.target.value, locked: true })} />
            </Field>
            <Field label="End">
              <input type="time" value={shift.end} onChange={(e) => updateShift(shift.id, { end: e.target.value, locked: true })} />
            </Field>
            <Field label="Break (min)">
              <input type="number" min={0} step={5} value={shift.breakMinutes} onChange={(e) => updateShift(shift.id, { breakMinutes: Number(e.target.value) || 0, locked: true })} />
            </Field>
          </div>
          <Field label="Note" className="mt-2">
            <input value={shift.note ?? ''} onChange={(e) => updateShift(shift.id, { note: e.target.value || undefined })} />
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
        </section>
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
              <Phone size={11} /> {c.employee.phone}
            </a>
          )}
        </div>
        <Button size="sm" variant={flexible ? 'secondary' : 'primary'} onClick={onAssign}>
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
