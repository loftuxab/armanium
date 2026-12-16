import { REPOSITORY } from './repository';
import { apiLanguage, apis, getStoredTicket, httpStatus } from './client';
import { getNode, mapNode, NODE_INCLUDE, type AppNode } from './nodes';
import type { VersionInput } from './versions';

// Locks (REST API v1) and check-out, check-in and cancel (CMIS 1.1 browser binding: v1 has no check-out).
// Checked on ACS 26.1, see README "Check out, locks and working copies".

/**
 * Lock only: `ALLOW_OWNER_CHANGES` is a WRITE_LOCK, so the owner can still upload new versions, rename,
 * move and delete; everyone else gets 409. A node that is already locked or checked out answers 409.
 */
export async function lockNode(nodeId: string): Promise<AppNode> {
  const res = await apis.nodes.lockNode(nodeId, { type: 'ALLOW_OWNER_CHANGES' }, { include: NODE_INCLUDE });
  return mapNode(res.entry);
}

/** 422 when the node is not locked or is checked out (cancel the check-out instead), 403 for a user who may not. */
export async function unlockNode(nodeId: string): Promise<AppNode> {
  const res = await apis.nodes.unlockNode(nodeId, { include: NODE_INCLUDE });
  return mapNode(res.entry);
}

export const CMIS_BROWSER = `${REPOSITORY}/api/-default-/public/cmis/versions/1.1/browser/root`;

/**
 * One CMIS browser-binding action, sent as multipart form (JSON is 400; no CSRF token is needed). The
 * session ticket authenticates in the Authorization header, never in the URL. Accept-Language is the UI
 * language: the repository names the working copy with it ("a (Working Copy).txt", "a (Arbetskopia).txt").
 * A refusal throws an Error with the HTTP `status`, as js-api does.
 * shortcut: a 401 here is not passed to the global 401 handling; the refresh that follows every
 * refusal is a js-api request and gets it there.
 */
async function cmis(fields: Record<string, string | File>): Promise<Record<string, unknown>> {
  const body = new FormData();
  for (const [key, value] of Object.entries({ ...fields, succinct: 'true' })) body.append(key, value);
  const res = await fetch(CMIS_BROWSER, {
    method: 'POST',
    body,
    headers: { Authorization: `Basic ${btoa(getStoredTicket() ?? '')}`, 'Accept-Language': apiLanguage() },
  });
  const text = await res.text();
  if (!res.ok) throw Object.assign(new Error(text), { status: res.status });
  return (text && (JSON.parse(text) as { succinctProperties?: Record<string, unknown> }).succinctProperties) || {};
}

const uuid = (nodeRef: unknown) => String(nodeRef ?? '').split('/').pop() ?? '';

/**
 * Check out: the original gets a read-only lock and `cm:checkedOut`; a working copy is created in the
 * same folder. Resolves to the working copy's node id and name, or null when it cannot be found. 409 when
 * the node is locked or checked out, 400 for a working copy, 403 without permission.
 */
export async function checkOut(nodeId: string): Promise<{ id: string; name: string } | null> {
  const props = await cmis({ cmisaction: 'checkOut', objectId: nodeId });
  if (props['cmis:isPrivateWorkingCopy'] === true || String(props['cmis:objectId'] ?? '').endsWith(';pwc')) {
    return { id: uuid(props['alfcmis:nodeRef']), name: String(props['cmis:name'] ?? '') };
  }
  // ACS 26.1 once answered 201 with the original's properties (`<id>;1.0`): the working copy is looked up.
  const copy = await linkTarget(nodeId, 'cm:workingcopylink').catch(() => null);
  return copy && { id: copy.id, name: copy.name };
}

export interface CheckInResult {
  /** The original, which keeps its id and gets the new version. */
  originalId: string;
  /** The original's name (a renamed working copy renames it). */
  name: string;
  versionLabel: string;
}

/**
 * Check in the working copy: its content (or `file`, when given) becomes a new version of the original,
 * the lock and the working copy are gone. There is no "keep checked out" flag: check out again for that.
 * A name already taken in the folder (the working copy was renamed) is 409; it then stays checked out.
 */
export async function checkIn(workingCopyId: string, { major, comment }: VersionInput, file: File | null): Promise<CheckInResult> {
  const props = await cmis({
    cmisaction: 'checkIn',
    objectId: workingCopyId,
    major: String(major),
    ...(comment && { checkinComment: comment }),
    ...(file && { content: file }),
  });
  return { originalId: String(props['cmis:versionSeriesId'] ?? ''), name: String(props['cmis:name'] ?? ''), versionLabel: String(props['cmis:versionLabel'] ?? '') };
}

/** Cancel the check-out from the working copy or from the original: the working copy and its changes are deleted. */
export async function cancelCheckOut(node: AppNode): Promise<void> {
  await cmis({ cmisaction: 'cancelCheckOut', objectId: node.workingCopy ? node.id : `${node.id};pwc` });
}

/** The first target of `assocType`; null when there is none or the user may not read it (filtered out, 200). */
async function linkTarget(nodeId: string, assocType: string): Promise<AppNode | null> {
  const res = await apis.nodes.listTargetAssociations(nodeId, { where: `(assocType='${assocType}')`, include: NODE_INCLUDE });
  const entry = res.list?.entries?.[0]?.entry;
  return entry ? mapNode(entry) : null;
}

/**
 * The other half of a check-out: the working copy of a checked-out original (`cm:workingcopylink`), the
 * original of a working copy (`cm:original`); null for any other node, or when none is found. "None" does
 * not mean deleted: ACS 26.1 leaves out a target the user may not read. Throws 404 when the node is gone.
 */
export async function getLinkedNode(node: AppNode): Promise<AppNode | null> {
  if (!node.checkedOut && !node.workingCopy) return null;
  try {
    return await linkTarget(node.id, node.workingCopy ? 'cm:original' : 'cm:workingcopylink');
  } catch (error) {
    if (httpStatus(error) === 403) return null;
    throw error;
  }
}

/** A 5xx or a dropped connection: the answer is lost, the operation may have happened. */
export const isLostAnswer = (error: unknown) => {
  const status = httpStatus(error);
  return status === undefined || status >= 500;
};

export type Settled = { state: 'done' } | { state: 'unknown'; orphan?: AppNode };

/**
 * What became of a check-in or cancel whose answer was lost (`isLostAnswer`): the working copy is read
 * once. 404: it went through (`done`). Anything else is `unknown`, even the working copy still there: the
 * repository may still be finishing the operation (e.g. behind a proxy's 504). `orphan`: the working copy,
 * when it is still there and the link lookup finds no original, which ACS 26.1 answers both for a deleted
 * original and for one the user may not read.
 */
export async function settleRelease(copyId: string | undefined): Promise<Settled> {
  if (!copyId) return { state: 'unknown' };
  let copy: AppNode;
  try {
    copy = await getNode(copyId);
  } catch (error) {
    return { state: httpStatus(error) === 404 ? 'done' : 'unknown' };
  }
  return (await getLinkedNode(copy).catch(() => undefined)) === null ? { state: 'unknown', orphan: copy } : { state: 'unknown' };
}
