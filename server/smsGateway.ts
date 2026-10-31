/** Client for the SMS gateway (an Android phone that sends the SMS); see SMSGW_URL / SMSGW_API_KEY in .env. */

export type SmsMessage = {
  id: string;
  direction: 'outbound' | 'inbound';
  channel: 'sms' | 'rcs_mms';
  phone: string;
  body: string;
  status: 'queued' | 'dispatched' | 'sending' | 'sent' | 'delivered' | 'failed' | 'expired' | 'received';
  error: string | null;
  createdAt: string;
  updatedAt: string;
};

export type OtpCheck = { valid: boolean; reason?: 'invalid_code' | 'too_many_attempts' | 'not_found_or_expired'; attemptsRemaining?: number };

export class SmsGatewayError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Read at call time so tests and restarts pick up the current environment. */
export const smsGatewayConfigured = () => !!(process.env.SMSGW_URL && process.env.SMSGW_API_KEY);

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(process.env.SMSGW_URL!.replace(/\/$/, '') + path, {
      method,
      headers: { authorization: `Bearer ${process.env.SMSGW_API_KEY}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    throw new SmsGatewayError(0, 'unreachable', `SMS gateway unreachable: ${(e as Error).message}`);
  }
  const data = (await res.json().catch(() => ({}))) as { error?: { code?: string; message?: string } };
  if (!res.ok) throw new SmsGatewayError(res.status, data?.error?.code ?? 'http_error', data?.error?.message ?? res.statusText);
  return data as T;
}

export const smsGateway = {
  sendOtp: (to: string, opts: { template?: string; length?: number; ttlSeconds?: number } = {}) =>
    request<{ id: string; messageId: string; to: string; expiresAt: string }>('POST', '/v1/otp/send', { to, ...opts }),
  verifyOtp: (to: string, code: string) => request<OtpCheck>('POST', '/v1/otp/verify', { to, code }),
  send: (to: string, body: string, ttlSeconds?: number) => request<SmsMessage>('POST', '/v1/messages', { to, body, ttlSeconds }),
  /** Messages people sent in since a time, newest first. */
  inbox: (since?: Date) => {
    const qs = new URLSearchParams({ direction: 'inbound', limit: '200' });
    if (since) qs.set('since', since.toISOString());
    return request<{ data: SmsMessage[] }>('GET', `/v1/messages?${qs}`);
  },
  status: () => request<{ app: string; devicesOnline: number; queued: number }>('GET', '/v1/status'),
};
