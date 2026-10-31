import { Download, RotateCcw, Trash2, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { weekdayOf } from '../domain/dates';
import { portalSettings, type PortalSettings } from '../domain/portal';
import { ISSUE_LABEL, type IssueKind } from '../domain/issues';
import { supervisionSettings, type SupervisionSettings } from '../domain/supervision';
import { businessTimeZone } from '../domain/timezone';
import { CONTRACT_LABEL } from '../domain/rules';
import type { AppData, ContractRule, ContractType } from '../domain/types';
import { Button, Field, LazyInput, PageHeader } from '../components/ui';
import { useData } from '../store/hooks';
import { can, useAuth } from '../store/auth';
import { useStore } from '../store/useStore';
import { AccountSection, UsersSection } from './UsersSection';
import { NotificationsCard } from '../components/NotificationsCard';
import { AiSettingsSection } from './AiSettingsSection';

export function SettingsView() {
  const data = useData();
  const { settings: s } = data;
  const { setSettings } = useStore.getState();
  const fileRef = useRef<HTMLInputElement>(null);
  const user = useAuth((a) => a.user);
  const isAdmin = can.admin(user);
  // Managers read the roster rules (only admins change them); supervisors and viewers don't need them.
  const seesRules = isAdmin || user?.role === 'manager';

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
      <PageHeader title="Settings" subtitle={seesRules ? 'General roster rules, users and data.' : 'Your account and notifications.'} />
      <AccountSection />
      <NotificationsCard hint="Get notified on this device when someone reports sick or doesn't show up, and when an offered shift is taken." />
      {isAdmin && <UsersSection />}
      {seesRules && !isAdmin && <p className="rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-600">Only admins can change the roster rules below.</p>}

      {seesRules && (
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
          <Field label="Medical certificate required from (days of sick leave)" hint="Employees reporting this many days or more are asked for a certificate. 1 = always, 0 = never">
            <LazyInput type="number" min={0} max={31} value={s.sickCertificateDays} onCommit={(v) => setSettings({ sickCertificateDays: Number(v) || 0 })} />
          </Field>
        </div>
        {!isAdmin && <AiStatus />}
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

      <PortalSection />

      <AlertsSection />

      <SupervisionSection />

      </fieldset>
      )}


      {isAdmin && <AiSettingsSection />}

      {seesRules && (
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
      )}
    </div>
  );
}

/** Which service reads employees' free-text sick messages; set on the server (AI_PROVIDER, AI_MODEL, AI_BASE_URL, AI_API_KEY). */
function AiStatus() {
  const [info, setInfo] = useState<{ provider: 'anthropic' | 'openai' | 'rules'; model?: string; host?: string } | null>(null);
  useEffect(() => {
    void api<NonNullable<typeof info>>('/api/ai/status').then(setInfo, () => setInfo(null));
  }, []);
  if (!info) return null;
  const label =
    info.provider === 'anthropic' ? `Claude · ${info.model}` : info.provider === 'openai' ? `${info.model ?? '?'} · ${info.host ?? 'OpenAI-compatible API'}` : 'Built-in rules (no AI service configured)';
  return (
    <p className="mt-3 text-xs text-slate-500">
      Free-text sick messages are read by: <b className="text-slate-700">{label}</b>. An admin can change this in Settings.
    </p>
  );
}

const AU_TIME_ZONES = ['Australia/Sydney', 'Australia/Melbourne', 'Australia/Brisbane', 'Australia/Adelaide', 'Australia/Darwin', 'Australia/Perth', 'Australia/Hobart'];

