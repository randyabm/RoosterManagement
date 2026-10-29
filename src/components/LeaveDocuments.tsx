import { FileText, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import type { Leave } from '../domain/types';
import { DOCUMENT_ACCEPT, documentUrl, fmtSize, uploadDocuments } from '../lib/documents';
import { useStore } from '../store/useStore';
import { Badge, Button } from './ui';

/** The documents of a leave record (e.g. a medical certificate), with a button to add more. */
export function LeaveDocuments({ leave, canUpload }: { leave: Leave; canUpload: boolean }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const docs = leave.attachments ?? [];

  const upload = async (files: File[]) => {
    setBusy(true);
    setError(null);
    try {
      await useStore.getState().attachToLeave(leave.id, await uploadDocuments(files));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-1">
      {docs.map((d) => (
        <a
          key={d.id}
          href={documentUrl(d.id)}
          target="_blank"
          rel="noreferrer"
          className="flex max-w-56 items-center gap-1 text-xs text-blue-700 hover:underline"
          title={`${d.name} · ${fmtSize(d.size)}${d.uploadedBy ? ` · uploaded by ${d.uploadedBy}` : ''}`}
        >
          <FileText size={12} className="shrink-0" /> <span className="truncate">{d.name}</span>
        </a>
      ))}
      {leave.certificateRequired && !docs.length && <Badge color="amber">Certificate pending</Badge>}
      {canUpload && (
        <>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => fileRef.current?.click()}>
            <Upload size={12} /> {busy ? 'Uploading…' : docs.length ? 'Add document' : 'Upload'}
          </Button>
          <input
            ref={fileRef}
            type="file"
            multiple
            accept={DOCUMENT_ACCEPT}
            className="hidden"
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = '';
              if (files.length) void upload(files);
            }}
          />
        </>
      )}
      {error && <div className="text-xs text-red-600">{error}</div>}
    </div>
  );
}
