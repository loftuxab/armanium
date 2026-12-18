import { useEffect } from 'react';
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from '@tanstack/react-query';
import { httpStatus, isNotFoundOrForbidden } from '../api/client';
import { getRenditionStatus, requestRendition } from '../api/content';
import { addFavourite, FAVOURITES_PAGE_SIZE, listFavourites, listPinnedSites, pinSite, removeFavourite, unpinSite, type FavouriteItem } from '../api/favorites';
import { search, SEARCH_PAGE_SIZE, searchQuery, searchTypeCounts, type SearchParams } from '../api/search';
import { useAuth } from '../auth/AuthContext';
import { getConfig } from '../config/config';
import { useT } from '../i18n';
import { resolveRoot, type BrowseRoot, type RootKind } from '../api/roots';
import { getNode, listChildren, PAGE_SIZE, type AppNode, type ChildKind, type Page } from '../api/nodes';
import { listVersions, VERSIONS_PAGE_SIZE } from '../api/versions';
import { getLinkedNode } from '../api/checkout';
import { listDeleted, type TrashItem } from '../api/trashcan';
import { getOnlineEditSettings } from '../api/onlineEdit';
import { convertTarget, convertTargets, downloadAsTargets, editableExtensions, type ConvertTarget, type OnlineEditSettings } from '../onlineEdit/rules';
import { can } from '../actions/permissions';
import { COMMENTS_PAGE_SIZE, listComments } from '../api/comments';
import {
  findSites, getDocumentLibraryId, getSite, listMyGroupIds, listMySites, listSiteGroups, listSites, listSiteUsers, MY_GROUPS_PAGE_SIZE, MY_SITES_PAGE_SIZE,
  SITES_PAGE_SIZE, WRITER_ROLES, type AppSite, type SiteMember,
} from '../api/sites';
import { waitForRendition } from '../preview/previewPlan';
import { getClassDefinition, type ClassDefinition } from '../api/model';
import { AUTHORITY_PAGE_SIZE, findGroups, findPeople, getGroupName, getPersonName, type Authority } from '../api/permissions';
import type { FormModel } from '../forms/resolve';
import { getPerson } from '../api/people';
import { listLinked, listPickable, PICK_SEARCH_PAGE_SIZE, searchPickable } from '../api/associations';
import { findTags, listNodeTags, TAGS_PAGE_SIZE, type AppTag } from '../api/tags';
import { getInheritedRules, getRuleConstraints, getRuleDefinitions, getRuleDetail, getRuleSet } from '../api/rules';
import { inheritProbe } from '../rules/rules';
import { CATEGORIES_PAGE_SIZE, getCategory, listNodeCategories, listSubcategories, ROOT_CATEGORY, type AppCategory } from '../api/categories';

