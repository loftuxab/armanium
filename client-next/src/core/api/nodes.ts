import type { Node, NodeBodyUpdate, PermissionElement, PermissionsInfo } from '@alfresco/js-api';
import { getConfig, type ListingExclude } from '../config/config';
import { apis } from './client';

export const PAGE_SIZE = 50;

export interface PathElement {
  id: string;
  name: string;
}

export interface AppNode {
  id: string;
  name: string;
  /** cm:title, empty when not set. */
  title: string;
  description: string;
  isFolder: boolean;
  isFile: boolean;
  mimeType: string | null;
  sizeInBytes: number | null;
  /** ISO 8601, null when the server sent nothing. */
  createdAt: string | null;
  /** Display names, else the user ids; the ids themselves (for the user pop-up), '' when unknown. */
  createdBy: string;
  createdById: string;
  modifiedAt: string | null;
  modifiedBy: string;
  modifiedById: string;
  /** cm:versionLabel, null for nodes without versions. */
  versionLabel: string | null;
  isLocked: boolean;
  /** cm:lockOwner (user id) and cm:lockType (`WRITE_LOCK`, `READ_ONLY_LOCK`) of a locked node; null when unknown. */
  lockOwner: string | null;
  /** Display name of the lock owner (cm:lockOwner), else its id; null when unknown. */
  lockOwnerName: string | null;
  lockType: string | null;
  /** Aspect cm:checkedOut: the original of a working copy (it carries a read-only lock). */
  checkedOut: boolean;
  /** Aspect cm:workingcopy (decided by the aspect, never by the name). */
  workingCopy: boolean;
  /** cm:workingCopyOwner (user id) and its display name, else its id; null when not a working copy. */
  workingCopyOwner: string | null;
  workingCopyOwnerName: string | null;
  /**
   * What the user may do as the repository reports it ('create' children, 'update', 'delete',
   * 'updatePermissions'); empty when not asked for or nothing is allowed. Locks are not part of it.
   */
  allowableOperations: string[];
  parentId: string | null;
  /** Only set when the request asked for it (`include=isFavorite`). */
  isFavorite?: boolean;
  /** Ancestors from the repository root down to the parent; the node itself is not included. */
  pathElements: PathElement[];
  /** The content model type, e.g. `cm:content`, `cm:folder` or a custom subtype. */
  nodeType: string;
  /** Applied aspects as the repository lists them (it leaves out the `sys:` ones); empty when not asked for. */
  aspectNames: string[];
  /**
   * The raw properties as the repository sends them (values of the request's language for d:mltext,
   * ISO strings for dates); unset properties are absent. The properties form reads them.
   */
  properties: Record<string, unknown>;
  /** Who has access, as the repository reports it; only set when the request asked for it (`include=permissions`). */
  permissions?: NodePermissions;
}

/** One permission: a user id or a `GROUP_` id with a role (or a lower-level permission name). */
export interface PermissionEntry {
  authorityId: string;
  name: string;
  accessStatus: string;
}

export interface NodePermissions {
  isInheritanceEnabled: boolean;
  /** Empty when inheritance is off or nothing is inherited (the repository then leaves the key out). */
  inherited: PermissionEntry[];
  locallySet: PermissionEntry[];
  /** The roles the repository offers for this node. */
  settable: string[];
}

export interface Page<T> {
  items: T[];
  totalItems: number;
  hasMoreItems: boolean;
  skipCount: number;
  /** Nodes of this page left out by `listings.exclude` (see `withoutExcluded`); `totalItems` still counts them. */
  excluded?: number;
}

export type ChildKind = 'folders' | 'files';

export interface ListChildrenOptions {
  kind: ChildKind;
  /** Alfresco syntax, e.g. `['name ASC']` (the default). */
  orderBy?: string[];
  skipCount?: number;
  maxItems?: number;
}

const text = (v: unknown): string => (v == null ? '' : Array.isArray(v) ? v.join(', ') : String(v));
export const iso = (d: unknown): string | null => (d ? (d instanceof Date ? d.toISOString() : String(d)) : null);

