import { describe, expect, it } from 'vitest';
import { CommandError, applyCommand } from './commands';
import {
  autoMap,
  exportSheet,
  findHeaderRow,
  parseCsv,
  parseContract,
  parseDate,
  parseDays,
  parseLeaveType,
  parseTime,
  previewEmployees,
  previewLeave,
  previewPositions,
  templateSheet,
  type Sheet,
} from './imports';
import { demoData } from './seed';

const ctx = (sheet: Sheet, kind: 'employees' | 'positions' | 'leave') => {
  const headerRow = findHeaderRow(sheet);
  return { sheet, headerRow, mapping: autoMap(kind, sheet[headerRow]) };
};

describe('value parsing', () => {
  it('understands employment types from other systems', () => {
    expect(parseContract('Permanent Full Time')).toBe('full_time');
    expect(parseContract('PT')).toBe('part_time');
    expect(parseContract('Casual')).toBe('casual');
    expect(parseContract('Tiempo completo')).toBe('full_time');
    expect(() => parseContract('Contractor')).toThrow();
  });

  it('reads days in many formats', () => {
    expect(parseDays('Mon-Fri')).toEqual([0, 1, 2, 3, 4]);
    expect(parseDays('Mon to Fri')).toEqual([0, 1, 2, 3, 4]);
    expect(parseDays('Fri, Sat, Sun')).toEqual([4, 5, 6]);
    expect(parseDays('Sat-Mon')).toEqual([0, 5, 6]);
    expect(parseDays('Lun a Vie')).toEqual([0, 1, 2, 3, 4]);
    expect(parseDays('Every day')).toHaveLength(7);
    expect(parseDays('Weekends')).toEqual([5, 6]);
    expect(() => parseDays('Funday')).toThrow();
  });

  it('reads Australian dates, ISO dates, Excel dates and serials', () => {
    expect(parseDate('3/11/2026', 'd')).toBe('2026-11-03');
    expect(parseDate('03-11-26', 'd')).toBe('2026-11-03');
    expect(parseDate('2026-11-03', 'd')).toBe('2026-11-03');
    expect(parseDate('3 Nov 2026', 'd')).toBe('2026-11-03');
    expect(parseDate(new Date(Date.UTC(2026, 10, 3)), 'd')).toBe('2026-11-03');
    expect(parseDate(46329, 'd')).toBe('2026-11-03');
    expect(() => parseDate('31/02/2026', 'd')).toThrow();
  });

  it('reads times', () => {
    expect(parseTime('7:30', 't')).toBe('07:30');
    expect(parseTime('7am', 't')).toBe('07:00');
    expect(parseTime('3:30 PM', 't')).toBe('15:30');
    expect(parseTime('0730', 't')).toBe('07:30');
    expect(parseTime(0.25, 't')).toBe('06:00');
    expect(parseTime(new Date(Date.UTC(1899, 11, 30, 14, 0)), 't')).toBe('14:00');
  });

  it('maps leave type names', () => {
    expect(parseLeaveType('Personal/Carer’s Leave (Sick)')).toBe('carers');
    expect(parseLeaveType('Sick leave')).toBe('personal');
    expect(parseLeaveType('Annual Leave')).toBe('annual');
    expect(parseLeaveType('Bereavement')).toBe('compassionate');
    expect(parseLeaveType('LWOP')).toBe('unpaid');
  });

  it('parses CSV with quotes and semicolons', () => {
    expect(parseCsv('a;b\n"x; y";"say ""hi"""\r\n')).toEqual([
      ['a', 'b'],
      ['x; y', 'say "hi"'],
    ]);
  });
});

describe('employees import', () => {
  const deputyLike: Sheet = [
    ['Staff export'],
    ['Employee ID', 'First Name', 'Last Name', 'Mobile', 'Email', 'Employment Type', 'Hours', 'Roles', 'Status'],
    ['E1', 'Sophie', 'Nguyen', '0412 345 678', 'sophie@x.test', 'Full Time', '38', 'Supervisor, Barista', 'Active'],
    ['E2', 'Zoe', 'New', '', 'zoe@x.test', 'casual', '', 'Barista, Cocktails', 'Active'],
    ['E3', '', '', '', '', 'Part Time', '20', '', ''],
    ['E2', 'Zed', 'Dup', '', '', 'Casual', '', '', ''],
  ];

  it('matches column names from other systems', () => {
    const c = ctx(deputyLike, 'employees');
    expect(c.headerRow).toBe(1);
    expect(c.mapping).toMatchObject({ externalId: 0, firstName: 1, lastName: 2, phone: 3, email: 4, contractType: 5, contractedHours: 6, positions: 7, active: 8 });
  });

  it('updates existing people by name, creates new ones and new positions, flags errors', () => {
    const data = demoData();
    const p = previewEmployees(data, ctx(deputyLike, 'employees'));
    const [sophie, zoe, nameless, dup] = p.entries;
    expect(sophie.status).toBe('update');
    expect(sophie.item!.id).toBe('emp_sophie');
    expect(sophie.changes).toEqual(expect.arrayContaining(['External ID', 'email', 'positions']));
    expect(sophie.item!.skills).toEqual(['pos_sup', 'pos_bar']);
    expect(zoe.status).toBe('new');
    expect(p.newPositions.map((x) => x.name)).toEqual(['Cocktails']);
    expect(zoe.item!.skills).toContain(p.newPositions[0].id);
    expect(nameless.status).toBe('error');
    expect(dup.errors.join()).toMatch(/Same External ID as row 4/);
  });

  it('round-trips: an export re-imports with no changes', () => {
    const data = demoData();
    data.employees[0].externalId = 'X-1';
    const p = previewEmployees(data, ctx(exportSheet('employees', data), 'employees'));
    expect(p.entries.every((e) => e.status === 'unchanged')).toBe(true);
  });

  it('the downloadable template imports cleanly', () => {
    const p = previewEmployees(demoData(), ctx(templateSheet('employees'), 'employees'));
    expect(p.entries.map((e) => e.status)).toEqual(['update', 'update']); // Sophie and Jack exist in the demo
  });

  it('is applied by one command, keeping External IDs unique', () => {
    const data = demoData();
    const p = previewEmployees(data, ctx(deputyLike, 'employees'));
    const ok = p.entries.filter((e) => e.status === 'new' || e.status === 'update').map((e) => e.item!);
    const out = applyCommand(data, { type: 'importEmployees', employees: ok, newPositions: p.newPositions, fileName: 'staff.xlsx' }, { user: 'Randy' });
    expect(out.result).toEqual({ added: 1, updated: 1 });
    expect(out.data.positions.some((x) => x.name === 'Cocktails')).toBe(true);
    expect(out.data.incidents.at(-1)?.summary).toMatch(/1 new, 1 updated, 1 new positions — staff.xlsx/);

    const clash = { ...out.data.employees.find((e) => e.id === 'emp_jack')!, externalId: 'e1' };
    expect(() => applyCommand(out.data, { type: 'upsertEmployee', employee: clash })).toThrow(CommandError);
  });
});

