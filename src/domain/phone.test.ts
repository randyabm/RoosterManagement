import { describe, expect, it } from 'vitest';
import { applyCommand } from './commands';
import { autoMap, previewEmployees, type Sheet } from './imports';
import { formatPhone, normalizePhone } from './phone';
import { demoData } from './seed';

describe('mobile numbers', () => {
  it('reads every common way of writing an Australian mobile as the same number', () => {
    for (const p of ['0422 791 269', '0422791269', '+61 422 791 269', '+61422791269', '61422791269', '(0422) 791-269'])
      expect(normalizePhone(p)).toBe('+61422791269');
    expect(normalizePhone('422 791 269')).toBeNull();
    expect(normalizePhone('12345')).toBeNull();
    expect(normalizePhone('+1 415 555 0100')).toBe('+14155550100');
  });

  it('shows Australian mobiles in the local format', () => {
    expect(formatPhone('+61422791269')).toBe('0422 791 269');
    expect(formatPhone('0422791269')).toBe('0422 791 269');
    expect(formatPhone('+14155550100')).toBe('+14155550100');
    expect(formatPhone('call reception')).toBe('call reception');
  });

  it('stores employees’ mobiles in E.164 and rejects numbers that are not mobiles', () => {
    const data = demoData();
    const emp = data.employees[0];
    const saved = applyCommand(data, { type: 'upsertEmployee', employee: { ...emp, phone: '+61 422 791 269' } }, { user: 'Test' }).data;
    expect(saved.employees.find((e) => e.id === emp.id)!.phone).toBe('+61422791269');
    const cleared = applyCommand(data, { type: 'upsertEmployee', employee: { ...emp, phone: '  ' } }, { user: 'Test' }).data;
    expect(cleared.employees.find((e) => e.id === emp.id)!.phone).toBeUndefined();
    expect(() => applyCommand(data, { type: 'upsertEmployee', employee: { ...emp, phone: '422 791' } }, { user: 'Test' })).toThrow(/not a valid mobile/);
  });

  it('imports mobiles in E.164 and warns about invalid ones', () => {
    const sheet: Sheet = [
      ['Name', 'Mobile'],
      ['Ana Pérez', '0422 791 269'],
      ['Bo Li', 'n/a'],
    ];
    const [ana, bo] = previewEmployees(demoData(), { sheet, headerRow: 0, mapping: autoMap('employees', sheet[0]) }).entries;
    expect(ana.item!.phone).toBe('+61422791269');
    expect(bo.item!.phone).toBeUndefined();
    expect(bo.warnings.join()).toMatch(/not a valid mobile/);
  });
});
