import type { Activity, Node, SearchRequest } from '@alfresco/js-api';
import { apis } from './client';
import { mapNode, type AppNode, type Page } from './nodes';
import { BASE_FILTERS, mineQuery, quote, scopeQuery } from './search';

// The Home page: what the user worked on lately, their favourites and what happened in their sites.

export const RECENT_PAGE_SIZE = 10;
export const ACTIVITIES_PAGE_SIZE = 20;
/** How far back "recent" goes, in days. */
export const RECENT_DAYS = 30;

/**
 * Documents the user created or modified in the last RECENT_DAYS days, newest first, in the sites and in the browse
 * roots (`rootIds`: Shared Files and My Files as far as they are enabled and resolved); the repository leaves out what
 * the user may not read. Nothing outside them (the Data Dictionary, other system folders).
 */
export function buildRecentRequest(userId: string, rootIds: string[], skipCount = 0, now = new Date()): SearchRequest {
  const since = new Date(now.getFullYear(), now.getMonth(), now.getDate() - RECENT_DAYS);
  return {
    query: { query: 'TYPE:"cm:content"', language: 'afts' },
    paging: { skipCount, maxItems: RECENT_PAGE_SIZE },
    include: ['path', 'properties', 'isLocked', 'allowableOperations', 'aspectNames'],
    filterQueries: [
      { query: [scopeQuery(null), ...rootIds.map((id) => scopeQuery(null, id))].join(' OR ') },
      ...BASE_FILTERS.map((query) => ({ query })),
      { query: mineQuery(userId) },
      // A working copy is listed through its original.
      { query: '-ASPECT:"cm:workingcopy"' },
      { query: `cm:modified:[${quote(since.toISOString())} TO MAX]` },
    ],
    sort: [{ type: 'FIELD', field: 'cm:modified', ascending: false }],
  };
}

export async function listRecent(userId: string, rootIds: string[], skipCount: number): Promise<Page<AppNode>> {
  const res = await apis.search.search(buildRecentRequest(userId, rootIds, skipCount));
  const items = (res.list?.entries ?? []).map(({ entry }) => mapNode(entry as unknown as Node));
  const p = res.list?.pagination;
  return { items, totalItems: p?.totalItems ?? items.length, hasMoreItems: !!p?.hasMoreItems, skipCount: p?.skipCount ?? skipCount };
}

/** Whose activities: everybody's in the user's sites, the user's own, or the others'. */
export type ActivityWho = 'all' | 'mine' | 'others';

export type ActivityKind =
  | 'fileAdded' | 'filesAdded' | 'fileUpdated' | 'fileDeleted' | 'filesDeleted' | 'fileLiked'
  | 'folderAdded' | 'foldersAdded' | 'folderDeleted' | 'foldersDeleted' | 'folderLiked'
  | 'commentCreated' | 'commentUpdated' | 'commentDeleted'
  | 'userJoined' | 'userLeft' | 'userRoleChanged' | 'groupAdded' | 'groupRemoved' | 'groupRoleChanged'
  | 'other';

/** The repository's activity types (`activityType`) shown in words; any other one is `other`. */
const KINDS: Record<string, ActivityKind> = {
  'org.alfresco.documentlibrary.file-added': 'fileAdded',
  'org.alfresco.documentlibrary.files-added': 'filesAdded',
  'org.alfresco.documentlibrary.file-created': 'fileAdded',
  'org.alfresco.documentlibrary.file-updated': 'fileUpdated',
  'org.alfresco.documentlibrary.inline-edit': 'fileUpdated',
  'org.alfresco.documentlibrary.file-deleted': 'fileDeleted',
  'org.alfresco.documentlibrary.files-deleted': 'filesDeleted',
  'org.alfresco.documentlibrary.file-liked': 'fileLiked',
  'org.alfresco.documentlibrary.folder-added': 'folderAdded',
  'org.alfresco.documentlibrary.folders-added': 'foldersAdded',
  'org.alfresco.documentlibrary.folder-deleted': 'folderDeleted',
  'org.alfresco.documentlibrary.folders-deleted': 'foldersDeleted',
  'org.alfresco.documentlibrary.folder-liked': 'folderLiked',
  'org.alfresco.comments.comment-created': 'commentCreated',
  'org.alfresco.comments.comment-updated': 'commentUpdated',
  'org.alfresco.comments.comment-deleted': 'commentDeleted',
  'org.alfresco.site.user-joined': 'userJoined',
  'org.alfresco.site.user-left': 'userLeft',
  'org.alfresco.site.user-role-changed': 'userRoleChanged',
  'org.alfresco.site.group-added': 'groupAdded',
  'org.alfresco.site.group-removed': 'groupRemoved',
  'org.alfresco.site.group-role-changed': 'groupRoleChanged',
};

