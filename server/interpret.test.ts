import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { extractJson, interpretAbsence, provider, providerInfo } from './interpret';

const TODAY = '2026-10-29';
const KEYS = ['AI_PROVIDER', 'SICK_INTERPRETER', 'AI_BASE_URL', 'AI_API_KEY', 'AI_MODEL', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'];
let saved: Record<string, string | undefined>;

beforeEach(() => {
  saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
});
afterEach(() => {
  for (const k of KEYS) if (saved[k] === undefined) delete process.env[k];
  else process.env[k] = saved[k];
  vi.unstubAllGlobals();
});

/** A fake OpenAI-compatible endpoint that records requests and answers with `reply` (or an HTTP status). */
function fakeProvider(...replies: (string | number)[]) {
  const calls: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
      const r = replies[Math.min(calls.length - 1, replies.length - 1)];
      if (typeof r === 'number') return new Response('{"error":"nope"}', { status: r });
      return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: r } }] }), { status: 200 });
    }),
  );
  return calls;
}

const answer = (o: object) => JSON.stringify({ is_absence: true, first_day: '2026-10-29', last_day: '2026-10-30', reason: 'fiebre', clear: true, question: '', ...o });

describe('provider choice', () => {
  it('uses the rules without configuration, and picks a provider from the keys that are set', () => {
    expect(provider()).toBe('rules');
    process.env.AI_BASE_URL = 'https://api.deepseek.com';
    process.env.AI_MODEL = 'deepseek-chat';
    expect(provider()).toBe('openai');
    expect(providerInfo()).toEqual({ provider: 'openai', model: 'deepseek-chat', host: 'api.deepseek.com' });
    process.env.ANTHROPIC_API_KEY = 'x';
    expect(provider()).toBe('anthropic');
    process.env.AI_PROVIDER = 'rules';
    expect(provider()).toBe('rules');
  });
});

describe('OpenAI-compatible providers', () => {
  beforeEach(() => {
    process.env.AI_PROVIDER = 'openai';
    process.env.AI_BASE_URL = 'https://openrouter.ai/api/v1/';
    process.env.AI_API_KEY = 'test-key';
    process.env.AI_MODEL = 'deepseek/deepseek-chat';
  });

  it('sends a chat-completions request in JSON mode and reads the answer', async () => {
    const calls = fakeProvider('```json\n' + answer({}) + '\n```');
    const r = await interpretAbsence('Estoy con fiebre, no voy hoy ni mañana', TODAY);
    expect(r).toEqual({ from: '2026-10-29', to: '2026-10-30', isAbsence: true, source: 'ai', note: 'fiebre' });
    expect(calls[0].url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(calls[0].headers.authorization).toBe('Bearer test-key');
    expect(calls[0].headers['X-Title']).toBe('Roster Manager');
    expect(calls[0].body).toMatchObject({ model: 'deepseek/deepseek-chat', response_format: { type: 'json_object' } });
    const user = (calls[0].body.messages as { role: string; content: string }[]).find((m) => m.role === 'user')!;
    expect(user.content).toContain('Today is Thursday 2026-10-29');
  });

  it('retries without JSON mode when the model does not support it', async () => {
    const calls = fakeProvider(400, 'Here you go: ' + answer({ clear: false, question: '¿Hasta qué día?' }));
    const r = await interpretAbsence('me siento mal', TODAY);
    expect(r).toMatchObject({ source: 'ai', question: '¿Hasta qué día?' });
    expect(calls).toHaveLength(2);
    expect(calls[1].body.response_format).toBeUndefined();
  });

  it('falls back to the built-in rules on errors or nonsense', async () => {
    fakeProvider(500);
    expect(await interpretAbsence('sick today and tomorrow', TODAY)).toEqual({ from: '2026-10-29', to: '2026-10-30', isAbsence: true, source: 'rules' });
    fakeProvider('not json at all');
    expect((await interpretAbsence('sick today', TODAY)).source).toBe('rules');
    fakeProvider(answer({ first_day: '2027-06-01', last_day: '2027-06-02' }));
    expect((await interpretAbsence('sick today', TODAY)).source).toBe('rules');
  });

  it('works with providers that need no key, like a local Ollama', async () => {
    delete process.env.AI_API_KEY;
    process.env.AI_BASE_URL = 'http://localhost:11434/v1';
    const calls = fakeProvider(answer({}));
    await interpretAbsence('sick', TODAY);
    expect(calls[0].headers.authorization).toBeUndefined();
    expect(calls[0].headers['X-Title']).toBeUndefined();
  });
});

describe('extractJson', () => {
  it('finds the object inside fences or surrounding text', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Sure! {"a":2} Hope that helps')).toEqual({ a: 2 });
    expect(extractJson('nothing')).toBeNull();
  });
});
