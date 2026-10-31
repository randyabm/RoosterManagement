import { Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { ROLE_INFO, ROLE_LABEL, ROLES } from '../domain/permissions';
import { formatPhone, normalizePhone } from '../domain/phone';
import type { Employee } from '../domain/types';
import { useAuth, type Role, type User as AuthUser } from '../store/auth';

/** A user as admins see them: `mobile` is the number on file, `phone` only once it is verified. */
type User = AuthUser & { mobile?: string | null };
import { useData } from '../store/hooks';
import { Badge, Button, Field, Modal } from '../components/ui';

function RoleOptions() {
  return (
    <>
      {ROLES.map((r) => (
        <option key={r} value={r}>
          {ROLE_LABEL[r]}
        </option>
      ))}
    </>
  );
}

/** Employee records that don't have an account yet (plus the one already linked to this user). */
function EmployeeOptions({ employees, users, current, none }: { employees: Employee[]; users: User[]; current?: string | null; none?: string }) {
  const taken = new Set(users.map((u) => u.employeeId).filter((id) => id && id !== current));
  return (
    <>
      <option value="">{none ?? '— Choose employee —'}</option>
      {employees
        .filter((e) => e.active && !taken.has(e.id))
        .map((e) => (
          <option key={e.id} value={e.id}>
            {e.name}
          </option>
        ))}
    </>
  );
}

export function AccountSection() {
  const user = useAuth((a) => a.user)!;
  // Everyone signs in with their mobile and a code: there is no password to manage.
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="mb-1 text-sm font-semibold text-slate-900">Your account</h2>
      <p className="text-xs text-slate-500">
        {user.name}
        {user.role !== 'employee' && !user.email.endsWith('@phone.invalid') && ` · ${user.email}`}
        {user.phone && ` · ${formatPhone(user.phone)}`}
        {user.role !== 'employee' && (
          <>
            {' · '}
            <Badge color="blue">{user.role}</Badge>
          </>
        )}{' '}
        — you sign in with your mobile and a code we text you.
      </p>
    </section>
  );
}

export function UsersSection() {
  const me = useAuth((a) => a.user)!;
  const { employees } = useData();
  const [users, setUsers] = useState<User[]>([]);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reload = () => api<User[]>('/api/users').then(setUsers, (e) => setError((e as Error).message));
  useEffect(() => {
    void reload();
  }, []);
  const patch = async (id: string, body: object) => {
    try {
      setError(null);
      await api(`/api/users/${id}`, body, 'PATCH');
      await reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-slate-900">Users</h2>
        <Button size="sm" onClick={() => setAdding(true)}>
          <Plus size={13} /> Add user
        </Button>
      </div>
      <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <tbody>
          {users.map((u) => (
            <tr key={u.id} className={`border-t border-slate-100 first:border-t-0 ${u.active ? '' : 'opacity-50'}`}>
              <td className="py-2 pr-2">
                <div className="font-medium text-slate-900">{u.name}</div>
                <div className="text-xs text-slate-500">
                  {/* Accounts made at a first mobile sign-in have no real email. */}
                  {u.email.endsWith('@phone.invalid') ? 'Created at first sign-in' : u.email}
                </div>
                <div className="text-xs">
                  {u.mobile ? (
                    <span className={u.phone ? 'text-slate-500' : 'text-amber-700'} title={u.phone ? 'Verified' : 'Verified at their first sign-in'}>
                      {formatPhone(u.mobile)}
                      {!u.phone && ' · not verified yet'}
                    </span>
                  ) : (
                    <span className="text-red-600">No mobile: can&apos;t sign in</span>
                  )}
                </div>
              </td>
              <td className="py-2 pr-2">
                <select value={u.role} disabled={u.id === me.id} onChange={(e) => patch(u.id, { role: e.target.value })} title={ROLE_INFO[u.role]}>
                  <RoleOptions />
                </select>
              </td>
              <td className="py-2 pr-2">
                {u.role !== 'viewer' && (
                  <select
                    value={u.employeeId ?? ''}
                    onChange={(e) => patch(u.id, { employeeId: e.target.value || null })}
                    className={u.employeeId || u.role !== 'employee' ? '' : 'border-amber-400'}
                    title={u.role === 'employee' ? 'The employee whose shifts this account sees' : 'Also works shifts: can sign in with the Employee profile too'}
                  >
                    <EmployeeOptions employees={employees} users={users} current={u.employeeId} none={u.role === 'employee' ? undefined : 'No employee profile'} />
                  </select>
                )}
              </td>
              <td className="py-2 text-right">
                {u.id !== me.id && (
                  <div className="flex justify-end gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        const m = prompt(`Mobile for ${u.name} (they sign in with it)`, u.mobile ? formatPhone(u.mobile) : '');
                        if (m) void patch(u.id, { phone: m });
                      }}
                    >
                      {u.mobile ? 'Change mobile' : 'Add mobile'}
                    </Button>
                    <Button size="sm" variant={u.active ? 'danger' : 'secondary'} onClick={() => patch(u.id, { active: !u.active })}>
                      {u.active ? 'Deactivate' : 'Reactivate'}
                    </Button>
                  </div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      <ul className="mt-3 space-y-0.5 text-[11px] text-slate-500">
        {Object.entries(ROLE_INFO).map(([r, t]) => (
          <li key={r}>
            <b className="capitalize">{r}</b>: {t}
          </li>
        ))}
      </ul>
      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
      {adding && (
        <AddUserModal
          users={users}
          onClose={() => setAdding(false)}
          onAdded={() => {
            setAdding(false);
            void reload();
          }}
        />
      )}
    </section>
  );
}

function AddUserModal({ users, onClose, onAdded }: { users: User[]; onClose: () => void; onAdded: () => void }) {
  const { employees } = useData();
  const [form, setForm] = useState({ name: '', email: '', role: 'supervisor' as Role, phone: '', employeeId: '' });
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal
      title="Add user"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!form.name.trim() || !form.email.includes('@') || !normalizePhone(form.phone) || (form.role === 'employee' && !form.employeeId)}
            onClick={async () => {
              try {
                await api('/api/users', { ...form, employeeId: form.role !== 'viewer' ? form.employeeId || null : null });
                onAdded();
              } catch (e) {
                setError((e as Error).message);
              }
            }}
          >
            Add user
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name">
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />
        </Field>
        <Field label="Email">
          <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </Field>
        <Field label="Role" hint={ROLE_INFO[form.role]}>
          <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
            <RoleOptions />
          </select>
        </Field>
        {form.role !== 'viewer' && (
          <Field
            label="Employee"
            hint={form.role === 'employee' ? "They will see this person's shifts and report their sick leave" : 'Optional: when they also work shifts, they can sign in as Employee too'}
          >
            <select
              value={form.employeeId}
              onChange={(e) => {
                const emp = employees.find((x) => x.id === e.target.value);
                setForm({ ...form, employeeId: e.target.value, name: form.name || emp?.name || '', email: form.email || emp?.email || '' });
              }}
            >
              <EmployeeOptions employees={employees} users={users} none={form.role === 'employee' ? undefined : 'No employee profile'} />
            </select>
          </Field>
        )}
        <Field label="Mobile" hint="They sign in with it: we text them a code">
          <input type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="0412 345 678" autoComplete="off" />
        </Field>
      </div>
      {error && <p className="mt-3 text-xs text-red-600">{error}</p>}
    </Modal>
  );
}
