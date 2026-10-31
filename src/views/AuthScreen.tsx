import { CalendarClock } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useAuth, type CodeStep } from '../store/auth';
import { Button, Field } from '../components/ui';

/** Sign-in, first-run setup (creates the first admin), or a message when the API can't be reached. */
export function AuthScreen() {
  const status = useAuth((a) => a.status);
  const [form, setForm] = useState({ name: '', email: '', password: '', demo: true });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Set once the password is accepted and a code was sent by SMS.
  const [codeStep, setCodeStep] = useState<CodeStep | null>(null);
  const [code, setCode] = useState('');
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
      if (codeStep) {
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

  return (
    <div className="flex min-h-full items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="mb-5 flex items-center gap-2">
          <CalendarClock className="text-blue-600" size={24} />
          <div className="text-lg font-bold text-slate-900">Roster Manager</div>
        </div>
        {status === 'loading' && <p className="text-sm text-slate-500">Connecting…</p>}
        {status === 'offline' && (
          <div className="space-y-3 text-sm text-slate-600">
            <p>Can't reach the server. Make sure the API is running (<code>npm run dev</code>) and the database is up (<code>npm run db:up</code>).</p>
            <Button onClick={() => void useAuth.getState().check()}>Try again</Button>
          </div>
        )}
        {(status === 'login' || setup) && codeStep && (
          <form onSubmit={submit} className="space-y-3">
            <p className="text-sm text-slate-600">
              {setup ? 'To confirm it is you, we sent' : 'New device: we sent'} a 6-digit code by SMS to <span className="font-medium text-slate-900">{codeStep.phone}</span>.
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
        {(status === 'login' || setup) && !codeStep && (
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
    </div>
  );
}