export interface AppActivity {
  id: string;
  kind: ActivityKind;
  /** The repository's type, for the `other` kind. */
  type: string;
  siteId: string | null;
  /** ISO 8601; null when the server sent nothing. */
  postedAt: string | null;
  personId: string;
  /** First and last name of who did it, else their id. */
  personName: string;
  /** The item's name (or the comment's document), '' when not given. */
  title: string;
  /** The item to open, when it can still exist (not for deletions); null when unknown. */
  nodeId: string | null;
  /** Whether `nodeId` is a folder: it opens in the browse page. */
  isFolder: boolean;
  /** The member or group a site activity is about, and the role given. */
  memberName: string;
  role: string;
  /** How many items a batched activity (files-added) is about. */
  count: number;
}

/** A node id from a summary value: a plain id, or a `workspace://SpacesStore/<id>` reference. */
const nodeIdOf = (value: string | undefined): string | null => {
  const id = value?.split('/').pop()?.trim();
  return id ? id : null;
};

const fullName = (first: string | undefined, last: string | undefined): string => [first, last].filter(Boolean).join(' ').trim();

const OPENS_NODE = new Set<ActivityKind>(['fileAdded', 'fileUpdated', 'fileLiked', 'folderAdded', 'folderLiked', 'commentCreated', 'commentUpdated']);
const ON_FOLDER = new Set<ActivityKind>(['folderAdded', 'folderLiked']);

export function mapActivity(a: Activity): AppActivity {
  const s = a.activitySummary ?? {};
  const kind = KINDS[a.activityType] ?? 'other';
  const date = a.postedAt ? new Date(a.postedAt as unknown as string) : null;
  return {
    id: String(a.id),
    kind,
    type: a.activityType,
    siteId: a.siteId || null,
    postedAt: date && !Number.isNaN(date.getTime()) ? date.toISOString() : null,
    personId: a.postPersonId,
    personName: fullName(s.firstName, s.lastName) || a.postPersonId,
    title: s.title ?? '',
    nodeId: OPENS_NODE.has(kind) ? nodeIdOf(s.objectId ?? s.nodeRef) : null,
    isFolder: ON_FOLDER.has(kind),
    memberName: fullName(s.memberFirstName, s.memberLastName) || s.memberUserName || s.groupName || '',
    role: s.role ?? '',
    count: Number.parseInt(s.fileCount ?? '', 10) || 0,
  };
}

const WHO: Record<ActivityWho, string | undefined> = { all: undefined, mine: 'me', others: 'others' };

/** The activity feed of the user's sites, newest first. */
export async function listActivities(who: ActivityWho, skipCount: number): Promise<Page<AppActivity>> {
  const res = await apis.activities.listActivitiesForPerson('-me-', { who: WHO[who], skipCount, maxItems: ACTIVITIES_PAGE_SIZE });
  const items = (res.list?.entries ?? []).map(({ entry }) => mapActivity(entry));
  const p = res.list?.pagination;
  return { items, totalItems: p?.totalItems ?? items.length, hasMoreItems: !!p?.hasMoreItems, skipCount: p?.skipCount ?? skipCount };
}