export function mapNode(node: Node): AppNode {
  const props = (node.properties ?? {}) as Record<string, unknown>;
  const lockOwner = props['cm:lockOwner'] as { id?: string; displayName?: string } | undefined;
  const wcOwner = props['cm:workingCopyOwner'] as { id?: string; displayName?: string } | undefined;
  const aspects = node.aspectNames ?? [];
  return {
    id: node.id,
    name: node.name,
    title: text(props['cm:title']),
    description: text(props['cm:description']),
    isFolder: node.isFolder,
    isFile: node.isFile,
    mimeType: node.content?.mimeType ?? null,
    sizeInBytes: node.content?.sizeInBytes ?? null,
    createdAt: iso(node.createdAt),
    createdBy: node.createdByUser?.displayName ?? node.createdByUser?.id ?? '',
    createdById: node.createdByUser?.id ?? '',
    modifiedAt: iso(node.modifiedAt),
    modifiedBy: node.modifiedByUser?.displayName ?? node.modifiedByUser?.id ?? '',
    modifiedById: node.modifiedByUser?.id ?? '',
    versionLabel: text(props['cm:versionLabel']) || null,
    isLocked: node.isLocked ?? false,
    lockOwner: lockOwner?.id ?? null,
    lockOwnerName: lockOwner?.displayName || lockOwner?.id || null,
    lockType: text(props['cm:lockType']) || null,
    checkedOut: aspects.includes('cm:checkedOut'),
    workingCopy: aspects.includes('cm:workingcopy'),
    workingCopyOwner: wcOwner?.id ?? null,
    workingCopyOwnerName: wcOwner?.displayName || wcOwner?.id || null,
    allowableOperations: node.allowableOperations ?? [],
    parentId: node.parentId ?? null,
    ...(node.isFavorite === undefined ? {} : { isFavorite: node.isFavorite }),
    pathElements: (node.path?.elements ?? []).map((e) => ({ id: e.id ?? '', name: e.name ?? '' })),
    nodeType: node.nodeType ?? '',
    aspectNames: aspects,
    properties: props,
    ...(node.permissions && { permissions: mapPermissions(node.permissions) }),
  };
}

const entries = (list: PermissionElement[] = []): PermissionEntry[] =>
  list.map((e) => ({ authorityId: e.authorityId ?? '', name: e.name ?? '', accessStatus: e.accessStatus ?? 'ALLOWED' }));

export const mapPermissions = (p: PermissionsInfo): NodePermissions => ({
  isInheritanceEnabled: p.isInheritanceEnabled ?? true,
  inherited: entries(p.inherited),
  locallySet: entries(p.locallySet),
  settable: p.settable ?? [],
});

/**
 * What every single-node request includes; `allowableOperations` decides which actions are offered,
 * `aspectNames` tells a checked-out original and a working copy, `permissions` fills the Permissions tab.
 */
export const NODE_INCLUDE = ['path', 'properties', 'isLocked', 'allowableOperations', 'aspectNames', 'permissions'];

export async function getNode(nodeId: string): Promise<AppNode> {
  const res = await apis.nodes.getNode(nodeId, { include: [...NODE_INCLUDE, 'isFavorite'] });
  return mapNode(res.entry);
}

export function listChildren(
  folderId: string,
  { kind, orderBy = ['name ASC'], skipCount = 0, maxItems = PAGE_SIZE }: ListChildrenOptions,
): Promise<Page<AppNode>> {
  return listFiltered(async (skip) => {
    const res = await apis.nodes.listNodeChildren(folderId, {
      // The path tells what a row is (inside a site? in a root?), see `isBrowseRoot`.
      include: ['path', 'properties', 'isLocked', 'allowableOperations', 'aspectNames'],
      where: kind === 'folders' ? '(isFolder=true)' : '(isFile=true)',
      orderBy,
      skipCount: skip,
      maxItems,
    });
    const entries = res.list?.entries ?? [];
    const pagination = res.list?.pagination;
    return {
      items: entries.map((e) => mapNode(e.entry)),
      totalItems: pagination?.totalItems ?? entries.length,
      hasMoreItems: pagination?.hasMoreItems ?? false,
      skipCount: pagination?.skipCount ?? skip,
    };
  }, skipCount, maxItems);
}

/**
 * A page of children without the nodes `listings.exclude` hides: of one of its types exactly (no subtypes) or with
 * one of its aspects (the nodes need `aspectNames`). The children API cannot negate nor filter by aspect, so this is
 * done here; paging stays as the server gave it, so a page may come back shorter. A display filter only.
 */
export function withoutExcluded(page: Page<AppNode>, { types, aspects }: ListingExclude = getConfig().listings.exclude): Page<AppNode> {
  if (types.length === 0 && aspects.length === 0) return page;
  const items = page.items.filter((n) => !types.includes(n.nodeType) && !n.aspectNames.some((a) => aspects.includes(a)));
  return { ...page, items, excluded: page.items.length - items.length };
}

/**
 * The server page at `skipCount` without excluded nodes. A page whose nodes were all excluded would read as the end
 * of the list, so while that happens and the server has more, the next page is read: the result is the first page
 * with items (or the last one), with its `skipCount` and `hasMoreItems` and `excluded` counted over every page read.
 */
