import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import { parseAbsenceText } from '../src/domain/absenceText';
import { WEEKDAY_LONG, addDays, weekdayOf } from '../src/domain/dates';
import type { ISODate } from '../src/domain/types';

/** What we understood from a message, always confirmed by the person before anything is recorded. */
export interface Interpretation {
  from: ISODate;
  to: ISODate;
  /** Short reason in the person's words, if they gave one. */
  note?: string;
  /** A question to ask when the message isn't clear (in the person's language). */
  question?: string;
  /** False when the message doesn't seem to be about an absence. */
  isAbsence: boolean;
  source: 'ai' | 'rules';
}

const Extraction = z.object({
  is_absence: z.boolean(),
  first_day: z.string(),
  last_day: z.string(),
  reason: z.string(),
  clear: z.boolean(),
  question: z.string(),
});
type Extraction = z.infer<typeof Extraction>;

const SYSTEM = `You read messages that employees send to their workplace to say they can't come to work (sick, unwell, caring for someone).
Extract the days they will be absent.
- Dates are YYYY-MM-DD. Resolve words like "today", "tomorrow", "hoy", "mañana", weekday names and "until Friday" against the date given in the message. A weekday name means the next such day, today included.
- If no day is mentioned, assume today only and set clear to false.
- reason: a few words in the employee's own language (e.g. "flu", "migraña", "sick child"), or "" if none. Do not add medical details they didn't give.
- question: if clear is false, one short question in the employee's language asking for what's missing; otherwise "".
- is_absence is false when the message isn't about missing work.`;

/** Providers without schema-constrained output get the expected shape spelled out. */
const JSON_SHAPE = `Reply with only a JSON object, no other text:
{"is_absence": boolean, "first_day": "YYYY-MM-DD", "last_day": "YYYY-MM-DD", "reason": string, "clear": boolean, "question": string}`;

/**
 * Which service reads the messages (AI_PROVIDER):
 * - "anthropic": Claude through the official SDK (ANTHROPIC_API_KEY; AI_MODEL, default claude-opus-5-5).
 * - "openai": any API with the OpenAI chat-completions format — OpenAI, DeepSeek, OpenRouter, Groq, Together,
 *   Mistral, a local Ollama/vLLM… (AI_BASE_URL, AI_API_KEY, AI_MODEL).
 * - "rules": the built-in English/Spanish rules, no external service.
 * Without AI_PROVIDER it is picked from the keys that are set; the rules are always the fallback.
 */
export type Provider = 'anthropic' | 'openai' | 'rules';

/** Where the interpreter's settings come from: the admin's settings (stored on the server) or environment variables. */
export interface AiConfig {
  provider: Provider;
  model?: string;
  baseUrl?: string;
  /** Not set for Anthropic when the SDK should use its own credentials (ANTHROPIC_API_KEY, `ant auth login`…). */
  apiKey?: string;
}

export const DEFAULT_ANTHROPIC_MODEL = 'claude-opus-5-5';

export function envConfig(): AiConfig {
  const set = (process.env.AI_PROVIDER || process.env.SICK_INTERPRETER || '').toLowerCase();
  const openai: AiConfig = { provider: 'openai', model: process.env.AI_MODEL, baseUrl: process.env.AI_BASE_URL, apiKey: process.env.AI_API_KEY };
  const claude: AiConfig = { provider: 'anthropic', model: process.env.AI_MODEL };
  if (set === 'rules') return { provider: 'rules' };
  if (set === 'anthropic') return claude;
  if (set === 'openai') return openai;
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) return claude;
  if (process.env.AI_BASE_URL && process.env.AI_MODEL) return openai;
  return { provider: 'rules' };
}

export const provider = (config = envConfig()) => config.provider;

/** For showing which service is in use (no secrets). */
export function providerInfo(config = envConfig()): { provider: Provider; model?: string; host?: string } {
  if (config.provider === 'anthropic') return { provider: 'anthropic', model: config.model || DEFAULT_ANTHROPIC_MODEL };
  if (config.provider === 'openai') return { provider: 'openai', model: config.model, host: safeHost(config.baseUrl || 'https://api.openai.com/v1') };
  return { provider: 'rules' };
}

const safeHost = (url?: string) => {
  try {
    return url ? new URL(url).host : undefined;
  } catch {
    return undefined;
  }
};

const TIMEOUT_MS = 20_000;
const anthropicClients = new Map<string, Anthropic>();

