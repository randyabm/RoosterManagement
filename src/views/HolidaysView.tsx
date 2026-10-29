import { ChevronLeft, ChevronRight, Download, MapPin, Plus, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { fmtDay, todayISO } from '../domain/dates';
import { holidaySheet, holidaysFromSheet, mergeHolidays, parseIcs, victoriaHolidays, type HolidayFileResult } from '../domain/holidays';
import type { Holiday } from '../domain/types';
import { Badge, Button, Empty, LazyInput, Modal, PageHeader } from '../components/ui';
import { downloadXlsx, readSpreadsheet } from '../lib/sheets';
import { can, useAuth } from '../store/auth';
import { useData } from '../store/hooks';
import { useStore } from '../store/useStore';

interface Pending extends HolidayFileResult {
  title: string;
}

export function HolidaysView() {
  const data = useData();
  const holidays = data.holidays;
  const canEdit = can.edit(useAuth((a) => a.user));
  const today = todayISO();
  const [year, setYear] = useState(() => Number(today.slice(0, 4)));
  const [draft, setDraft] = useState<Holiday>({ date: today, name: '', closed: false });
  const [pending, setPending] = useState<Pending | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const save = (list: Holiday[]) => useStore.getState().setHolidays([...list].sort((a, b) => a.date.localeCompare(b.date)));

  const list = holidays.filter((h) => h.date.startsWith(String(year)));
  const next = holidays.find((h) => h.date >= today);

  const readFile = async (file: File) => {
    try {
      const ext = file.name.toLowerCase().split('.').pop();
      const result = ext === 'ics' ? parseIcs(await file.text()) : holidaysFromSheet((await readSpreadsheet(file)).sheets[0]?.data ?? []);
      setPending({ ...result, title: `Import ${file.name}` });
    } catch (e) {
      alert(`Could not read the file: ${(e as Error).message}`);
    }
  };

  return (
    <div className="max-w-4xl">
      <PageHeader
        title="Public holidays"
        subtitle="Holidays are highlighted on the roster. Days marked as closed generate no shifts."
        actions={
          <>
            <Button disabled={!canEdit} onClick={() => setPending({ holidays: victoriaHolidays(year), errors: [], title: `Victoria public holidays ${year}` })}>
              <MapPin size={14} /> Add Victoria {year}
            </Button>
            <Button disabled={!canEdit} onClick={() => fileRef.current?.click()}>
              <Upload size={14} /> Import
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept=".ics,.csv,.xlsx,text/calendar,text/csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void readFile(f);
              }}
            />
            <Button onClick={() => downloadXlsx(`public-holidays-${year}.xlsx`, [{ name: 'Holidays', data: holidaySheet(list) }])}>
              <Download size={14} /> Export {year}
            </Button>
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="flex items-center rounded-lg border border-slate-200 bg-white shadow-sm">
          <button className="p-2 text-slate-500 hover:text-slate-900" onClick={() => setYear(year - 1)} aria-label="Previous year">
            <ChevronLeft size={18} />
          </button>
          <div className="px-2 text-sm font-semibold text-slate-900">{year}</div>
          <button className="p-2 text-slate-500 hover:text-slate-900" onClick={() => setYear(year + 1)} aria-label="Next year">
            <ChevronRight size={18} />
          </button>
        </div>
        <span className="text-sm text-slate-500">{list.length} holidays</span>
        {next && (
          <span className="text-sm text-slate-500">
            · Next: <b className="text-slate-700">{next.name}</b> ({fmtDay(next.date)})
          </span>
        )}
      </div>

      <fieldset disabled={!canEdit} className="space-y-4">
        <form
          className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-white p-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!draft.date) return;
            save(mergeHolidays(holidays, [{ ...draft, name: draft.name.trim() || 'Public holiday', closedSet: true }]).holidays);
            setDraft({ ...draft, name: '' });
            setYear(Number(draft.date.slice(0, 4)));
          }}
        >
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-600">Date</span>
            <input type="date" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} required />
          </label>
          <label className="flex min-w-56 flex-1 flex-col gap-1">
            <span className="text-xs font-medium text-slate-600">Name</span>
            <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. Melbourne Cup" />
          </label>
          <label className="flex items-center gap-1.5 pb-2 text-xs text-slate-600">
            <input type="checkbox" checked={draft.closed} onChange={(e) => setDraft({ ...draft, closed: e.target.checked })} /> Closed
          </label>
          <Button type="submit" variant="primary">
            <Plus size={14} /> Add holiday
          </Button>
        </form>

        {list.length === 0 ? (
          <Empty>
            No public holidays in {year}. Use <b>Add Victoria {year}</b>, import a file (.ics calendar, Excel or CSV with Date and Name columns) or add them one by one.
          </Empty>
        ) : (
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs text-slate-500">
                <tr>
                  <th className="px-4 py-2 font-semibold">Date</th>
                  <th className="px-4 py-2 font-semibold">Name</th>
                  <th className="px-4 py-2 font-semibold">Business</th>
                  <th className="w-12" />
                </tr>
              </thead>
              <tbody>
                {list.map((h) => {
                  const upd = (patch: Partial<Holiday>) => save(holidays.map((x) => (x.date === h.date ? { ...x, ...patch } : x)));
                  return (
                    <tr key={h.date} className={`border-t border-slate-100 ${h.date < today ? 'text-slate-400' : ''}`}>
                      <td className="px-4 py-2 whitespace-nowrap">{fmtDay(h.date)} {h.date.slice(0, 4)}</td>
                      <td className="px-4 py-1.5">
                        <LazyInput className="w-full" value={h.name} onCommit={(v) => upd({ name: v.trim() || 'Public holiday' })} />
                      </td>
                      <td className="px-4 py-2">
                        <label className="flex items-center gap-1.5 text-xs text-slate-600">
                          <input type="checkbox" checked={h.closed} onChange={(e) => upd({ closed: e.target.checked })} /> Closed
                        </label>
                      </td>
                      <td className="px-2">
                        <Button size="sm" variant="ghost" onClick={() => save(holidays.filter((x) => x.date !== h.date))} aria-label={`Remove ${h.name}`}>
                          <Trash2 size={14} />
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </fieldset>

      <p className="mt-3 text-xs text-slate-500">
        Import accepts .ics calendars (e.g. the Victorian Government's public holiday calendar), or Excel/CSV files with a <b>Date</b> column (DD/MM/YYYY) and a <b>Name</b> column, plus an optional <b>Closed</b> column (Yes/No). Use Export to get a file in that format.
      </p>

      {pending && (
        <HolidayPreview
          pending={pending}
          existing={holidays}
          onClose={() => setPending(null)}
          onConfirm={(incoming) => {
            save(mergeHolidays(holidays, incoming).holidays);
            if (incoming[0]) setYear(Number(incoming[0].date.slice(0, 4)));
            setPending(null);
          }}
        />
      )}
    </div>
  );
}

/** Shows what an import or the Victorian calendar would add or change before saving it. */
function HolidayPreview({ pending, existing, onClose, onConfirm }: { pending: Pending; existing: Holiday[]; onClose: () => void; onConfirm: (h: Pending['holidays']) => void }) {
  const byDate = new Map(existing.map((h) => [h.date, h]));
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const rows = [...new Map(pending.holidays.map((h) => [h.date, h])).values()].sort((a, b) => a.date.localeCompare(b.date));
  const chosen = rows.filter((h) => !skip.has(h.date));
  const { added, updated } = mergeHolidays(existing, chosen);
  return (
    <Modal
      wide
      title={pending.title}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!added && !updated} onClick={() => onConfirm(chosen)}>
            Save {added} new{updated ? `, ${updated} updated` : ''}
          </Button>
        </>
      }
    >
      {pending.errors.length > 0 && (
        <div className="mb-3 rounded-md bg-red-50 p-2 text-xs text-red-700">
          {pending.errors.slice(0, 8).map((e) => (
            <div key={e}>{e}</div>
          ))}
          {pending.errors.length > 8 && <div>…and {pending.errors.length - 8} more</div>}
        </div>
      )}
      {!rows.length ? (
        <p className="text-sm text-slate-500">No holidays found in the file.</p>
      ) : (
        <table className="w-full text-sm">
          <tbody>
            {rows.map((h) => {
              const old = byDate.get(h.date);
              const status = !old ? 'new' : old.name === h.name ? 'same' : 'update';
              return (
                <tr key={h.date} className="border-t border-slate-100">
                  <td className="py-1.5 pr-2">
                    <input
                      type="checkbox"
                      checked={!skip.has(h.date)}
                      onChange={(e) => {
                        const next = new Set(skip);
                        if (e.target.checked) next.delete(h.date);
                        else next.add(h.date);
                        setSkip(next);
                      }}
                    />
                  </td>
                  <td className="py-1.5 pr-3 whitespace-nowrap">{fmtDay(h.date)} {h.date.slice(0, 4)}</td>
                  <td className="py-1.5 pr-3">
                    {h.name}
                    {status === 'update' && <div className="text-xs text-slate-400">was “{old!.name}”</div>}
                  </td>
                  <td className="py-1.5 text-right">
                    <Badge color={status === 'new' ? 'green' : status === 'update' ? 'blue' : 'slate'}>{status === 'new' ? 'New' : status === 'update' ? 'Update' : 'Already there'}</Badge>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Modal>
  );
}
