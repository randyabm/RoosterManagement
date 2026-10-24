import { Download, MessageSquarePlus, Search, Trash2, Wrench } from 'lucide-react';
import { useState } from 'react';
import { fmtDay, fmtShort, todayISO } from '../domain/dates';
import { INCIDENT_LABEL, knownPeriods, periodEnd, periodOf } from '../domain/history';
import { sortShifts, timeLabel } from '../domain/rules';
import type { IncidentType, ISODate } from '../domain/types';
import { ShiftPanel } from '../components/ShiftPanel';
import { Badge, Button, Empty, Field, Modal, PageHeader } from '../components/ui';
import { useData } from '../store/hooks';
import { useStore } from '../store/useStore';

const TYPE_COLOR: Partial<Record<IncidentType, string>> = {
  absence: 'red',
  no_show: 'red',
  cover: 'green',
  temp: 'amber',
  late_start: 'amber',
  early_finish: 'amber',
  reassign: 'violet',
  roster: 'blue',
};

export function LogView() {
  const data = useData();
  const today = todayISO();
  const [period, setPeriod] = useState<ISODate | 'all'>(() => periodOf(data, today));
  const [type, setType] = useState<IncidentType | 'all'>('all');
  const [employee, setEmployee] = useState('all');
  const [q, setQ] = useState('');
  const [noting, setNoting] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [openShift, setOpenShift] = useState<string | null>(null);
  const emp = new Map(data.employees.map((e) => [e.id, e]));

  const list = data.incidents
    .filter((i) => period === 'all' || (i.date >= period && i.date <= periodEnd(data, period)))
    .filter((i) => type === 'all' || i.type === type)
    .filter((i) => employee === 'all' || i.employeeId === employee || i.otherEmployeeId === employee)
    .filter((i) => !q || `${i.summary} ${i.note ?? ''} ${i.recordedBy ?? ''}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => b.at.localeCompare(a.at));

  const exportCsv = () => {
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const rows = [['Recorded at', 'Roster day', 'Type', 'Employee', 'Summary', 'Note', 'Recorded by']].concat(
      list.map((i) => [i.at, i.date, INCIDENT_LABEL[i.type], emp.get(i.employeeId ?? '')?.name ?? '', i.summary, i.note ?? '', i.recordedBy ?? '']),
    );
    const blob = new Blob([rows.map((r) => r.map(esc).join(',')).join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `incident-log-${period === 'all' ? 'all' : period}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div>
      <PageHeader
        title="Incident log"
        subtitle="Everything that happened while rosters were running: absences, covers, late starts, no-shows, changes and notes."
        actions={
          <>
            <Button onClick={exportCsv} disabled={!list.length}>
              <Download size={14} /> Export CSV
            </Button>
            <Button onClick={() => setNoting(true)}>
              <MessageSquarePlus size={14} /> Add note
            </Button>
            <Button variant="primary" onClick={() => setReporting(true)}>
              <Wrench size={14} /> Report on a shift
            </Button>
          </>
        }
      />
      <RecorderBanner />

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select value={period} onChange={(e) => setPeriod(e.target.value)}>
          <option value="all">All periods</option>
          {knownPeriods(data).map((p) => (
            <option key={p} value={p}>
              {fmtShort(p)} – {fmtShort(periodEnd(data, p))}
            </option>
          ))}
        </select>
        <select value={type} onChange={(e) => setType(e.target.value as IncidentType | 'all')}>
          <option value="all">All types</option>
          {Object.entries(INCIDENT_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select value={employee} onChange={(e) => setEmployee(e.target.value)}>
          <option value="all">All employees</option>
          {data.employees.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
        <div className="relative">
          <Search size={14} className="absolute top-2.5 left-2 text-slate-400" />
          <input className="pl-7" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>

      {list.length === 0 ? (
        <Empty>No incidents match these filters.</Empty>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-500">
              <tr>
                <th className="px-4 py-2 font-semibold">Recorded</th>
                <th className="px-4 py-2 font-semibold">Roster day</th>
                <th className="px-4 py-2 font-semibold">Type</th>
                <th className="px-4 py-2 font-semibold">What happened</th>
                <th className="px-4 py-2 font-semibold">By</th>
                <th className="px-2 py-2" />
              </tr>
            </thead>
            <tbody>
              {list.map((i) => {
                const canOpen = i.shiftId && data.shifts.some((s) => s.id === i.shiftId);
                return (
                  <tr key={i.id} className={`border-t border-slate-100 align-top ${canOpen ? 'cursor-pointer hover:bg-slate-50' : ''}`} onClick={() => canOpen && setOpenShift(i.shiftId!)}>
                    <td className="whitespace-nowrap px-4 py-2.5 text-xs text-slate-500">{new Date(i.at).toLocaleString('en-AU', { dateStyle: 'short', timeStyle: 'short' })}</td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-xs">{fmtDay(i.date)}</td>
                    <td className="px-4 py-2.5">
                      <Badge color={TYPE_COLOR[i.type] ?? 'slate'}>{INCIDENT_LABEL[i.type]}</Badge>
                    </td>
                    <td className="px-4 py-2.5 text-slate-700">
                      {i.summary}
                      {i.note && <div className="text-xs italic text-slate-500">“{i.note}”</div>}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-500">{i.recordedBy ?? '—'}</td>
                    <td className="px-2 py-2.5">
                      <button
                        className="rounded p-1 text-slate-300 hover:bg-red-50 hover:text-red-600"
                        aria-label="Delete entry"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (confirm('Delete this log entry? The roster itself is not changed.')) useStore.getState().deleteIncident(i.id);
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {noting && <NoteModal onClose={() => setNoting(false)} />}
      {reporting && (
        <PickShiftModal
          onClose={() => setReporting(false)}
          onPick={(id) => {
            setReporting(false);
            setOpenShift(id);
          }}
        />
      )}
      {openShift && <ShiftPanel key={openShift} shiftId={openShift} onClose={() => setOpenShift(null)} onOpenShift={setOpenShift} />}
    </div>
  );
}

/** Asks who is recording so every entry says who made it. */
export function RecorderBanner() {
  const user = useData().settings.currentUser;
  const [draft, setDraft] = useState('');
  if (user)
    return (
      <p className="mb-3 text-xs text-slate-500">
        Recording as <b className="text-slate-700">{user}</b> ·{' '}
        <button className="text-blue-600 hover:underline" onClick={() => useStore.getState().setSettings({ currentUser: undefined })}>
          change
        </button>
      </p>
    );
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
      Who is recording? Your name is saved on every entry.
      <input className="w-48" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Your name" />
      <Button size="sm" disabled={!draft.trim()} onClick={() => useStore.getState().setSettings({ currentUser: draft.trim() })}>
        Save
      </Button>
    </div>
  );
}

function NoteModal({ onClose }: { onClose: () => void }) {
  const data = useData();
  const [date, setDate] = useState(todayISO());
  const [employeeId, setEmployeeId] = useState('');
  const [text, setText] = useState('');
  return (
    <Modal
      title="Add note to the log"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!text.trim() || !date}
            onClick={() => {
              useStore.getState().addNote(date, text.trim(), employeeId || undefined);
              onClose();
            }}
          >
            Save note
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <Field label="Roster day">
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="Employee (optional)">
            <select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
              <option value="">—</option>
              {data.employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Note">
          <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Delivery arrived late, kitchen started 30 min behind" autoFocus />
        </Field>
      </div>
    </Modal>
  );
}

/** Pick a day and a shift to report something on it (absence, late start, no-show…). */
export function PickShiftModal({ onClose, onPick }: { onClose: () => void; onPick: (id: string) => void }) {
  const data = useData();
  const [date, setDate] = useState(todayISO());
  const pos = new Map(data.positions.map((p) => [p.id, p]));
  const emp = new Map(data.employees.map((e) => [e.id, e]));
  const shifts = sortShifts(data.shifts.filter((s) => s.date === date));
  return (
    <Modal title="Report on a shift" onClose={onClose}>
      <Field label="Day">
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <div className="mt-3 space-y-1">
        {shifts.map((s) => (
          <button key={s.id} onClick={() => onPick(s.id)} className="flex w-full items-center gap-3 rounded-lg border border-slate-200 px-3 py-2 text-left text-sm hover:bg-slate-50">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: pos.get(s.positionId)?.color }} />
            <span className="w-28 text-slate-600">{pos.get(s.positionId)?.name}</span>
            <span className="w-24 text-xs text-slate-500">{timeLabel(s)}</span>
            <span className={`flex-1 font-medium ${s.employeeId || s.tempWorker ? 'text-slate-900' : 'text-red-600'}`}>
              {s.employeeId ? emp.get(s.employeeId)?.name : s.tempWorker ? `Temp: ${s.tempWorker}` : 'Vacant'}
            </span>
          </button>
        ))}
        {!shifts.length && <p className="py-4 text-center text-sm text-slate-400">No shifts on this day.</p>}
      </div>
    </Modal>
  );
}
