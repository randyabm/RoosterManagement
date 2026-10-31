import { describe, expect, it } from 'vitest';
import { applyCommand, type Command } from '../src/domain/commands';
import { demoData } from '../src/domain/seed';
import type { User } from './auth';
import { notificationsFor } from './notify';

const randy = (role: User['role']): User => ({ id: 'usr_randy', email: 'r@example.test', name: 'Randy', role, active: true, employeeId: 'emp_lucas', phone: null, accountRole: 'admin' });
const days = [0, 1, 2, 3, 4, 5, 6].map(() => ({ available: true }));

describe('who hears about a change', () => {
  it('tells your staff profiles about what you did as an employee, but not about your own staff actions', () => {
    const before = demoData();
    const command: Command = { type: 'requestAvailability', availability: days };
    const { data: after, result } = applyCommand(before, command, { user: 'Randy', employeeId: 'emp_lucas' });
    const asEmployee = notificationsFor(command, before, after, result, randy('employee'));
    expect(asEmployee[0].to).toEqual({ roles: ['admin', 'manager'], except: undefined });
    const asAdmin = notificationsFor({ ...command, employeeId: 'emp_lucas' }, before, after, result, randy('admin'));
    expect(asAdmin[0].to.except).toBe('usr_randy');
  });
});
