import { Smartphone } from 'lucide-react';
import { formatPhone } from '../domain/phone';
import { useState } from 'react';
import { api } from '../api';
import { useAuth } from '../store/auth';
import { Button, Field } from './ui';

/** Verifies the person's mobile with a code by SMS, so messages from that number can be recognised as theirs. */
export function PhoneCard() {
  const user = useAuth((a) => a.user)!;
  const [phone, setPhone] = useState('');
  const [step, setStep] = useState<'view' | 'enter' | 'code'>(user.phone ? 'view' : 'enter');
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-slate-900">
        <Smartphone size={15} /> Mobile number
      </h2>
      <p className="mb-3 text-xs text-slate-500">A verified number lets you report sick by message in the future, and receive shift offers by SMS.</p>
      {step === 'view' && user.phone ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium text-slate-900">{formatPhone(user.phone)}</span>
          <span className="text-xs text-emerald-600">✓ verified</span>
          <Button size="sm" variant="ghost" onClick={() => setStep('enter')}>
            Change
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await api('/api/me/phone', undefined, 'DELETE');
                useAuth.getState().patchUser({ phone: null });
                setStep('enter');
              })
            }
          >
            Remove
          </Button>
        </div>
      ) : step !== 'code' ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              const r = await api<{ phone: string; devCode?: string }>('/api/me/phone', { phone });
              setSentTo(r.phone);
              setDevCode(r.devCode ?? null);
              setStep('code');
            });
          }}
        >
          <Field label="Mobile">
            <input type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0412 345 678" />
          </Field>
          <Button type="submit" variant="primary" disabled={busy || phone.replace(/\D/g, '').length < 8}>
            Send code
          </Button>
          {user.phone && (
            <Button variant="ghost" onClick={() => setStep('view')}>
              Cancel
            </Button>
          )}
        </form>
      ) : (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              const r = await api<{ phone: string }>('/api/me/phone/verify', { code });
              useAuth.getState().patchUser({ phone: r.phone });
              setStep('view');
              setCode('');
              setDevCode(null);
            });
          }}
        >
          <Field label={`Code sent to ${sentTo}`}>
            <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="123456" />
          </Field>
          <Button type="submit" variant="primary" disabled={busy || code.length !== 6}>
            Verify
          </Button>
          <Button variant="ghost" onClick={() => (setStep('enter'), setDevCode(null))}>
            Use another number
          </Button>
        </form>
      )}
      {devCode && <p className="mt-2 text-xs text-amber-700">No SMS service is set up yet (development): your code is {devCode}.</p>}
      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
    </section>
  );
}
