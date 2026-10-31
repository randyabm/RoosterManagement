import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { WEEKDAY_SHORT, fmtHours } from '../domain/dates';
import { shiftHours } from '../domain/rules';
import { trainedFor } from '../domain/skills';
import type { Position, PositionPriority, ShiftTemplate } from '../domain/types';
import { uid } from '../domain/uid';
import { ImportExportButtons } from '../components/ImportWizard';
import { Badge, Button, Empty, Field, Modal, PageHeader, WeekdayPicker } from '../components/ui';
import { useData } from '../store/hooks';
import { useStore } from '../store/useStore';

export const PRIORITY_LABEL: Record<PositionPriority, string> = { 1: 'Critical', 2: 'Normal', 3: 'Low' };

const newTemplate = (): ShiftTemplate => ({ id: uid('tpl'), name: 'Shift', start: '09:00', end: '17:00', breakMinutes: 30, days: [0, 1, 2, 3, 4], headcount: 1 });

export function PositionsView() {
  const data = useData();
  const [editing, setEditing] = useState<Position | null>(null);

  return (
    <div>
      <PageHeader
        title="Positions & shifts"
        subtitle="Which positions exist, their shift times, the days they run and how many people are needed."
        actions={
          <>
          <ImportExportButtons kind="positions" />
          <Button variant="primary" onClick={() => setEditing({ id: uid('pos'), name: '', color: '#2563eb', priority: 2, active: true, shifts: [newTemplate()] })}>
            <Plus size={15} /> New position
          </Button>
          </>
        }
      />
      {data.positions.length === 0 && <Empty>Create your workplace positions to be able to generate the roster.</Empty>}
      <div className="grid gap-4 lg:grid-cols-2">
        {data.positions.map((p) => {
          const trained = data.employees.filter((e) => e.active && e.skills.includes(p.id));
          const weekly = p.shifts.reduce((a, t) => a + shiftHours(t) * t.days.length * t.headcount, 0);
          return (
            <div key={p.id} className={`rounded-xl border border-slate-200 bg-white p-4 ${p.active ? '' : 'opacity-60'}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="h-4 w-4 rounded" style={{ background: p.color }} />
                  <h3 className="font-semibold text-slate-900">{p.name}</h3>
                  <Badge color={p.priority === 1 ? 'red' : p.priority === 2 ? 'slate' : 'green'}>{PRIORITY_LABEL[p.priority]}</Badge>
                  {p.supervises && <Badge color="violet">Supervises</Badge>}
                  {!p.active && <Badge>Inactive</Badge>}
                </div>
                <Button size="sm" variant="ghost" onClick={() => setEditing(structuredClone(p))}>
                  <Pencil size={14} />
                </Button>
              </div>
              <div className="mt-1 text-xs text-slate-500">
                {fmtHours(weekly)} per week ·{' '}
                <span className={trained.length < 3 ? 'font-semibold text-amber-600' : ''}>
                  {trained.length} trained {trained.length === 1 ? 'person' : 'people'}
                  {trained.length < 3 ? ' (low cover)' : ''}
                </span>
              </div>
              <table className="mt-3 w-full text-xs">
                <tbody>
                  {p.shifts.map((t) => (
                    <tr key={t.id} className="border-t border-slate-100">
                      <td className="py-1.5 font-medium text-slate-700">{t.name}</td>
                      <td className="py-1.5 text-slate-600">
                        {t.start}–{t.end}
                      </td>
                      <td className="py-1.5">
                        <div className="flex gap-0.5">
                          {WEEKDAY_SHORT.map((d, i) => (
                            <span key={d} className={`w-6 rounded text-center text-[10px] ${t.days.includes(i as never) ? 'bg-blue-100 font-semibold text-blue-700' : 'text-slate-300'}`}>
                              {d[0]}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="py-1.5 text-right text-slate-600">×{t.headcount}</td>
                      <SlotCover n={trained.filter((e) => trainedFor(e, p.id, t.id)).length} of={trained.length} />
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="mt-3 flex flex-wrap gap-1">
                {data.employees
                  .filter((e) => e.active && e.trainingFor?.includes(p.id))
                  .map((e) => (
                    <span key={`t-${e.id}`} className="rounded-full border border-dashed border-violet-300 bg-violet-50 px-2 py-0.5 text-[11px] text-violet-800" title="In training">
                      🎓 {e.name.split(' ')[0]}
                    </span>
                  ))}
                {trained.map((e) => (
                  <span key={e.id} className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">
                    {e.name.split(' ')[0]}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      {editing && <PositionForm initial={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function PositionForm({ initial, onClose }: { initial: Position; onClose: () => void }) {
  const data = useData();
  const [p, setP] = useState<Position>(initial);
  const exists = data.positions.some((x) => x.id === p.id);
  const setT = (id: string, patch: Partial<ShiftTemplate>) => setP({ ...p, shifts: p.shifts.map((t) => (t.id === id ? { ...t, ...patch } : t)) });

  return (
    <Modal
      wide
      title={exists ? `Edit ${initial.name}` : 'New position'}
      onClose={onClose}
      footer={
        <>
          {exists && (
            <Button
              variant="danger"
              className="mr-auto"
              onClick={() => {
                if (confirm(`Delete ${p.name}? Its shifts and fixed assignments will be removed.`)) {
                  useStore.getState().deletePosition(p.id);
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
            disabled={!p.name.trim()}
            onClick={() => {
              useStore.getState().upsertPosition({ ...p, name: p.name.trim() });
              onClose();
            }}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-[1fr_auto_auto] gap-3">
        <Field label="Name">
          <input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} autoFocus />
        </Field>
        <Field label="Priority" hint="Decides what to cover first">
          <select value={p.priority} onChange={(e) => setP({ ...p, priority: Number(e.target.value) as PositionPriority })}>
            {Object.entries(PRIORITY_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Color">
          <input type="color" value={p.color} onChange={(e) => setP({ ...p, color: e.target.value })} />
        </Field>
      </div>
      <Field label="External ID" hint="ID of this position/area in other systems (optional)" className="mt-3">
        <input value={p.externalId ?? ''} onChange={(e) => setP({ ...p, externalId: e.target.value.trim() || undefined })} placeholder="e.g. AREA-BAR" />
      </Field>
      <label className="mt-3 flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-0.5" checked={!!p.supervises} onChange={(e) => setP({ ...p, supervises: e.target.checked || undefined })} />
        <span>
          This position supervises the shift
          <span className="block text-xs text-slate-500">People trained for it get the Supervisor profile, and whoever works it hears about sick reports and no-shows on that shift.</span>
        </span>
      </label>
      <label className="mt-3 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={p.active} onChange={(e) => setP({ ...p, active: e.target.checked })} /> Active
      </label>

      <div className="mt-5 flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Shifts for this position</h3>
        <Button size="sm" onClick={() => setP({ ...p, shifts: [...p.shifts, newTemplate()] })}>
          <Plus size={13} /> Add shift
        </Button>
      </div>
      <div className="mt-2 space-y-3">
        {p.shifts.map((t) => (
          <div key={t.id} className="rounded-lg border border-slate-200 p-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_100px_100px_90px_80px_auto]">
              <Field label="Name">
                <input value={t.name} onChange={(e) => setT(t.id, { name: e.target.value })} />
              </Field>
              <Field label="Start">
                <input type="time" value={t.start} onChange={(e) => setT(t.id, { start: e.target.value })} />
              </Field>
              <Field label="End">
                <input type="time" value={t.end} onChange={(e) => setT(t.id, { end: e.target.value })} />
              </Field>
              <Field label="Break">
                <input type="number" min={0} step={5} value={t.breakMinutes} onChange={(e) => setT(t.id, { breakMinutes: Number(e.target.value) || 0 })} />
              </Field>
              <Field label="People">
                <input type="number" min={0} value={t.headcount} onChange={(e) => setT(t.id, { headcount: Number(e.target.value) || 0 })} />
              </Field>
              <div className="flex items-end">
                <Button size="sm" variant="ghost" onClick={() => setP({ ...p, shifts: p.shifts.filter((x) => x.id !== t.id) })} aria-label="Remove shift">
                  <Trash2 size={14} />
                </Button>
              </div>
            </div>
            <div className="mt-2 flex items-center gap-3">
              <WeekdayPicker value={t.days} onChange={(days) => setT(t.id, { days })} />
              <span className="text-xs text-slate-500">{fmtHours(shiftHours(t))} paid</span>
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
}

/** Only shown for slots that fewer of the position's trained people can do. */
function SlotCover({ n, of }: { n: number; of: number }) {
  if (n === of) return null;
  return (
    <td className={`whitespace-nowrap py-1.5 pl-2 text-right ${n < 3 ? 'font-semibold text-amber-600' : 'text-slate-400'}`} title="Active people trained for this slot">
      {n} trained
    </td>
  );
}
