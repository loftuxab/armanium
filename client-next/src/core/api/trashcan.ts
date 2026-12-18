import { apis } from './client';
import { iso, mapNode, PAGE_SIZE, type AppNode, type Page } from './nodes';

/** A deleted node. `pathElements` are those of its original folder (the node itself is not part of them). */
export interface TrashItem extends AppNode {
  archivedAt: string | null;
  /** Display name of whoever deleted it. */
  archivedBy: string;
  archivedById: string;
  /** False when the original folder is gone itself: the repository sends no path then. */
  hasOriginalFolder: boolean;
}

/**
 * The user's deleted items, newest first (an administrator gets everyone's). A deleted folder is one entry. The
 * repository has no filter for this list (`where` is 400) and no `parentId` on its entries.
 */
export async function listDeleted(skipCount: number): Promise<Page<TrashItem>> {
  const res = await apis.trashcan.listDeletedNodes({ include: ['path'], skipCount, maxItems: PAGE_SIZE });
  const entries = res.list?.entries ?? [];
  const pagination = res.list?.pagination;
  return {
    items: entries.flatMap(({ entry }) =>
      entry
        ? [{
            ...mapNode(entry),
            archivedAt: iso(entry.archivedAt),
            archivedBy: entry.archivedByUser?.displayName ?? entry.archivedByUser?.id ?? '',
            archivedById: entry.archivedByUser?.id ?? '',
            hasOriginalFolder: !!entry.path,
          }]
        : [],
    ),
    totalItems: pagination?.totalItems ?? entries.length,
    hasMoreItems: pagination?.hasMoreItems ?? false,
    skipCount: pagination?.skipCount ?? skipCount,
  };
}

/** Gone for good, with everything in it; there is no way back. */
export async function deletePermanently(nodeId: string): Promise<void> {
  await apis.trashcan.deleteDeletedNode(nodeId);
}
