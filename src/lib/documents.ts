import { api } from '../api';
import type { AttachmentRef } from '../domain/types';

export const DOCUMENT_ACCEPT = 'application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif';

/** Uploads files to the server; the returned references are then attached to a leave record by a command. */
export async function uploadDocuments(files: File[]): Promise<AttachmentRef[]> {
  const out: AttachmentRef[] = [];
  for (const f of files) {
    if (f.size > 10 * 1024 * 1024) throw new Error(`${f.name} is larger than 10 MB`);
    const data = await toBase64(f);
    // Some phones leave the type of HEIC photos empty.
    const type = f.type || (/\.hei[cf]$/i.test(f.name) ? 'image/heic' : '');
    const r = await api<{ id: string; name: string; type: string; size: number }>('/api/attachments', { name: f.name, type, data });
    out.push({ ...r, uploadedAt: new Date().toISOString() });
  }
  return out;
}

function toBase64(f: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(new Error(`Could not read ${f.name}`));
    r.readAsDataURL(f);
  });
}

export const documentUrl = (id: string) => `/api/attachments/${encodeURIComponent(id)}`;

export function fmtSize(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
