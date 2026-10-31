import { MessageSquare, Send } from 'lucide-react';
import { formatPhone } from '../domain/phone';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { fmtDay, toISO } from '../domain/dates';
import { Badge, Button, Empty, PageHeader } from '../components/ui';

interface SmsRow {
  id: string;
  direction: 'in' | 'out';
  phone: string;
  body: string;
  createdAt: string;
  status: string | null;
  data: { from?: string; to?: string } | null;
  sentBy: string | null;
  userName: string | null;
  employeeId: string | null;
}

/** What the app did with an incoming message. */
const STATUS: Record<string, { label: string; color: string }> = {
  awaiting: { label: 'Waiting for YES', color: 'amber' },
  recorded: { label: 'Sick leave recorded', color: 'green' },
  cancelled: { label: 'Cancelled', color: 'slate' },
  failed: { label: "Couldn't record", color: 'red' },
  asked: { label: 'Asked which days', color: 'blue' },
  unknown_sender: { label: 'Unknown number', color: 'red' },
};

const time = (iso: string) => {
  const d = new Date(iso);
  return `${fmtDay(toISO(d))} ${d.toTimeString().slice(0, 5)}`;
};

/** Text messages people sent to the SMS gateway, and the replies. Employees can report sick here by SMS. */
export function MessagesView() {
  const [rows, setRows] = useState<SmsRow[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () =>
    api<SmsRow[]>('/api/sms/conversations')
      .then((r) => (setRows(r), setError(null)))
      .catch((e: Error) => setError(e.message));

  useEffect(() => {
    void load();
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, []);

  /** One conversation per number, the most recent first. */
  const conversations = useMemo(() => {
    const by = new Map<string, SmsRow[]>();
    for (const r of rows ?? []) by.set(r.phone, [...(by.get(r.phone) ?? []), r]);
    return [...by.entries()]
      .map(([phone, messages]) => ({ phone, messages, last: messages[messages.length - 1], name: messages.find((m) => m.userName)?.userName ?? null }))
      .sort((a, b) => b.last.createdAt.localeCompare(a.last.createdAt));
  }, [rows]);
  const current = conversations.find((c) => c.phone === open) ?? conversations[0];

  return (
    <div>
      <PageHeader title="Messages" subtitle="Texts people send to the SMS number, from the last 30 days. Employees can report sick by SMS and confirm with YES." />
      {error && <p className="mb-3 text-sm text-red-600">{error}</p>}
      {rows && !conversations.length ? (
        <Empty>No messages yet. When someone texts the SMS number, it shows up here.</Empty>
      ) : (
        <div className="grid gap-4 md:grid-cols-[18rem_1fr]">
          <ul className="flex flex-col gap-1">
            {conversations.map((c) => (
              <li key={c.phone}>
                <button
                  onClick={() => setOpen(c.phone)}
                  className={`w-full rounded-lg border px-3 py-2 text-left transition ${
                    c.phone === current?.phone ? 'border-blue-300 bg-blue-50' : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium text-slate-900">{c.name ?? formatPhone(c.phone)}</span>
                    <span className="shrink-0 text-[11px] text-slate-400">{time(c.last.createdAt)}</span>
                  </div>
                  <div className="truncate text-xs text-slate-500">
                    {c.last.direction === 'out' ? 'You: ' : ''}
                    {c.last.body}
                  </div>
                </button>
              </li>
            ))}
          </ul>
          {current && <Conversation key={current.phone} phone={current.phone} name={current.name} messages={current.messages} onSent={load} />}
        </div>
      )}
    </div>
  );
}

function Conversation({ phone, name, messages, onSent }: { phone: string; name: string | null; messages: SmsRow[]; onSent: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      await api('/api/sms/send', { phone, body: text });
      setText('');
      onSent();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="flex min-h-80 flex-col rounded-xl border border-slate-200 bg-white">
      <header className="flex items-center gap-2 border-b border-slate-200 px-4 py-3">
        <MessageSquare size={15} className="text-slate-400" />
        <span className="text-sm font-semibold text-slate-900">{name ?? 'Unknown number'}</span>
        <span className="text-xs text-slate-500">{formatPhone(phone)}</span>
      </header>
      <ol className="flex flex-1 flex-col gap-2 overflow-y-auto p-4">
        {messages.map((m) => {
          const status = m.direction === 'in' && m.status ? STATUS[m.status] : undefined;
          return (
            <li key={m.id} className={`flex max-w-[85%] flex-col gap-1 ${m.direction === 'out' ? 'self-end items-end' : 'self-start'}`}>
              <div className={`rounded-lg px-3 py-2 text-sm whitespace-pre-wrap ${m.direction === 'out' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-900'}`}>{m.body}</div>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                {time(m.createdAt)}
                {m.direction === 'out' && <span>· {m.sentBy ?? 'automatic reply'}</span>}
                {status && <Badge color={status.color}>{status.label}</Badge>}
              </div>
            </li>
          );
        })}
      </ol>
      <form
        className="flex gap-2 border-t border-slate-200 p-3"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <input className="flex-1" value={text} maxLength={1600} onChange={(e) => setText(e.target.value)} placeholder="Reply by SMS" />
        <Button type="submit" variant="primary" disabled={busy || !text.trim()}>
          <Send size={14} /> Send
        </Button>
      </form>
      {error && <p className="px-3 pb-3 text-xs text-red-600">{error}</p>}
    </section>
  );
}