/** Query keys, exported so other code can invalidate. A shorter key matches all longer ones. */
export const queryKeys = {
  /** Everything about sites; a shorter key matches the longer ones below. */
  sites: () => ['sites'] as const,
  siteList: () => ['sites', 'list'] as const,
  siteSearch: (term: string) => ['sites', 'search', term] as const,
  site: (siteId: string) => ['sites', 'site', siteId] as const,
  pinnedSites: () => ['sites', 'pinned'] as const,
  mySites: () => ['sites', 'mine'] as const,
  /** The users or groups that are members of a site. */
  siteMembers: (siteId: string, kind: 'users' | 'groups') => ['siteMembers', siteId, kind] as const,
  /** The ids of the groups the user is in. */
  myGroups: () => ['myGroups'] as const,
  documentLibrary: (siteId: string) => ['documentLibrary', siteId] as const,
  /** The node id of Shared Files or My Files. */
  browseRoot: (kind: RootKind) => ['browseRoot', kind] as const,
  /** Every single node; a shorter key matches the longer ones below. */
  nodes: () => ['node'] as const,
  node: (nodeId: string) => ['node', nodeId] as const,
  /** Every children list (list view and folder tree, all folders and sorts). */
  allChildren: () => ['children'] as const,
  /** The children lists of one folder, of one kind or both, in every sort. */
  childLists: (folderId: string, kind?: ChildKind) => (kind ? ['children', folderId, kind] : ['children', folderId]) as readonly string[],
  children: (folderId: string, kind: ChildKind, orderBy?: string[]) => ['children', folderId, kind, orderBy ?? []] as const,
  favourites: () => ['favourites'] as const,
  /** The user's deleted items. */
  trash: () => ['trash'] as const,
  rendition: (nodeId: string, renditionId: string) => ['rendition', nodeId, renditionId] as const,
  versions: (nodeId: string) => ['versions', nodeId] as const,
  comments: (nodeId: string) => ['comments', nodeId] as const,
  /** The working copy of a checked-out original, or the original of a working copy; all of them with no id. */
  linked: (nodeId?: string) => (nodeId ? ['linked', nodeId] : ['linked']) as readonly string[],
  /** What the OnlyOffice plugin edits. */
  onlineEditSettings: () => ['onlineEdit', 'settings'] as const,
  /** A type or aspect of the content model. */
  modelClass: (kind: 'type' | 'aspect', id: string) => ['model', kind, id] as const,
  /** What the properties form needs for a node of this type with these aspects. */
  formModel: (nodeType: string, aspectNames: string[]) => ['model', 'form', nodeType, ...aspectNames] as const,
  /** The display name of a user or group. */
  authority: (id: string) => ['authority', id] as const,
  /** The targets or sources of a node's peer associations; both with no direction. */
  associations: (nodeId: string, direction?: 'targets' | 'sources') => (direction ? ['associations', nodeId, direction] : ['associations', nodeId]) as readonly string[],
  /** Nodes of a class to link to: a folder's children, or a search. */
  pickable: (from: string, cls: string) => ['pickable', from, cls] as const,
  pickSearch: (term: string, cls: string, rootIds: string[]) => ['pickable', 'search', term, cls, rootIds] as const,
  /** What is stored about a user (the user pop-up). */
  person: (id: string) => ['person', id] as const,
  /** People or groups matching a term (the Add user or group dialog). */
  authoritySearch: (kind: 'people' | 'groups', term: string) => ['authoritySearch', kind, term] as const,
  /** The tags of a node; tags matching a typed text (suggestions). */
  nodeTags: (nodeId: string) => ['tags', 'node', nodeId] as const,
  tagSuggestions: (term: string) => ['tags', 'find', term] as const,
  /** The categories a node is linked to; the subcategories of a category (`-root-` for the top). */
  nodeCategories: (nodeId: string) => ['categories', 'node', nodeId] as const,
  subcategories: (parentId: string) => ['categories', 'children', parentId] as const,
  category: (id: string) => ['categories', 'one', id] as const,
  categoryPath: (id: string) => ['categories', 'path', id] as const,
  /** Everything about folder rules; a shorter key matches the longer ones below. */
  rules: () => ['rules'] as const,
  ruleSet: (folderId: string) => ['rules', 'set', folderId] as const,
  inheritedRules: (folderId: string) => ['rules', 'inherited', folderId] as const,
  rule: (folderId: string, ruleId: string) => ['rules', 'rule', folderId, ruleId] as const,
  /** The action and condition definitions (not under `rules`: rule changes leave them). */
  ruleDefinitions: () => ['ruleDefinitions'] as const,
  ruleConstraints: () => ['ruleDefinitions', 'constraints'] as const,
  /** Everything about searches. */
  search: () => ['search'] as const,
  allSearchResults: () => ['search', 'results'] as const,
  // The user id is part of the key because `mine` depends on it.
  searchResults: (params: SearchParams, userId: string | null) => ['search', 'results', params, userId] as const,
  searchTypeCounts: (params: SearchParams, userId: string | null) =>
    ['search', 'typeCounts', { ...params, type: 'all' }, userId] as const,
};

// Retrying a missing or forbidden node only delays the "not found" state.
const retryUnlessClientError = (count: number, error: unknown) => count < 1 && !isNotFoundOrForbidden(error);

const SITES_STALE = 5 * 60_000;
const nextSitesPage = (last: Page<AppSite>) => (last.hasMoreItems ? last.skipCount + SITES_PAGE_SIZE : undefined);

/** Every site the server lists (the caller hides the ones the user may not see), 25 per page. */
export function useSiteList() {
  return useInfiniteQuery({
    queryKey: queryKeys.siteList(),
    queryFn: ({ pageParam }) => listSites(pageParam),
    initialPageParam: 0,
    getNextPageParam: nextSitesPage,
    staleTime: SITES_STALE,
  });
}

/** Server-side search; `term` must pass `isSearchTerm`. */
export function useSiteSearch(term: string, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: queryKeys.siteSearch(term),
    queryFn: ({ pageParam }) => findSites(term, pageParam),
    initialPageParam: 0,
    getNextPageParam: nextSitesPage,
    enabled,
    staleTime: SITES_STALE,
  });
}

/** One site with the user's role in it (none for a non-member); a site the user cannot see is a 404. */
export function useSite(siteId: string | null | undefined) {
  return useQuery({
    queryKey: queryKeys.site(siteId ?? ''),
    queryFn: () => getSite(siteId!),
    enabled: !!siteId,
    staleTime: SITES_STALE,
    retry: retryUnlessClientError,
  });
}

