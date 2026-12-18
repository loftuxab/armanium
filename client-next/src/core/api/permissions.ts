import { apis } from './client';
import { mapNode, mapPermissions, NODE_INCLUDE, type AppNode, type Page, type PermissionEntry } from './nodes';
import { quote } from './search';

// Permissions and authorities as ACS 26.1 answers (probed on ACS 26.1 during M5):
// `locallySet` in a PUT replaces the whole local list; inside a site with inheritance off the repository
// adds the site's manager group itself; names are not part of the permissions, only authority ids.

export const AUTHORITY_PAGE_SIZE = 10;
export const EVERYONE = 'GROUP_EVERYONE';

/** One change from the Permissions tab; `entry` is a row of `locallySet` as shown. */
export type PermissionChange =
  | { kind: 'role'; entry: PermissionEntry; role: string }
  | { kind: 'remove'; entry: PermissionEntry }
  | { kind: 'add'; authorityId: string; role: string }
  | { kind: 'inherit'; enabled: boolean };

const same = (a: PermissionEntry, b: PermissionEntry) =>
  a.authorityId === b.authorityId && a.name === b.name && a.accessStatus === b.accessStatus;

/** A role change or removal of an entry that someone else removed or changed meanwhile: nothing was written. */
export class PermissionsChangedError extends Error {}

/**
 * The local list after one change. Applied to a list read just before, so a change made meanwhile by
 * someone else stays. Null when the entry to change or remove is no longer there (writing then would
 * re-grant what someone else just took away), and when the authority already holds the new role in
 * another entry, allowed or denied: the repository refuses a list with both (400 "Duplicate node permissions").
 */
export function applyChange(local: PermissionEntry[], change: Exclude<PermissionChange, { kind: 'inherit' }>): PermissionEntry[] | null {
  if (change.kind !== 'add' && !local.some((e) => same(e, change.entry))) return null;
  const without = change.kind === 'add' ? local : local.filter((e) => !same(e, change.entry));
  if (change.kind === 'remove') return without;
  const added =
    change.kind === 'add'
      ? { authorityId: change.authorityId, name: change.role, accessStatus: 'ALLOWED' }
      : { authorityId: change.entry.authorityId, name: change.role, accessStatus: change.entry.accessStatus };
  return without.some((e) => e.authorityId === added.authorityId && e.name === added.name) ? null : [...without, added];
}

/**
 * Writes one change and answers the node as it is then. Inheritance is sent alone (the local list
 * stays as it is); any other change reads the local list first and sends it whole with the change.
 * Throws `PermissionsChangedError` without writing when `applyChange` finds nothing to write.
 */
export async function changePermissions(nodeId: string, change: PermissionChange): Promise<AppNode> {
  let permissions: { isInheritanceEnabled?: boolean; locallySet?: PermissionEntry[] };
  if (change.kind === 'inherit') {
    permissions = { isInheritanceEnabled: change.enabled };
  } else {
    const fresh = (await apis.nodes.getNode(nodeId, { include: ['permissions'] })).entry.permissions;
    const locallySet = applyChange(fresh ? mapPermissions(fresh).locallySet : [], change);
    if (!locallySet) throw new PermissionsChangedError();
    permissions = { locallySet };
  }
  const res = await apis.nodes.updateNode(nodeId, { permissions }, { include: NODE_INCLUDE });
  return mapNode(res.entry);
}

/** A display name of a user (`GET /people/{id}`); 404 for one that no longer exists. */
export async function getPersonName(id: string): Promise<string> {
  const { entry } = await apis.people.getPerson(id, { fields: ['id', 'displayName'] });
  return entry.displayName || entry.id;
}

/** A display name of a group (`GET /groups/{id}`); 404 for one that no longer exists. */
export async function getGroupName(id: string): Promise<string> {
  const { entry } = await apis.groups.getGroup(id, { fields: ['id', 'displayName'] });
  return entry.displayName || id;
}

export interface Authority {
  id: string;
  name: string;
  /** People: the e-mail address, shown to tell same-named people apart. */
  detail?: string;
  /** People: the user id, job title, organisation and location that are known. */
  more?: string;
}

