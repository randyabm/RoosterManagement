import { KeyRound, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { fmtDay } from '../domain/dates';
import { Badge, Button, Field } from '../components/ui';

type Provider = 'anthropic' | 'openai' | 'rules';

interface View {
  provider: Provider;
  model: string;
  baseUrl: string;
  hasKey: boolean;
  keyHint: string | null;
  source: 'settings' | 'environment';
  updatedAt?: string;
  updatedBy?: string;
  encrypted: boolean;
}

interface TestResult {
  result: { from: string; to: string; source: 'ai' | 'rules'; note?: string; question?: string };
  error?: string;
  text: string;
  ms: number;
}

/** Ready-made settings for common services; anything with the OpenAI chat-completions format works under "Other". */
const PRESETS = {
  rules: { label: 'Built-in rules (no AI)', provider: 'rules', baseUrl: '', model: '', keyUrl: '' },
  anthropic: { label: 'Anthropic (Claude)', provider: 'anthropic', baseUrl: '', model: 'claude-opus-5-5', keyUrl: 'https://platform.claude.com/settings/keys' },
  deepseek: { label: 'DeepSeek', provider: 'openai', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', keyUrl: 'https://platform.deepseek.com/api_keys' },
  openrouter: { label: 'OpenRouter (any model)', provider: 'openai', baseUrl: 'https://openrouter.ai/api/v1', model: 'deepseek/deepseek-chat', keyUrl: 'https://openrouter.ai/settings/keys' },
  openai: { label: 'OpenAI', provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: '', keyUrl: 'https://platform.openai.com/api-keys' },
  custom: { label: 'Other OpenAI-compatible API (Groq, Together, Mistral, Ollama…)', provider: 'openai', baseUrl: '', model: '', keyUrl: '' },
} as const satisfies Record<string, { label: string; provider: Provider; baseUrl: string; model: string; keyUrl: string }>;
type PresetId = keyof typeof PRESETS;

function presetOf(v: View): PresetId {
  if (v.provider !== 'openai') return v.provider;
  const match = (Object.keys(PRESETS) as PresetId[]).find((id) => PRESETS[id].provider === 'openai' && PRESETS[id].baseUrl && PRESETS[id].baseUrl === v.baseUrl.replace(/\/+$/, ''));
  return match ?? 'custom';
}

/** Admins choose which AI service reads employees' free-text sick messages, and enter its API key. */
export function AiSettingsSection() {
  const [view, setView] = useState<View | null>(null);
  const [preset, setPreset] = useState<PresetId>('rules');
  const [model, setModel] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [test, setTest] = useState<TestResult | null>(null);

  const load = (v: View) => {
    setView(v);
    const p = presetOf(v);
    setPreset(p);
    setModel(v.model || PRESETS[p].model);
    setBaseUrl(v.baseUrl || PRESETS[p].baseUrl);
    setApiKey('');
  };
  useEffect(() => {
    void api<View>('/api/ai/config').then(load, (e) => setMsg({ ok: false, text: (e as Error).message }));
  }, []);
  if (!view) return msg ? <p className="text-xs text-red-600">{msg.text}</p> : null;

  const p = PRESETS[preset];
  const changedService = p.provider !== view.provider || (p.provider === 'openai' && baseUrl.replace(/\/+$/, '') !== view.baseUrl.replace(/\/+$/, ''));
  // A saved key only applies to the service it was saved for.
  const savedKey = view.hasKey && !changedService;
  const needsKey = p.provider === 'anthropic' || (p.provider === 'openai' && preset !== 'custom');

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const save = (extra: { apiKey?: string; reset?: boolean } = {}) =>
    run(async () => {
      const body = extra.reset
        ? { reset: true }
        : { provider: p.provider, model, baseUrl, ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}), ...extra };
      load(await api<View>('/api/ai/config', body, 'PUT'));
      setTest(null);
      setMsg({ ok: true, text: extra.reset ? 'Using the server environment variables again.' : 'Saved.' });
    });

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <div className="mb-1 flex items-center gap-2">
        <h2 className="flex flex-1 items-center gap-1.5 text-sm font-semibold text-slate-900">
          <Sparkles size={15} /> AI for sick messages
        </h2>
        <Badge color={view.source === 'settings' ? 'blue' : 'slate'}>{view.source === 'settings' ? 'Set here' : 'From server variables'}</Badge>
      </div>
      <p className="mb-4 text-xs text-slate-500">
        Reads messages like "no puedo ir hoy ni mañana" into dates. Only the message and today's date are sent to the service, and the employee always confirms the days. If
        the service fails, the built-in rules are used.
      </p>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Service" className="sm:col-span-2">
          <select
            value={preset}
            onChange={(e) => {
              const id = e.target.value as PresetId;
              setPreset(id);
              setModel(PRESETS[id].model);
              setBaseUrl(PRESETS[id].baseUrl);
              setApiKey('');
              setTest(null);
            }}
          >
            {(Object.keys(PRESETS) as PresetId[]).map((id) => (
              <option key={id} value={id}>
                {PRESETS[id].label}
              </option>
            ))}
          </select>
        </Field>
        {p.provider === 'openai' && (
          <Field label="API base URL" hint="Where /chat/completions lives, e.g. http://localhost:11434/v1 for Ollama">
            <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://api.example.com/v1" />
          </Field>
        )}
        {p.provider !== 'rules' && (
          <Field label="Model" hint={preset === 'openrouter' ? 'Any model id from openrouter.ai/models' : undefined}>
            <input value={model} onChange={(e) => setModel(e.target.value)} placeholder={p.provider === 'anthropic' ? 'claude-opus-5-5' : 'model name'} />
          </Field>
        )}
        {p.provider !== 'rules' && (
          <Field
            label={`API key${needsKey ? '' : ' (if the service needs one)'}`}
            className="sm:col-span-2"
            hint={savedKey ? `Saved key ending in ${view.keyHint}. Leave empty to keep it.` : p.keyUrl ? `Get one at ${p.keyUrl}` : undefined}
          >
            <div className="flex gap-2">
              <input
                type="password"
                autoComplete="off"
                className="min-w-0 flex-1"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={savedKey ? `•••••••• ${view.keyHint}` : 'Paste the API key'}
              />
              {savedKey && view.source === 'settings' && (
                <Button variant="ghost" disabled={busy} onClick={() => void save({ apiKey: '' })}>
                  Remove key
                </Button>
              )}
            </div>
          </Field>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button variant="primary" disabled={busy || (needsKey && !savedKey && !apiKey.trim())} onClick={() => void save()}>
          <KeyRound size={14} /> Save
        </Button>
        <Button
          disabled={busy || view.provider === 'rules' || changedService || !!apiKey}
          title={changedService || apiKey ? 'Save first' : undefined}
          onClick={() => void run(async () => setTest(await api<TestResult>('/api/ai/test', {})))}
        >
          Test
        </Button>
        {view.source === 'settings' && (
          <Button variant="ghost" disabled={busy} onClick={() => void save({ reset: true })}>
            Use server variables instead
          </Button>
        )}
        {busy && <span className="text-xs text-slate-500">Working…</span>}
      </div>

      {test && (
        <div className={`mt-3 rounded-md p-3 text-xs ${test.result.source === 'ai' ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}`}>
          <div className="mb-1 text-slate-500">“{test.text}”</div>
          {test.result.source === 'ai' ? (
            <b>
              ✓ Understood: {fmtDay(test.result.from)}
              {test.result.to !== test.result.from && ` → ${fmtDay(test.result.to)}`}
              {test.result.note ? ` · ${test.result.note}` : ''} ({(test.ms / 1000).toFixed(1)}s)
            </b>
          ) : (
            <b>✗ {test.error ?? 'The AI service was not used'} — the built-in rules were used instead.</b>
          )}
        </div>
      )}
      {msg && <p className={`mt-2 text-xs ${msg.ok ? 'text-emerald-600' : 'text-red-600'}`}>{msg.text}</p>}
      {view.source === 'settings' && (
        <p className="mt-3 text-[11px] text-slate-400">
          {view.updatedBy && `Last changed by ${view.updatedBy}${view.updatedAt ? ` on ${new Date(view.updatedAt).toLocaleDateString('en-AU')}` : ''}. `}
          {view.hasKey && (view.encrypted ? 'The key is stored encrypted.' : 'The key is stored unencrypted in the database: set APP_SECRET on the server to encrypt it.')} The key is never shown again or sent to browsers.
        </p>
      )}
    </section>
  );
}