describe('positions import', () => {
  it('groups shift rows into positions and updates shifts by name, keeping their ids', () => {
    const data = demoData();
    const sheet: Sheet = [
      ['Position', 'Priority', 'Shift', 'Start', 'End', 'Break', 'Days', 'Staff needed'],
      ['Barista', 'Critical', 'Morning', '5:30am', '13:30', 30, 'Mon-Sun', 2],
      ['Bar', 'Normal', 'Night', '17:00', '23:00', 30, 'Thu-Sat', 2],
      ['Bar', '', 'Late', '20:00', '01:00', '', 'Fri, Sat', 1],
      ['Kitchen', '', 'Broken', '25:00', '10:00', '', '', ''],
    ];
    const p = previewPositions(data, ctx(sheet, 'positions'));
    const [barista, bar, kitchen] = p.entries;
    expect(barista.status).toBe('update');
    const morning = barista.item!.shifts.find((t) => t.name === 'Morning')!;
    expect(morning).toMatchObject({ id: 'tpl_bar_am', start: '05:30', headcount: 2 });
    expect(bar.status).toBe('new');
    expect(bar.item!.shifts.map((t) => t.name)).toEqual(['Night', 'Late']);
    expect(bar.rows).toEqual([3, 4]);
    expect(kitchen.status).toBe('error');
  });
});

describe('leave import', () => {
  const sheet: Sheet = [
    ['Leave Request ID', 'Employee', 'Leave Type', 'Start Date', 'End Date', 'Status'],
    ['L1', 'Sophie Nguyen', 'Annual Leave', '02/11/2026', '06/11/2026', 'Approved'],
    ['L2', 'Liam O’Brien', 'Sick', '28/10/2026', '', 'Pending'],
    ['L3', 'Nobody Here', 'Sick', '28/10/2026', '', 'Approved'],
  ];

  it('finds employees, skips unapproved and unknown, and warns about clashes', () => {
    const data = demoData();
    data.shifts.push({ id: 'x', date: '2026-11-03', positionId: 'pos_sup', start: '06:00', end: '14:00', breakMinutes: 30, employeeId: 'emp_sophie', source: 'auto', locked: false });
    const p = previewLeave(data, ctx(sheet, 'leave'));
    expect(p.entries.map((e) => e.status)).toEqual(['new', 'skip', 'error']);
    expect(p.entries[0].item).toMatchObject({ employeeId: 'emp_sophie', type: 'annual', start: '2026-11-02', end: '2026-11-06', externalId: 'L1' });
    expect(p.entries[0].warnings.join()).toMatch(/Clashes with 1 rostered shift/);
  });

  it('does not duplicate on re-import and can release clashing shifts', () => {
    let data = demoData();
    data.shifts.push({ id: 'x', date: '2026-11-03', positionId: 'pos_sup', start: '06:00', end: '14:00', breakMinutes: 30, employeeId: 'emp_sophie', source: 'auto', locked: false });
    const first = previewLeave(data, ctx(sheet, 'leave')).entries.filter((e) => e.status === 'new').map((e) => e.item!);
    data = applyCommand(data, { type: 'importLeave', leaves: first, release: true }).data;
    expect(data.shifts.find((s) => s.id === 'x')?.employeeId).toBeNull();
    const again = previewLeave(data, ctx(sheet, 'leave'));
    expect(again.entries[0].status).toBe('unchanged');
  });
});

describe('real .xlsx files', () => {
  it('an exported workbook reads back and re-imports with no changes', async () => {
    const { default: writeXlsxFile } = await import('write-excel-file/node');
    const { default: readXlsxFile } = await import('read-excel-file/node');
    const data = demoData();
    for (const kind of ['employees', 'positions', 'leave'] as const) {
      const buf = await writeXlsxFile(exportSheet(kind, data).map((r) => r.map((v) => (v === '' ? null : v))) as never).toBuffer();
      const [{ data: sheet }] = await readXlsxFile(buf);
      const c = ctx(sheet as unknown as Sheet, kind);
      const p = kind === 'employees' ? previewEmployees(data, c) : kind === 'positions' ? previewPositions(data, c) : previewLeave(data, c);
      expect(p.entries.map((e) => `${e.label}: ${e.status} ${e.changes.join()}${e.errors.join()}`).filter((s) => !s.includes(': unchanged'))).toEqual([]);
    }
  });
});
