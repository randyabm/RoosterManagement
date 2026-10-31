import { leaveBlocksShift, CONTRACT_LABEL, LEAVE_INFO } from './rules';
import { normalizePhone } from './phone';
import { PALETTE } from './seed';
import { skillLabel } from './skills';
import type { AppData, ContractType, DayAvailability, Employee, ISODate, Leave, LeaveType, Position, PositionPriority, ShiftTemplate, Weekday } from './types';
import { uid } from './uid';

/**
 * Importing employees, positions and leave from spreadsheets exported by other systems.
 * Everything here is pure: the UI reads the file, these functions map columns, parse values,
 * match existing records and build a preview; the result is applied with one command.
 */

export type ImportKind = 'employees' | 'positions' | 'leave';
export type Cell = string | number | boolean | Date | null | undefined;
export type Sheet = Cell[][];

export interface FieldDef {
  key: string;
  label: string;
  aliases: string[];
  required?: boolean;
  hint?: string;
  example?: Cell;
}

export const FIELDS: Record<ImportKind, FieldDef[]> = {
  employees: [
    { key: 'externalId', label: 'External ID', hint: 'ID in your payroll/HR system', example: 'E1001', aliases: ['employee id', 'emp id', 'staff id', 'payroll id', 'employee number', 'employee no', 'employee code', 'id', 'id empleado', 'codigo', 'codigo empleado'] },
    { key: 'name', label: 'Name', hint: 'Full name — or use First name + Last name', example: 'Sophie Nguyen', aliases: ['full name', 'employee', 'employee name', 'display name', 'nombre completo', 'nombre y apellido'] },
    { key: 'firstName', label: 'First name', aliases: ['first', 'given name', 'given names', 'preferred name', 'nombre', 'nombres'] },
    { key: 'lastName', label: 'Last name', aliases: ['last', 'surname', 'family name', 'apellido', 'apellidos'] },
    { key: 'email', label: 'Email', example: 'sophie@example.com', aliases: ['e mail', 'email address', 'work email', 'correo', 'correo electronico'] },
    { key: 'phone', label: 'Phone', example: '0412 345 678', aliases: ['mobile', 'mobile phone', 'mobile number', 'phone number', 'cell', 'telefono', 'celular', 'movil'] },
    { key: 'contractType', label: 'Employment type', hint: 'Full time / Part time / Casual', example: 'Full time', aliases: ['contract type', 'employment', 'employment status', 'employee type', 'contract', 'type', 'tipo de contrato', 'tipo contrato', 'contrato'] },
    { key: 'contractedHours', label: 'Contracted hours / week', hint: 'Full time defaults to 38', example: 38, aliases: ['contracted hours', 'hours per week', 'weekly hours', 'ordinary hours', 'hours', 'agreed hours', 'horas', 'horas semanales'] },
    { key: 'maxHoursWeek', label: 'Max hours / week', example: '', aliases: ['max hours', 'maximum hours', 'max weekly hours', 'horas maximas'] },
    { key: 'maxHoursFortnight', label: 'Max hours / fortnight', hint: 'e.g. 48 for student visas', example: '', aliases: ['max hours fortnight', 'fortnightly max', 'max per fortnight', 'max fortnight hours'] },
    { key: 'maxDaysWeek', label: 'Max days / week', example: 5, aliases: ['max days', 'days per week', 'max days per week', 'dias maximos'] },
    { key: 'positions', label: 'Positions', hint: 'Comma separated; the first one is the main position. Only some slots: Early (E1, E3)', example: 'Supervisor, Barista', aliases: ['skills', 'roles', 'role', 'areas', 'area', 'trained positions', 'position', 'job title', 'posiciones', 'posicion', 'cargo'] },
    { key: 'trainingFor', label: 'In training for', hint: 'Positions being learned, comma separated', example: '', aliases: ['in training', 'training for', 'learning', 'en entrenamiento', 'aprendiendo'] },
    { key: 'availableDays', label: 'Available days', hint: 'e.g. Mon-Fri, or Mon, Wed, Sat', example: 'Mon-Sun', aliases: ['availability', 'days available', 'available', 'disponibilidad', 'dias disponibles'] },
    { key: 'active', label: 'Active', hint: 'Yes / No (also Active / Terminated)', example: 'Yes', aliases: ['status', 'employment status active', 'estado', 'activo'] },
    { key: 'notes', label: 'Notes', example: '', aliases: ['note', 'comments', 'comment', 'notas', 'observaciones'] },
  ],
  positions: [
    { key: 'externalId', label: 'External ID', hint: 'ID of the position/area in your other system', example: 'AREA-BAR', aliases: ['position id', 'area id', 'role id', 'id'] },
    { key: 'position', label: 'Position', required: true, example: 'Barista', aliases: ['position name', 'area', 'area name', 'role', 'department', 'name', 'posicion', 'cargo', 'puesto'] },
    { key: 'priority', label: 'Priority', hint: 'Critical / Normal / Low', example: 'Critical', aliases: ['importance', 'prioridad'] },
    { key: 'color', label: 'Colour', hint: 'Hex, e.g. #2563eb', example: '#b45309', aliases: ['color'] },
    { key: 'shiftName', label: 'Shift name', example: 'Morning', aliases: ['shift', 'shift type', 'turno', 'nombre turno'] },
    { key: 'start', label: 'Start', example: '06:00', aliases: ['start time', 'from', 'begins', 'inicio', 'hora inicio', 'desde'] },
    { key: 'end', label: 'End', example: '14:00', aliases: ['end time', 'finish', 'finish time', 'to', 'ends', 'fin', 'hora fin', 'hasta'] },
    { key: 'breakMinutes', label: 'Unpaid break (min)', example: 30, aliases: ['break', 'break minutes', 'unpaid break', 'meal break', 'descanso'] },
    { key: 'days', label: 'Days', hint: 'e.g. Mon-Fri, Sat, Sun or Every day', example: 'Mon-Sun', aliases: ['weekdays', 'days of week', 'dias'] },
    { key: 'headcount', label: 'People needed', example: 1, aliases: ['headcount', 'people', 'staff needed', 'staff', 'count', 'qty', 'quantity', 'personas', 'cantidad'] },
  ],
  leave: [
    { key: 'externalId', label: 'Leave ID', hint: 'ID of the request in the other system (avoids duplicates on re-import)', example: 'LR-5521', aliases: ['leave request id', 'request id', 'leave id', 'id'] },
    { key: 'employeeExternalId', label: 'Employee External ID', example: 'E1001', aliases: ['employee id', 'emp id', 'staff id', 'payroll id', 'employee number', 'employee code', 'id empleado'] },
    { key: 'employeeEmail', label: 'Employee email', aliases: ['email', 'e mail', 'work email', 'correo'] },
    { key: 'employeeName', label: 'Employee name', example: 'Sophie Nguyen', aliases: ['employee', 'name', 'full name', 'staff member', 'empleado', 'nombre'] },
    { key: 'type', label: 'Leave type', required: true, hint: 'Annual, Personal/Sick, Carer’s, Compassionate, Long service, Unpaid…', example: 'Annual leave', aliases: ['type', 'leave category', 'category', 'reason type', 'tipo', 'tipo de ausencia'] },
    { key: 'start', label: 'Start date', required: true, example: '03/11/2026', aliases: ['start', 'from', 'date from', 'first day', 'leave start', 'desde', 'fecha inicio'] },
    { key: 'end', label: 'End date', hint: 'Empty = same as start', example: '05/11/2026', aliases: ['end', 'to', 'date to', 'last day', 'leave end', 'until', 'hasta', 'fecha fin'] },
    { key: 'status', label: 'Status', hint: 'Only approved leave is imported', example: 'Approved', aliases: ['approval status', 'state', 'estado'] },
    { key: 'note', label: 'Note', example: '', aliases: ['notes', 'comment', 'comments', 'reason', 'nota', 'motivo'] },
  ],
};

