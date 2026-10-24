import { Download, Plus, RotateCcw, Trash2, Upload } from 'lucide-react';
import { useRef } from 'react';
import { weekdayOf } from '../domain/dates';
import { CONTRACT_LABEL } from '../domain/rules';
import type { AppData, ContractRule, ContractType } from '../domain/types';
import { Button, Field, PageHeader } from '../components/ui';
import { useData } from '../store/hooks';
import { useStore } from '../store/useStore';

export function SettingsView() {
  const data = useData();
  const { settings: s, holidays } = data;
  const { setSettings, setHolidays } = useStore.getState();
  const fileRef = useRef<HTMLInputElement>(null);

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
      useStore.getState().importData(parsed);
      alert('Data imported.');
    } catch (e) {
      alert(`Could not import: ${(e as Error).message}`);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="Settings" subtitle="General roster rules and data." />

      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="mb-4 text-sm font-semibold text-slate-900">Roster</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Business name">
            <input value={s.businessName} onChange={(e) => setSettings({ businessName: e.target.value })} />
          </Field>
          <Field label="Your name" hint="Saved on incidents and published rosters recorded from this browser">
            <input value={s.currentUser ?? ''} onChange={(e) => setSettings({ currentUser: e.target.value || undefined })} />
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
            <input type="number" min={0} value={s.minRestHours} onChange={(e) => setSettings({ minRestHours: Number(e.target.value) || 0 })} />
          </Field>
          <Field label="Max shifts per person per day">
            <input type="number" min={1} value={s.maxShiftsPerDay} onChange={(e) => setSettings({ maxShiftsPerDay: Number(e.target.value) || 1 })} />
          </Field>
          <Field label="Default weekly maximum for casuals (hours)">
            <input type="number" min={0} value={s.casualDefaultMaxWeek} onChange={(e) => setSettings({ casualDefaultMaxWeek: Number(e.target.value) || 0 })} />
          </Field>
          <Field label="Max consecutive working days" hint="0 = no limit. Checked across weeks and fortnights">
            <input type="number" min={0} max={14} value={s.maxConsecutiveDays} onChange={(e) => setSettings({ maxConsecutiveDays: Number(e.target.value) || 0 })} />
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
                        <input type="number" min={0} step={0.5} className="w-24" value={r.ordinaryHoursWeek} onChange={(e) => upd({ ordinaryHoursWeek: Number(e.target.value) || 0 })} />
                      )}
                    </td>
                    <td className="py-2 pr-3">
                      <input
                        type="number"
                        min={0}
                        step={0.5}
                        className="w-24"
                        placeholder="no limit"
                        value={r.ordinaryHoursDay ?? ''}
                        onChange={(e) => upd({ ordinaryHoursDay: e.target.value === '' ? undefined : Number(e.target.value) })}
                      />
                    </td>
                    <td className="py-2">
                      <input type="number" min={0} step={0.5} className="w-24" value={r.maxOvertimeWeek} onChange={(e) => upd({ maxOvertimeWeek: Number(e.target.value) || 0 })} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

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
                <input className="flex-1" value={h.name} onChange={(e) => upd({ name: e.target.value })} />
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

      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="mb-1 text-sm font-semibold text-slate-900">Data</h2>
        <p className="mb-4 text-xs text-slate-500">Data is stored in this browser. Export a backup to move it to another computer.</p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={exportJson}>
            <Download size={14} /> Export backup
          </Button>
          <Button onClick={() => fileRef.current?.click()}>
            <Upload size={14} /> Import backup
          </Button>
          <input ref={fileRef} type="file" accept="application/json" className="hidden" onChange={(e) => e.target.files?.[0] && importJson(e.target.files[0])} />
          <Button
            variant="ghost"
            onClick={() => {
              if (confirm('Replace everything with demo data?')) useStore.getState().resetDemo();
            }}
          >
            <RotateCcw size={14} /> Load demo
          </Button>
          <Button
            variant="danger"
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
