import { CalendarClock, ChevronRight, ShieldCheck } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { ROLE_INFO, ROLE_LABEL, type Role } from '../domain/permissions';
import { profilesOf, useAuth, type CodeStep } from '../store/auth';
import { Button, Field } from '../components/ui';

type Mode = 'employee' | 'staff';
const MODE_KEY = 'signInMode';

/** The sign-in this browser used last, so a manager's computer opens on the staff form. */
function savedMode(): Mode {
  try {
    return localStorage.getItem(MODE_KEY) === 'staff' ? 'staff' : 'employee';
  } catch {
    return 'employee';
  }
}

function saveMode(m: Mode) {
  try {
    localStorage.setItem(MODE_KEY, m);
  } catch {
    // Private windows may block storage; the default is fine.
  }
}

/**
 * Sign-in, first-run setup (creates the first admin), or a message when the API can't be reached.
 * Employees sign in with their mobile and a code by SMS; staff with email, password and (on a new device) a code.
 */
export function AuthScreen() {
  const status = useAuth((a) => a.status);
  const [mode, setMode] = useState<Mode>(savedMode);
  const [form, setForm] = useState({ name: '', email: '', password: '', demo: true });
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Set once a code was sent by SMS.
  const [codeStep, setCodeStep] = useState<CodeStep | null>(null);
  const [code, setCode] = useState('');
  const setup = status === 'setup';
  const staff = setup || mode === 'staff';

  // The API may still be starting (e.g. right after `npm run dev`): keep retrying quietly.
  useEffect(() => {
    if (status !== 'offline') return;
    const t = setInterval(() => void useAuth.getState().check(), 3000);
    return () => clearInterval(t);
  }, [status]);

  const switchMode = (m: Mode) => {
    setMode(m);
    saveMode(m);
    setCodeStep(null);
    setCode('');
    setError(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const a = useAuth.getState();
      if (!staff) {
        if (codeStep) await a.verifyPhoneLogin(code);
        else setCodeStep(await a.phoneLogin(phone));
      } else if (codeStep) {
        if (setup) await a.setup(form.name, form.email, form.password, form.demo, code);
        else await a.verifyLogin(code);
      } else {
        setCodeStep(setup ? await a.setup(form.name, form.email, form.password, form.demo) : await a.login(form.email, form.password));
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const signingIn = status === 'login' || setup;

  return (
    <div className="flex min-h-full items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="mb-5 flex items-center gap-2">
            <CalendarClock className="text-blue-600" size={24} />
            <div className="text-lg font-bold text-slate-900">Roster Manager</div>
            {signingIn && staff && !setup && (
              <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                <ShieldCheck size={12} /> Staff
              </span>
            )}
          </div>
          {status === 'profile' && <ProfilePicker />}
          {status === 'loading' && <p className="text-sm text-slate-500">Connecting…</p>}
          {status === 'offline' && (
            <div className="space-y-3 text-sm text-slate-600">
              <p>Can't reach the server. Make sure the API is running (<code>npm run dev</code>) and the database is up (<code>npm run db:up</code>).</p>
              <Button onClick={() => void useAuth.getState().check()}>Try again</Button>
            </div>
          )}
          {signingIn && codeStep && (
            <form onSubmit={submit} className="space-y-3">
              <p className="text-sm text-slate-600">
                {!staff
                  ? 'If this number is registered, we sent'
                  : setup
                    ? 'To confirm it is you, we sent'
                    : 'New device: we sent'}{' '}
                a 6-digit code by SMS to <span className="font-medium text-slate-900">{codeStep.phone}</span>.
              </p>
              <Field label="Code">
                <input
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                  placeholder="123456"
                  autoFocus
                  required
                />
              </Field>
              {codeStep.devCode && <p className="text-xs text-amber-700">No SMS service is set up (development): the code is {codeStep.devCode}.</p>}
              {error && <p className="text-sm text-red-600">{error}</p>}
              <Button type="submit" variant="primary" className="w-full" disabled={busy || code.length !== 6}>
                {setup ? 'Create admin account' : 'Sign in'}
              </Button>
              <Button className="w-full" variant="ghost" onClick={() => (setCodeStep(null), setCode(''), setError(null))}>
                Back
              </Button>
            </form>
          )}
          {signingIn && !codeStep && !staff && (
            <form onSubmit={submit} className="space-y-3">
              <p className="text-sm text-slate-600">Enter your mobile number and we'll text you a code to sign in.</p>
              <Field label="Mobile number">
                <input type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0412 345 678" autoFocus required />
              </Field>
              {error && <p className="text-sm text-red-600">{error}</p>}
              <Button type="submit" variant="primary" className="w-full" disabled={busy || !phone.trim()}>
                Send code
              </Button>
            </form>
          )}
          {signingIn && !codeStep && staff && (
            <form onSubmit={submit} className="space-y-3">
              {setup && <p className="text-sm text-slate-600">First run: create the admin account.</p>}
              {setup && (
                <Field label="Your name">
                  <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus required />
                </Field>
              )}
              <Field label="Email">
                <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} autoComplete="username" autoFocus={!setup} required />
              </Field>
              <Field label="Password" hint={setup ? 'At least 8 characters' : undefined}>
                <input
                  type="password"
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  autoComplete={setup ? 'new-password' : 'current-password'}
                  minLength={setup ? 8 : undefined}
                  required
                />
              </Field>
              {setup && (
                <label className="flex items-center gap-2 text-sm text-slate-600">
                  <input type="checkbox" checked={form.demo} onChange={(e) => setForm({ ...form, demo: e.target.checked })} /> Start with demo data
                </label>
              )}
              {error && <p className="text-sm text-red-600">{error}</p>}
              <Button type="submit" variant="primary" className="w-full" disabled={busy}>
                {setup ? 'Create admin account' : 'Sign in'}
              </Button>
            </form>
          )}
        </div>
        {status === 'login' && (
          <div className="mt-4 text-center">
            <button
              type="button"
              onClick={() => switchMode(staff ? 'employee' : 'staff')}
              className="inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-900"
            >
              {staff ? (
                '← Employee sign-in'
              ) : (
                <>
                  <ShieldCheck size={14} /> Admin &amp; staff sign-in
                </>
              )}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** For people with more than one profile (e.g. Admin and Employee): which menus to work with. */
function ProfilePicker() {
  const user = useAuth((a) => a.user);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Role | null>(null);
  if (!user) return null;
  const pick = async (role: Role) => {
    setBusy(role);
    setError(null);
    try {
      await useAuth.getState().chooseProfile(role);
    } catch (err) {
      setError((err as Error).message);
      setBusy(null);
    }
  };
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600">
        Hi {user.name.split(' ')[0]}. Which profile do you want to use?
      </p>
      <div className="space-y-2">
        {profilesOf(user).map((r) => (
          <button
            key={r}
            type="button"
            disabled={!!busy}
            onClick={() => void pick(r)}
            className={`flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition hover:border-blue-400 hover:bg-blue-50 disabled:opacity-60 ${
              r === user.role ? 'border-blue-300' : 'border-slate-200'
            }`}
          >
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-slate-900">{ROLE_LABEL[r]}</div>
              <div className="text-xs text-slate-500">{r === 'employee' ? 'Your own shifts, sick reports and shift offers' : ROLE_INFO[r]}</div>
            </div>
            <ChevronRight size={16} className="shrink-0 text-slate-400" />
          </button>
        ))}
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button type="button" onClick={() => void useAuth.getState().logout()} className="w-full text-center text-xs text-slate-500 hover:text-slate-900">
        Sign out
      </button>
    </div>
  );
}