// ---------- Reading ----------

export function normalize(s: unknown): string {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9#]+/g, ' ')
    .trim();
}

const isEmpty = (c: Cell) => c == null || (typeof c === 'string' && c.trim() === '');

/** First row that looks like a header (two or more text cells). */
export function findHeaderRow(sheet: Sheet): number {
  const i = sheet.findIndex((r) => r.filter((c) => typeof c === 'string' && c.trim()).length >= 2);
  return Math.max(0, i);
}

/** Field key → column index. Matches by label, then aliases; each column is used once. */
export type Mapping = Record<string, number | null>;

export function autoMap(kind: ImportKind, headers: Cell[]): Mapping {
  const cols = headers.map(normalize);
  const used = new Set<number>();
  const mapping: Mapping = {};
  const fields = FIELDS[kind];
  for (const pass of ['exact', 'contains'] as const) {
    for (const f of fields) {
      if (mapping[f.key] != null) continue;
      const names = [normalize(f.label), ...f.aliases.map(normalize)];
      const idx = cols.findIndex((c, i) => !used.has(i) && c !== '' && (pass === 'exact' ? names.includes(c) : names.some((n) => n.length > 3 && c.includes(n))));
      if (idx >= 0) {
        mapping[f.key] = idx;
        used.add(idx);
      }
    }
  }
  for (const f of fields) mapping[f.key] ??= null;
  // A "Name" column only makes sense if there's no first/last pair (and vice versa).
  if (kind === 'employees' && mapping.name != null && mapping.firstName != null && mapping.lastName == null) mapping.firstName = null;
  return mapping;
}