export async function listFiltered(
  fetchPage: (skipCount: number) => Promise<Page<AppNode>>,
  skipCount: number,
  pageSize: number,
): Promise<Page<AppNode>> {
  let excluded = 0;
  for (let skip = skipCount; ;) {
    const page = withoutExcluded(await fetchPage(skip));
    excluded += page.excluded ?? 0;
    if (page.items.length > 0 || !page.hasMoreItems || !page.excluded) return page.excluded === undefined ? page : { ...page, excluded };
    skip = page.skipCount + pageSize;
  }
}

export interface FolderFields {
  name: string;
  title: string;
  description: string;
}

/** A folder in `parentId`; empty title or description are left unset. */
export async function createFolder(parentId: string, { name, title, description }: FolderFields): Promise<AppNode> {
  const properties = { ...(title && { 'cm:title': title }), ...(description && { 'cm:description': description }) };
  const res = await apis.nodes.createNode(
    parentId,
    { name, nodeType: 'cm:folder', ...(Object.keys(properties).length > 0 && { properties }) },
    { include: NODE_INCLUDE },
  );
  return mapNode(res.entry);
}

/**
 * Changes the name and properties in one request (Accept-Language decides which language version of a
 * d:mltext property is written). `null` clears a property.
 */
export async function updateProperties(nodeId: string, change: { name?: string; properties?: Record<string, unknown> }): Promise<AppNode> {
  // js-api types properties as strings; the REST API takes numbers, booleans, lists and null too.
  const res = await apis.nodes.updateNode(nodeId, change as NodeBodyUpdate, { include: NODE_INCLUDE });
  return mapNode(res.entry);
}

/**
 * The aspect list to send: `current` without `remove`, plus `add`. The list is complete (set semantics,
 * ACS 26.1): an aspect left out is removed with its values, so it is always built from a fresh read.
 */
export const nextAspects = (current: string[], add: string[], remove: string[]): string[] =>
  [...current.filter((a) => !remove.includes(a)), ...add.filter((a) => !current.includes(a))];

/**
 * Adds and removes aspects in one request, on the aspect list read just before: an aspect someone
 * else added since the node was shown stays. Removing an aspect deletes its values; adding one fills
 * its defaults; the repository keeps the type's mandatory aspects (and the `sys:` ones it never lists).
 */
export async function changeAspects(nodeId: string, add: string[], remove: string[]): Promise<AppNode> {
  const current = (await apis.nodes.getNode(nodeId, { include: ['aspectNames'] })).entry.aspectNames ?? [];
  const res = await apis.nodes.updateNode(nodeId, { aspectNames: nextAspects(current, add, remove) }, { include: NODE_INCLUDE });
  return mapNode(res.entry);
}

/** Moves the node (a folder with its content) to the trashcan; never deletes permanently. */
export async function deleteNode(nodeId: string): Promise<void> {
  await apis.nodes.deleteNode(nodeId);
}

/**
 * Back to where it was deleted from (no body: the server answers `{}` with 400), or into `targetParentId`
 * (which needs `assocType`, else 400). The answer is the restored node, with its `parentId`.
 */
export async function restoreNode(nodeId: string, targetParentId?: string): Promise<AppNode> {
  const res = await apis.trashcan.restoreDeletedNode(
    nodeId,
    targetParentId ? { deletedNodeBodyRestore: { targetParentId, assocType: 'cm:contains' } } : undefined,
  );
  return mapNode(res.entry);
}

/**
 * Copies the node (a folder with its content) into `targetParentId`. Checked on ACS 26.1: a name taken
 * there (also the source's own folder) is 409 "Name already exists in target parent"; there is no
 * auto-rename (`autoRename=true` is ignored, still 409). A folder may be copied into itself or below
 * itself (201). No permission to add there is 403; an unknown target 404, a document as target 400.
 */
export async function copyNode(nodeId: string, targetParentId: string): Promise<AppNode> {
  const res = await apis.nodes.copyNode(nodeId, { targetParentId }, { include: NODE_INCLUDE });
  return mapNode(res.entry);
}

/**
 * Moves the node into `targetParentId`. Checked on ACS 26.1: as for copy, a taken name is 409 without
 * auto-rename and missing permission 403; into itself or below itself is 400 "Node has been pasted
 * into its own tree"; into its current folder is 200 and changes nothing.
 */
export async function moveNode(nodeId: string, targetParentId: string): Promise<AppNode> {
  const res = await apis.nodes.moveNode(nodeId, { targetParentId }, { include: NODE_INCLUDE });
  return mapNode(res.entry);
}