/** The user's site memberships with their role, 100 per page. */
export function useMySites() {
  return useInfiniteQuery({
    queryKey: queryKeys.mySites(),
    queryFn: ({ pageParam }) => listMySites(pageParam),
    initialPageParam: 0,
    getNextPageParam: (last: Page<AppSite>) => (last.hasMoreItems ? last.skipCount + MY_SITES_PAGE_SIZE : undefined),
    staleTime: SITES_STALE,
  });
}

/**
 * Whether the user has a site role that may add items somewhere, or may add to Shared Files or My Files, so copy and
 * move have a destination; false until known. Further pages load only until one such site is found.
 * shortcut: permissions set on single folders outside the user's sites are not seen; ask the
 * repository per folder (the picker does) if installations rely on them.
 */
export function useMayFile(): boolean {
  const query = useMySites();
  const inRoot = useBrowseRoots().roots.some((r) => r.canCreate);
  const found = inRoot || !!query.data?.pages.some((p) => p.items.some((s) => WRITER_ROLES.includes(s.role ?? '')));
  useFetchUntil(query, found);
  return found;
}

/** The site's direct user members or its group members, a page at a time. */
export function useSiteMembers(siteId: string, kind: 'users' | 'groups') {
  return useInfiniteQuery({
    queryKey: queryKeys.siteMembers(siteId, kind),
    queryFn: ({ pageParam }) => (kind === 'users' ? listSiteUsers : listSiteGroups)(siteId, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last: Page<SiteMember>) => (last.hasMoreItems ? last.skipCount + PAGE_SIZE : undefined),
    retry: retryUnlessClientError,
  });
}

/**
 * Whether the user is in the group; false until known. The repository cannot filter the user's groups, so the pages
 * load until the group is found or they end, once per session (nothing but a sign-out drops them); not asked for
 * while `enabled` is false.
 */
export function useIsInGroup(groupId: string | null, enabled: boolean): boolean {
  const query = useInfiniteQuery({
    queryKey: queryKeys.myGroups(),
    queryFn: ({ pageParam }) => listMyGroupIds(pageParam),
    initialPageParam: 0,
    getNextPageParam: (last: Page<string>) => (last.hasMoreItems ? last.skipCount + MY_GROUPS_PAGE_SIZE : undefined),
    enabled,
    staleTime: Infinity,
    gcTime: Infinity,
  });
  const found = !!groupId && !!query.data?.pages.some((p) => p.items.includes(groupId));
  useFetchUntil(query, found);
  return found;
}

export function usePinnedSites() {
  return useQuery({ queryKey: queryKeys.pinnedSites(), queryFn: listPinnedSites });
}

/** Pins or unpins a site. The pinned list is the only place that holds pin state, so updating it updates every row. */
export function useSetPinned() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ site, pinned }: { site: AppSite; pinned: boolean }) => (pinned ? pinSite(site.guid) : unpinSite(site.guid)),
    onMutate: async ({ site, pinned }) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.pinnedSites() });
      const before = queryClient.getQueryData<AppSite[]>(queryKeys.pinnedSites());
      queryClient.setQueryData<AppSite[]>(queryKeys.pinnedSites(), (old = []) =>
        pinned ? [...old.filter((s) => s.id !== site.id), site] : old.filter((s) => s.id !== site.id),
      );
      return { before };
    },
    onError: (_error, _vars, context) => queryClient.setQueryData(queryKeys.pinnedSites(), context?.before),
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.pinnedSites() }),
  });
}

/**
 * Loads further pages until `enough` (e.g. pinned or hidden sites used up the first page); stops at
 * an error. Several users of one list each ask, so a page already on its way is joined, not
 * requested again (by default fetchNextPage cancels and repeats it).
 */
export function useFetchUntil(query: { hasNextPage: boolean; isFetching: boolean; isError: boolean; fetchNextPage: (options?: { cancelRefetch?: boolean }) => unknown }, enough: boolean) {
  const { hasNextPage, isFetching, isError, fetchNextPage } = query;
  useEffect(() => {
    if (!enough && hasNextPage && !isFetching && !isError) void fetchNextPage({ cancelRefetch: false });
  }, [enough, hasNextPage, isFetching, isError, fetchNextPage]);
}


export function useDocumentLibrary(siteId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.documentLibrary(siteId ?? ''),
    queryFn: () => getDocumentLibraryId(siteId!),
    enabled: !!siteId,
    staleTime: Infinity,
    retry: retryUnlessClientError,
  });
}

const ROOT_KINDS: RootKind[] = ['shared', 'my'];

/**
 * Shared Files and My Files as far as the config enables them and the repository lets the user read them (a root
 * that cannot be read, 403 or 404, is left out without an error and not asked for again this session). `isPending`
 * until each root has answered once. `failed` lists the roots whose request failed otherwise (server error, network):
 * unknown, not absent, and asked again whenever a component that wants the roots mounts.
 */
