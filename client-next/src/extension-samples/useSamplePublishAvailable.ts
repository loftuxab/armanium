import { useQuery } from '@tanstack/react-query';
import { ticketFetch } from '../core/api/client';
import type { AppNode } from '../core/api/nodes';
import { REPOSITORY } from '../core/api/repository';
import type { ActionUser } from '../core/documentActions';

// The webscripts of an invented product in the repository, reached through the client's repository proxy.
const SCRIPTS = `${REPOSITORY}/s/sample`;
const get = async <T>(path: string): Promise<T> => (await ticketFetch(`${SCRIPTS}/${path}`)).json() as Promise<T>;

// Kept for the session; a failed call is not repeated for each row (no retry, none on mount).
const cached = { staleTime: Infinity, retry: false, retryOnMount: false } as const;

/**
 * `useAvailable` of the sample Publish action: the product lets this user publish, and the document's folder is open
 * for publishing. Undefined until both are known, or when a call failed: the action is then not offered.
 */
export function useSamplePublishAvailable(node: AppNode, user: ActionUser): boolean | undefined {
  // One request per session: the same key for every node.
  const permissions = useQuery({
    queryKey: ['sample', 'permissions', user.id],
    queryFn: () => get<{ actions: string[] }>('permissions'),
    ...cached,
  });
  // One request per folder: every document in it has the same key. Folders are not asked about (Publish is for documents).
  const folderId = node.isFile ? node.parentId : null;
  const folder = useQuery({
    queryKey: ['sample', 'folder-status', folderId],
    queryFn: () => get<{ publishable: boolean }>(`folders/${encodeURIComponent(folderId!)}/status`),
    enabled: !!folderId,
    ...cached,
  });
  if (!permissions.data || !folder.data) return undefined;
  return permissions.data.actions.includes('publish') && folder.data.publishable;
}
