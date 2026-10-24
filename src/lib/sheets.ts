import { parseCsv, type Sheet } from '../domain/imports';

export interface Workbook {
  fileName: string;
  sheets: { name: string; data: Sheet }[];
}

/** Reads .xlsx or .csv into rows of cells. The Excel libraries load only when needed. */
export async function readSpreadsheet(file: File): Promise<Workbook> {
  const ext = file.name.toLowerCase().split('.').pop();
  if (ext === 'csv' || ext === 'txt' || file.type === 'text/csv') return { fileName: file.name, sheets: [{ name: 'CSV', data: parseCsv(await file.text()) }] };
  if (ext === 'xls') throw new Error('Old .xls files are not supported. In Excel use File → Save As → Excel Workbook (.xlsx) or CSV.');
  if (ext !== 'xlsx') throw new Error('Please choose an Excel (.xlsx) or CSV file.');
  const { default: readXlsxFile } = await import('read-excel-file/browser');
  const sheets = await readXlsxFile(file);
  return { fileName: file.name, sheets: sheets.map((s) => ({ name: s.sheet, data: s.data as unknown as Sheet })) };
}

/** Downloads an .xlsx with one or more sheets; the first row of each sheet is bold. */
export async function downloadXlsx(fileName: string, sheets: { name: string; data: Sheet }[]) {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  await writeXlsxFile(
    sheets.map((s) => ({
      sheet: s.name,
      data: s.data.map((row, i) => row.map((v) => (v == null || v === '' ? null : i === 0 ? { value: v, fontWeight: 'bold' as const } : v))),
      columns: (s.data[0] ?? []).map((h) => ({ width: Math.min(40, Math.max(12, String(h ?? '').length + 4)) })),
      stickyRowsCount: 1,
    })),
  ).toFile(fileName);
}
