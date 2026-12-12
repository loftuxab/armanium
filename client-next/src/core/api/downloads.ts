import type { Download } from '@alfresco/js-api';
import { apis } from './client';
import { contentUrl } from './content';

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

/** The finished zip, as an attachment. */
export const zipUrl = (id: string): string => contentUrl(id);

/** Done, or stopped for good. */
export const isFinished = (job: ZipJob) => job.status !== 'PENDING' && job.status !== 'IN_PROGRESS';
