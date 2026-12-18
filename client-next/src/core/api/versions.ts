import type { Version } from '@alfresco/js-api';
import { apis } from './client';
import type { Page } from './nodes';

export const VERSIONS_PAGE_SIZE = 10;

export interface AppVersion {
  /** The version label, e.g. "1.2"; also the version's id in the API. */
  label: string;
  /** ISO 8601, null when the server sent nothing. */
  modifiedAt: string | null;
  modifiedBy: string;
  modifiedById: string;
  comment: string;
  sizeInBytes: number | null;
  /** cm:versionType MAJOR; false for MINOR or unknown. */
  major: boolean;
}

/** What the user chooses for a new version or a revert. */
export interface VersionInput {
  major: boolean;
  comment: string;
}

function mapVersion(v: Version): AppVersion {
  const at = v.modifiedAt as unknown;
  return {
    label: v.id,
    modifiedAt: at ? (at instanceof Date ? at.toISOString() : String(at)) : null,
    modifiedBy: v.modifiedByUser?.displayName ?? v.modifiedByUser?.id ?? '',
    modifiedById: v.modifiedByUser?.id ?? '',
    comment: v.versionComment ?? '',
    sizeInBytes: v.content?.sizeInBytes ?? null,
    major: (v.properties as Record<string, unknown> | undefined)?.['cm:versionType'] === 'MAJOR',
  };
}

/**
 * GET /nodes/{id}/versions, newest first. Checked on ACS 26.1: a document that was never versioned
 * (no cm:versionable) answers 200 with an empty list; `versionComment` is left out when there is none;
 * `cm:versionType` (MAJOR/MINOR) comes only with `include=properties`.
 */
export async function listVersions(nodeId: string, skipCount = 0, maxItems = VERSIONS_PAGE_SIZE): Promise<Page<AppVersion>> {
  const res = await apis.versions.listVersionHistory(nodeId, { include: ['properties'], skipCount, maxItems });
  const entries = res.list?.entries ?? [];
  const pagination = res.list?.pagination;
  return {
    items: entries.flatMap((e) => (e.entry ? [mapVersion(e.entry)] : [])),
    totalItems: pagination?.totalItems ?? entries.length,
    hasMoreItems: pagination?.hasMoreItems ?? false,
    skipCount: pagination?.skipCount ?? skipCount,
  };
}

/**
 * POST /nodes/{id}/versions/{label}/revert. Checked on ACS 26.1: the old version's content AND its
 * properties (name and title included) become a new version on top (from 2.0: 2.1 minor, 3.0 major);
 * nothing is removed from the history. Resolves to the new version's label. An unknown label is 404, a consumer gets 403.
 */
export async function revertVersion(nodeId: string, label: string, { major, comment }: VersionInput): Promise<string> {
  const res = await apis.versions.revertVersion(nodeId, label, { majorVersion: major, ...(comment && { comment }) });
  return res.entry?.id ?? '';
}

/**
 * DELETE /nodes/{id}/versions/{label}. Checked on ACS 26.1: needs the delete permission on the node (the
 * node's `allowableOperations` has `delete`); without it 403, and on a locked document only the lock owner
 * may. 204 without a body; the other labels stay as they are. An unknown or already deleted label is 404,
 * the only remaining version 422. The API also deletes the CURRENT version and then reverts the document to
 * the one before: the client never asks for that.
 */
export async function deleteVersion(nodeId: string, label: string): Promise<void> {
  await apis.versions.deleteVersion(nodeId, label);
}
