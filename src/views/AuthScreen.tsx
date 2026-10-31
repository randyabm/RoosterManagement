import { CalendarClock, ChevronRight } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { ROLE_INFO, ROLE_LABEL, type Role } from '../domain/permissions';
import { profilesOf, useAuth, type CodeStep } from '../store/auth';
import { Button, Field } from '../components/ui';

/**
 * Sign-in (everyone: their mobile and a code by SMS, or their PIN on a device that passed the code before),
 * the offer to set a PIN after a code, first-run setup (creates the first admin), the profile
 * picker for people with more than one profile, or a message when the API can't be reached.
 */
export function AuthScreen() {
  const status = useAuth((a) => a.status);
  const [form, setForm] = useState({ name: '', email: '', demo: true });
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Set once a code was sent by SMS.
  const [codeStep, setCodeStep] = useState<CodeStep | null>(null);
  const [code, setCode] = useState('');
  // Asked for a code because the PIN was forgotten: offer to set a new one after it.
  const [forgot, setForgot] = useState(false);
  const setup = status === 'setup';

  // The API may still be starting (e.g. right after `npm run dev`): keep retrying quietly.
  useEffect(() => {
    if (status !== 'offline') return;
    const t = setInterval(() => void useAuth.getState().check(), 3000);
    return () => clearInterval(t);
  }, [status]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const a = useAuth.getState();
      if (setup) {
        if (codeStep) await a.setup(form.name, form.email, phone, form.demo, code);
        else setCodeStep(await a.setup(form.name, form.email, phone, form.demo));
      } else if (codeStep?.pin) await a.pinLogin(phone, code);
      else if (codeStep) await a.verifyPhoneLogin(code, forgot);
      else setCodeStep(await a.phoneLogin(phone));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  /** Forgotten PIN: a code by SMS instead. */
  const textCode = async () => {
    setBusy(true);
    setError(null);
    try {
      setCodeStep(await useAuth.getState().phoneLogin(phone, true));
      setForgot(true);
      setCode('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const back = () => (setCodeStep(null), setCode(''), setError(null), setForgot(false));

  const signingIn = status === 'login' || setup;

  return (
    <div className="flex min-h-full items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="mb-5 flex items-center gap-2">
          <CalendarClock className="text-blue-600" size={24} />
          <div className="text-lg font-bold text-slate-900">Roster Manager</div>
        </div>
        {status === 'profile' && <ProfilePicker />}
        {status === 'pin' && <CreatePin />}
        {status === 'loading' && <p className="text-sm text-slate-500">Connecting…</p>}
        {status === 'offline' && (
          <div className="space-y-3 text-sm text-slate-600">
            <p>Can't reach the server. Make sure the API is running (<code>npm run dev</code>) and the database is up (<code>npm run db:up</code>).</p>
            <Button onClick={() => void useAuth.getState().check()}>Try again</Button>
          </div>
        )}
        {signingIn && codeStep?.pin && (
          <form onSubmit={submit} className="space-y-3">
            <p className="text-sm text-slate-600">
              Enter your PIN for <span className="font-medium text-slate-900">{codeStep.phone}</span>.
            </p>
            <Field label="PIN">
              <input
                type="password"
                inputMode="numeric"
                autoComplete="current-password"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                placeholder="••••••"
                autoFocus
                required
              />
            </Field>
            {error && <p className="text-sm text-red-600">{error}</p>}
            <Button type="submit" variant="primary" className="w-full" disabled={busy || code.length !== 6}>
              Sign in
            </Button>
            <Button className="w-full" variant="ghost" disabled={busy} onClick={() => void textCode()}>
              Forgot your PIN? Text me a code
            </Button>
            <Button className="w-full" variant="ghost" onClick={back}>
              Back
            </Button>
          </form>
        )}
        {signingIn && codeStep && !codeStep.pin && (
          <form onSubmit={submit} className="space-y-3">
            <p className="text-sm text-slate-600">
              {setup ? 'To confirm it is you, we sent' : 'If this number is registered, we sent'} a 6-digit code by SMS to{' '}
              <span className="font-medium text-slate-900">{codeStep.phone}</span>.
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
            <Button className="w-full" variant="ghost" onClick={back}>
              Back
            </Button>
          </form>
        )}
        {signingIn && !codeStep && (
          <form onSubmit={submit} className="space-y-3">
            <p className="text-sm text-slate-600">
              {setup ? 'First run: create the admin account. You will sign in with your mobile and a code we text you.' : "Enter your mobile number and we'll text you a code to sign in."}
            </p>
            {setup && (
              <>
                <Field label="Your name">
                  <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus required />
                </Field>
                <Field label="Email">
                  <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} autoComplete="email" required />
                </Field>
              </>
            )}
            <Field label="Mobile number">
              <input type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0412 345 678" autoFocus={!setup} required />
            </Field>
            {setup && (
              <label className="flex items-center gap-2 text-sm text-slate-600">
                <input type="checkbox" checked={form.demo} onChange={(e) => setForm({ ...form, demo: e.target.checked })} /> Start with demo data
              </label>
            )}
            {error && <p className="text-sm text-red-600">{error}</p>}
            <Button type="submit" variant="primary" className="w-full" disabled={busy || !phone.trim()}>
              Send code
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}

/** After signing in with a code: a PIN for next time on this device, so no code has to be texted. */
function CreatePin() {
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const finish = async (value: string | null) => {
    setBusy(true);
    setError(null);
    try {
      await useAuth.getState().finishPin(value);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (pin !== again) return setError("The PINs don't match.");
    void finish(pin);
  };
  const digits = (set: (v: string) => void) => (e: { target: { value: string } }) => set(e.target.value.replace(/\D/g, ''));
  return (
    <form onSubmit={submit} className="space-y-3">
      <p className="text-sm text-slate-600">
        Create a 6-digit PIN. Next time you sign in on this device, you'll use it instead of waiting for a code.
      </p>
      <Field label="New PIN">
        <input type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} value={pin} onChange={digits(setPin)} placeholder="••••••" autoFocus required />
      </Field>
      <Field label="Repeat PIN">
        <input type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} value={again} onChange={digits(setAgain)} placeholder="••••••" required />
      </Field>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <Button type="submit" variant="primary" className="w-full" disabled={busy || pin.length !== 6 || again.length !== 6}>
        Save PIN
      </Button>
      <Button className="w-full" variant="ghost" disabled={busy} onClick={() => void finish(null)}>
        Not now
      </Button>
    </form>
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
