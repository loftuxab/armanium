import type { Download } from '@alfresco/js-api';
import { apis, ticketFetch } from './client';
import { NODES } from './content';

/**
 * A zip file the repository builds from several nodes (folders with their content). Checked on
 * ACS 26.1: POST /downloads answers 202 PENDING; GET shows IN_PROGRESS with files and bytes added so
 * far, then DONE; the zip is the content of the download node (`archive.zip`, files at the root by
 * name, folders as `name/…`). DELETE cancels (202; status CANCELLED, content then 404). 0 ids or the
 * same id twice is 400, an unknown id 404; another user's download is 403.
 */
export interface ZipJob {
  id: string;
  status: NonNullable<Download['status']>;
  filesAdded: number;
  totalFiles: number;
  bytesAdded: number;
  totalBytes: number;
}

const toJob = (d: Download): ZipJob => ({
  id: d.id ?? '',
  status: d.status ?? 'PENDING',
  filesAdded: d.filesAdded ?? 0,
  totalFiles: d.totalFiles ?? 0,
  bytesAdded: d.bytesAdded ?? 0,
  totalBytes: d.totalBytes ?? 0,
});

/** Ids are de-duplicated: the repository refuses the same id twice. */
export const createZip = async (nodeIds: string[]): Promise<ZipJob> =>
  toJob((await apis.downloads.createDownload({ nodeIds: [...new Set(nodeIds)] })).entry);

export const getZip = async (id: string): Promise<ZipJob> => toJob((await apis.downloads.getDownload(id)).entry);

export const cancelZip = (id: string): Promise<unknown> => apis.downloads.cancelDownload(id);

/**
 * A document's content as an attachment, without the session ticket: read it with `fetchFile`, which sends the ticket
 * in the Authorization header. A finished zip is the content of its download node, so it is read the same way.
 */
export const downloadPath = (nodeId: string): string => `${NODES}/${encodeURIComponent(nodeId)}/content?attachment=true`;

/** One version's content as an attachment (works with read permission only), without the session ticket. */
export const versionDownloadPath = (nodeId: string, label: string): string =>
  `${NODES}/${encodeURIComponent(nodeId)}/versions/${encodeURIComponent(label)}/content?attachment=true`;

/**
 * The file name in a Content-Disposition header (RFC 6266): `filename*` (UTF-8, percent-encoded) before `filename`,
 * else `fallback`. Only the last path segment is kept and control characters are dropped: the browser saves it.
 */
export function fileNameOf(disposition: string | null, fallback: string): string {
  const header = disposition ?? '';
  const extended = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header)?.[1];
  let name: string | undefined;
  if (extended) {
    try {
      name = decodeURIComponent(extended.trim());
    } catch {
      // Not valid UTF-8: the plain parameter or the fallback.
    }
  }
  name ??= /filename\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;\s]+))/i.exec(header)?.slice(1).find((v) => v !== undefined)?.replace(/\\(.)/g, '$1');
  const clean = name?.split(/[\\/]/).pop()?.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return clean || fallback;
}

/** Bytes read so far; `total` is null when the answer gives no length. */
export interface FileProgress {
  loaded: number;
  total: number | null;
}

/**
 * Reads a download address with the ticket in the Authorization header (a 401 ends the session, as in `ticketFetch`)
 * and resolves to the file and its name. `onProgress` follows the read; `signal` stops it.
 */
export async function fetchFile(
  path: string,
  fallbackName: string,
  { signal, onProgress }: { signal?: AbortSignal; onProgress?: (progress: FileProgress) => void } = {},
): Promise<{ blob: Blob; name: string }> {
  const res = await ticketFetch(path, { signal });
  const name = fileNameOf(res.headers.get('Content-Disposition'), fallbackName);
  const length = Number(res.headers.get('Content-Length'));
  const total = Number.isFinite(length) && length > 0 ? length : null;
  const type = res.headers.get('Content-Type') ?? '';
  if (!res.body) return { blob: await res.blob(), name };
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  const reader = res.body.getReader();
  onProgress?.({ loaded, total });
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    onProgress?.({ loaded, total });
  }
  return { blob: new Blob(chunks as BlobPart[], { type }), name };
}

/** How long the object URL of a saved file is kept: the browser starts saving from it after the click. */
const SAVE_URL_LIFETIME_MS = 60_000;

/** Hands a file to the browser to save under `name`, as a download from an object URL (no address with the ticket). */
export function saveFile(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), SAVE_URL_LIFETIME_MS);
}

/** Done, or stopped for good. */
export const isFinished = (job: ZipJob) => job.status !== 'PENDING' && job.status !== 'IN_PROGRESS';
