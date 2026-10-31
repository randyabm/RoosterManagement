import { mondayOf, periodStartFor, todayISO, addDays } from './dates';
import { generateRoster } from './generator';
import { normalizePhone } from './phone';
import type { AppData, DayAvailability, Employee, Position, Settings, Weekday } from './types';

const ALL: Weekday[] = [0, 1, 2, 3, 4, 5, 6];
const allDays = (): DayAvailability[] => ALL.map(() => ({ available: true }));
const only = (days: Weekday[], from?: string, to?: string): DayAvailability[] =>
  ALL.map((d) => (days.includes(d) ? { available: true, from, to } : { available: false }));

export const PALETTE = ['#2563eb', '#16a34a', '#db2777', '#ea580c', '#7c3aed', '#0891b2', '#ca8a04', '#dc2626', '#4f46e5', '#059669', '#9333ea', '#0d9488', '#be123c', '#65a30d'];

function positions(): Position[] {
  return [
    {
      id: 'pos_sup', name: 'Supervisor', supervises: true, color: '#7c3aed', priority: 1, active: true,
      shifts: [
        { id: 'tpl_sup_am', name: 'Opening', start: '06:00', end: '14:00', breakMinutes: 30, days: ALL, headcount: 1 },
        { id: 'tpl_sup_pm', name: 'Closing', start: '14:00', end: '22:00', breakMinutes: 30, days: [4, 5], headcount: 1 },
      ],
    },
    {
      id: 'pos_bar', name: 'Barista', color: '#b45309', priority: 1, active: true,
      shifts: [
        { id: 'tpl_bar_am', name: 'Morning', start: '06:00', end: '14:00', breakMinutes: 30, days: ALL, headcount: 1 },
        { id: 'tpl_bar_mid', name: 'Mid', start: '09:00', end: '15:00', breakMinutes: 30, days: [4, 5, 6], headcount: 1 },
      ],
    },
    {
      id: 'pos_chef', name: 'Chef', color: '#dc2626', priority: 1, active: true,
      shifts: [{ id: 'tpl_chef', name: 'Kitchen', start: '07:00', end: '15:00', breakMinutes: 30, days: ALL, headcount: 1 }],
    },
    {
      id: 'pos_kh', name: 'Kitchen Hand', color: '#ea580c', priority: 2, active: true,
      shifts: [{ id: 'tpl_kh', name: 'Day', start: '08:00', end: '14:00', breakMinutes: 30, days: ALL, headcount: 1 }],
    },
    {
      id: 'pos_foh', name: 'Front of House', color: '#0891b2', priority: 2, active: true,
      shifts: [
        { id: 'tpl_foh_bf', name: 'Breakfast', start: '07:00', end: '12:00', breakMinutes: 0, days: ALL, headcount: 1 },
        { id: 'tpl_foh_lu', name: 'Lunch', start: '11:00', end: '16:00', breakMinutes: 0, days: ALL, headcount: 1 },
        { id: 'tpl_foh_we', name: 'Weekend support', start: '10:00', end: '15:00', breakMinutes: 0, days: [5, 6], headcount: 1 },
      ],
    },
    {
      id: 'pos_cln', name: 'Cleaner', color: '#64748b', priority: 3, active: true,
      shifts: [{ id: 'tpl_cln', name: 'Afternoon', start: '15:00', end: '18:00', breakMinutes: 0, days: [0, 1, 2, 3, 4, 5], headcount: 1 }],
    },
  ];
}

function employees(): Employee[] {
  const e = (p: Partial<Employee> & Pick<Employee, 'id' | 'name' | 'contractType' | 'skills'>, i: number): Employee => ({
    color: PALETTE[i % PALETTE.length],
    contractedHours: p.contractType === 'full_time' ? 38 : 0,
    maxDaysWeek: 5,
    availability: allDays(),
    active: true,
    ...p,
    // Stored like every other mobile (E.164); written locally below for readability.
    phone: p.phone && (normalizePhone(p.phone) ?? p.phone),
  });
  return [
    { id: 'emp_sophie', name: 'Sophie Nguyen', contractType: 'full_time' as const, skills: ['pos_sup', 'pos_bar', 'pos_foh'], phone: '0412 345 678' },
    { id: 'emp_liam', name: "Liam O'Brien", contractType: 'full_time' as const, skills: ['pos_chef', 'pos_kh'], phone: '0423 111 222' },
    { id: 'emp_mateo', name: 'Mateo García', contractType: 'full_time' as const, skills: ['pos_bar', 'pos_foh', 'pos_sup'], phone: '0434 222 333' },
    { id: 'emp_priya', name: 'Priya Sharma', contractType: 'full_time' as const, skills: ['pos_chef', 'pos_kh'], phone: '0445 333 444' },
    { id: 'emp_emma', name: 'Emma Wilson', contractType: 'part_time' as const, contractedHours: 24, skills: ['pos_sup', 'pos_foh'], availability: only([0, 1, 2, 3, 4]), phone: '0456 444 555' },
    { id: 'emp_jack', name: 'Jack Thompson', contractType: 'part_time' as const, contractedHours: 20, skills: ['pos_bar', 'pos_foh'], phone: '0467 555 666' },
    { id: 'emp_aiko', name: 'Aiko Tanaka', contractType: 'part_time' as const, contractedHours: 16, skills: ['pos_kh', 'pos_cln'], phone: '0478 666 777' },
    { id: 'emp_lucas', name: 'Lucas Silva', contractType: 'casual' as const, skills: ['pos_bar', 'pos_foh', 'pos_cln'], student: { breaks: [{ start: '2026-11-23', end: '2027-02-28', note: 'Summer break' }] }, notes: 'Student visa', phone: '0489 777 888' },
    { id: 'emp_chloe', name: 'Chloe Martin', contractType: 'casual' as const, skills: ['pos_foh', 'pos_kh'], maxHoursWeek: 25, availability: only([2, 3, 4, 5, 6]), phone: '0490 888 999' },
    { id: 'emp_noah', name: 'Noah Kim', contractType: 'casual' as const, skills: ['pos_chef', 'pos_kh'], availability: only([4, 5, 6]), phone: '0401 999 000' },
    { id: 'emp_isabella', name: 'Isabella Rossi', contractType: 'casual' as const, skills: ['pos_foh', 'pos_bar'], availability: only(ALL, '09:00', '22:00'), phone: '0402 123 456' },
    { id: 'emp_ethan', name: 'Ethan Brown', contractType: 'casual' as const, skills: ['pos_cln', 'pos_kh', 'pos_bar'], phone: '0403 234 567' },
    { id: 'emp_olivia', name: 'Olivia Davies', contractType: 'casual' as const, skills: ['pos_sup', 'pos_foh', 'pos_bar'], maxHoursWeek: 20, phone: '0404 345 678' },
    { id: 'emp_diego', name: 'Diego Fernández', contractType: 'casual' as const, skills: ['pos_foh', 'pos_cln', 'pos_bar'], student: { breaks: [], visaExpiry: '2027-03-31' }, notes: 'Student visa', phone: '0405 456 789' },
  ].map((p, i) => e(p, i));
}