/** What employees see in their portal. */
function PortalSection() {
  const settings = useData().settings;
  const p = portalSettings(settings);
  const set = (patch: Partial<PortalSettings>) => void useStore.getState().setSettings({ portal: { ...p, ...patch } });
  const toggle = (key: keyof PortalSettings, label: string, hint?: string) => (
    <label className="flex items-start gap-2 text-sm text-slate-700">
      <input type="checkbox" className="mt-0.5" checked={!!p[key]} onChange={(e) => set({ [key]: e.target.checked })} />
      <span>
        {label}
        {hint && <span className="block text-xs text-slate-500">{hint}</span>}
      </span>
    </label>
  );
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="mb-1 text-sm font-semibold text-slate-900">Employee portal</h2>
      <p className="mb-4 text-xs text-slate-500">What employees see when they sign in. Applies to everyone.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {toggle('hoursCard', 'Hours of the period', 'A card with their assigned hours for the period')}
        {toggle('compareContract', 'Compare with contracted hours', 'e.g. 44h of 48h; casuals see their maximum')}
        <Field label="Show hours as">
          <select value={p.hoursFormat} onChange={(e) => set({ hoursFormat: e.target.value as PortalSettings['hoursFormat'] })}>
            <option value="hours">Hours</option>
            <option value="percent">Percent</option>
            <option value="both">Both</option>
          </select>
        </Field>
        {toggle('weekBreakdown', 'Hours per week', 'Week by week inside the period')}
        {toggle('nextShift', 'Next shift', 'Their next shift at the top')}
        {toggle('calendar', 'Add to calendar', 'Add shifts to Google or Apple Calendar, or sync them with a private link')}
        <Field label="Past periods shown" hint="Sent with their roster">
          <select value={p.pastPeriods} onChange={(e) => set({ pastPeriods: Number(e.target.value) })}>
            {[0, 1, 2, 3, 4].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </Field>
        {toggle('allowOlder', 'Let them load older periods', 'Fetched from the server when they ask')}
        {toggle('showDrafts', 'Show periods not published yet', 'They may still change')}
        {toggle('shiftReminder', 'Shift reminder the evening before', 'A push notification with tomorrow\'s shifts (published rosters only)')}
        <div className="grid grid-cols-2 gap-2">
          <Field label="Reminder time">
            <LazyInput type="time" value={p.reminderTime} onCommit={(v) => /^\d{2}:\d{2}$/.test(v) && set({ reminderTime: v })} />
          </Field>
          <Field label="Time zone">
            <select value={businessTimeZone(settings)} onChange={(e) => void useStore.getState().setSettings({ timeZone: e.target.value })}>
              {[...new Set([...AU_TIME_ZONES, businessTimeZone(settings)])].map((z) => (
                <option key={z} value={z}>
                  {z.replace('_', ' ')}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </div>
    </section>
  );
}

/** Which kinds of roster alerts show up; anyone who handles the roster can still mark single alerts as fine. */
function AlertsSection() {
  const settings = useData().settings;
  const off = new Set(settings.disabledAlerts ?? []);
  const kinds = Object.keys(ISSUE_LABEL) as IssueKind[];
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="mb-1 text-sm font-semibold text-slate-900">Roster alerts</h2>
      <p className="mb-4 text-xs text-slate-500">Turn off the kinds of alert you don&apos;t need. Single alerts can also be marked as fine from the roster.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {kinds.map((k) => (
          <label key={k} className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={!off.has(k)}
              onChange={(e) => {
                const next = new Set(off);
                if (e.target.checked) next.delete(k);
                else next.add(k);
                void useStore.getState().setSettings({ disabledAlerts: [...next] });
              }}
            />
            {ISSUE_LABEL[k]}
          </label>
        ))}
      </div>
    </section>
  );
}

/** Who hears about sick reports and no-shows, and when: the supervisor on duty, or after hours the next one. */
function SupervisionSection() {
  const settings = useData().settings;
  const cfg = supervisionSettings(settings);
  const set = (patch: Partial<SupervisionSettings>) => void useStore.getState().setSettings({ supervision: { ...cfg, ...patch } });
  const hasSupervisingPosition = useData().positions.some((p) => p.supervises);
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="mb-1 text-sm font-semibold text-slate-900">Supervisor notifications</h2>
      <p className="mb-4 text-xs text-slate-500">
        Admins and managers hear about every sick report, no-show and offer taken. Supervisors only hear about the shifts they supervise: during
        supervision hours, the one working at that time; outside them, the next supervisor to start, a while before their shift. If no supervisor fits,
        all of them are told.
      </p>
      {!hasSupervisingPosition && (
        <p className="mb-3 rounded bg-amber-50 px-2 py-1 text-xs text-amber-800">
          No position is marked as supervising yet: mark it in Positions (&quot;This position supervises the shift&quot;). Until then all supervisors are told.
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Supervision starts" hint="Business time">
          <LazyInput type="time" value={cfg.start} onCommit={(v) => /^\d{2}:\d{2}$/.test(v) && set({ start: v })} />
        </Field>
        <Field label="Supervision ends">
          <LazyInput type="time" value={cfg.end} onCommit={(v) => /^\d{2}:\d{2}$/.test(v) && set({ end: v })} />
        </Field>
        <Field label="After hours, tell the next supervisor" hint="Minutes before their shift starts">
          <LazyInput type="number" min={0} step={5} value={cfg.leadMinutes} onCommit={(v) => set({ leadMinutes: Math.max(0, Number(v) || 0) })} />
        </Field>
      </div>
    </section>
  );
}
