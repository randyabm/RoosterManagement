import { describe, expect, it } from 'vitest';
import { easterSunday, holidaysFromSheet, mergeHolidays, parseIcs, victoriaHolidays } from './holidays';

const dates = (year: number) => Object.fromEntries(victoriaHolidays(year).map((h) => [h.date, h.name]));

describe('victoriaHolidays', () => {
  it('computes Easter', () => {
    expect(easterSunday(2026)).toBe('2026-04-05');
    expect(easterSunday(2027)).toBe('2027-03-28');
    expect(easterSunday(2025)).toBe('2025-04-20');
  });

  it('matches the 2026 Victorian calendar', () => {
    const d = dates(2026);
    expect(Object.keys(d)).toEqual([
      '2026-01-01', '2026-01-26', '2026-03-09', '2026-04-03', '2026-04-04', '2026-04-05', '2026-04-06',
      '2026-04-25', '2026-06-08', '2026-09-25', '2026-11-03', '2026-12-25', '2026-12-26', '2026-12-28',
    ]);
    expect(d['2026-12-28']).toBe('Boxing Day (additional)');
  });

  it('moves weekend Christmas, Boxing Day and Australia Day', () => {
    const d = dates(2027);
    expect(d['2027-12-27']).toBe('Christmas Day (additional)');
    expect(d['2027-12-28']).toBe('Boxing Day (additional)');
    expect(d['2027-01-26']).toBe('Australia Day');
    const d22 = dates(2022);
    expect(d22['2022-12-27']).toBe('Christmas Day (additional)');
    expect(d22['2022-12-26']).toBe('Boxing Day');
    expect(d22['2022-01-03']).toBe("New Year's Day (additional)");
    expect(dates(2024)['2024-01-26']).toBe('Australia Day');
    expect(dates(2020)['2020-01-27']).toBe('Australia Day (observed)');
  });
});

describe('holiday files', () => {
  it('reads .ics calendars, including multi-day events', () => {
    const ics = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'DTSTART;VALUE=DATE:20261103', 'DTEND;VALUE=DATE:20261104', 'SUMMARY:Melbourne Cup', 'END:VEVENT',
      'BEGIN:VEVENT', 'DTSTART;VALUE=DATE:20261225', 'DTEND;VALUE=DATE:20261227', 'SUMMARY:Christmas\\, Boxing', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    const r = parseIcs(ics);
    expect(r.holidays.map((h) => [h.date, h.name])).toEqual([
      ['2026-11-03', 'Melbourne Cup'],
      ['2026-12-25', 'Christmas, Boxing'],
      ['2026-12-26', 'Christmas, Boxing'],
    ]);
  });

  it('reads spreadsheets with Date / Name / Closed columns', () => {
    const r = holidaysFromSheet([
      ['Public holidays Victoria'],
      ['Fecha', 'Nombre', 'Closed'],
      ['25/12/2026', 'Christmas Day', 'Yes'],
      ['3/11/2026', 'Melbourne Cup', ''],
      ['bad', 'Oops', ''],
    ]);
    expect(r.holidays).toEqual([
      { date: '2026-12-25', name: 'Christmas Day', closed: true, closedSet: true },
      { date: '2026-11-03', name: 'Melbourne Cup', closed: false, closedSet: false },
    ]);
    expect(r.errors).toHaveLength(1);
  });

  it('finds the date column without headers', () => {
    const r = holidaysFromSheet([['2026-01-01', "New Year's Day"], ['2026-01-26', 'Australia Day']]);
    expect(r.holidays.map((h) => h.date)).toEqual(['2026-01-01', '2026-01-26']);
  });

  it('merges by date and keeps closed flags unless the file sets them', () => {
    const existing = [{ date: '2026-12-25', name: 'Xmas', closed: true }];
    const r = mergeHolidays(existing, [
      { date: '2026-12-25', name: 'Christmas Day', closed: false },
      { date: '2026-12-26', name: 'Boxing Day', closed: false },
    ]);
    expect(r).toEqual({
      holidays: [
        { date: '2026-12-25', name: 'Christmas Day', closed: true },
        { date: '2026-12-26', name: 'Boxing Day', closed: false },
      ],
      added: 1,
      updated: 1,
    });
  });
});