async function askAnthropic(config: AiConfig, userText: string): Promise<Extraction | null> {
  const k = config.apiKey ?? '';
  let anthropic = anthropicClients.get(k);
  if (!anthropic) {
    anthropic = new Anthropic({ timeout: TIMEOUT_MS, maxRetries: 1, ...(config.apiKey ? { apiKey: config.apiKey } : {}) });
    anthropicClients.set(k, anthropic);
  }
  const response = await anthropic.messages.parse({
    model: config.model || DEFAULT_ANTHROPIC_MODEL,
    max_tokens: 2000,
    system: SYSTEM,
    messages: [{ role: 'user', content: userText }],
    output_config: { effort: 'low', format: zodOutputFormat(Extraction) },
  });
  return response.stop_reason === 'refusal' ? null : response.parsed_output;
}

/** The first JSON object in a reply (some models wrap it in ```json fences or add a sentence). */
export function extractJson(text: string): unknown {
  const cleaned = text.replace(/```(?:json)?/gi, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    return start >= 0 && end > start ? JSON.parse(cleaned.slice(start, end + 1)) : null;
  }
}

async function askOpenAiCompatible(config: AiConfig, userText: string): Promise<Extraction | null> {
  const base = (config.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const model = config.model;
  if (!model) throw new Error('No model is set');
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (config.apiKey) headers.authorization = `Bearer ${config.apiKey}`;
  // OpenRouter shows these in its dashboard; other providers ignore them.
  if (base.includes('openrouter.ai')) {
    headers['X-Title'] = 'Roster Manager';
    if (process.env.APP_URL) headers['HTTP-Referer'] = process.env.APP_URL;
  }
  const body = {
    model,
    messages: [
      { role: 'system', content: `${SYSTEM}\n\n${JSON_SHAPE}` },
      { role: 'user', content: userText },
    ],
    max_tokens: 1000,
    response_format: { type: 'json_object' },
  };
  const call = (payload: object) =>
    fetch(`${base}/chat/completions`, { method: 'POST', headers, body: JSON.stringify(payload), signal: AbortSignal.timeout(TIMEOUT_MS) });
  let res = await call(body);
  // Some models/providers don't accept JSON mode: ask again without it (the prompt still asks for JSON).
  if (res.status === 400 || res.status === 422) {
    const { response_format: _, ...plain } = body;
    res = await call(plain);
  }
  if (!res.ok) throw new Error(`The AI service answered ${res.status}${res.status === 401 || res.status === 403 ? ' (check the API key)' : res.status === 404 ? ' (check the URL and model)' : ''}`);
  const json = (await res.json()) as { choices?: { message?: { content?: string | null } }[] };
  const content = json.choices?.[0]?.message?.content;
  if (!content) return null;
  const parsed = Extraction.safeParse(extractJson(content));
  return parsed.success ? parsed.data : null;
}

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(new Date(`${s}T00:00:00`).getTime());

export async function interpretAbsence(text: string, today: ISODate, config = envConfig()): Promise<Interpretation> {
  return (await tryInterpret(text, today, config)).result;
}

/** Like `interpretAbsence`, also saying why the AI service wasn't used (for the admin's "Test" button). */
export async function tryInterpret(text: string, today: ISODate, config: AiConfig): Promise<{ result: Interpretation; error?: string }> {
  const message = text.trim().slice(0, 1000);
  const rules = (error?: string) => {
    const r = parseAbsenceText(message, today);
    const result: Interpretation = { from: r.from, to: r.to, isAbsence: true, source: 'rules', ...(r.confident ? {} : { question: 'Which days will you be away?' }) };
    return error ? { result, error } : { result };
  };
  const p = config.provider;
  if (p === 'rules') return rules();
  // Only the message and the date are sent: no names or other roster data.
  const userText = `Today is ${WEEKDAY_LONG[weekdayOf(today)]} ${today}.\n\nMessage:\n${message}`;
  try {
    const out = p === 'anthropic' ? await askAnthropic(config, userText) : await askOpenAiCompatible(config, userText);
    if (!out) return rules('The AI service gave no usable answer');
    if (!isDate(out.first_day) || !isDate(out.last_day)) return rules('The AI service answered without valid dates');
    const from = out.first_day;
    const to = out.last_day < from ? from : out.last_day;
    // Anything wildly outside what an absence report covers is treated as a misreading.
    if (from < addDays(today, -14) || to > addDays(today, 45)) return rules('The AI service returned dates far from today');
    const result: Interpretation = {
      from,
      to,
      isAbsence: out.is_absence,
      source: 'ai',
      ...(out.reason ? { note: out.reason } : {}),
      ...(!out.clear && out.question ? { question: out.question } : {}),
    };
    return { result };
  } catch (e) {
    const msg = (e as Error).name === 'TimeoutError' ? 'The AI service took too long to answer' : (e as Error).message;
    console.warn(`[interpret] ${p} failed, using the built-in rules: ${msg}`);
    return rules(msg);
  }
}
