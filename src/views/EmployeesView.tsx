import { GraduationCap, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { addDays, fmtDay, fmtHours, mondayOf, todayISO } from '../domain/dates';
import { CONTRACT_LABEL, CONTRACT_RANK, ordinaryWeek, shiftHours, weeklyMax, weeklyTarget } from '../domain/rules';
import { describeAvailability } from '../domain/availability';
import { PHONE_HELP, formatPhone, normalizePhone } from '../domain/phone';
import { PALETTE } from '../domain/seed';
import { limitedSlots, setWholePosition, skillLabel, toggleSlot, trainedSlots } from '../domain/skills';
import { STUDENT_DEFAULT_LIMIT, VISA_WARNING_DAYS, onCourseBreak, visaDaysLeft } from '../domain/student';
import type { ContractType, CourseBreak, Employee, Position, StudentVisa } from '../domain/types';
import { uid } from '../domain/uid';
import { ImportExportButtons } from '../components/ImportWizard';
import { AvailabilityEditor } from '../components/AvailabilityEditor';
import { LoadBar } from '../components/LoadBar';
import { Badge, Button, ContractBadge, Empty, Field, Modal, PageHeader } from '../components/ui';
import { useData, useIndex, weekLoad } from '../store/hooks';
import { useStore } from '../store/useStore';
import { useCan } from '../store/auth';
import { useUi } from '../store/ui';

/** Lowercase without accents, so "jose" finds "José". */
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Both ways a mobile is written (0412… and +61412…), so either finds it. */
const phoneDigits = (p: string) => `${formatPhone(p)} ${normalizePhone(p) ?? p}`.replace(/\D/g, '');

const DEFAULT_HOURS: Record<ContractType, number> = { full_time: 38, part_time: 20, casual: 0 };

function blank(n: number): Employee {
  return {
    id: uid('emp'),
    name: '',
    color: PALETTE[n % PALETTE.length],
    contractType: 'casual',
    contractedHours: 0,
    maxDaysWeek: 5,
    skills: [],
    availability: Array.from({ length: 7 }, () => ({ available: true })),
    active: true,
  };
}

export function EmployeesView() {
  const data = useData();
  const can = useCan();
  const idx = useIndex(data);
  const [editing, setEditing] = useState<Employee | null>(null);
  const [filter, setFilter] = useState<ContractType | 'all'>('all');
  // Opened from a notification: show that person's form.
  const focus = useUi((u) => u.focusEmployee);
  useEffect(() => {
    if (!focus) return;
    const emp = data.employees.find((x) => x.id === focus);
    if (emp) setEditing(structuredClone(emp));
    useUi.setState({ focusEmployee: null });
  }, [focus, data.employees]);
  const [query, setQuery] = useState('');
  const q = fold(query.trim());
  const digits = query.replace(/\D/g, '');
  const pos = new Map(data.positions.map((p) => [p.id, p]));
  const today = todayISO();
  const list = data.employees
    .filter((e) => filter === 'all' || e.contractType === filter)
    .filter((e) => !q || fold(e.name).includes(q) || fold(e.externalId ?? '').includes(q) || (digits.length >= 3 && !!e.phone && phoneDigits(e.phone).includes(digits)))
    .sort((a, b) => Number(b.active) - Number(a.active) || CONTRACT_RANK[a.contractType] - CONTRACT_RANK[b.contractType] || a.name.localeCompare(b.name));

  return (
    <div>
      <PageHeader
        title="Employees"
        subtitle="Contract type, hour limits, trained positions and availability."
        actions={
          <>
            <ImportExportButtons kind="employees" />
            {can('upsertEmployee') && (
              <Button variant="primary" onClick={() => setEditing(blank(data.employees.length))}>
                <Plus size={15} /> New employee
              </Button>
            )}
          </>
        }
      />
      <div className="mb-3 flex flex-wrap items-center gap-1">
        <label className="relative mr-2">
          <Search size={14} className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-slate-400" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
            placeholder="Search name, ID or mobile"
            className="w-56 text-sm"
            style={{ paddingLeft: 26, paddingRight: query ? 26 : undefined }}
          />
          {query && (
            <button onClick={() => setQuery('')} className="absolute top-1/2 right-2 -translate-y-1/2 text-slate-400 hover:text-slate-700" title="Clear">
              <X size={14} />
            </button>
          )}
        </label>
        {(['all', 'full_time', 'part_time', 'casual'] as const).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`rounded-md px-3 py-1 text-sm font-medium ${filter === f ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-200'}`}
          >
            {f === 'all' ? 'All' : CONTRACT_LABEL[f]} ({f === 'all' ? data.employees.length : data.employees.filter((e) => e.contractType === f).length})
          </button>
        ))}
      </div>
      {list.length === 0 ? (
        <Empty>{q ? `No employees match "${query.trim()}".` : 'No employees yet.'}</Empty>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-500">
              <tr>
                <th className="px-4 py-2 font-semibold">Name</th>
                <th className="px-4 py-2 font-semibold">Contract</th>
                <th className="px-4 py-2 font-semibold">Hours / week</th>
                <th className="px-4 py-2 font-semibold">Positions</th>
                <th className="w-56 px-4 py-2 font-semibold">This week</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {list.map((e) => {
                const ws = mondayOf(today);
                return (
                  <tr key={e.id} className={`border-t border-slate-100 ${e.active ? '' : 'opacity-50'}`}>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        <span className="h-3 w-3 rounded-full" style={{ background: e.color }} />
                        <div>
                          <div className="font-medium text-slate-900">{e.name}</div>
                          <div className="text-xs text-slate-400">
                            {e.externalId && <span className="mr-2 font-mono text-slate-500">#{e.externalId}</span>}
                            {e.phone && formatPhone(e.phone)}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <ContractBadge type={e.contractType} /> {!e.active && <Badge>Inactive</Badge>}
                      {e.student && <StudentBadge e={e} today={today} />}
                      {e.availabilityChange && (
                        <div className="mt-1">
                          <Badge color="blue">New availability {fmtDay(e.availabilityChange.from)}</Badge>
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-600">
                      {e.contractType !== 'casual' && <div>Contract {fmtHours(weeklyTarget({ ...data, leaves: [] }, e, ws))}</div>}
                      <div>Max {fmtHours(weeklyMax({ ...data, leaves: [] }, e, ws))}</div>
                      {e.maxHoursFortnight != null && <div className="text-amber-700">Max {e.maxHoursFortnight}h / fortnight</div>}
                      <div className="text-slate-400">
                        {e.allowOvertime === false ? 'No overtime' : `OT after ${fmtHours(ordinaryWeek({ ...data, leaves: [] }, e, ws))}`}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex flex-wrap gap-1">
                        {e.trainingFor?.map((s) => (
                          <span key={`t-${s}`} className="inline-flex items-center gap-0.5 rounded border border-dashed border-violet-300 bg-violet-50 px-1.5 py-0.5 text-[11px] font-medium text-violet-800" title="In training">
                            <GraduationCap size={10} /> {pos.get(s)?.name ?? '?'}
                          </span>
                        ))}
                        {e.skills.map((s, i) => {
                          const p = pos.get(s);
                          return (
                            <span key={s} className="rounded px-1.5 py-0.5 text-[11px] font-medium text-white" style={{ background: p?.color ?? '#94a3b8' }}>
                              {i === 0 ? '★ ' : ''}
                              {p ? skillLabel(e, p) : '?'}
                            </span>
                          );
                        })}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">{e.active && <LoadBar load={weekLoad(data, idx, e, today)} />}</td>
                    <td className="px-4 py-2.5 text-right">
                      {can('upsertEmployee') && (
                        <Button size="sm" variant="ghost" onClick={() => setEditing(structuredClone(e))}>
                          <Pencil size={14} />
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {editing && <EmployeeForm initial={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function num(v: string): number | undefined {
  return v === '' ? undefined : Number(v);
}

function EmployeeForm({ initial, onClose }: { initial: Employee; onClose: () => void }) {
  const data = useData();
  const [e, setE] = useState<Employee>(() => ({ ...initial, phone: initial.phone && formatPhone(initial.phone) }));
  const phoneInvalid = !!e.phone?.trim() && !normalizePhone(e.phone);
  const exists = data.employees.some((x) => x.id === e.id);
  const set = (patch: Partial<Employee>) => setE((p) => ({ ...p, ...patch }));
  const rule = data.settings.contractRules[e.contractType];

  // Ticking the position is the shortcut for all of its slots; a partly trained position ticks it fully.
  const toggleSkill = (p: Position) => {
    const full = e.skills.includes(p.id) && !limitedSlots(e, p);
    setE((x) => ({ ...setWholePosition(x, p.id, !full), trainingFor: (x.trainingFor ?? []).filter((t) => t !== p.id) }));
  };
  const toggleSlotSkill = (p: Position, templateId: string) =>
    setE((x) => ({ ...toggleSlot(x, p, templateId), trainingFor: (x.trainingFor ?? []).filter((t) => t !== p.id) }));
  const toggleTraining = (id: string) =>
    set({ trainingFor: e.trainingFor?.includes(id) ? e.trainingFor.filter((t) => t !== id) : [...(e.trainingFor ?? []), id] });
  const today = todayISO();
  /** Hours already worked as a trainee in each position. */
  const trainedHours = (positionId: string) =>
    data.shifts.filter((s) => s.training && s.employeeId === e.id && s.positionId === positionId && s.date <= today).reduce((a, s) => a + shiftHours(s), 0);
  const upcomingTraining = (positionId: string) => data.shifts.filter((s) => s.training && s.employeeId === e.id && s.positionId === positionId && s.date > today).length;
  const makeMain = (id: string) => set({ skills: [id, ...e.skills.filter((s) => s !== id)] });

  return (
    <Modal
      wide
      title={exists ? `Edit ${initial.name}` : 'New employee'}
      onClose={onClose}
      footer={
        <>
          {exists && (
            <Button
              variant="danger"
              className="mr-auto"
              onClick={() => {
                if (confirm(`Delete ${e.name}? Their shifts will become vacant.`)) {
                  useStore.getState().deleteEmployee(e.id);
                  onClose();
                }
              }}
            >
              <Trash2 size={14} /> Delete
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!e.name.trim() || phoneInvalid}
            onClick={() => {
              useStore.getState().upsertEmployee({ ...e, name: e.name.trim() });
              onClose();
            }}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="grid gap-5 md:grid-cols-2">
        <div className="space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Details</h3>
          <div className="flex gap-2">
            <Field label="Name" className="flex-1">
              <input value={e.name} onChange={(ev) => set({ name: ev.target.value })} autoFocus />
            </Field>
            <Field label="Color">
              <input type="color" value={e.color} onChange={(ev) => set({ color: ev.target.value })} />
            </Field>
          </div>
          <Field label="External ID" hint="The ID this person has in your payroll/HR system — used to match imports and integrations">
            <input value={e.externalId ?? ''} onChange={(ev) => set({ externalId: ev.target.value.trim() || undefined })} placeholder="e.g. E1001" />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Mobile" hint={phoneInvalid ? undefined : PHONE_HELP}>
              <input
                type="tel"
                value={e.phone ?? ''}
                onChange={(ev) => set({ phone: ev.target.value || undefined })}
                onBlur={() => e.phone && normalizePhone(e.phone) && set({ phone: formatPhone(e.phone) })}
                placeholder="0412 345 678"
                className={phoneInvalid ? 'border-red-400' : ''}
              />
              {phoneInvalid && <p className="mt-1 text-xs text-red-600">Not a valid mobile. {PHONE_HELP}.</p>}
            </Field>
            <Field label="Email">
              <input value={e.email ?? ''} onChange={(ev) => set({ email: ev.target.value || undefined })} />
            </Field>
          </div>

          <h3 className="pt-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Contract & hours</h3>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Contract type">
              <select
                value={e.contractType}
                onChange={(ev) => {
                  const t = ev.target.value as ContractType;
                  set({ contractType: t, contractedHours: DEFAULT_HOURS[t] });
                }}
              >
                {Object.entries(CONTRACT_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Contracted hours / week" hint={e.contractType === 'casual' ? 'Casual: no guaranteed hours' : undefined}>
              <input
                type="number"
                min={0}
                step={0.5}
                disabled={e.contractType === 'casual'}
                value={e.contractedHours}
                onChange={(ev) => set({ contractedHours: Number(ev.target.value) || 0 })}
              />
            </Field>
            <Field label="Weekly minimum (custom)" hint="Empty = per contract">
              <input type="number" min={0} step={0.5} value={e.minHoursWeek ?? ''} onChange={(ev) => set({ minHoursWeek: num(ev.target.value) })} />
            </Field>
            <Field label="Weekly maximum (custom)" hint="Empty = default">
              <input type="number" min={0} step={0.5} value={e.maxHoursWeek ?? ''} onChange={(ev) => set({ maxHoursWeek: num(ev.target.value) })} />
            </Field>
            <Field label="Max hours per roster period" hint="Fixed cap; for visas use Student visa below">
              <input type="number" min={0} step={0.5} value={e.maxHoursFortnight ?? ''} onChange={(ev) => set({ maxHoursFortnight: num(ev.target.value) })} />
            </Field>
            <Field label="Max days per week">
              <input type="number" min={1} max={7} value={e.maxDaysWeek} onChange={(ev) => set({ maxDaysWeek: Number(ev.target.value) || 5 })} />
            </Field>
          </div>
          <h3 className="pt-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Overtime & limits (exceptions)</h3>
          <p className="text-[11px] text-slate-400">Leave empty to use the {CONTRACT_LABEL[e.contractType]} rule from Settings.</p>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Ordinary hours / week" hint={`Rule: ${fmtHours(ordinaryWeek({ ...data, leaves: [] }, { ...e, ordinaryHoursWeek: undefined }, mondayOf(todayISO())))}`}>
              <input type="number" min={0} step={0.5} value={e.ordinaryHoursWeek ?? ''} onChange={(ev) => set({ ordinaryHoursWeek: num(ev.target.value) })} />
            </Field>
            <Field label="Ordinary hours / day" hint={`Rule: ${rule.ordinaryHoursDay != null ? fmtHours(rule.ordinaryHoursDay) : 'no limit'}`}>
              <input type="number" min={0} step={0.5} value={e.ordinaryHoursDay ?? ''} onChange={(ev) => set({ ordinaryHoursDay: num(ev.target.value) })} />
            </Field>
            <Field label="Max overtime / week" hint={`Rule: ${fmtHours(rule.maxOvertimeWeek)}`}>
              <input
                type="number"
                min={0}
                step={0.5}
                disabled={e.allowOvertime === false}
                value={e.maxOvertimeWeek ?? ''}
                onChange={(ev) => set({ maxOvertimeWeek: num(ev.target.value) })}
              />
            </Field>
            <Field label="Max consecutive days" hint={`Rule: ${data.settings.maxConsecutiveDays || 'no limit'}`}>
              <input type="number" min={0} max={14} value={e.maxConsecutiveDays ?? ''} onChange={(ev) => set({ maxConsecutiveDays: num(ev.target.value) })} />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={e.allowOvertime !== false} onChange={(ev) => set({ allowOvertime: ev.target.checked ? undefined : false })} /> Can be offered overtime
          </label>
          <StudentSection e={e} set={set} />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={e.active} onChange={(ev) => set({ active: ev.target.checked })} /> Active
          </label>
          <Field label="Notes">
            <textarea rows={2} value={e.notes ?? ''} onChange={(ev) => set({ notes: ev.target.value || undefined })} />
          </Field>
        </div>

        <div className="space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Trained positions</h3>
          {data.positions.length === 0 && <p className="text-xs text-slate-400">Create positions first.</p>}
          <div className="space-y-1">
            {data.positions.map((p) => {
              const on = e.skills.includes(p.id);
              const partial = on && limitedSlots(e, p);
              const slots = trainedSlots(e, p);
              const main = e.skills[0] === p.id;
              return (
                <div key={p.id} className="rounded-md px-2 py-1 hover:bg-slate-50">
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={on && !partial}
                      ref={(el) => {
                        if (el) el.indeterminate = partial;
                      }}
                      onChange={() => toggleSkill(p)}
                      title={p.shifts.length > 1 ? 'All slots' : undefined}
                    />
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: p.color }} />
                    <span className="flex-1 text-sm">
                      {p.name}
                      {partial && <span className="ml-1.5 text-[11px] text-slate-400">{slots.length} of {p.shifts.length} slots</span>}
                    </span>
                    {on &&
                      (main ? (
                        <Badge color="blue">Main</Badge>
                      ) : (
                        <button className="text-[11px] text-slate-400 hover:text-blue-600" onClick={() => makeMain(p.id)}>
                          Make main
                        </button>
                      ))}
                  </div>
                  {p.shifts.length > 1 && (
                    <div className="ml-6 mt-1 flex flex-wrap gap-1" role="group" aria-label={`${p.name} slots`}>
                      {p.shifts.map((t) => {
                        const slotOn = slots.includes(t.id);
                        return (
                          <button
                            key={t.id}
                            type="button"
                            aria-pressed={slotOn}
                            onClick={() => toggleSlotSkill(p, t.id)}
                            title={`${t.name} ${t.start}–${t.end}`}
                            className={`rounded border px-1.5 py-0.5 text-[11px] font-medium ${
                              slotOn ? 'border-transparent text-white' : 'border-slate-200 bg-white text-slate-500 hover:border-slate-300'
                            }`}
                            style={slotOn ? { background: p.color } : undefined}
                          >
                            {t.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <h3 className="flex items-center gap-1.5 pt-2 text-xs font-semibold uppercase tracking-wide text-violet-700">
            <GraduationCap size={14} /> In training
          </h3>
          <p className="text-[11px] text-slate-400">Positions {e.name.split(' ')[0] || 'this person'} is learning. Add them as a trainee on a shift (open the shift in the roster); trainee shifts don't count as cover.</p>
          <div className="space-y-1">
            {data.positions
              .filter((p) => !e.skills.includes(p.id))
              .map((p) => {
                const on = !!e.trainingFor?.includes(p.id);
                const done = trainedHours(p.id);
                const next = upcomingTraining(p.id);
                return (
                  <div key={p.id} className={`flex items-center gap-2 rounded-md px-2 py-1 ${on ? 'bg-violet-50' : 'hover:bg-slate-50'}`}>
                    <input type="checkbox" checked={on} onChange={() => toggleTraining(p.id)} />
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: p.color }} />
                    <span className="flex-1 text-sm">{p.name}</span>
                    {on && (
                      <>
                        <span className="text-[11px] text-violet-700">
                          {fmtHours(done)} done{next ? ` · ${next} upcoming` : ''}
                        </span>
                        {exists && (
                          <button
                            className="rounded bg-violet-600 px-1.5 py-0.5 text-[11px] font-semibold text-white hover:bg-violet-700"
                            onClick={() => {
                              void useStore.getState().completeTraining(e.id, p.id);
                              set({ skills: [...e.skills, p.id], trainingFor: (e.trainingFor ?? []).filter((t) => t !== p.id) });
                            }}
                          >
                            Mark as trained
                          </button>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
          </div>

          <h3 className="pt-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Availability</h3>
          {e.availabilityChange && (
            <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
              <div className="font-semibold">
                New availability from {fmtDay(e.availabilityChange.from)}
                {e.availabilityChange.requestedBy && ` — sent by ${e.availabilityChange.requestedBy}`} on {fmtDay(e.availabilityChange.requestedAt.slice(0, 10))}
              </div>
              <div className="mt-0.5">{describeAvailability(e.availabilityChange.availability)}</div>
              <div className="mt-1 flex gap-2">
                <button className="font-medium underline" onClick={() => set({ availability: e.availabilityChange!.availability, availabilityChange: undefined })}>
                  Apply now
                </button>
                <button className="font-medium underline" onClick={() => set({ availabilityChange: undefined })}>
                  Discard
                </button>
              </div>
              <div className="mt-1 text-[11px] text-blue-700">The days below are their availability until then.</div>
            </div>
          )}
          <AvailabilityEditor value={e.availability} onChange={(availability) => set({ availability })} />
        </div>
      </div>
    </Modal>
  );
}

function StudentBadge({ e, today }: { e: Employee; today: string }) {
  const left = visaDaysLeft(e, today);
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      <Badge>{onCourseBreak(e, today) ? 'Student · on break' : `Student · ${e.student!.maxHoursFortnight ?? STUDENT_DEFAULT_LIMIT}h/fn`}</Badge>
      {left != null && left <= VISA_WARNING_DAYS && <Badge color="red">{left < 0 ? 'Visa expired' : `Visa ends in ${left}d`}</Badge>}
    </div>
  );
}

/** Student visa: hour limit while studying, course breaks without it, and when the visa expires. */
function StudentSection({ e, set }: { e: Employee; set: (patch: Partial<Employee>) => void }) {
  const st = e.student;
  const today = todayISO();
  const limit = st?.maxHoursFortnight ?? STUDENT_DEFAULT_LIMIT;
  const update = (patch: Partial<StudentVisa>) => set({ student: { breaks: [], ...st, ...patch } });
  const setBreak = (i: number, patch: Partial<CourseBreak>) => update({ breaks: st!.breaks.map((b, j) => (j === i ? { ...b, ...patch } : b)) });
  const contractWeek = e.minHoursWeek ?? (e.contractType === 'casual' ? 0 : e.contractedHours);
  const left = visaDaysLeft(e, today);
  return (
    <div className="space-y-2 rounded-lg border border-slate-200 p-3">
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" checked={!!st} onChange={(ev) => set({ student: ev.target.checked ? { breaks: [] } : undefined })} /> Student visa
      </label>
      {st && (
        <>
          <p className="text-[11px] text-slate-500">
            While their course is in session they can work up to {limit}h in any fortnight starting on a Monday. On course breaks there is no limit and
            only their contract applies.
          </p>
          {contractWeek * 2 > limit && (
            <p className="rounded bg-amber-50 px-2 py-1 text-xs text-amber-800">
              Their contract ({fmtHours(contractWeek * 2)} per fortnight) is above the student limit. While studying, the {limit}h per fortnight comes
              first: they can get fewer hours than their contract, split across the weeks as needed, and that isn&apos;t counted as short.
            </p>
          )}
          <div className="grid grid-cols-2 gap-2">
            <Field label="Hours per fortnight while studying">
              <input type="number" min={1} step={0.5} value={limit} onChange={(ev) => update({ maxHoursFortnight: num(ev.target.value) })} />
            </Field>
            <Field label="Visa expires" hint={left == null ? 'Optional' : left < 0 ? 'Expired' : left <= VISA_WARNING_DAYS ? `In ${left} days` : undefined}>
              <input
                type="date"
                value={st.visaExpiry ?? ''}
                onChange={(ev) => update({ visaExpiry: ev.target.value || undefined })}
                className={left != null && left <= VISA_WARNING_DAYS ? 'border-red-400' : ''}
              />
            </Field>
          </div>
          <div className="text-xs font-semibold text-slate-600">Course breaks (no limit)</div>
          {st.breaks.length === 0 && <p className="text-xs text-slate-400">None yet. Add their semester breaks so rosters can give them more hours then.</p>}
          {st.breaks.map((b, i) => (
            <div key={i} className="flex flex-wrap items-center gap-1.5">
              <input type="date" value={b.start} onChange={(ev) => setBreak(i, { start: ev.target.value })} className="w-36" aria-label="Break starts" />
              <span className="text-xs text-slate-400">→</span>
              <input type="date" value={b.end} min={b.start} onChange={(ev) => setBreak(i, { end: ev.target.value })} className="w-36" aria-label="Break ends" />
              <input value={b.note ?? ''} onChange={(ev) => setBreak(i, { note: ev.target.value || undefined })} placeholder="e.g. Summer break" className="min-w-0 flex-1" />
              {b.start <= today && today <= b.end && <Badge color="green">Now</Badge>}
              {b.reportedBy && <span className="text-[11px] text-slate-400">reported by {b.reportedBy}</span>}
              <Button size="sm" variant="ghost" onClick={() => update({ breaks: st.breaks.filter((_, j) => j !== i) })} aria-label="Remove break">
                <Trash2 size={13} />
              </Button>
            </div>
          ))}
          <Button size="sm" onClick={() => update({ breaks: [...st.breaks, { start: today, end: addDays(today, 27) }] })}>
            <Plus size={13} /> Add course break
          </Button>
        </>
      )}
    </div>
  );
}
