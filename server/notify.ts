import { describeAvailability } from '../src/domain/availability';
import { shiftName } from '../src/domain/shiftName';
import type { Command } from '../src/domain/commands';
import { addDays, fmtDay, fmtShort, todayISO } from '../src/domain/dates';
import { LEAVE_INFO } from '../src/domain/rules';
import { routeToSupervisors } from '../src/domain/supervision';
import type { AppData, CourseBreak, ISODate, Shift } from '../src/domain/types';
import type { User } from './auth';
import type { Audience, PushMessage } from './push';
import type { NotificationKind, NotificationLink } from './staffNotifications';

const STAFF: Audience['roles'] = ['admin', 'manager', 'supervisor'];

/**
 * A push notification; with `sms`, people in the audience with a verified mobile also get that text by SMS.
 * Staff notifications with a `kind` are also kept for the bell in the app.
 */
export interface Notification {
  to: Audience;
  message: PushMessage;
  sms?: string;
  kind?: NotificationKind;
  link?: NotificationLink;
  /** Held until then (news for the next supervisor outside supervision hours). */
  deliverAt?: string;
}

/**
 * The notifications a command should trigger: absences go to the people who cover them,
 * offers go to the employees offered the shift, and employees hear about their own roster changes.
 * Only messages for one person's own shifts go by SMS too.
 */