export function useBrowseRoots(): { roots: BrowseRoot[]; isPending: boolean; failed: RootKind[] } {
  const t = useT();
  const enabled = getConfig().roots;
  const found = useQueries({
    queries: ROOT_KINDS.map((kind) => ({
      queryKey: queryKeys.browseRoot(kind),
      queryFn: () => resolveRoot(kind),
      enabled: kind === 'shared' ? enabled.sharedFiles : enabled.myFiles,
      staleTime: Infinity,
      gcTime: Infinity,
      retry: 1,
    })),
  });
  const labels = { shared: t('rootSharedFiles'), my: t('rootMyFiles') };
  // Still failed while it is asked again: neither pending (no page waits for a retry) nor absent.
  const failed = (q: (typeof found)[number]) => q.data === undefined && q.errorUpdatedAt > 0;
  return {
    roots: ROOT_KINDS.flatMap((kind, i) => (found[i].data ? [{ kind, ...found[i].data!, label: labels[kind] }] : [])),
    isPending: found.some((q) => q.isLoading && !failed(q)),
    failed: ROOT_KINDS.filter((_, i) => failed(found[i])),
  };
}

export function useNode(nodeId: string | undefined) {
  const query = useQuery({
    queryKey: queryKeys.node(nodeId ?? ''),
    queryFn: () => getNode(nodeId!),
    enabled: !!nodeId,
    retry: retryUnlessClientError,
  });
  // A node that answers 404 or 403 is gone for this user: never show its last data (or actions on it).
  return isNotFoundOrForbidden(query.error) ? { ...query, data: undefined } : query;
}

// The model changes only when an administrator deploys one; every language is read again on a switch (resetQueries).
const classDefinition = (qc: QueryClient, kind: 'type' | 'aspect', id: string) =>
  qc.fetchQuery({ queryKey: queryKeys.modelClass(kind, id), queryFn: () => getClassDefinition(kind, id), staleTime: Infinity });

async function loadFormModel(qc: QueryClient, nodeType: string, aspectNames: string[]): Promise<FormModel> {
  // cm:titled holds the standard title and description: writing them applies it, so they are editable on any node.
  const aspects = Promise.all([...new Set([...aspectNames, 'cm:titled'])].map((id) => classDefinition(qc, 'aspect', id)));
  const classes: Record<string, ClassDefinition> = {};
  const typeChain: string[] = [];
  for (let id: string | null = nodeType; id && !typeChain.includes(id);) {
    typeChain.push(id);
    const def = await classDefinition(qc, 'type', id);
    if (!def) break;
    classes[id] = def;
    id = def.parentId;
  }
  for (const def of await aspects) if (def) classes[def.id] = def;
  return { typeChain, classes };
}

/** The node's type with its parent types and its aspects, each read once per UI language. */
export function useFormModel(node: AppNode) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: queryKeys.formModel(node.nodeType, node.aspectNames),
    queryFn: () => loadFormModel(qc, node.nodeType, node.aspectNames),
    staleTime: Infinity,
    // A refetched node with other aspects (e.g. locked meanwhile) keeps an open form on the model it had.
    placeholderData: keepPreviousData,
  });
}

/** The aspects (or types) by id, each read once per UI language; an entry's data is null when the repository does not know it. */
export function useAspectDefinitions(ids: string[], kind: 'type' | 'aspect' = 'aspect') {
  return useQueries({
    queries: ids.map((id) => ({ queryKey: queryKeys.modelClass(kind, id), queryFn: () => getClassDefinition(kind, id), staleTime: Infinity })),
  });
}

/**
 * Every page's `totalItems` less what `listings.exclude` left out of the pages loaded so far.
 * shortcut: excluded nodes on pages not loaded yet still count, so the total can be too high until the last page is loaded; count them in the repository (a search) if users notice.
 */
const lessExcluded = (data: InfiniteData<Page<AppNode>>): InfiniteData<Page<AppNode>> => {
  const excluded = data.pages.reduce((sum, p) => sum + (p.excluded ?? 0), 0);
  return excluded === 0 ? data : { ...data, pages: data.pages.map((p) => ({ ...p, totalItems: Math.max(0, p.totalItems - excluded) })) };
};

