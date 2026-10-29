import { Paperclip, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { diffDays, fmtDay, todayISO } from '../domain/dates';
import { LEAVE_INFO, leaveBlocksShift, timeLabel } from '../domain/rules';
import type { Leave, LeaveType } from '../domain/types';
import { uid } from '../domain/uid';
import { ImportExportButtons } from '../components/ImportWizard';
import { Badge, Button, Empty, Field, Modal, PageHeader } from '../components/ui';
import { useData } from '../store/hooks';
import { useStore } from '../store/useStore';
import { useCan } from '../store/auth';
import { LeaveDocuments } from '../components/LeaveDocuments';

export function LeaveView() {
  const data = useData();
  const can = useCan();
  const [editing, setEditing] = useState<Leave | null>(null);
  const [showPast, setShowPast] = useState(false);
  const [pendingOnly, setPendingOnly] = useState(false);
  const today = todayISO();
  const emp = new Map(data.employees.map((e) => [e.id, e]));
  const missingCertificate = (l: Leave) => !!l.certificateRequired && !l.attachments?.length;
  const pending = data.leaves.filter(missingCertificate).length;
  const list = data.leaves
    .filter((l) => (showPast || l.end >= today) && (!pendingOnly || missingCertificate(l)))
    .sort((a, b) => a.start.localeCompare(b.start));

  return (
    <div>
      <PageHeader
        title="Leave & absences"
        subtitle="Annual, personal/carer's, compassionate, long service and other leave types. Respected when generating the roster and suggesting replacements."
        actions={
          <>
          <ImportExportButtons kind="leave" />
          {can('upsertLeave') && (
            <Button
              variant="primary"
              disabled={!data.employees.length}
              onClick={() => setEditing({ id: uid('lv'), employeeId: data.employees[0]?.id ?? '', type: 'annual', start: today, end: today, createdAt: new Date().toISOString() })}
            >
              <Plus size={15} /> Record leave
            </Button>
          )}
          </>
        }
      />
      <div className="mb-3 flex flex-wrap items-center gap-4 text-sm text-slate-600">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={showPast} onChange={(e) => setShowPast(e.target.checked)} /> Show past leave
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={pendingOnly} onChange={(e) => setPendingOnly(e.target.checked)} /> Only missing medical certificate
          {pending > 0 && <Badge color="amber">{pending}</Badge>}
        </label>
      </div>
      {list.length === 0 ? (
        <Empty>No leave recorded.</Empty>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-500">
              <tr>
                <th className="px-4 py-2 font-semibold">Employee</th>
                <th className="px-4 py-2 font-semibold">Type</th>
                <th className="px-4 py-2 font-semibold">Dates</th>
                <th className="px-4 py-2 font-semibold">Affected shifts</th>
                <th className="px-4 py-2 font-semibold">
                  <Paperclip size={12} className="inline" /> Documents
                </th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {list.map((l) => {
                const affected = data.shifts.filter((s) => s.employeeId === l.employeeId && leaveBlocksShift(l, s));
                const days = diffDays(l.end, l.start) + 1;
                return (
                  <tr key={l.id} className={`border-t border-slate-100 ${l.end < today ? 'opacity-50' : ''}`}>
                    <td className="px-4 py-2.5 font-medium">{emp.get(l.employeeId)?.name ?? '—'}</td>
                    <td className="px-4 py-2.5">
                      <Badge color={LEAVE_INFO[l.type].paid ? 'blue' : 'slate'}>{LEAVE_INFO[l.type].short}</Badge>{' '}
                      <span className="text-xs text-slate-600">{LEAVE_INFO[l.type].label}</span>
                      {l.note && <div className="text-xs text-slate-400">{l.note}</div>}
                      {l.reportedBy && <div className="text-xs text-slate-400">Reported by {l.reportedBy}</div>}
                      {l.externalId && <div className="font-mono text-[11px] text-slate-400">#{l.externalId}</div>}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-600">
                      {fmtDay(l.start)}
                      {l.end !== l.start && ` → ${fmtDay(l.end)}`} · {days} day{days > 1 ? 's' : ''}
                      {l.from && ` · ${l.from}–${l.to}`}
                    </td>
                    <td className="px-4 py-2.5">
                      {affected.length > 0 ? (
                        <div className="flex items-center gap-2">
                          <Badge color="red">{affected.length} in conflict</Badge>
                          {can('releaseLeaveShifts') && (
                            <Button size="sm" onClick={() => vacate(l)}>
                              Release shifts
                            </Button>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      <LeaveDocuments leave={l} canUpload={can('attachToLeave')} />
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {can('upsertLeave') && (
                        <Button size="sm" variant="ghost" onClick={() => setEditing({ ...l })}>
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
      {editing && <LeaveForm initial={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

/** Unassign every shift that clashes with the leave; they show up as vacancies to replace. */
function vacate(l: Leave) {
  void useStore.getState().releaseLeaveShifts(l.id);
}

function LeaveForm({ initial, onClose }: { initial: Leave; onClose: () => void }) {
  const data = useData();
  const [l, setL] = useState(initial);
  const exists = data.leaves.some((x) => x.id === l.id);
  const valid = l.employeeId && l.start && l.end && l.end >= l.start;
  const affected = valid ? data.shifts.filter((s) => s.employeeId === l.employeeId && leaveBlocksShift(l, s)) : [];
  const pos = new Map(data.positions.map((p) => [p.id, p]));

  const save = (andVacate: boolean) => {
    void useStore.getState().upsertLeave(l);
    // Commands run in order, so the leave exists by the time the shifts are released.
    if (andVacate) vacate(l);
    onClose();
  };

  return (
    <Modal
      title={exists ? 'Edit leave' : 'Record leave'}
      onClose={onClose}
      footer={
        <>
          {exists && (
            <Button
              variant="danger"
              className="mr-auto"
              onClick={() => {
                useStore.getState().deleteLeave(l.id);
                onClose();
              }}
            >
              <Trash2 size={14} /> Delete
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          {affected.length > 0 && (
            <Button variant="warning" disabled={!valid} onClick={() => save(true)}>
              Save & release {affected.length} shift{affected.length > 1 ? 's' : ''}
            </Button>
          )}
          <Button variant="primary" disabled={!valid} onClick={() => save(false)}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Employee">
          <select value={l.employeeId} onChange={(e) => setL({ ...l, employeeId: e.target.value })}>
            {data.employees.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Type">
          <select value={l.type} onChange={(e) => setL({ ...l, type: e.target.value as LeaveType })}>
            {Object.entries(LEAVE_INFO).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="From">
            <input type="date" value={l.start} onChange={(e) => setL({ ...l, start: e.target.value, end: l.end < e.target.value ? e.target.value : l.end })} />
          </Field>
          <Field label="To">
            <input type="date" value={l.end} min={l.start} onChange={(e) => setL({ ...l, end: e.target.value })} />
          </Field>
        </div>
        {l.start === l.end && (
          <div className="grid grid-cols-2 gap-2">
            <Field label="Start time (partial)" hint="Empty = full day">
              <input type="time" value={l.from ?? ''} onChange={(e) => setL({ ...l, from: e.target.value || undefined })} />
            </Field>
            <Field label="End time (partial)">
              <input type="time" value={l.to ?? ''} onChange={(e) => setL({ ...l, to: e.target.value || undefined })} />
            </Field>
          </div>
        )}
        <Field label="Note">
          <input value={l.note ?? ''} onChange={(e) => setL({ ...l, note: e.target.value || undefined })} />
        </Field>
        {affected.length > 0 && (
          <div className="rounded-md bg-amber-50 p-3 text-xs text-amber-900">
            <b>This leave clashes with shifts already assigned:</b>
            <ul className="mt-1 list-disc pl-4">
              {affected.map((s) => (
                <li key={s.id}>
                  {fmtDay(s.date)} · {pos.get(s.positionId)?.name} {timeLabel(s)}
                </li>
              ))}
            </ul>
            Releasing them makes them vacant so you can see replacement candidates.
          </div>
        )}
      </div>
    </Modal>
  );
}
