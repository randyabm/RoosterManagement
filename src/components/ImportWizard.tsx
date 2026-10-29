import { ArrowLeft, CheckCircle2, Download, FileSpreadsheet, Upload } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { FIELDS, autoMap, exportSheet, findHeaderRow, instructionsSheet, preview, templateSheet, text, type ImportKind, type Mapping, type RowStatus } from '../domain/imports';
import type { Employee, Leave, Position } from '../domain/types';
import { downloadXlsx, readSpreadsheet, type Workbook } from '../lib/sheets';
import { canRun } from '../domain/permissions';
import { useAuth } from '../store/auth';
import { useData } from '../store/hooks';
import { useStore } from '../store/useStore';
import { Badge, Button, Modal } from './ui';

const IMPORT_COMMAND = { employees: 'importEmployees', positions: 'importPositions', leave: 'importLeave' } as const;

const TITLE: Record<ImportKind, string> = { employees: 'Import employees', positions: 'Import positions & shifts', leave: 'Import leave' };
const NOUN: Record<ImportKind, string> = { employees: 'employees', positions: 'positions', leave: 'leave requests' };

const STATUS: Record<RowStatus, { label: string; color: string }> = {
  new: { label: 'New', color: 'green' },
  update: { label: 'Update', color: 'blue' },
  unchanged: { label: 'No changes', color: 'slate' },
  skip: { label: 'Skipped', color: 'amber' },
  error: { label: 'Error', color: 'red' },
};

export function downloadTemplate(kind: ImportKind) {
  return downloadXlsx(`${kind}-import-template.xlsx`, [
    { name: 'Data', data: templateSheet(kind) },
    { name: 'Instructions', data: instructionsSheet(kind) },
  ]);
}