/** Pages of 50; call `fetchNextPage` while `hasNextPage`. Use `flatItems(data)` for the rows. */
export function useChildren(
  folderId: string | undefined,
  { kind, orderBy, enabled = true }: { kind: ChildKind; orderBy?: string[]; enabled?: boolean },
) {
  return useInfiniteQuery({
    queryKey: queryKeys.children(folderId ?? '', kind, orderBy),
    queryFn: ({ pageParam }) => listChildren(folderId!, { kind, orderBy, skipCount: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last) => (last.hasMoreItems ? last.skipCount + PAGE_SIZE : undefined),
    select: lessExcluded,
    enabled: enabled && !!folderId,
    retry: retryUnlessClientError,
  });
}

/** The version history of a document, newest first, in pages of 10. */
export function useVersions(nodeId: string) {
  return useInfiniteQuery({
    queryKey: queryKeys.versions(nodeId),
    queryFn: ({ pageParam }) => listVersions(nodeId, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last) => (last.hasMoreItems ? last.skipCount + VERSIONS_PAGE_SIZE : undefined),
    retry: retryUnlessClientError,
  });
}

/**
 * The other half of a check-out (see `getLinkedNode`); requested only for those nodes, and only while
 * `enabled` (a list row asks when its menu opens). When the node itself is gone the request fails and the
 * last answer stays, so a vanished working copy still knows its original.
 */
export function useLinkedNode(node: AppNode, enabled = true) {
  return useQuery({
    queryKey: queryKeys.linked(node.id),
    queryFn: () => getLinkedNode(node),
    enabled: enabled && (node.checkedOut || node.workingCopy),
    retry: retryUnlessClientError,
  });
}

/**
 * What the OnlyOffice plugin's settings say, read once and shared by `select`. Null while unknown, with online editing
 * off in the config (the plugin is then never called), and when the plugin does not answer (404: not installed): nothing
 * is shown then, and the failed read is not repeated for each row (`retryOnMount`).
 */
function useOnlineEditSettings<T>(select: (settings: OnlineEditSettings) => T): T | null {
  const { data } = useQuery({
    queryKey: queryKeys.onlineEditSettings(),
    queryFn: getOnlineEditSettings,
    select,
    enabled: getConfig().onlineEdit.enabled,
    staleTime: 60 * 60_000,
    retry: false,
    retryOnMount: false,
  });
  return data ?? null;
}

/** The extensions the plugin edits. */
export const useEditableFormats = (): ReadonlySet<string> | null => useOnlineEditSettings(editableExtensions);

/** The extensions the plugin converts, with what they are converted to. */
export const useConvertFormats = (): ReadonlyMap<string, ConvertTarget> | null => useOnlineEditSettings(convertTargets);

/** The extensions the plugin writes to other formats (Download as), with those formats. */
export const useDownloadAsFormats = (): ReadonlyMap<string, readonly string[]> | null => useOnlineEditSettings(downloadAsTargets);

/**
 * Whether the user may add documents to the folder a node is in; undefined while that is not known (loading, or the folder
 * cannot be read), which is not "allowed". Only a node that Convert format could otherwise offer needs it: the folder
 * is then read through `useNode`, so a folder the view shows has been read already (the same query) and a list of
 * hundreds of rows asks for nothing more.
 */
export function useParentCanCreate(node: AppNode): boolean | undefined {
  const convertFormats = useConvertFormats();
  const needed = !!node.parentId && !!convertTarget(node, convertFormats);
  const { data: parent } = useNode(needed ? node.parentId! : undefined);
  return parent ? can(parent, 'create', null) : undefined;
}

/** The comments on a node, newest first, in pages of 10. */
export function useComments(nodeId: string) {
  return useInfiniteQuery({
    queryKey: queryKeys.comments(nodeId),
    queryFn: ({ pageParam }) => listComments(nodeId, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last) => (last.hasMoreItems ? last.skipCount + COMMENTS_PAGE_SIZE : undefined),
    retry: retryUnlessClientError,
  });
}

/**
 * Display names of users and groups by id, each asked for once; an id is missing from the map while its
 * name loads, and when the authority no longer exists.
 */
export function useAuthorityNames(ids: string[]): Map<string, string> {
  const results = useQueries({
    queries: ids.map((id) => ({
      queryKey: queryKeys.authority(id),
      queryFn: () => (id.startsWith('GROUP_') ? getGroupName(id) : getPersonName(id)),
      staleTime: Infinity,
      retry: retryUnlessClientError,
      // A removed authority (404) is not asked for again by the next panel that shows it.
      retryOnMount: false,
    })),
  });
  return new Map(ids.flatMap((id, i) => (results[i].data ? [[id, results[i].data!] as const] : [])));
}

/** What the repository stores about a user, asked for once per session (while mounted: the pop-up is open). */
export function usePerson(id: string) {
  return useQuery({ queryKey: queryKeys.person(id), queryFn: () => getPerson(id), staleTime: Infinity, retry: retryUnlessClientError });
}

/** All the targets (or sources) of the node's peer associations. */
export function useLinkedNodes(nodeId: string, direction: 'targets' | 'sources') {
  return useQuery({ queryKey: queryKeys.associations(nodeId, direction), queryFn: () => listLinked(nodeId, direction), retry: retryUnlessClientError });
}

/** A folder's children of the class, in pages of 50; none while `folderId` is null. */
export function usePickable(folderId: string | null, cls: string) {
  return useInfiniteQuery({
    queryKey: queryKeys.pickable(folderId ?? '', cls),
    queryFn: ({ pageParam }) => listPickable(folderId!, cls, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last: Page<AppNode>) => (last.hasMoreItems ? last.skipCount + PAGE_SIZE : undefined),
    select: lessExcluded,
    enabled: !!folderId,
    retry: retryUnlessClientError,
  });
}

/** Nodes of the class found by words in the sites and the roots, in pages of 25; asked for only while `enabled`. */
export function usePickSearch(term: string, cls: string, rootIds: string[], enabled: boolean) {
  return useInfiniteQuery({
    queryKey: queryKeys.pickSearch(term, cls, rootIds),
    queryFn: ({ pageParam }) => searchPickable(term, cls, rootIds, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last: Page<AppNode>) => (last.hasMoreItems ? last.skipCount + PICK_SEARCH_PAGE_SIZE : undefined),
    enabled,
  });
}

/** People or groups matching `term`, in pages of 10; asked for only while `enabled`. */
export function useAuthoritySearch(kind: 'people' | 'groups', term: string, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: queryKeys.authoritySearch(kind, term),
    queryFn: ({ pageParam }) => (kind === 'people' ? findPeople : findGroups)(term, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last: Page<Authority>) => (last.hasMoreItems ? last.skipCount + AUTHORITY_PAGE_SIZE : undefined),
    enabled,
  });
}