export function notificationsFor(command: Command, before: AppData, after: AppData, result: unknown, user: User, now = new Date()): Notification[] {
  const name = (id?: string | null) => after.employees.find((e) => e.id === id)?.name ?? 'Someone';
  const position = (x: Shift) => shiftName(after.positions, x);
  const where = (x: Shift) => `${position(x)} · ${fmtDay(x.date)} ${x.start}–${x.end}`;
  const shiftBefore = (id: string) => before.shifts.find((x) => x.id === id);
  // People aren't told about what they did themselves, except as an employee: then their staff profiles hear about it too.
  const notMe = user.role === 'employee' ? undefined : user.id;
  const staff = (message: PushMessage, kind: NotificationKind, link?: NotificationLink): Notification => ({ to: { roles: STAFF, except: notMe }, message, kind, link });
  /**
   * News about particular shifts: admins and managers always hear; of the supervisors, the one on duty for those
   * shifts (or, outside supervision hours, the next one, a while before their shift). Everyone if nobody fits.
   */
  const aboutShifts = (shifts: Shift[], message: PushMessage, kind: NotificationKind, link?: NotificationLink): Notification[] => {
    const route = routeToSupervisors(after, shifts, now);
    if (!route) return [staff(message, kind, link)];
    return [
      { to: { roles: ['admin', 'manager'], except: notMe }, message, kind, link },
      { to: { employeeIds: route.employeeIds, except: notMe }, message, kind, link, ...(route.deliverAt ? { deliverAt: route.deliverAt } : {}) },
    ];
  };

  switch (command.type) {
    case 'reportSick': {
      const r = result as { leaveId: string; vacated: string[] };
      const leave = after.leaves.find((l) => l.id === r.leaveId);
      if (!leave) return [];
      const range = leave.start === leave.end ? fmtDay(leave.start) : `${fmtDay(leave.start)} → ${fmtDay(leave.end)}`;
      const message = {
        title: `${name(leave.employeeId)} is sick — ${range}`,
        body: r.vacated.length ? `${r.vacated.length} shift${r.vacated.length === 1 ? '' : 's'} to cover` : 'No shifts affected',
        url: '/',
        tag: `absence-${leave.id}`,
      };
      const vacated = r.vacated.map((id) => after.shifts.find((x) => x.id === id)).filter((x) => !!x);
      // Each day's supervisor hears about their day.
      const days = [...new Set(vacated.map((x) => x.date))].sort();
      if (!days.length) return [staff(message, 'sick', { view: 'roster', date: leave.start })];
      return days.flatMap((d, i) => {
        const today = vacated.filter((x) => x.date === d);
        const list = aboutShifts(today, message, 'sick', { view: 'roster', date: d, shiftId: today[0].id });
        // Admins and managers get the news once.
        return i === 0 ? list : list.filter((n) => !n.to.roles?.includes('admin'));
      });
    }
    case 'requestAvailability': {
      const { from } = result as { from: ISODate };
      const emp = after.employees.find((e) => e.id === (user.role === 'employee' ? user.employeeId : command.employeeId));
      return [
        {
          to: { roles: ['admin', 'manager'], except: notMe },
          message: {
            title: `${emp?.name ?? 'An employee'} changed their availability`,
            body: `${from <= todayISO() ? 'From today' : `From ${fmtDay(from)}`}: ${describeAvailability(command.availability)}`,
            url: '/',
            tag: `availability-${emp?.id}`,
          },
          kind: 'availability',
          link: { view: 'employees', employeeId: emp?.id },
        },
      ];
    }
    case 'reportCourseBreak': {
      const b = result as CourseBreak;
      const emp = after.employees.find((e) => e.id === (user.role === 'employee' ? user.employeeId : command.employeeId));
      return [
        staff({
          title: `${emp?.name ?? 'A student'} reported a course break`,
          body: `${fmtDay(b.start)} → ${fmtDay(b.end)}${b.note ? ` (${b.note})` : ''}: no student visa limit on those days`,
          url: '/',
          tag: `break-${emp?.id}-${b.start}`,
        }, 'course_break', { view: 'employees', employeeId: emp?.id }),
      ];
    }
    case 'reportAbsence': {
      const x = shiftBefore(command.shiftId);
      const vacated = result as string[];
      if (!x?.employeeId) return [];
      return aboutShifts(
        [x],
        {
          title: `${name(x.employeeId)} — ${LEAVE_INFO[command.leaveType].label}`,
          body: `${vacated.length} shift${vacated.length === 1 ? '' : 's'} to cover, from ${where(x)}`,
          url: '/',
          tag: `absence-${x.id}`,
        },
        'absence',
        { view: 'roster', date: x.date, shiftId: x.id },
      );
    }
    case 'reportNoShow': {
      const x = shiftBefore(command.shiftId);
      if (!x?.employeeId) return [];
      return aboutShifts([x], { title: `No-show: ${name(x.employeeId)}`, body: `${where(x)} needs cover`, url: '/', tag: `noshow-${x.id}` }, 'no_show', { view: 'roster', date: x.date, shiftId: x.id });
    }
    case 'offerShift': {
      const x = after.shifts.find((s) => s.id === command.shiftId);
      if (!x?.offer) return [];
      return [
        {
          to: { employeeIds: x.offer.to },
          message: { title: 'Shift available', body: `${where(x)} — tap to accept or decline`, url: '/', tag: `offer-${x.id}` },
          sms: `Roster: shift available — ${where(x)}. Open the app to accept or decline.`,
        },
      ];
    }
    case 'acceptOffer': {
      const x = after.shifts.find((s) => s.id === command.shiftId);
      if (!x) return [];
      return aboutShifts([x], { title: `${name(x.employeeId)} took the offered shift`, body: where(x), url: '/', tag: `offer-${x.id}` }, 'offer_taken', { view: 'roster', date: x.date, shiftId: x.id });
    }
    case 'assign':
    case 'applyMove': {
      // Tell the person who now has the shift.
      const id = command.type === 'assign' ? command.shiftId : command.vacantShiftId;
      const x = after.shifts.find((s) => s.id === id);
      const prev = shiftBefore(id);
      if (!x?.employeeId || prev?.employeeId === x.employeeId) return [];
      return [
        {
          to: { employeeIds: [x.employeeId], except: user.id },
          message: { title: 'New shift for you', body: where(x), url: '/', tag: `shift-${x.id}` },
          sms: `Roster: new shift for you — ${where(x)}.`,
        },
      ];
    }
    case 'publish': {
      const end = addDays(command.periodStart, after.settings.periodDays - 1);
      const people = [...new Set(after.shifts.filter((s) => s.date >= command.periodStart && s.date <= end && s.employeeId).map((s) => s.employeeId!))];
      if (!people.length) return [];
      return [
        {
          to: { employeeIds: people },
          message: { title: 'Your roster is out', body: `Shifts for ${fmtShort(command.periodStart)} – ${fmtShort(end)} are published`, url: '/', tag: `roster-${command.periodStart}` },
        },
      ];
    }
    default:
      return [];
  }
}
