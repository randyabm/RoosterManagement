import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { Db } from './db';
import { envConfig, type AiConfig, type Provider } from './interpret';

/**
 * The AI service an admin chose in Settings, kept in `server_keys`. It takes precedence over the
 * environment variables. The API key never leaves the server: the browser only sees its last characters.
 * With APP_SECRET set, the key is stored encrypted (AES-256-GCM).
 */
interface Stored {
  provider: Provider;
  model?: string;
  baseUrl?: string;
  apiKey?: string;
  /** Encrypted key: iv.tag.data in base64. */
  apiKeyEnc?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface AiConfigView {
  provider: Provider;
  model: string;
  baseUrl: string;
  hasKey: boolean;
  /** Last 4 characters of the key, to recognise it. */
  keyHint: string | null;
  /** "settings" when an admin saved it here, "environment" when it comes from server variables. */
  source: 'settings' | 'environment';
  updatedAt?: string;
  updatedBy?: string;
  encrypted: boolean;
}

const secret = () => (process.env.APP_SECRET ? createHash('sha256').update(process.env.APP_SECRET).digest() : null);

function encrypt(text: string): string | null {
  const key = secret();
  if (!key) return null;
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
}

function decrypt(value: string): string | undefined {
  const key = secret();
  if (!key) return undefined;
  try {
    const [iv, tag, data] = value.split('.').map((p) => Buffer.from(p, 'base64'));
    const d = createDecipheriv('aes-256-gcm', key, iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(data), d.final()]).toString('utf8');
  } catch {
    return undefined;
  }
}

let cache: Stored | null | undefined;

async function stored(db: Db): Promise<Stored | null> {
  if (cache !== undefined) return cache;
  const row = (await db.query<{ value: Stored }>("SELECT value FROM server_keys WHERE name = 'ai_config'")).rows[0];
  cache = row?.value ?? null;
  return cache;
}

const keyOf = (s: Stored) => (s.apiKeyEnc ? decrypt(s.apiKeyEnc) : s.apiKey);

/** The configuration the interpreter uses right now. */
export async function activeAiConfig(db: Db): Promise<AiConfig> {
  const s = await stored(db);
  if (!s) return envConfig();
  return { provider: s.provider, model: s.model || undefined, baseUrl: s.baseUrl || undefined, apiKey: keyOf(s) || undefined };
}

const hint = (key?: string) => (key ? key.slice(-4) : null);

export async function aiConfigView(db: Db): Promise<AiConfigView> {
  const s = await stored(db);
  if (!s) {
    const e = envConfig();
    const envKey = e.provider === 'anthropic' ? process.env.ANTHROPIC_API_KEY : e.apiKey;
    return { provider: e.provider, model: e.model ?? '', baseUrl: e.baseUrl ?? '', hasKey: !!envKey, keyHint: hint(envKey), source: 'environment', encrypted: false };
  }
  const key = keyOf(s);
  return {
    provider: s.provider,
    model: s.model ?? '',
    baseUrl: s.baseUrl ?? '',
    hasKey: !!key,
    keyHint: hint(key),
    source: 'settings',
    updatedAt: s.updatedAt,
    updatedBy: s.updatedBy,
    encrypted: !!s.apiKeyEnc,
  };
}

export class AiConfigError extends Error {}

/**
 * Saves the admin's choice. `apiKey`: undefined keeps the saved key, "" removes it.
 * `reset` goes back to the environment variables.
 */
export async function saveAiConfig(
  db: Db,
  input: { provider?: string; model?: string; baseUrl?: string; apiKey?: string; reset?: boolean },
  by: string,
): Promise<void> {
  if (input.reset) {
    await db.query("DELETE FROM server_keys WHERE name = 'ai_config'");
    cache = undefined;
    return;
  }
  const provider = input.provider as Provider;
  if (!['anthropic', 'openai', 'rules'].includes(provider)) throw new AiConfigError('Choose a provider');
  const model = String(input.model ?? '').trim().slice(0, 200);
  const baseUrl = String(input.baseUrl ?? '').trim().slice(0, 500);
  if (provider === 'openai') {
    if (!model) throw new AiConfigError('Enter the model name');
    try {
      const u = new URL(baseUrl);
      if (u.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) && !u.hostname.endsWith('.local'))
        throw new AiConfigError('Use an https:// URL (http:// only for a local server)');
    } catch (e) {
      throw e instanceof AiConfigError ? e : new AiConfigError('Enter the API base URL, e.g. https://api.deepseek.com');
    }
  }
  const previous = await stored(db);
  // A saved key is only kept for the same service: it would be wrong (and leak it) to send it elsewhere.
  const sameService = !!previous && previous.provider === provider && (provider !== 'openai' || (previous.baseUrl ?? '') === baseUrl);
  const key = input.apiKey === undefined ? (sameService ? keyOf(previous!) : undefined) : String(input.apiKey).trim() || undefined;
  const enc = key ? encrypt(key) : null;
  const value: Stored = {
    provider,
    ...(provider !== 'rules' && model ? { model } : {}),
    ...(provider === 'openai' ? { baseUrl } : {}),
    ...(provider !== 'rules' && key ? (enc ? { apiKeyEnc: enc } : { apiKey: key }) : {}),
    updatedAt: new Date().toISOString(),
    updatedBy: by,
  };
  await db.query(
    "INSERT INTO server_keys (name, value) VALUES ('ai_config', $1) ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value",
    [JSON.stringify(value)],
  );
  cache = undefined;
}

/** For tests: forget the cached configuration. */
export const resetAiConfigCache = () => {
  cache = undefined;
};