/** All the tags of a node (every page is read: the section shows them all); not asked for while `enabled` is false. */
export function useNodeTags(nodeId: string, enabled: boolean) {
  const query = useInfiniteQuery({
    queryKey: queryKeys.nodeTags(nodeId),
    queryFn: ({ pageParam }) => listNodeTags(nodeId, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last: Page<AppTag>) => (last.hasMoreItems ? last.skipCount + TAGS_PAGE_SIZE : undefined),
    enabled,
    retry: retryUnlessClientError,
  });
  useFetchUntil(query, false);
  return query;
}

/** Existing tags starting with `term`, a few; asked for only while `enabled`. */
export function useTagSuggestions(term: string, enabled: boolean) {
  return useQuery({ queryKey: queryKeys.tagSuggestions(term), queryFn: () => findTags(term), enabled, staleTime: 60_000 });
}

/** The last answer was 404: the endpoint is missing (a repository older than ACS 7.4), not asked again on mount; other errors are. */
const missing = (qc: QueryClient, key: readonly unknown[]) => httpStatus(qc.getQueryState(key)?.error) === 404;

/**
 * All the categories a node is linked to, with their paths; not asked for while `enabled` is false. A repository older than
 * ACS 7.4 answers 404 (no category endpoints), which is not asked again.
 */
export function useNodeCategories(nodeId: string, enabled: boolean) {
  const qc = useQueryClient();
  const query = useInfiniteQuery({
    queryKey: queryKeys.nodeCategories(nodeId),
    queryFn: ({ pageParam }) => listNodeCategories(nodeId, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last: Page<AppCategory>) => (last.hasMoreItems ? last.skipCount + CATEGORIES_PAGE_SIZE : undefined),
    enabled,
    retry: retryUnlessClientError,
    retryOnMount: !missing(qc, queryKeys.nodeCategories(nodeId)),
  });
  useFetchUntil(query, false);
  return query;
}

/** The subcategories of a category, a page at a time; while `enabled` is false only what is cached (a 404 there: no category endpoints). */
export function useSubcategories(parentId: string, enabled = true) {
  const qc = useQueryClient();
  return useInfiniteQuery({
    queryKey: queryKeys.subcategories(parentId),
    queryFn: ({ pageParam }) => listSubcategories(parentId, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last: Page<AppCategory>) => (last.hasMoreItems ? last.skipCount + CATEGORIES_PAGE_SIZE : undefined),
    retry: retryUnlessClientError,
    retryOnMount: !missing(qc, queryKeys.subcategories(parentId)),
    enabled,
  });
}

const categoryOptions = (id: string) => ({
  queryKey: queryKeys.category(id),
  queryFn: () => getCategory(id),
  retry: retryUnlessClientError,
  staleTime: 5 * 60_000,
});

/** One category with its path (a search's category filter); null asks for nothing. */
export function useCategory(id: string | null) {
  const qc = useQueryClient();
  return useQuery({ ...categoryOptions(id ?? ''), enabled: id !== null, retryOnMount: !missing(qc, queryKeys.category(id ?? '')) });
}