/** Upload → match columns → preview → import. One command applies everything at once. */
export function ImportWizard({ kind, onClose }: { kind: ImportKind; onClose: () => void }) {
  const data = useData();
  const [step, setStep] = useState<'upload' | 'map' | 'preview' | 'done'>('upload');
  const [book, setBook] = useState<Workbook | null>(null);
  const [sheetIdx, setSheetIdx] = useState(0);
  const [headerRow, setHeaderRow] = useState(0);
  const [mapping, setMapping] = useState<Mapping>({});
  const [error, setError] = useState<string | null>(null);
  const [updateExisting, setUpdateExisting] = useState(true);
  const [release, setRelease] = useState(true);
  const [filter, setFilter] = useState<RowStatus | 'all'>('all');
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const sheet = book?.sheets[sheetIdx]?.data ?? [];
  const headers = sheet[headerRow] ?? [];
  const sample = sheet.slice(headerRow + 1).find((r) => r.some((c) => text(c)));

  const result = useMemo(() => (step === 'preview' && book ? preview(kind, data, { sheet, headerRow, mapping }) : null), [step, book, kind, data, sheet, headerRow, mapping]);
  const counts = useMemo(() => {
    const c: Record<RowStatus, number> = { new: 0, update: 0, unchanged: 0, skip: 0, error: 0 };
    for (const e of result?.entries ?? []) c[e.status]++;
    return c;
  }, [result]);
  const toImport = (result?.entries ?? []).filter((e) => e.status === 'new' || (updateExisting && e.status === 'update'));

  const missing = FIELDS[kind].filter((f) => f.required && mapping[f.key] == null).map((f) => f.label);
  if (kind === 'employees' && mapping.name == null && mapping.firstName == null) missing.push('Name (or First name)');
  if (kind === 'leave' && mapping.employeeExternalId == null && mapping.employeeEmail == null && mapping.employeeName == null) missing.push('an employee column (ID, email or name)');

  const load = async (file: File) => {
    setError(null);
    try {
      const wb = await readSpreadsheet(file);
      // Prefer the first sheet that has data (templates also contain an Instructions sheet).
      const idx = Math.max(0, wb.sheets.findIndex((s) => s.data.length > 1));
      const hr = findHeaderRow(wb.sheets[idx].data);
      setBook(wb);
      setSheetIdx(idx);
      setHeaderRow(hr);
      setMapping(autoMap(kind, wb.sheets[idx].data[hr] ?? []));
      setStep('map');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const pickSheet = (i: number) => {
    const hr = findHeaderRow(book!.sheets[i].data);
    setSheetIdx(i);
    setHeaderRow(hr);
    setMapping(autoMap(kind, book!.sheets[i].data[hr] ?? []));
  };

  const apply = async () => {
    if (!result) return;
    setBusy(true);
    setError(null);
    try {
      const fileName = book?.fileName;
      const items = toImport.map((e) => e.item!);
      const s = useStore.getState();
      let out: { added: number; updated: number; released?: number };
      if (kind === 'employees') {
        const used = new Set((items as Employee[]).flatMap((e) => [...e.skills, ...(e.trainingFor ?? [])]));
        out = (await s.run({ type: 'importEmployees', employees: items as Employee[], newPositions: result.newPositions.filter((p) => used.has(p.id)), fileName })) as typeof out;
      } else if (kind === 'positions') out = (await s.run({ type: 'importPositions', positions: items as Position[], fileName })) as typeof out;
      else out = (await s.run({ type: 'importLeave', leaves: items as Leave[], release, fileName })) as typeof out;
      setSummary(
        `${out.added} new and ${out.updated} updated ${NOUN[kind]}${out.released ? `; ${out.released} rostered shifts released for cover` : ''}.` +
          (counts.error ? ` ${counts.error} row${counts.error === 1 ? '' : 's'} with errors skipped.` : ''),
      );
      setStep('done');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const footer =
    step === 'map' ? (
      <>
        <Button variant="ghost" className="mr-auto" onClick={() => setStep('upload')}>
          <ArrowLeft size={14} /> Other file
        </Button>
        <Button variant="primary" disabled={missing.length > 0} onClick={() => setStep('preview')}>
          Preview
        </Button>
      </>
    ) : step === 'preview' ? (
      <>
        <Button variant="ghost" className="mr-auto" onClick={() => setStep('map')}>
          <ArrowLeft size={14} /> Columns
        </Button>
        <Button variant="primary" disabled={!toImport.length || busy} onClick={apply}>
          {busy ? 'Importing…' : `Import ${toImport.length} ${NOUN[kind]}`}
        </Button>
      </>
    ) : step === 'done' ? (
      <Button variant="primary" onClick={onClose}>
        Done
      </Button>
    ) : undefined;

  return (
    <Modal title={TITLE[kind]} onClose={onClose} wide footer={footer}>
      {step === 'upload' && (
        <div className="space-y-4">
          <button
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer.files[0];
              if (f) void load(f);
            }}
            className="flex w-full flex-col items-center gap-2 rounded-xl border-2 border-dashed border-slate-300 px-6 py-10 text-slate-500 hover:border-blue-400 hover:bg-blue-50/40"
          >
            <Upload size={28} className="text-blue-500" />
            <span className="text-sm font-medium text-slate-700">Choose or drop an Excel (.xlsx) or CSV file</span>
            <span className="text-xs">Exports from Deputy, Employment Hero, Xero, KeyPay, MYOB… work too — you'll match the columns next.</span>
          </button>
          <input ref={fileRef} type="file" accept=".xlsx,.csv,text/csv" className="hidden" onChange={(e) => e.target.files?.[0] && load(e.target.files[0])} />
          <div className="flex items-center gap-2 rounded-lg bg-slate-50 p-3 text-sm text-slate-600">
            <FileSpreadsheet size={18} className="shrink-0 text-emerald-600" />
            <span className="flex-1">Starting from scratch? Use the template: it has the expected columns, examples and instructions.</span>
            <Button size="sm" onClick={() => void downloadTemplate(kind)}>
              <Download size={13} /> Template
            </Button>
          </div>
        </div>
      )}

      {step === 'map' && book && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3 text-sm text-slate-600">
            <b className="text-slate-900">{book.fileName}</b>
            {book.sheets.length > 1 && (
              <label className="flex items-center gap-1.5">
                Sheet
                <select value={sheetIdx} onChange={(e) => pickSheet(Number(e.target.value))}>
                  {book.sheets.map((s, i) => (
                    <option key={s.name} value={i}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="flex items-center gap-1.5">
              Header row
              <select
                value={headerRow}
                onChange={(e) => {
                  const hr = Number(e.target.value);
                  setHeaderRow(hr);
                  setMapping(autoMap(kind, sheet[hr] ?? []));
                }}
              >
                {sheet.slice(0, 10).map((_, i) => (
                  <option key={i} value={i}>
                    {i + 1}
                  </option>
                ))}
              </select>
            </label>
            <span className="text-xs text-slate-400">{Math.max(0, sheet.length - headerRow - 1)} data rows</span>
          </div>
          <p className="text-xs text-slate-500">Columns were matched automatically by name. Check them and pick the right column where needed.</p>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-slate-500">
              <tr>
                <th className="py-1 font-semibold">Field</th>
                <th className="py-1 font-semibold">Column in your file</th>
                <th className="py-1 font-semibold">First value</th>
              </tr>
            </thead>
            <tbody>
              {FIELDS[kind].map((f) => {
                const col = mapping[f.key];
                return (
                  <tr key={f.key} className="border-t border-slate-100">
                    <td className="py-1.5 pr-3">
                      <div className="font-medium text-slate-800">
                        {f.label}
                        {f.required && <span className="text-red-500"> *</span>}
                      </div>
                      {f.hint && <div className="text-[11px] text-slate-400">{f.hint}</div>}
                    </td>
                    <td className="py-1.5 pr-3">
                      <select
                        className={`w-full ${col == null ? 'text-slate-400' : ''}`}
                        value={col ?? ''}
                        onChange={(e) => setMapping({ ...mapping, [f.key]: e.target.value === '' ? null : Number(e.target.value) })}
                      >
                        <option value="">— not in file —</option>
                        {headers.map((h, i) => (
                          <option key={i} value={i}>
                            {text(h) || `Column ${i + 1}`}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="max-w-[180px] truncate py-1.5 text-xs text-slate-500">{col != null && sample ? text(sample[col]) : ''}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {missing.length > 0 && <p className="text-xs text-red-600">Choose a column for: {missing.join(', ')}.</p>}
        </div>
      )}

      {step === 'preview' && result && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1">
            {(['all', 'new', 'update', 'unchanged', 'skip', 'error'] as const).map((f) => {
              const n = f === 'all' ? result.entries.length : counts[f];
              if (f !== 'all' && !n) return null;
              return (
                <button
                  key={f}
                  onClick={() => setFilter(f)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium ${filter === f ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
                >
                  {f === 'all' ? 'All' : STATUS[f].label} · {n}
                </button>
              );
            })}
          </div>
          {kind !== 'leave' && counts.update > 0 && (
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={updateExisting} onChange={(e) => setUpdateExisting(e.target.checked)} />
              Update the {counts.update} existing {NOUN[kind]} found in the file (empty cells keep current values)
            </label>
          )}
          {kind === 'leave' && (
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={release} onChange={(e) => setRelease(e.target.checked)} />
              Release rostered shifts that clash with this leave (they become vacancies to cover)
            </label>
          )}
          {kind === 'employees' && result.newPositions.length > 0 && (
            <p className="rounded-md bg-blue-50 px-3 py-2 text-xs text-blue-800">
              New positions will be created: <b>{result.newPositions.map((p) => p.name).join(', ')}</b>. Add their shifts later in Positions (or import them).
            </p>
          )}
          <div className="max-h-[50vh] overflow-y-auto rounded-lg border border-slate-200">
            <table className="w-full text-sm">
              <tbody>
                {result.entries
                  .filter((e) => filter === 'all' || e.status === filter)
                  .map((e) => (
                    <tr key={e.rows.join(',')} className="border-t border-slate-100 align-top first:border-t-0">
                      <td className="w-14 px-3 py-2 text-xs text-slate-400">#{e.rows.length > 2 ? `${e.rows[0]}…` : e.rows.join(', ')}</td>
                      <td className="w-24 py-2">
                        <Badge color={STATUS[e.status].color}>{STATUS[e.status].label}</Badge>
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-medium text-slate-800">{e.label}</div>
                        {e.status === 'update' && <div className="text-xs text-blue-700">Changes: {e.changes.join(', ')}</div>}
                        {e.errors.map((m) => (
                          <div key={m} className="text-xs text-red-600">
                            ✕ {m}
                          </div>
                        ))}
                        {e.warnings.map((m) => (
                          <div key={m} className="text-xs text-amber-700">
                            ⚠ {m}
                          </div>
                        ))}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          {counts.error > 0 && <p className="text-xs text-slate-500">Rows with errors are skipped — fix them in the file and import again any time.</p>}
        </div>
      )}

      {step === 'done' && (
        <div className="flex flex-col items-center gap-2 py-6 text-center">
          <CheckCircle2 size={36} className="text-emerald-500" />
          <p className="text-sm text-slate-700">{summary}</p>
          <p className="text-xs text-slate-400">Recorded in the incident log.</p>
        </div>
      )}

      {error && <p className="mt-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
    </Modal>
  );
}

/** "Import" (opens the wizard) and "Export" (same columns as the template) for a page header. */
export function ImportExportButtons({ kind }: { kind: ImportKind }) {
  const data = useData();
  const user = useAuth((a) => a.user);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => void downloadXlsx(`${kind}-${new Date().toISOString().slice(0, 10)}.xlsx`, [{ name: NOUN[kind], data: exportSheet(kind, data) }])}>
        <Download size={14} /> Export
      </Button>
      {canRun(user?.role, IMPORT_COMMAND[kind]) && (
        <Button onClick={() => setOpen(true)}>
          <Upload size={14} /> Import
        </Button>
      )}
      {open && <ImportWizard kind={kind} onClose={() => setOpen(false)} />}
    </>
  );
}