const more = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(' · ');

/** Quotes and backslashes are dropped: the repository answers 500 to a query with them, even escaped. */
const searchText = (term: string) => term.replace(/["\\]/g, '').replace(/[*?]/g, ' ').replace(/\s+/g, ' ').trim();

const NO_RESULTS: Page<Authority> = { items: [], totalItems: 0, hasMoreItems: false, skipCount: 0 };

/**
 * The search query for people when `term` has several words: each word starts the first name, last name or
 * user name. `/queries/people` finds nothing for more than one word (ACS 26.1).
 */
export function peopleQuery(term: string): string {
  const words = searchText(term).split(' ').map((w) => quote(`${w}*`));
  return ['TYPE:"cm:person"', ...words.map((w) => `(cm:firstName:${w} OR cm:lastName:${w} OR cm:userName:${w})`)].join(' AND ');
}

/** People whose name, id or e-mail matches `term` (at least 2 characters); with several words, each must match. */
export async function findPeople(term: string, skipCount: number): Promise<Page<Authority>> {
  const text = searchText(term);
  if (!text) return NO_RESULTS;
  if (text.includes(' ')) {
    const res = await apis.search.search({
      query: { query: peopleQuery(term), language: 'afts' },
      include: ['properties'],
      paging: { skipCount, maxItems: AUTHORITY_PAGE_SIZE },
    });
    const items = (res.list?.entries ?? []).map(({ entry }) => {
      const props = (entry.properties ?? {}) as Record<string, string | undefined>;
      const id = props['cm:userName'] ?? '';
      const name = [props['cm:firstName'], props['cm:lastName']].filter(Boolean).join(' ');
      return {
        id, name: name || id, ...(props['cm:email'] && { detail: props['cm:email'] }),
        more: more(id, props['cm:jobtitle'], props['cm:organization'], props['cm:location']),
      };
    });
    const p = res.list?.pagination;
    return { items, totalItems: p?.totalItems ?? items.length, hasMoreItems: !!p?.hasMoreItems, skipCount: p?.skipCount ?? skipCount };
  }
  const res = await apis.queries.findPeople(text, {
    skipCount, maxItems: AUTHORITY_PAGE_SIZE, fields: ['id', 'displayName', 'email', 'jobTitle', 'company', 'location'],
  });
  const items = (res.list?.entries ?? []).map(({ entry }) => ({
    id: entry.id, name: entry.displayName || entry.id, ...(entry.email && { detail: entry.email }),
    more: more(entry.id, entry.jobTitle, entry.company?.organization, entry.location),
  }));
  const p = res.list?.pagination;
  return { items, totalItems: p?.totalItems ?? items.length, hasMoreItems: !!p?.hasMoreItems, skipCount: p?.skipCount ?? skipCount };
}

/**
 * The search query for groups whose display name has a word starting with `term` or whose id contains
 * it, without any site's groups. `GET /groups` has no name filter, so the search index is used.
 */
export function groupQuery(term: string): string {
  const text = searchText(term);
  return `TYPE:"cm:authorityContainer" AND (cm:authorityDisplayName:${quote(`${text}*`)} OR cm:authorityName:${quote(`*${text}*`)}) AND NOT cm:authorityName:"GROUP_site_*"`;
}

export async function findGroups(term: string, skipCount: number): Promise<Page<Authority>> {
  if (!searchText(term)) return NO_RESULTS;
  const res = await apis.search.search({
    query: { query: groupQuery(term), language: 'afts' },
    include: ['properties'],
    paging: { skipCount, maxItems: AUTHORITY_PAGE_SIZE },
  });
  const items = (res.list?.entries ?? []).map(({ entry }) => {
    const props = (entry.properties ?? {}) as Record<string, string | undefined>;
    const id = props['cm:authorityName'] ?? '';
    return { id, name: props['cm:authorityDisplayName'] || id.replace(/^GROUP_/, '') };
  });
  const p = res.list?.pagination;
  return { items, totalItems: p?.totalItems ?? items.length, hasMoreItems: !!p?.hasMoreItems, skipCount: p?.skipCount ?? skipCount };
}