/** The category and those above it, top first (with their parents): one request per level, each cached as `useCategory`'s. */
export function useCategoryPath(id: string | null) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: queryKeys.categoryPath(id ?? ''),
    queryFn: async () => {
      const chain = [await qc.fetchQuery(categoryOptions(id!))];
      // A bound, not a depth anyone uses: a broken parent chain must not loop.
      while (chain[0].parentId !== ROOT_CATEGORY && chain.length < 50) chain.unshift(await qc.fetchQuery(categoryOptions(chain[0].parentId)));
      return chain;
    },
    enabled: id !== null,
    retry: retryUnlessClientError,
    staleTime: 5 * 60_000,
  });
}

/** A folder's own (or linked) rules and what it inherits; nothing is asked with rules off in the config. */
export function useRuleSet(folderId: string) {
  return useQuery({
    queryKey: queryKeys.ruleSet(folderId),
    queryFn: () => getRuleSet(folderId),
    enabled: getConfig().rules.enabled,
    retry: retryUnlessClientError,
  });
}

/** One rule with its conditions and actions, from the folder it is set on. */
export function useRuleDetail(folderId: string, ruleId: string) {
  return useQuery({ queryKey: queryKeys.rule(folderId, ruleId), queryFn: () => getRuleDetail(folderId, ruleId), retry: retryUnlessClientError });
}

/** The action and condition definitions, read once per UI language (a switch resets every query). */
export function useRuleDefinitions() {
  return useQuery({ queryKey: queryKeys.ruleDefinitions(), queryFn: getRuleDefinitions, staleTime: Infinity });
}

/**
 * Names of folders and categories by node id (rule parameters). One that cannot be read is left out; one that answered
 * 404 is not asked again on mount, and a 404 or 403 never shows a name cached before.
 */
export function useNodeNames(refs: { id: string; category: boolean }[]): Map<string, string> {
  const qc = useQueryClient();
  const found = useQueries({
    queries: refs.map(({ id, category }) => {
      const key = category ? queryKeys.category(id) : queryKeys.node(id);
      const options = category
        ? (categoryOptions(id) as { queryKey: readonly unknown[]; queryFn: () => Promise<{ name: string }> })
        : { queryKey: key, queryFn: () => getNode(id), retry: retryUnlessClientError };
      return { ...options, retryOnMount: !missing(qc, key) };
    }),
  });
  return new Map(refs.flatMap(({ id }, i) => {
    const { data, error } = found[i];
    return data && !isNotFoundOrForbidden(error) ? [[id, data.name] as [string, string]] : [];
  }));
}

/** The value lists of rule parameters (hundreds of aspects, properties, types), read once per UI language when the rule dialog opens. */
export function useRuleConstraints() {
  return useQuery({ queryKey: queryKeys.ruleConstraints(), queryFn: getRuleConstraints, staleTime: Infinity });
}

/**
 * Whether the listed folders (siblings) inherit an enabled rule, false until known: one request for the whole
 * listing, the inherited rules of the first folder that does not ignore them (see `inheritProbe`); none with rules
 * off in the config or when every folder ignores inherited rules.
 */
export function useSiblingsInheritRules(folders: AppNode[]): boolean {
  const probe = getConfig().rules.enabled ? inheritProbe(folders) : undefined;
  const { data } = useQuery({
    queryKey: queryKeys.inheritedRules(probe?.id ?? ''),
    queryFn: () => getInheritedRules(probe!.id),
    select: (rules) => rules.some((r) => !r.disabled),
    enabled: !!probe,
    retry: retryUnlessClientError,
  });
  return data ?? false;
}

export function flatItems(data: InfiniteData<Page<AppNode>> | undefined): AppNode[] {
  return data?.pages.flatMap((p) => p.items) ?? [];
}

/** The user's favourite documents and folders, 25 per page. */
export function useFavourites() {
  return useInfiniteQuery({
    queryKey: queryKeys.favourites(),
    queryFn: ({ pageParam }) => listFavourites(pageParam),
    initialPageParam: 0,
    getNextPageParam: (last: Page<FavouriteItem>) => (last.hasMoreItems ? last.skipCount + FAVOURITES_PAGE_SIZE : undefined),
  });
}

/** The user's deleted items, newest first, a page at a time. */
export function useTrashcan() {
  return useInfiniteQuery({
    queryKey: queryKeys.trash(),
    queryFn: ({ pageParam }) => listDeleted(pageParam),
    initialPageParam: 0,
    getNextPageParam: (last: Page<TrashItem>) => (last.hasMoreItems ? last.skipCount + PAGE_SIZE : undefined),
  });
}

function useFavouriteMutation<V extends { nodeId: string }>(fn: (v: V) => Promise<void>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: (_data, _error, { nodeId }) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.favourites() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.node(nodeId) }),
      ]),
  });
}

export const useAddFavourite = () =>
  useFavouriteMutation((v: { nodeId: string; isFolder: boolean }) => addFavourite(v.nodeId, v.isFolder));

export const useRemoveFavourite = () =>
  useFavouriteMutation((v: { nodeId: string }) => removeFavourite(v.nodeId));