export function defaultContractRules(): Settings['contractRules'] {
  return {
    full_time: { ordinaryHoursWeek: 38, ordinaryFromContract: true, maxOvertimeWeek: 10 },
    part_time: { ordinaryHoursWeek: 38, ordinaryFromContract: false, maxOvertimeWeek: 10 },
    casual: { ordinaryHoursWeek: 38, ordinaryFromContract: false, maxOvertimeWeek: 10 },
  };
}

export function emptyData(): AppData {
  return {
    settings: {
      businessName: 'My business',
      periodAnchor: mondayOf(todayISO()),
      periodDays: 14,
      minRestHours: 10,
      maxShiftsPerDay: 1,
      casualDefaultMaxWeek: 38,
      extraHoursBeforeCasuals: false,
      maxConsecutiveDays: 6,
      sickCertificateDays: 2,
      contractRules: defaultContractRules(),
    },
    employees: [],
    positions: [],
    recurring: [],
    leaves: [],
    shifts: [],
    holidays: [],
    incidents: [],
    versions: [],
  };
}

export function demoData(): AppData {
  const today = todayISO();
  const anchor = '2026-10-19';
  const ps = periodStartFor(today, anchor, 14);
  const now = new Date().toISOString();
  const data: AppData = {
    ...emptyData(),
    settings: { ...emptyData().settings, businessName: 'Harbour Café', periodAnchor: anchor },
    positions: positions(),
    employees: employees(),
    recurring: [
      { id: 'rec_1', employeeId: 'emp_sophie', positionId: 'pos_sup', templateId: 'tpl_sup_am', days: [0, 1, 2, 3, 4], from: anchor, note: 'Weekday opening supervisor' },
      { id: 'rec_2', employeeId: 'emp_liam', positionId: 'pos_chef', templateId: 'tpl_chef', days: [0, 1, 2, 3, 4], from: anchor },
      { id: 'rec_3', employeeId: 'emp_aiko', positionId: 'pos_cln', templateId: 'tpl_cln', days: [0, 2, 4], from: anchor },
    ],
    leaves: [
      { id: 'lv_1', employeeId: 'emp_mateo', type: 'annual', start: addDays(ps, 8), end: addDays(ps, 10), note: 'Holiday trip', createdAt: now },
      { id: 'lv_2', employeeId: 'emp_chloe', type: 'unavailable', start: addDays(ps, 12), end: addDays(ps, 12), note: 'Exam', createdAt: now },
      { id: 'lv_3', employeeId: 'emp_priya', type: 'annual', start: addDays(ps, 21), end: addDays(ps, 25), createdAt: now },
    ],
    holidays: [
      { date: '2026-12-25', name: 'Christmas Day', closed: true },
      { date: '2026-12-26', name: 'Boxing Day', closed: false },
      { date: '2026-12-28', name: 'Boxing Day (additional)', closed: false },
      { date: '2027-01-01', name: "New Year's Day", closed: true },
      { date: '2027-01-26', name: 'Australia Day', closed: false },
    ],
  };
  data.shifts = generateRoster(data, ps).shifts;
  // The current fortnight starts out published, so changes from now on are tracked as incidents.
  const end = addDays(ps, 13);
  data.versions = [
    { id: 'ver_demo', periodStart: ps, version: 1, publishedAt: `${ps}T08:00:00.000Z`, publishedBy: 'Demo', shifts: data.shifts.filter((s) => s.date >= ps && s.date <= end).map((s) => ({ ...s })) },
  ];
  data.incidents = [{ id: 'inc_demo', at: `${ps}T08:00:00.000Z`, date: ps, type: 'roster', summary: 'Roster published (version 1)', recordedBy: 'Demo' }];
  return data;
}
