import { REPOSITORY } from './repository';
import type { Node } from '@alfresco/js-api';
import { apis, ticketFetch } from './client';
import { mapNode, NODE_INCLUDE, type AppNode } from './nodes';
import type { VersionInput } from './versions';

/** `create`: a new document; `rename`: the repository picks a free name; `version`: a new version of the document of that name. */
export type UploadMode = 'create' | 'rename' | 'version';

export interface UploadRequest {
  done: Promise<AppNode>;
  abort: () => void;
}

/** What js-api returns for a request: a promise with progress events and abort. */
type Call<T> = Promise<T> & { on: (event: 'progress', fn: (p: { loaded: number }) => void) => unknown; abort: () => unknown };

/**
 * Multipart POST /nodes/{folderId}/children (XHR, so upload progress is reported). Checked on ACS 26.1:
 * - a name taken in any letter case answers 409 "<name> already exists."; also for a folder of that name;
 * - `autoRename` works only as a form field (as a query parameter it is ignored): "a.txt" becomes "a-1.txt";
 * - `overwrite` adds a version to the document of that name (any letter case, the name is kept);
 *   `majorVersion=false` makes it minor (1.0 → 1.1), as does leaving it out; `true` major (1.1 → 2.0);
 *   `comment` is the version comment. The document keeps its name and the mimetype that name implies,
 *   whatever file is sent (a PDF sent to "a.txt" stays text/plain);
 * - `overwrite` on a document that was never versioned (no cm:versionable) is 409 "already exists",
 *   like a new document: see `uploadNewVersion`;
 * - `majorVersion` is not sent for a new document: false would make its first version 0.1, not 1.0.
 */
export function uploadFile(
  folderId: string,
  file: File,
  name: string,
  mode: UploadMode,
  onProgress: (loaded: number) => void,
  { major, comment }: VersionInput = { major: false, comment: '' },
): UploadRequest {
  const form = {
    filedata: file,
    name,
    ...(mode === 'rename' && { autoRename: true }),
    ...(mode === 'version' && { overwrite: true, majorVersion: major, ...(comment && { comment }) }),
  };
  const call = apis.nodes.createNode(folderId, { name, nodeType: 'cm:content' }, { include: NODE_INCLUDE }, form) as unknown as Call<{ entry: Node }>;
  call.on('progress', (p) => onProgress(p.loaded));
  return { done: call.then((res) => mapNode(res.entry)), abort: () => void call.abort() };
}

/** The child of `folderId` called `name` in any letter case (as the repository compares names). */
export async function getChildByName(folderId: string, name: string): Promise<AppNode> {
  const res = await apis.nodes.getNode(folderId, { relativePath: name, include: NODE_INCLUDE });
  return mapNode(res.entry);
}

/** Makes the document versionable (its current content becomes 1.0) when it is not; resolves to the node. */
async function ensureVersionable(nodeId: string): Promise<Node> {
  const { entry } = await apis.nodes.getNode(nodeId, { include: ['aspectNames'] });
  const aspects = entry.aspectNames ?? [];
  if (!aspects.includes('cm:versionable')) await apis.nodes.updateNode(nodeId, { aspectNames: [...aspects, 'cm:versionable'] });
  return entry;
}

const abortError = () => new DOMException('The operation was aborted.', 'AbortError');

/**
 * A new version of `node` from `file`: an `overwrite` upload into its folder under its name (js-api sends
 * a File given to updateNodeContent as "{}", so PUT /content is not used). Checked on ACS 26.1:
 * - `overwrite` with a name that is not there creates a new document (as 0.1), so the document is read
 *   again first: gone is 404, and a rename meanwhile is followed;
 * - a document that was never versioned refuses `overwrite` (409 "already exists"); it is made
 *   versionable first, which keeps its current content as 1.0, so the new one is 1.1 or 2.0 (PUT /content
 *   would start at 0.1 and lose the old content).
 */
export function uploadNewVersion(node: AppNode, file: File, input: VersionInput, onProgress: (loaded: number) => void): UploadRequest {
  let request: UploadRequest | null = null;
  let aborted = false;
  const done = (async () => {
    const entry = await ensureVersionable(node.id);
    if (aborted) throw abortError();
    request = uploadFile(entry.parentId ?? '', file, entry.name, 'version', onProgress, input);
    return request.done;
  })();
  return {
    done,
    abort: () => {
      aborted = true;
      request?.abort();
    },
  };
}

/**
 * A converted file as a new minor version of `node`, under the new `name` (PUT /nodes/{id}/content: js-api cannot
 * send a file there, so fetch does). Checked on ACS 26.1: `name` renames the node and the new version has the
 * content type's mimetype, the older versions keep their name and format; 409 when the name is taken in the folder
 * or the node is locked (both probed: 409 "11050014 Name already exists in target parent" and 409 "11050045 Cannot perform operation since the node (id:…) is locked."). A document that was never versioned is made
 * versionable first, as for `uploadNewVersion`. `signal` stops the request.
 */
export async function uploadConvertedVersion(node: AppNode, content: Blob, name: string, mimeType: string, comment: string, signal: AbortSignal): Promise<void> {
  if (!node.aspectNames.includes('cm:versionable')) await ensureVersionable(node.id);
  const query = new URLSearchParams({ majorVersion: 'false', name, comment });
  await ticketFetch(`${REPOSITORY}/api/-default-/public/alfresco/versions/1/nodes/${encodeURIComponent(node.id)}/content?${query}`, {
    method: 'PUT',
    body: content,
    headers: { 'Content-Type': mimeType },
    signal,
  });
}