/** The resolved root a search is limited to; null for sites, and while the root is not (yet) known. */
const useSearchRoot = (params: SearchParams): BrowseRoot | null => useBrowseRoots().roots.find((r) => r.kind === params.root) ?? null;

/**
 * Pages of 25 hits for the search in `params`; the first page also carries facets and type counts.
 * The previous search stays on screen while the next one loads, so the Refine panel's controls keep
 * focus. Like every query, it is dropped and refetched when the UI language changes.
 */
export function useSearch(params: SearchParams) {
  const userId = useAuth().user?.id ?? null;
  const root = useSearchRoot(params);
  return useInfiniteQuery({
    queryKey: queryKeys.searchResults(params, userId),
    queryFn: ({ pageParam }) => search(params, getConfig().searchFacets, pageParam, userId, root),
    initialPageParam: 0,
    getNextPageParam: (last) => (last.hasMoreItems ? last.skipCount + SEARCH_PAGE_SIZE : undefined),
    // A search in a root waits for the root: without it the query would have no scope.
    enabled: searchQuery(params) !== null && (!params.root || !!root),
    placeholderData: keepPreviousData,
  });
}

/** Documents and folders without the type chip; only asked for while a chip other than All is chosen. */
export function useSearchTypeCounts(params: SearchParams) {
  const userId = useAuth().user?.id ?? null;
  const root = useSearchRoot(params);
  return useQuery({
    queryKey: queryKeys.searchTypeCounts(params, userId),
    queryFn: () => searchTypeCounts(params, getConfig().searchFacets, userId, root),
    enabled: params.type !== 'all' && searchQuery(params) !== null && (!params.root || !!root),
    placeholderData: keepPreviousData,
  });
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => (clearTimeout(timer), reject(signal.reason)), { once: true });
  });

/** Thumbnails being made at once; a folder can hold hundreds of documents without one (e.g. uploaded here). */
const THUMBNAILS_AT_ONCE = 3;
let thumbnailsRunning = 0;
const thumbnailsWaiting: (() => void)[] = [];

/** Runs `fn` when fewer than THUMBNAILS_AT_ONCE others run; a finished one hands its place to the next in line. */
async function oneOfFew<T>(fn: () => Promise<T>): Promise<T> {
  if (thumbnailsRunning < THUMBNAILS_AT_ONCE) thumbnailsRunning++;
  else await new Promise<void>((resolve) => thumbnailsWaiting.push(resolve));
  try {
    return await fn();
  } finally {
    const next = thumbnailsWaiting.shift();
    if (next) next();
    else thumbnailsRunning--;
  }
}

/**
 * Whether the `doclib` thumbnail exists, once `enabled` (its image failed to load): the repository does not make
 * it for a document uploaded through the REST API, so it is asked for here, a few at a time. Each node is asked
 * once per session (a new version resets it); one that cannot have a thumbnail stays false.
 */
export function useThumbnail(nodeId: string, enabled: boolean): boolean {
  const query = useQuery({
    queryKey: queryKeys.rendition(nodeId, 'doclib'),
    queryFn: ({ signal }) =>
      oneOfFew(() => {
        // Left the screen while waiting in line: nothing is asked for.
        signal.throwIfAborted();
        return waitForRendition({
          getStatus: () => getRenditionStatus(nodeId, 'doclib'),
          request: () => requestRendition(nodeId, 'doclib'),
          sleep: (ms) => sleep(ms, signal),
        });
      }),
    enabled,
    retry: false,
    staleTime: Infinity,
    gcTime: Infinity,
  });
  return query.data === 'ready';
}

/**
 * `ready` when the rendition exists (or none is needed), `pending` while it is requested and polled,
 * `unavailable` when it cannot be made in about 30 s. Polling stops when the last user unmounts.
 */
export function useRendition(nodeId: string, renditionId: string | undefined): 'ready' | 'pending' | 'unavailable' {
  const query = useQuery({
    queryKey: queryKeys.rendition(nodeId, renditionId ?? ''),
    queryFn: ({ signal }) =>
      waitForRendition({
        getStatus: () => getRenditionStatus(nodeId, renditionId!),
        request: () => requestRendition(nodeId, renditionId!),
        sleep: (ms) => sleep(ms, signal),
      }),
    enabled: !!renditionId,
    retry: false,
    // A ready rendition stays ready (a refetch would swap the preview for "Preparing preview…");
    // "unavailable" may be a timeout or a rendition made since, so the next opening checks again.
    staleTime: ({ state }) => (state.data === 'ready' ? Infinity : 0),
  });
  if (!renditionId) return 'ready';
  if (query.data === 'ready') return 'ready';
  return query.isFetching || query.isPending ? 'pending' : 'unavailable';
}
