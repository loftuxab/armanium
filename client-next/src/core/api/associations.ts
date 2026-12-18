import type { Node, NodeAssociationPaging, SearchRequest } from '@alfresco/js-api';
import { apis } from './client';
import { listFiltered, mapNode, PAGE_SIZE, type AppNode, type Page } from './nodes';
import { BASE_FILTERS, exclusionQuery, quote, scopeQuery, textQuery } from './search';

// Peer associations as ACS answers: each entry of /targets and /sources is the node at the other end plus
// `association.assocType`; adding a target the node already has is 409; the repository adds the aspect that defines the
// association itself.

/** A node at the other end of a peer association. */
export interface LinkedNode extends AppNode {
  assocType: string;
}

const LINKS_PAGE_SIZE = 100;

/** All the targets (or sources) of the node, every page. */
export async function listLinked(nodeId: string, direction: 'targets' | 'sources'): Promise<LinkedNode[]> {
  const found: LinkedNode[] = [];
  for (let skipCount = 0; ;) {
    const opts = { include: ['path', 'properties'], skipCount, maxItems: LINKS_PAGE_SIZE };
    const res: NodeAssociationPaging = direction === 'targets'
      ? await apis.nodes.listTargetAssociations(nodeId, opts)
      // js-api's listSourceAssociations sends no paging.
      // The sources' aspects say where their associations are defined (see LinkedFrom).
      : await apis.nodes.get({ path: '/nodes/{nodeId}/sources', pathParams: { nodeId }, queryParams: { ...opts, include: 'path,properties,aspectNames' } });
    const entries = res.list?.entries ?? [];
    found.push(...entries.map(({ entry }) => ({ ...mapNode(entry as unknown as Node), assocType: entry.association?.assocType ?? '' })));
    if (!res.list?.pagination?.hasMoreItems || entries.length === 0) return found;
    skipCount += entries.length;
  }
}

export async function addTarget(nodeId: string, targetId: string, assocType: string): Promise<void> {
  await apis.nodes.createAssociation(nodeId, { targetId, assocType });
}

export async function removeTarget(nodeId: string, targetId: string, assocType: string): Promise<void> {
  await apis.nodes.deleteAssociation(nodeId, targetId, { assocType });
}

/** What a target class lets the picker offer: documents, folders, both, or nodes of the class (subtypes included). */
export type PickKind = 'files' | 'folders' | 'both' | 'class';

export const pickKind = (cls: string): PickKind =>
  cls === 'cm:content' ? 'files' : cls === 'cm:folder' ? 'folders' : cls === 'cm:cmobject' || cls === 'sys:base' ? 'both' : 'class';

/** The `where` for a folder's children of the class; undefined lists all of them. */
export function pickWhere(cls: string): string | undefined {
  const kind = pickKind(cls);
  return kind === 'files' ? '(isFile=true)' : kind === 'folders' ? '(isFolder=true)' : kind === 'class' ? `(nodeType='${cls} INCLUDESUBTYPES')` : undefined;
}

/** The search filter for the class (TYPE matches subtypes too). */
export function pickTypeQuery(cls: string): string {
  const kind = pickKind(cls);
  return kind === 'files' ? 'TYPE:"cm:content"' : kind === 'folders' ? 'TYPE:"cm:folder"' : kind === 'both' ? 'TYPE:"cm:content" OR TYPE:"cm:folder"' : `TYPE:${quote(cls)}`;
}

/** A folder's children of the class, a page at a time. */
export function listPickable(folderId: string, cls: string, skipCount: number): Promise<Page<AppNode>> {
  return listFiltered(async (skip) => {
    const res = await apis.nodes.listNodeChildren(folderId, { include: ['path', 'properties', 'aspectNames'], where: pickWhere(cls), orderBy: ['name ASC'], skipCount: skip, maxItems: PAGE_SIZE });
    const entries = res.list?.entries ?? [];
    const p = res.list?.pagination;
    return { items: entries.map((e) => mapNode(e.entry)), totalItems: p?.totalItems ?? entries.length, hasMoreItems: !!p?.hasMoreItems, skipCount: p?.skipCount ?? skip };
  }, skipCount, PAGE_SIZE);
}

export const PICK_SEARCH_PAGE_SIZE = 25;

/**
 * The search for nodes of the class whose name, title, description, content or tags have the words, in the sites and in
 * the roots `rootIds` (Shared Files, My Files); null without a word.
 */
export function pickSearchRequest(text: string, cls: string, rootIds: string[], skipCount: number): SearchRequest | null {
  const query = textQuery(text);
  if (!query) return null;
  const excluded = exclusionQuery();
  return {
    query: { query, language: 'afts' },
    paging: { skipCount, maxItems: PICK_SEARCH_PAGE_SIZE },
    include: ['path', 'properties'],
    filterQueries: [
      { query: [scopeQuery(null), ...rootIds.map((id) => scopeQuery(null, id))].join(' OR ') },
      { query: pickTypeQuery(cls) },
      { query: BASE_FILTERS[1] },
      ...(excluded ? [{ query: excluded }] : []),
    ],
    sort: [{ type: 'SCORE', ascending: false }],
  };
}

export async function searchPickable(text: string, cls: string, rootIds: string[], skipCount: number): Promise<Page<AppNode>> {
  const request = pickSearchRequest(text, cls, rootIds, skipCount);
  if (!request) throw new Error('search without a word');
  const res = await apis.search.search(request);
  const entries = res.list?.entries ?? [];
  const p = res.list?.pagination;
  return {
    items: entries.map(({ entry }) => mapNode(entry as unknown as Node)),
    totalItems: p?.totalItems ?? entries.length, hasMoreItems: !!p?.hasMoreItems, skipCount: p?.skipCount ?? skipCount,
  };
}

/** The search for the person node of a user id (the people API has no node id). */
export const personNodeQuery = (userId: string): string => `TYPE:"cm:person" AND =cm:userName:${quote(userId)}`;

/** The node id of the user's person node; null when the search finds none. */
export async function findPersonNode(userId: string): Promise<string | null> {
  const res = await apis.search.search({ query: { query: personNodeQuery(userId), language: 'afts' }, paging: { skipCount: 0, maxItems: 1 } });
  return res.list?.entries?.[0]?.entry.id ?? null;
}

/** A person node's name from its properties: first and last name, else the user id. */
export function personName(node: { properties: Record<string, unknown> }): { id: string; name: string } {
  const p = node.properties as Record<string, string | undefined>;
  const id = p['cm:userName'] ?? '';
  return { id, name: [p['cm:firstName'], p['cm:lastName']].filter(Boolean).join(' ') || id };
}
