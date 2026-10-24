import { Download, Plus, RotateCcw, Trash2, Upload } from 'lucide-react';
import { useRef } from 'react';
import { weekdayOf } from '../domain/dates';
import { CONTRACT_LABEL } from '../domain/rules';
import type { AppData, ContractRule, ContractType } from '../domain/types';
import { Button, Field, LazyInput, PageHeader } from '../components/ui';
import { useData } from '../store/hooks';
import { can, useAuth } from '../store/auth';
import { useStore } from '../store/useStore';
import { AccountSection, UsersSection } from './UsersSection';

export function SettingsView() {
  const data = useData();
  const { settings: s, holidays } = data;
  const { setSettings, setHolidays } = useStore.getState();
  const fileRef = useRef<HTMLInputElement>(null);
  const user = useAuth((a) => a.user);
  const isAdmin = can.admin(user);
  const canEdit = can.edit(user);

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `roster-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const importJson = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text()) as AppData;
      if (!parsed.settings || !Array.isArray(parsed.employees)) throw new Error('Invalid format');
      await useStore.getState().importData(parsed);
      alert('Data imported.');
    } catch (e) {
      alert(`Could not import: ${(e as Error).message}`);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="Settings" subtitle="General roster rules, users and data." />
      <AccountSection />
      {isAdmin && <UsersSection />}
      {!isAdmin && <p className="rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-600">Only admins can change the roster rules below.</p>}

      <fieldset disabled={!isAdmin} className="space-y-6">

      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="mb-4 text-sm font-semibold text-slate-900">Roster</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Business name">
            <LazyInput value={s.businessName} onCommit={(v) => setSettings({ businessName: v })} />
          </Field>
          <Field label="Period start (a Monday)" hint="Rosters are generated every 14 days from this date">
            <input
              type="date"
              value={s.periodAnchor}
              onChange={(e) => {
                if (e.target.value && weekdayOf(e.target.value) === 0) setSettings({ periodAnchor: e.target.value });
                else alert('Please pick a Monday.');
              }}
            />
          </Field>
          <Field label="Minimum rest between shifts (hours)">
            <LazyInput type="number" min={0} value={s.minRestHours} onCommit={(v) => setSettings({ minRestHours: Number(v) || 0 })} />
          </Field>
          <Field label="Max shifts per person per day">
            <LazyInput type="number" min={1} value={s.maxShiftsPerDay} onCommit={(v) => setSettings({ maxShiftsPerDay: Number(v) || 1 })} />
          </Field>
          <Field label="Default weekly maximum for casuals (hours)">
            <LazyInput type="number" min={0} value={s.casualDefaultMaxWeek} onCommit={(v) => setSettings({ casualDefaultMaxWeek: Number(v) || 0 })} />
          </Field>
          <Field label="Max consecutive working days" hint="0 = no limit. Checked across weeks and fortnights">
            <LazyInput type="number" min={0} max={14} value={s.maxConsecutiveDays} onCommit={(v) => setSettings({ maxConsecutiveDays: Number(v) || 0 })} />
          </Field>
        </div>
        <label className="mt-4 flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5" checked={s.extraHoursBeforeCasuals} onChange={(e) => setSettings({ extraHoursBeforeCasuals: e.target.checked })} />
          <span>
            Give additional hours to Full time / Part time staff (up to their maximum) <b>before</b> using casuals.
            <span className="block text-xs text-slate-500">Off: FT and PT get their contract hours, then casuals, and only if shifts are still uncovered are extra hours offered to FT/PT.</span>
          </span>
        </label>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="mb-1 text-sm font-semibold text-slate-900">Ordinary hours & overtime</h2>
        <p className="mb-4 text-xs text-slate-500">
          Hours up to the ordinary limit are normal time; anything above is overtime. Generated rosters never include overtime — it is only
          offered when covering an absence, up to the weekly overtime limit. Each employee can override these values.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-slate-500">
              <tr>
                <th className="py-1 pr-3 font-semibold">Contract</th>
                <th className="py-1 pr-3 font-semibold">Ordinary hours / week</th>
                <th className="py-1 pr-3 font-semibold">Ordinary hours / day</th>
                <th className="py-1 font-semibold">Max overtime / week</th>
              </tr>
            </thead>
            <tbody>
              {(Object.keys(CONTRACT_LABEL) as ContractType[]).map((t) => {
                const r = s.contractRules[t];
                const upd = (patch: Partial<ContractRule>) => setSettings({ contractRules: { ...s.contractRules, [t]: { ...r, ...patch } } });
                return (
                  <tr key={t} className="border-t border-slate-100 align-top">
                    <td className="py-2 pr-3 font-medium">{CONTRACT_LABEL[t]}</td>
                    <td className="py-2 pr-3">
                      {t !== 'casual' && (
                        <label className="mb-1 flex items-center gap-1.5 text-xs text-slate-600">
                          <input type="checkbox" checked={r.ordinaryFromContract} onChange={(e) => upd({ ordinaryFromContract: e.target.checked })} />
                          Each person's contracted hours
                        </label>
                      )}
                      {(t === 'casual' || !r.ordinaryFromContract) && (
                        <LazyInput type="number" min={0} step={0.5} className="w-24" value={r.ordinaryHoursWeek} onCommit={(v) => upd({ ordinaryHoursWeek: Number(v) || 0 })} />
                      )}
                    </td>
                    <td className="py-2 pr-3">
                      <LazyInput
                        type="number"
                        min={0}
                        step={0.5}
                        className="w-24"
                        placeholder="no limit"
                        value={r.ordinaryHoursDay ?? ''}
                        onCommit={(v) => upd({ ordinaryHoursDay: v === '' ? undefined : Number(v) })}
                      />
                    </td>
                    <td className="py-2">
                      <LazyInput type="number" min={0} step={0.5} className="w-24" value={r.maxOvertimeWeek} onCommit={(v) => upd({ maxOvertimeWeek: Number(v) || 0 })} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      </fieldset>

      <fieldset disabled={!canEdit}>
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Public holidays</h2>
          <Button size="sm" onClick={() => setHolidays([...holidays, { date: new Date().toISOString().slice(0, 10), name: 'Public holiday', closed: false }])}>
            <Plus size={13} /> Add
          </Button>
        </div>
        <div className="space-y-2">
          {holidays.map((h, i) => {
            const upd = (patch: Partial<typeof h>) => setHolidays(holidays.map((x, j) => (j === i ? { ...x, ...patch } : x)));
            return (
              <div key={i} className="flex items-center gap-2">
                <input type="date" value={h.date} onChange={(e) => upd({ date: e.target.value })} />
                <LazyInput className="flex-1" value={h.name} onCommit={(v) => upd({ name: v })} />
                <label className="flex items-center gap-1.5 text-xs text-slate-600">
                  <input type="checkbox" checked={h.closed} onChange={(e) => upd({ closed: e.target.checked })} /> Closed
                </label>
                <Button size="sm" variant="ghost" onClick={() => setHolidays(holidays.filter((_, j) => j !== i))} aria-label="Remove">
                  <Trash2 size={14} />
                </Button>
              </div>
            );
          })}
          {!holidays.length && <p className="text-xs text-slate-400">No public holidays.</p>}
        </div>
        <p className="mt-2 text-xs text-slate-500">Days marked as closed generate no shifts. Public holidays vary by state; add the ones for your state.</p>
      </section>
      </fieldset>

      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="mb-1 text-sm font-semibold text-slate-900">Data</h2>
        <p className="mb-4 text-xs text-slate-500">Data is stored on the server and shared by every user. Export a backup any time; only admins can import or clear data.</p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={exportJson}>
            <Download size={14} /> Export backup
          </Button>
          <Button disabled={!isAdmin} onClick={() => fileRef.current?.click()}>
            <Upload size={14} /> Import backup
          </Button>
          <input ref={fileRef} type="file" accept="application/json" className="hidden" onChange={(e) => e.target.files?.[0] && importJson(e.target.files[0])} />
          <Button
            variant="ghost"
            disabled={!isAdmin}
            onClick={() => {
              if (confirm('Replace everything with demo data?')) useStore.getState().resetDemo();
            }}
          >
            <RotateCcw size={14} /> Load demo
          </Button>
          <Button
            variant="danger"
            disabled={!isAdmin}
            onClick={() => {
              if (confirm('Delete ALL data? This cannot be undone.')) useStore.getState().clearAll();
            }}
          >
            <Trash2 size={14} /> Start from scratch
          </Button>
        </div>
      </section>
    </div>
  );
}
