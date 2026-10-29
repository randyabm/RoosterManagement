import { Bell, BellOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { currentSubscription, disablePush, enablePush, pushSupported } from '../lib/push';
import { Button } from './ui';

/** Turns push notifications on or off for this device. */
export function NotificationsCard({ hint }: { hint: string }) {
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    void currentSubscription().then((s) => setOn(!!s && Notification.permission === 'granted'), () => setOn(false));
  }, []);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg({ ok: true, text: ok });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-slate-900">
        <Bell size={15} /> Notifications on this device
      </h2>
      <p className="mb-3 text-xs text-slate-500">{hint}</p>
      {!pushSupported() ? (
        <p className="text-xs text-amber-700">This browser doesn't support notifications. On iPhone, open the app from your home screen (Share → Add to Home Screen).</p>
      ) : on ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy} onClick={() => run(() => api('/api/push/test', {}), 'Test notification sent.')}>
            Send a test
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(async () => (await disablePush(), setOn(false)), 'Notifications turned off.')}>
            <BellOff size={13} /> Turn off
          </Button>
        </div>
      ) : (
        <Button size="sm" variant="primary" disabled={busy || on === null} onClick={() => run(async () => (await enablePush(), setOn(true)), 'Notifications are on.')}>
          <Bell size={13} /> Turn on notifications
        </Button>
      )}
      {msg && <p className={`mt-2 text-xs ${msg.ok ? 'text-emerald-600' : 'text-red-600'}`}>{msg.text}</p>}
    </section>
  );
}
