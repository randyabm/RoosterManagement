import { KeyRound, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth, type Role, type User } from '../store/auth';
import { Badge, Button, Field, Modal } from '../components/ui';

const ROLE_INFO: Record<Role, string> = {
  admin: 'Everything, including settings, users and importing/clearing data',
  manager: 'Builds rosters, records incidents, manages staff, positions and leave',
  viewer: 'Read only',
};

export function AccountSection() {
  const user = useAuth((a) => a.user)!;
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="mb-1 text-sm font-semibold text-slate-900">Your account</h2>
      <p className="mb-4 text-xs text-slate-500">
        {user.name} · {user.email} · <Badge color="blue">{user.role}</Badge> — your name is stamped on everything you record.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Current password">
          <input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />
        </Field>
        <Field label="New password (8+ characters)">
          <input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" />
        </Field>
        <Button
          disabled={!current || next.length < 8}
          onClick={async () => {
            try {
              await api('/api/auth/password', { current, next });
              setMsg({ ok: true, text: 'Password changed.' });
              setCurrent('');
              setNext('');
            } catch (e) {
              setMsg({ ok: false, text: (e as Error).message });
            }
          }}
        >
          <KeyRound size={14} /> Change password
        </Button>
      </div>
      {msg && <p className={`mt-2 text-xs ${msg.ok ? 'text-emerald-600' : 'text-red-600'}`}>{msg.text}</p>}
    </section>
  );
}

export function UsersSection() {
  const me = useAuth((a) => a.user)!;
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
      <table className="w-full text-sm">
        <tbody>
          {users.map((u) => (
            <tr key={u.id} className={`border-t border-slate-100 first:border-t-0 ${u.active ? '' : 'opacity-50'}`}>
              <td className="py-2 pr-2">
                <div className="font-medium text-slate-900">{u.name}</div>
                <div className="text-xs text-slate-500">{u.email}</div>
              </td>
              <td className="py-2 pr-2">
                <select value={u.role} disabled={u.id === me.id} onChange={(e) => patch(u.id, { role: e.target.value })} title={ROLE_INFO[u.role]}>
                  <option value="admin">Admin</option>
                  <option value="manager">Manager</option>
                  <option value="viewer">Viewer</option>
                </select>
              </td>
              <td className="py-2 text-right">
                {u.id !== me.id && (
                  <div className="flex justify-end gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        const pw = prompt(`New password for ${u.name} (8+ characters)`);
                        if (pw) void patch(u.id, { password: pw });
                      }}
                    >
                      Reset password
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

function AddUserModal({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const [form, setForm] = useState({ name: '', email: '', role: 'manager' as Role, password: '' });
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
            disabled={!form.name.trim() || !form.email.includes('@') || form.password.length < 8}
            onClick={async () => {
              try {
                await api('/api/users', form);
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
            <option value="manager">Manager</option>
            <option value="viewer">Viewer</option>
            <option value="admin">Admin</option>
          </select>
        </Field>
        <Field label="Temporary password" hint="8+ characters; they can change it in Settings">
          <input type="text" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="off" />
        </Field>
      </div>
      {error && <p className="mt-3 text-xs text-red-600">{error}</p>}
    </Modal>
  );
}
