import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { WEEKDAY_SHORT, fmtShort, mondayOf, todayISO } from '../domain/dates';
import { trainedFor } from '../domain/skills';
import type { RecurringAssignment } from '../domain/types';
import { uid } from '../domain/uid';
import { Badge, Button, ContractBadge, Empty, Field, Modal, PageHeader, WeekdayPicker } from '../components/ui';
import { useData } from '../store/hooks';
import { useStore } from '../store/useStore';

export function RecurringView() {
  const data = useData();
  const [editing, setEditing] = useState<RecurringAssignment | null>(null);
  const emp = new Map(data.employees.map((e) => [e.id, e]));
  const pos = new Map(data.positions.map((p) => [p.id, p]));

  return (
    <div>
      <PageHeader
        title="Fixed shifts"
        subtitle="Recurring assignments: employees with a fixed position and days. Applied first when the roster is generated."
        actions={
          <Button
            variant="primary"
            disabled={!data.employees.length || !data.positions.length}
            onClick={() =>
              setEditing({
                id: uid('rec'),
                employeeId: data.employees[0]?.id ?? '',
                positionId: data.positions[0]?.id ?? '',
                templateId: data.positions[0]?.shifts[0]?.id ?? '',
                days: [0, 1, 2, 3, 4],
                from: mondayOf(todayISO()),
              })
            }
          >
            <Plus size={15} /> New fixed shift
          </Button>
        }
      />
      {data.recurring.length === 0 ? (
        <Empty>No fixed shifts.</Empty>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-500">
              <tr>
                <th className="px-4 py-2 font-semibold">Employee</th>
                <th className="px-4 py-2 font-semibold">Position / shift</th>
                <th className="px-4 py-2 font-semibold">Days</th>
                <th className="px-4 py-2 font-semibold">Valid</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {data.recurring.map((r) => {
                const e = emp.get(r.employeeId);
                const p = pos.get(r.positionId);
                const t = p?.shifts.find((x) => x.id === r.templateId);
                const missingSkill = e && !trainedFor(e, r.positionId, r.templateId);
                return (
                  <tr key={r.id} className="border-t border-slate-100">
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        <span className="font-medium">{e?.name ?? '—'}</span>
                        {e && <ContractBadge type={e.contractType} />}
                      </div>
                      {r.note && <div className="text-xs text-slate-400">{r.note}</div>}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full" style={{ background: p?.color }} />
                      {p?.name} · {t ? `${t.name} ${t.start}–${t.end}` : <span className="text-red-600">shift deleted</span>}
                      {missingSkill && (
                        <Badge color="red" className="ml-2">
                          Not trained
                        </Badge>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-xs">{r.days.map((d) => WEEKDAY_SHORT[d]).join(', ')}</td>
                    <td className="px-4 py-2.5 text-xs text-slate-600">
                      from {fmtShort(r.from)}
                      {r.to ? ` to ${fmtShort(r.to)}` : ''}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Button size="sm" variant="ghost" onClick={() => setEditing({ ...r })}>
                        <Pencil size={14} />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {editing && <RecurringForm initial={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function RecurringForm({ initial, onClose }: { initial: RecurringAssignment; onClose: () => void }) {
  const data = useData();
  const [r, setR] = useState(initial);
  const exists = data.recurring.some((x) => x.id === r.id);
  const pos = data.positions.find((p) => p.id === r.positionId);
  const tpl = pos?.shifts.find((t) => t.id === r.templateId);
  const emp = data.employees.find((e) => e.id === r.employeeId);
  const invalidDays = tpl ? r.days.filter((d) => !tpl.days.includes(d)) : [];

  return (
    <Modal
      title={exists ? 'Edit fixed shift' : 'New fixed shift'}
      onClose={onClose}
      footer={
        <>
          {exists && (
            <Button
              variant="danger"
              className="mr-auto"
              onClick={() => {
                useStore.getState().deleteRecurring(r.id);
                onClose();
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
            disabled={!r.employeeId || !r.templateId || !r.days.length}
            onClick={() => {
              useStore.getState().upsertRecurring(r);
              onClose();
            }}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Employee">
          <select value={r.employeeId} onChange={(e) => setR({ ...r, employeeId: e.target.value })}>
            {data.employees.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Position">
            <select
              value={r.positionId}
              onChange={(e) => {
                const p = data.positions.find((x) => x.id === e.target.value);
                setR({ ...r, positionId: e.target.value, templateId: p?.shifts[0]?.id ?? '' });
              }}
            >
              {data.positions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Shift">
            <select value={r.templateId} onChange={(e) => setR({ ...r, templateId: e.target.value })}>
              {pos?.shifts.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} {t.start}–{t.end}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {emp && !trainedFor(emp, r.positionId, r.templateId) && (
          <p className="text-xs text-red-600">{emp.name} is not trained for this {emp.skills.includes(r.positionId) ? 'slot' : 'position'}.</p>
        )}
        <Field label="Days">
          <WeekdayPicker value={r.days} onChange={(days) => setR({ ...r, days })} />
        </Field>
        {invalidDays.length > 0 && (
          <p className="text-xs text-amber-700">This shift does not run on: {invalidDays.map((d) => WEEKDAY_SHORT[d]).join(', ')} (they will be ignored).</p>
        )}
        <div className="grid grid-cols-2 gap-2">
          <Field label="From">
            <input type="date" value={r.from} onChange={(e) => setR({ ...r, from: e.target.value })} />
          </Field>
          <Field label="To (optional)">
            <input type="date" value={r.to ?? ''} onChange={(e) => setR({ ...r, to: e.target.value || undefined })} />
          </Field>
        </div>
        <Field label="Note">
          <input value={r.note ?? ''} onChange={(e) => setR({ ...r, note: e.target.value || undefined })} />
        </Field>
      </div>
    </Modal>
  );
}
