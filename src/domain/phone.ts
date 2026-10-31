/**
 * Mobile numbers are stored in E.164 (+61412345678), the format the SMS gateway and sign-in use.
 * Australian local formats are accepted: 0412 345 678, 61412345678, +61 412 345 678.
 */
export function normalizePhone(input: string): string | null {
  let p = String(input ?? '').replace(/[\s().-]/g, '');
  if (/^04\d{8}$/.test(p)) p = `+61${p.slice(1)}`;
  else if (/^614\d{8}$/.test(p)) p = `+${p}`;
  return /^\+[1-9]\d{7,14}$/.test(p) ? p : null;
}

/** How people read a number: Australian mobiles as 0412 345 678, others as stored. */
export function formatPhone(phone: string): string {
  const p = normalizePhone(phone);
  if (!p) return phone;
  return p.startsWith('+614') ? `0${p.slice(3, 6)} ${p.slice(6, 9)} ${p.slice(9)}` : p;
}

export const PHONE_HELP = 'Mobile, e.g. 0412 345 678 or +61 412 345 678';