/** Minimal CSV reader: quotes, escaped quotes, CRLF, BOM; comma, semicolon or tab separated. */
export function parseCsv(text: string): Sheet {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const delim = [',', ';', '\t'].map((d) => [d, firstLine.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: Sheet = [];
  let row: Cell[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === delim) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

// ---------- Value parsers ----------

class ValueError extends Error {}

export function text(c: Cell): string {
  if (c == null) return '';
  // Excel stores a time of day as a date on its base day (30 Dec 1899).
  if (c instanceof Date) return c.getUTCFullYear() <= 1900 ? `${pad(c.getUTCHours())}:${pad(c.getUTCMinutes())}` : isoFromDate(c);
  return String(c).trim();
}

export function parseNumber(c: Cell, what: string): number | undefined {
  if (isEmpty(c)) return undefined;
  const n = typeof c === 'number' ? c : Number(String(c).replace(/[^0-9.,-]/g, '').replace(',', '.'));
  if (!Number.isFinite(n) || n < 0) throw new ValueError(`${what}: "${text(c)}" is not a number`);
  return n;
}

export function parseContract(c: Cell): ContractType | undefined {
  if (isEmpty(c)) return undefined;
  const v = normalize(c);
  if (/casual|ocasional|eventual/.test(v) || v === 'cas' || v === 'c') return 'casual';
  if (/part|parcial|medio|half/.test(v) || v === 'pt' || v === 'ppt') return 'part_time';
  if (/full|completo|permanent|fijo/.test(v) || v === 'ft' || v === 'pft') return 'full_time';
  throw new ValueError(`Employment type "${text(c)}" not recognised (use Full time, Part time or Casual)`);
}

export function parseBool(c: Cell): boolean | undefined {
  if (isEmpty(c)) return undefined;
  if (typeof c === 'boolean') return c;
  const v = normalize(c);
  if (['yes', 'y', 'true', '1', 'active', 'activo', 'activa', 'si', 'current', 'employed', 'enabled'].includes(v)) return true;
  if (['no', 'n', 'false', '0', 'inactive', 'inactivo', 'inactiva', 'terminated', 'archived', 'former', 'disabled', 'resigned'].includes(v)) return false;
  throw new ValueError(`"${text(c)}" is not Yes/No`);
}

const DAY_WORDS: [Weekday, string[]][] = [
  [0, ['mon', 'monday', 'mo', 'lun', 'lunes', 'lu']],
  [1, ['tue', 'tues', 'tuesday', 'tu', 'mar', 'martes', 'ma']],
  [2, ['wed', 'weds', 'wednesday', 'we', 'mie', 'miercoles', 'mi', 'x']],
  [3, ['thu', 'thur', 'thurs', 'thursday', 'th', 'jue', 'jueves', 'ju']],
  [4, ['fri', 'friday', 'fr', 'vie', 'viernes', 'vi']],
  [5, ['sat', 'saturday', 'sa', 'sab', 'sabado']],
  [6, ['sun', 'sunday', 'su', 'dom', 'domingo', 'do']],
];
const dayOf = (w: string): Weekday | undefined => DAY_WORDS.find(([, ws]) => ws.includes(w))?.[0];

/** "Mon-Fri", "Mon, Wed, Sat", "Weekdays", "Weekends", "Every day", "Lun a Vie"… */
export function parseDays(c: Cell): Weekday[] | undefined {
  if (isEmpty(c)) return undefined;
  const v = normalize(c);
  if (/^(all|daily|every ?day|all days|7 days|todos|todos los dias|diario|mon ?sun)$/.test(v)) return [0, 1, 2, 3, 4, 5, 6];
  if (/^(weekdays?|business days|entre semana|dias habiles)$/.test(v)) return [0, 1, 2, 3, 4];
  if (/^(weekends?|fin de semana|fines de semana)$/.test(v)) return [5, 6];
  const out = new Set<Weekday>();
  // Ranges: "mon to fri", "lun a vie", "mon fri" written as "mon-fri" (dash became a space).
  const raw = String(c).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  for (const part of raw.split(/[,;/&+]|\band\b|\by\b/)) {
    const words = part.replace(/\bto\b|\ba\b|–|—/g, '-').split(/[^a-z-]+/).join(' ').trim();
    if (!words) continue;
    const range = words.split('-').map((w) => w.trim()).filter(Boolean);
    if (range.length === 2 && dayOf(range[0]) != null && dayOf(range[1]) != null) {
      let d = dayOf(range[0])!;
      const end = dayOf(range[1])!;
      for (let i = 0; i < 7; i++) {
        out.add(d);
        if (d === end) break;
        d = ((d + 1) % 7) as Weekday;
      }
      continue;
    }
    for (const w of words.split(/[\s-]+/)) {
      if (!w) continue;
      const d = dayOf(w);
      if (d == null) throw new ValueError(`Day "${w}" not recognised in "${text(c)}"`);
      out.add(d);
    }
  }
  if (!out.size) throw new ValueError(`No days found in "${text(c)}"`);
  return [...out].sort() as Weekday[];
}

function pad(n: number) {
  return String(n).padStart(2, '0');
}

/** Spreadsheet dates come in as UTC midnight; use the UTC parts so the day doesn't shift. */
function isoFromDate(d: Date): ISODate {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
  ene: 1, abr: 4, ago: 8, dic: 12,
};

/** Dates as Excel dates, Excel serial numbers, ISO, or Australian day-first (3/11/2026, 3 Nov 2026). */
export function parseDate(c: Cell, what: string): ISODate | undefined {
  if (isEmpty(c)) return undefined;
  if (c instanceof Date) return isoFromDate(c);
  if (typeof c === 'number') {
    if (c > 20000 && c < 80000) return isoFromDate(new Date(Date.UTC(1899, 11, 30) + Math.floor(c) * 86_400_000));
    throw new ValueError(`${what}: "${c}" is not a date`);
  }
  const v = String(c).trim();
  let y: number | undefined, m: number | undefined, d: number | undefined;
  let r = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (r) [y, m, d] = [Number(r[1]), Number(r[2]), Number(r[3])];
  else if ((r = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/))) [d, m, y] = [Number(r[1]), Number(r[2]), Number(r[3])];
  else if ((r = normalize(v).match(/^(?:[a-z]+ )?(\d{1,2}) (?:de )?([a-z]+)\.? (?:de )?(\d{2,4})$/))) [d, m, y] = [Number(r[1]), MONTHS[r[2].slice(0, 4)] ?? MONTHS[r[2].slice(0, 3)], Number(r[3])];
  else if ((r = normalize(v).match(/^(?:[a-z]+ )?([a-z]+) (\d{1,2}) (\d{4})$/))) [m, d, y] = [MONTHS[r[1].slice(0, 4)] ?? MONTHS[r[1].slice(0, 3)], Number(r[2]), Number(r[3])];
  if (y != null && y < 100) y += 2000;
  if (!y || !m || !d || m > 12 || d > 31) throw new ValueError(`${what}: "${v}" is not a date (use DD/MM/YYYY)`);
  const iso = `${y}-${pad(m)}-${pad(d)}`;
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCMonth() !== m - 1) throw new ValueError(`${what}: "${v}" is not a valid date`);
  return iso;
}

/** Times as Excel times, day fractions, "7:30", "07:30", "7am", "7:30 pm", "0730", "19.30". */
export function parseTime(c: Cell, what: string): string | undefined {
  if (isEmpty(c)) return undefined;
  if (c instanceof Date) return `${pad(c.getUTCHours())}:${pad(c.getUTCMinutes())}`;
  if (typeof c === 'number') {
    if (c >= 0 && c < 1) {
      const mins = Math.round(c * 1440) % 1440;
      return `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`;
    }
    if (Number.isInteger(c) && c <= 24) return `${pad(c % 24)}:00`;
    if (Number.isInteger(c) && c >= 100 && c <= 2400 && c % 100 < 60) return `${pad(Math.floor(c / 100) % 24)}:${pad(c % 100)}`;
    throw new ValueError(`${what}: "${c}" is not a time`);
  }
  const v = String(c).trim().toLowerCase().replace(/\s+/g, '');
  const r = v.match(/^(\d{1,2})(?:[:.h]?(\d{2}))?(am|pm|a\.m\.|p\.m\.)?$/);
  if (!r) throw new ValueError(`${what}: "${text(c)}" is not a time (use HH:MM)`);
  let h = Number(r[1]);
  const m = Number(r[2] ?? 0);
  const ampm = r[3]?.[0];
  if (ampm === 'p' && h < 12) h += 12;
  if (ampm === 'a' && h === 12) h = 0;
  if (h > 24 || m > 59) throw new ValueError(`${what}: "${text(c)}" is not a time`);
  return `${pad(h % 24)}:${pad(m)}`;
}

export function parseLeaveType(c: Cell): LeaveType | undefined {
  if (isEmpty(c)) return undefined;
  const v = normalize(c);
  if (/carer|cuidado/.test(v)) return 'carers';
  if (/sick|personal|enferm|illness|medical/.test(v)) return 'personal';
  if (/annual|holiday|vacation|vacacion|\bal\b/.test(v)) return 'annual';
  if (/compassion|bereave|funeral|duelo/.test(v)) return 'compassionate';
  if (/long service|lsl/.test(v)) return 'long_service';
  if (/parental|maternity|paternity|matern|patern/.test(v)) return 'parental';
  if (/domestic|family and domestic|fdv|violence/.test(v)) return 'fdv';
  if (/jury|community|emergency service/.test(v)) return 'community_service';
  if (/unpaid|lwop|without pay|sin goce/.test(v)) return 'unpaid';
  if (/unavailab|no disponible/.test(v)) return 'unavailable';
  return 'other';
}

export function parsePriority(c: Cell): PositionPriority | undefined {
  if (isEmpty(c)) return undefined;
  const v = normalize(c);
  if (/^(1|critical|critica|high|alta|essential)$/.test(v)) return 1;
  if (/^(2|normal|medium|media|standard)$/.test(v)) return 2;
  if (/^(3|low|baja|optional)$/.test(v)) return 3;
  throw new ValueError(`Priority "${text(c)}" not recognised (Critical, Normal or Low)`);
}

// ---------- Preview ----------

export type RowStatus = 'new' | 'update' | 'unchanged' | 'skip' | 'error';

export interface PreviewRow<T> {
  /** Spreadsheet row numbers this entry comes from (1-based, as Excel shows them). */
  rows: number[];
  label: string;
  status: RowStatus;
  item?: T;
  errors: string[];
  warnings: string[];
  /** Fields that change on an update. */
  changes: string[];
}

export interface Preview<T> {
  entries: PreviewRow<T>[];
  /** Positions referenced by employees that don't exist yet (created on import). */
  newPositions: Position[];
}

export interface Ctx {
  sheet: Sheet;
  headerRow: number;
  mapping: Mapping;
}

/** Data rows with their spreadsheet row number, skipping empty ones. */
function dataRows({ sheet, headerRow }: Ctx) {
  return sheet
    .map((cells, i) => ({ cells, n: i + 1 }))
    .slice(headerRow + 1)
    .filter((r) => r.cells.some((c) => !isEmpty(c)));
}

const getter = (ctx: Ctx, cells: Cell[]) => (key: string) => (ctx.mapping[key] != null ? cells[ctx.mapping[key]!] : undefined);

const key = (s: string | undefined) => normalize(s ?? '');

/** Splits "Early (E1, E3), Barista" into ["Early (E1, E3)", "Barista"]: separators inside brackets stay. */
function splitList(cell: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of cell) {
    if (ch === '(') depth++;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && /[,;|/\n]/.test(ch)) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

function diffFields<T extends object>(before: T, after: T, labels: Record<string, string>): string[] {
  return Object.keys({ ...before, ...after })
    .filter((k) => JSON.stringify((before as Record<string, unknown>)[k]) !== JSON.stringify((after as Record<string, unknown>)[k]))
    .map((k) => labels[k] ?? k);
}

const EMPLOYEE_LABELS: Record<string, string> = {
  externalId: 'External ID', name: 'name', email: 'email', phone: 'phone', contractType: 'employment type', contractedHours: 'hours',
  maxHoursWeek: 'max/week', maxHoursFortnight: 'max/fortnight', maxDaysWeek: 'max days', skills: 'positions', skillSlots: 'positions', trainingFor: 'in training', availability: 'availability', active: 'active', notes: 'notes',
};

const DEFAULT_HOURS: Record<ContractType, number> = { full_time: 38, part_time: 20, casual: 0 };

export function previewEmployees(data: AppData, ctx: Ctx): Preview<Employee> {
  const entries: PreviewRow<Employee>[] = [];
  const newPositions = new Map<string, Position>();
  const seen = new Map<string, number>();
  const posByKey = new Map<string, Position>();
  for (const p of data.positions) {
    posByKey.set(key(p.name), p);
    if (p.externalId) posByKey.set(key(p.externalId), p);
  }

  for (const { cells, n } of dataRows(ctx)) {
    const get = getter(ctx, cells);
    const errors: string[] = [];
    const warnings: string[] = [];
    const ext = text(get('externalId'));
    const email = text(get('email')).toLowerCase();
    const name = text(get('name')) || [text(get('firstName')), text(get('lastName'))].filter(Boolean).join(' ');
    const label = name || email || ext || `Row ${n}`;

    // Duplicates inside the file.
    for (const k of [ext && `ext:${key(ext)}`, email && `email:${email}`].filter(Boolean) as string[]) {
      if (seen.has(k)) errors.push(`Same ${k.startsWith('ext') ? 'External ID' : 'email'} as row ${seen.get(k)}`);
      else seen.set(k, n);
    }

    const byExt = ext ? data.employees.find((e) => e.externalId && key(e.externalId) === key(ext)) : undefined;
    const byEmail = email ? data.employees.find((e) => e.email?.toLowerCase() === email) : undefined;
    const byName = name ? data.employees.find((e) => key(e.name) === key(name)) : undefined;
    const match = byExt ?? byEmail ?? byName;
    if (match && ext && match.externalId && key(match.externalId) !== key(ext))
      errors.push(`Matches ${match.name} by ${byEmail === match ? 'email' : 'name'}, but they have External ID ${match.externalId}`);
    if (!match && !name) errors.push('Missing name');

    const base: Employee = match
      ? structuredClone(match)
      : { id: uid('emp'), name, color: PALETTE[(data.employees.length + entries.length) % PALETTE.length], contractType: 'casual', contractedHours: 0, maxDaysWeek: 5, skills: [], availability: Array.from({ length: 7 }, () => ({ available: true })), active: true };
    const e = base;
    const attempt = (fn: () => void) => {
      try {
        fn();
      } catch (err) {
        if (err instanceof ValueError) errors.push(err.message);
        else throw err;
      }
    };
    if (name) e.name = name;
    if (ext) e.externalId = ext;
    if (email) e.email = email;
    const phone = text(get('phone'));
    if (phone) {
      const p = normalizePhone(phone);
      if (p) e.phone = p;
      else warnings.push(`"${phone}" is not a valid mobile number — not imported`);
    }
    attempt(() => {
      const t = parseContract(get('contractType'));
      if (t && t !== e.contractType) {
        e.contractType = t;
        e.contractedHours = DEFAULT_HOURS[t];
      } else if (!t && !match && ctx.mapping.contractType != null) warnings.push('No employment type — imported as Casual');
    });
    attempt(() => {
      const h = parseNumber(get('contractedHours'), 'Contracted hours');
      if (h != null) e.contractedHours = e.contractType === 'casual' ? 0 : h;
      if (h != null && e.contractType === 'casual' && h > 0) warnings.push('Casuals have no contracted hours — ignored');
    });
    attempt(() => {
      const v = parseNumber(get('maxHoursWeek'), 'Max hours / week');
      if (v != null) e.maxHoursWeek = v;
    });
    attempt(() => {
      const v = parseNumber(get('maxHoursFortnight'), 'Max hours / fortnight');
      if (v != null) e.maxHoursFortnight = v;
    });
    attempt(() => {
      const v = parseNumber(get('maxDaysWeek'), 'Max days / week');
      if (v != null) {
        if (v < 1 || v > 7) throw new ValueError('Max days / week must be 1–7');
        e.maxDaysWeek = Math.round(v);
      }
    });
    attempt(() => {
      const days = parseDays(get('availableDays'));
      // Days that stay available keep their time window (the file only says which days).
      if (days)
        e.availability = Array.from({ length: 7 }, (_, d): DayAvailability =>
          days.includes(d as Weekday) ? (e.availability[d]?.available ? e.availability[d] : { available: true }) : { available: false },
        );
    });
    attempt(() => {
      const a = parseBool(get('active'));
      if (a != null) e.active = a;
    });
    const notes = text(get('notes'));
    if (notes) e.notes = notes;

    const positionIds = (cell: string, slots?: Record<string, string[]>): string[] => {
      const ids: string[] = [];
      for (let raw of splitList(cell)) {
        // "Early (E1, E3)": only those slots of the position, unless the whole text is a position name.
        const limited = !posByKey.has(key(raw)) && /^(.+?)\s*\((.*)\)$/.exec(raw);
        if (limited) {
          raw = limited[1].trim();
          const p = posByKey.get(key(raw));
          const names = splitList(limited[2]);
          const found = p ? p.shifts.filter((t) => names.some((n) => key(n) === key(t.name))) : [];
          const unknown = names.filter((n) => !found.some((t) => key(t.name) === key(n)));
          if (!p) warnings.push(`Unknown position "${raw}" is skipped (slots can only be given for existing positions)`);
          else if (unknown.length) warnings.push(`${raw} has no slot ${unknown.map((n) => `"${n}"`).join(', ')}`);
          if (!p || !found.length) continue;
          if (!ids.includes(p.id)) ids.push(p.id);
          if (slots && found.length < p.shifts.length) slots[p.id] = found.map((t) => t.id);
          continue;
        }
        let p = posByKey.get(key(raw)) ?? newPositions.get(key(raw));
        if (!p) {
          p = { id: uid('pos'), name: raw, color: PALETTE[(data.positions.length + newPositions.size + 3) % PALETTE.length], priority: 2, active: true, shifts: [] };
          newPositions.set(key(raw), p);
          warnings.push(`New position "${raw}" will be created`);
        }
        if (!ids.includes(p.id)) ids.push(p.id);
      }
      return ids;
    };
    const skillsCell = text(get('positions'));
    if (skillsCell) {
      const slots: Record<string, string[]> = {};
      e.skills = positionIds(skillsCell, slots);
      if (Object.keys(slots).length) e.skillSlots = slots;
      else delete e.skillSlots;
    }
    const trainingCell = text(get('trainingFor'));
    if (trainingCell) {
      // Already trained in a position = not in training for it.
      const learning = positionIds(trainingCell).filter((id) => !e.skills.includes(id));
      e.trainingFor = learning.length ? learning : undefined;
    }

    const changes = match ? diffFields(match, e, EMPLOYEE_LABELS) : [];
    const status: RowStatus = errors.length ? 'error' : !match ? 'new' : changes.length ? 'update' : 'unchanged';
    entries.push({ rows: [n], label, status, item: e, errors, warnings, changes });
  }
  // Only create positions that a valid row actually uses.
  const used = new Set(entries.filter((r) => r.status === 'new' || r.status === 'update').flatMap((r) => [...r.item!.skills, ...(r.item!.trainingFor ?? [])]));
  return { entries, newPositions: [...newPositions.values()].filter((p) => used.has(p.id)) };
}

export function previewPositions(data: AppData, ctx: Ctx): Preview<Position> {
  const groups = new Map<string, { rows: { cells: Cell[]; n: number }[]; name: string; ext: string }>();
  for (const r of dataRows(ctx)) {
    const get = getter(ctx, r.cells);
    const name = text(get('position'));
    const ext = text(get('externalId'));
    const k = ext ? `ext:${key(ext)}` : `name:${key(name)}`;
    if (!groups.has(k)) groups.set(k, { rows: [], name, ext });
    groups.get(k)!.rows.push(r);
  }

  const entries: PreviewRow<Position>[] = [];
  for (const g of groups.values()) {
    const errors: string[] = [];
    const warnings: string[] = [];
    const match = (g.ext && data.positions.find((p) => p.externalId && key(p.externalId) === key(g.ext))) || data.positions.find((p) => key(p.name) === key(g.name));
    if (!g.name && !match) errors.push('Missing position name');
    const p: Position = match
      ? structuredClone(match)
      : { id: uid('pos'), name: g.name, color: PALETTE[(data.positions.length + entries.length) % PALETTE.length], priority: 2, active: true, shifts: [] };
    if (g.name) p.name = g.name;
    if (g.ext) p.externalId = g.ext;

    for (const { cells, n } of g.rows) {
      const get = getter(ctx, cells);
      const at = g.rows.length > 1 ? `Row ${n}: ` : '';
      try {
        const pr = parsePriority(get('priority'));
        if (pr) p.priority = pr;
        const color = text(get('color'));
        if (color) {
          if (/^#?[0-9a-f]{6}$/i.test(color)) p.color = color.startsWith('#') ? color : `#${color}`;
          else warnings.push(`${at}Colour "${color}" ignored (use #RRGGBB)`);
        }
        const start = parseTime(get('start'), 'Start');
        const end = parseTime(get('end'), 'End');
        if (!start && !end) continue;
        if (!start || !end) throw new ValueError('A shift needs both Start and End');
        const shiftName = text(get('shiftName')) || `${start}–${end}`;
        const days = parseDays(get('days'));
        if (!days) warnings.push(`${at}No days given — runs every day`);
        const breakMinutes = parseNumber(get('breakMinutes'), 'Break') ?? 0;
        const headcount = parseNumber(get('headcount'), 'People needed') ?? 1;
        const existing = p.shifts.find((t) => key(t.name) === key(shiftName)) ?? p.shifts.find((t) => t.start === start && t.end === end);
        const t: ShiftTemplate = {
          id: existing?.id ?? uid('tpl'),
          name: shiftName,
          start,
          end,
          breakMinutes: Math.round(breakMinutes),
          days: days ?? [0, 1, 2, 3, 4, 5, 6],
          headcount: Math.round(headcount),
        };
        p.shifts = existing ? p.shifts.map((x) => (x.id === existing.id ? t : x)) : [...p.shifts, t];
      } catch (err) {
        if (err instanceof ValueError) errors.push(`${at}${err.message}`);
        else throw err;
      }
    }
    const changes = match ? diffFields(match, p, { externalId: 'External ID', name: 'name', priority: 'priority', color: 'colour', shifts: 'shifts' }) : [];
    const status: RowStatus = errors.length ? 'error' : !match ? 'new' : changes.length ? 'update' : 'unchanged';
    const nShifts = p.shifts.length;
    entries.push({ rows: g.rows.map((r) => r.n), label: `${p.name || '?'} · ${nShifts} shift${nShifts === 1 ? '' : 's'}`, status, item: p, errors, warnings, changes });
  }
  return { entries, newPositions: [] };
}

const SKIP_STATUS = /declin|reject|cancel|pending|draft|withdrawn|denied|rechaz|pendiente|cancelad/;

export function previewLeave(data: AppData, ctx: Ctx, now = new Date().toISOString()): Preview<Leave> {
  const entries: PreviewRow<Leave>[] = [];
  const seen = new Map<string, number>();
  for (const { cells, n } of dataRows(ctx)) {
    const get = getter(ctx, cells);
    const errors: string[] = [];
    const warnings: string[] = [];
    const empExt = text(get('employeeExternalId'));
    const empEmail = text(get('employeeEmail')).toLowerCase();
    const empName = text(get('employeeName'));
    const emp =
      (empExt && data.employees.find((e) => e.externalId && key(e.externalId) === key(empExt))) ||
      (empEmail && data.employees.find((e) => e.email?.toLowerCase() === empEmail)) ||
      (empName && data.employees.find((e) => key(e.name) === key(empName))) ||
      undefined;
    const who = emp?.name ?? (empName || empEmail || empExt || '?');
    if (!emp) errors.push(`Employee not found (${[empExt && `ID ${empExt}`, empEmail, empName].filter(Boolean).join(', ') || 'no employee column'})`);

    const status = normalize(get('status'));
    if (status && SKIP_STATUS.test(status)) {
      entries.push({ rows: [n], label: `${who} · ${text(get('type'))}`, status: 'skip', errors: [], warnings: [`Status "${text(get('status'))}" — only approved leave is imported`], changes: [] });
      continue;
    }

    let type: LeaveType = 'other';
    let start: ISODate | undefined;
    let end: ISODate | undefined;
    try {
      type = parseLeaveType(get('type')) ?? 'other';
      if (type === 'other') warnings.push(`Leave type "${text(get('type'))}" imported as Other`);
      start = parseDate(get('start'), 'Start date');
      end = parseDate(get('end'), 'End date') ?? start;
      if (!start) errors.push('Missing start date');
      else if (end! < start) errors.push('End date is before start date');
    } catch (err) {
      if (err instanceof ValueError) errors.push(err.message);
      else throw err;
    }

    const ext = text(get('externalId'));
    if (ext) {
      if (seen.has(ext)) errors.push(`Same Leave ID as row ${seen.get(ext)}`);
      else seen.set(ext, n);
    }
    const match =
      (ext && data.leaves.find((l) => l.externalId && key(l.externalId) === key(ext))) ||
      (emp && start && data.leaves.find((l) => l.employeeId === emp.id && l.type === type && l.start === start && l.end === end)) ||
      undefined;
    const note = text(get('note'));
    const item: Leave | undefined =
      emp && start
        ? { ...(match ?? {}), id: match?.id ?? uid('lv'), employeeId: emp.id, type, start, end: end!, createdAt: match?.createdAt ?? now, ...(ext ? { externalId: ext } : {}), ...(note ? { note } : {}) }
        : undefined;
    if (item) {
      const clashes = data.shifts.filter((s) => s.employeeId === item.employeeId && leaveBlocksShift(item, s)).length;
      if (clashes) warnings.push(`Clashes with ${clashes} rostered shift${clashes === 1 ? '' : 's'}`);
    }
    const changes = match && item ? diffFields(match, item, { type: 'type', start: 'start', end: 'end', note: 'note', externalId: 'Leave ID' }) : [];
    entries.push({
      rows: [n],
      label: `${who} · ${LEAVE_INFO[type].short} ${start ?? ''}${end && end !== start ? ` → ${end}` : ''}`,
      status: errors.length ? 'error' : !match ? 'new' : changes.length ? 'update' : 'unchanged',
      item,
      errors,
      warnings,
      changes,
    });
  }
  return { entries, newPositions: [] };
}

export function preview(kind: ImportKind, data: AppData, ctx: Ctx) {
  return kind === 'employees' ? previewEmployees(data, ctx) : kind === 'positions' ? previewPositions(data, ctx) : previewLeave(data, ctx);
}

// ---------- Templates and exports (same columns, so an export can be edited and re-imported) ----------

const WEEKDAY = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function formatDays(days: number[]): string {
  const sorted = [...days].sort();
  if (sorted.length === 7) return 'Mon-Sun';
  if (!sorted.length) return '';
  const contiguous = sorted.every((d, i) => i === 0 || d === sorted[i - 1] + 1);
  return contiguous && sorted.length > 2 ? `${WEEKDAY[sorted[0]]}-${WEEKDAY[sorted.at(-1)!]}` : sorted.map((d) => WEEKDAY[d]).join(', ');
}

const TEMPLATE_FIELDS: Record<ImportKind, string[]> = {
  employees: ['externalId', 'name', 'email', 'phone', 'contractType', 'contractedHours', 'maxHoursWeek', 'maxHoursFortnight', 'maxDaysWeek', 'positions', 'trainingFor', 'availableDays', 'active', 'notes'],
  positions: ['externalId', 'position', 'priority', 'color', 'shiftName', 'start', 'end', 'breakMinutes', 'days', 'headcount'],
  leave: ['externalId', 'employeeExternalId', 'employeeName', 'type', 'start', 'end', 'status', 'note'],
};

export function headersFor(kind: ImportKind): string[] {
  return TEMPLATE_FIELDS[kind].map((k) => FIELDS[kind].find((f) => f.key === k)!.label);
}

export function templateSheet(kind: ImportKind): Sheet {
  const example = TEMPLATE_FIELDS[kind].map((k) => FIELDS[kind].find((f) => f.key === k)!.example ?? '');
  const extra: Record<ImportKind, Cell[][]> = {
    employees: [['E1002', 'Jack Thompson', 'jack@example.com', '0467 555 666', 'Part time', 20, '', '', 5, 'Barista, Front of House', 'Supervisor', 'Mon-Fri', 'Yes', '']],
    positions: [['AREA-BAR', 'Barista', 'Critical', '#b45309', 'Mid', '09:00', '15:00', 30, 'Fri, Sat, Sun', 1]],
    leave: [['LR-5522', 'E1002', 'Jack Thompson', 'Personal/Carer’s leave', '27/10/2026', '27/10/2026', 'Approved', 'Sick']],
  };
  return [headersFor(kind), example, ...extra[kind]];
}

export function instructionsSheet(kind: ImportKind): Sheet {
  const what: Record<ImportKind, string> = {
    employees: 'One row per employee. Existing employees are matched by External ID, then email, then name, and updated; empty cells keep the current value.',
    positions: 'One row per shift. Rows with the same Position (or External ID) are grouped into one position. Shifts with the same name are updated.',
    leave: 'One row per leave request. The employee is found by External ID, email or name. Only approved leave is imported; re-importing the same Leave ID updates it instead of duplicating.',
  };
  return [
    ['How to fill this file'],
    [what[kind]],
    ['Column names can differ (e.g. exports from Deputy, Employment Hero, Xero, KeyPay): you can match them when importing.'],
    [],
    ['Column', 'Required', 'Description'],
    ...FIELDS[kind].filter((f) => TEMPLATE_FIELDS[kind].includes(f.key)).map((f) => [f.label, f.required ? 'Yes' : '', f.hint ?? '']),
    ...(kind === 'employees' ? [[], ['Employment types', Object.values(CONTRACT_LABEL).join(', ')]] : []),
    ...(kind === 'leave' ? [[], ['Leave types', Object.values(LEAVE_INFO).map((l) => l.label).join('; ')], ['Dates', 'DD/MM/YYYY, YYYY-MM-DD or Excel dates']] : []),
  ];
}

const PRIORITY_NAME: Record<PositionPriority, string> = { 1: 'Critical', 2: 'Normal', 3: 'Low' };
const CONTRACT_NAME: Record<ContractType, string> = { full_time: 'Full time', part_time: 'Part time', casual: 'Casual' };

export function exportSheet(kind: ImportKind, data: AppData): Sheet {
  const pos = new Map(data.positions.map((p) => [p.id, p]));
  const emp = new Map(data.employees.map((e) => [e.id, e]));
  if (kind === 'employees')
    return [
      headersFor(kind),
      ...data.employees.map((e) => [
        e.externalId ?? '',
        e.name,
        e.email ?? '',
        e.phone ?? '',
        CONTRACT_NAME[e.contractType],
        e.contractType === 'casual' ? '' : e.contractedHours,
        e.maxHoursWeek ?? '',
        e.maxHoursFortnight ?? '',
        e.maxDaysWeek,
        e.skills.flatMap((s) => (pos.get(s) ? [skillLabel(e, pos.get(s)!)] : [])).join(', '),
        (e.trainingFor ?? []).map((s) => pos.get(s)?.name).filter(Boolean).join(', '),
        formatDays(e.availability.flatMap((a, i) => (a.available ? [i] : []))),
        e.active ? 'Yes' : 'No',
        e.notes ?? '',
      ]),
    ];
  if (kind === 'positions')
    return [
      headersFor(kind),
      ...data.positions.flatMap((p) => {
        const base = [p.externalId ?? '', p.name, PRIORITY_NAME[p.priority], p.color];
        if (!p.shifts.length) return [[...base, '', '', '', '', '', '']];
        return p.shifts.map((t) => [...base, t.name, t.start, t.end, t.breakMinutes, formatDays(t.days), t.headcount]);
      }),
    ];
  return [
    headersFor(kind),
    ...data.leaves.map((l) => {
      const e = emp.get(l.employeeId);
      const [y, m, d] = l.start.split('-');
      const [y2, m2, d2] = l.end.split('-');
      return [l.externalId ?? '', e?.externalId ?? '', e?.name ?? '', LEAVE_INFO[l.type].label, `${d}/${m}/${y}`, `${d2}/${m2}/${y2}`, 'Approved', l.note ?? ''];
    }),
  ];
}
