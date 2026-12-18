import type { Node, RequestFilterQueriesInner, RequestSortDefinitionInner, ResultSetPaging, SearchRequest } from '@alfresco/js-api';
import { getConfig, type ListingExclude, type SearchFacetConfig } from '../config/config';
import { compileSearchForm, hasFormValues, type SearchFormValues } from '../searchForms/compile';
import { getSearchForm } from '../searchForms/registry';
import { apis } from './client';
import { locateNode } from './location';
import { mapNode, type AppNode, type Page } from './nodes';
import type { BrowseRoot, RootKind } from './roots';

// Alfresco Search API (POST /search, AFTS). Behaviour checked against ACS 26.1 with Solr:
// - inside a quoted phrase only `"` and `\` need escaping; `*` and `?` inside it work as wildcards in name,
//   title, description and content, at any position and case-insensitively, and the matches are highlighted;
// - AND binds tighter than OR; `NOT x` alone lists everything else in scope; a dangling or doubled
//   operator (`a AND`, `a AND OR b`) is answered with HTTP 500;
// - a malformed query is answered with HTTP 500;
// - a filter query tagged and listed in a facet's `excludeFilters` leaves that facet's counts as if
//   the filter were not there (multi-select facets); facet queries cannot exclude filters;
// - `SITE` facets by site short name, `content.mimetype` and `creator` give a readable `display`;
// - a range of quoted UTC instants (`"2024-01-31T23:00:00.000Z"`) is inclusive at both ends, to the millisecond;
// - `cm:creator` and `cm:modifier` match the user id exactly (not split into words, case-sensitive);
// - a facet on `TAG` is accepted; without tags the response simply has no buckets for it.

export const SEARCH_PAGE_SIZE = 25;
/** Values requested per facet; the panel shows the facet's `size` of them before "Show more". */
export const FACET_LIMIT = 25;
// shortcut: words beyond this are ignored, which keeps the query far below Solr's clause limit; raise if users paste long texts.
export const MAX_TERMS = 20;
/** The longest search text; longer ones are cut, which also keeps every search URL far below server limits. */
export const MAX_TEXT = 500;

export type SearchType = 'all' | 'documents' | 'folders';
export type SearchSort = 'relevance' | 'modified' | 'name';
export type DateRange = 'week' | 'months3' | 'year' | 'custom';

export interface SearchParams {
  /** What the user typed. */
  text: string;
  /** Site short name; null searches all sites (unless `root` is set). */
  siteId: string | null;
  /** Search in Shared Files or My Files instead of the sites; never set together with `siteId`. */
  root: RootKind | null;
  type: SearchType;
  sort: SearchSort;
  /** Selected values per facet id, e.g. `{ fileType: ['application/pdf'] }`. */
  filters: Record<string, string[]>;
  modified: DateRange | null;
  /** `YYYY-MM-DD`, used with `modified: 'custom'`. */
  from: string | null;
  to: string | null;
  /** Only what the signed-in user created or last modified. */
  mine: boolean;
  /** Only locked or checked-out documents. */
  locked: boolean;
  /** Only what has exactly this tag (a tag link in the Properties tab), whatever facets are configured. */
  tag: string | null;
  /** Only what is linked to this category (a node id, checked by `categoryId`), or to one below it unless `categoryOnly`. */
  category: string | null;
  categoryOnly: boolean;
  /**
   * The advanced search form (`form=` in the URL) and its values (`sf.*`). With words or values, the form's types
   * restrict the hits; a form id alone is no search.
   */
  formId: string | null;
  form: SearchFormValues;
}

export const DEFAULT_SEARCH: SearchParams = {
  text: '', siteId: null, root: null, type: 'all', sort: 'relevance', filters: {}, modified: null, from: null, to: null, mine: false, locked: false, tag: null,
  category: null, categoryOnly: false, formId: null, form: {},
};

/** Any selection besides the text, type and sort (a form's id alone is none); with one, a search needs no text. */
export const hasFilters = (p: SearchParams): boolean =>
  Object.keys(p.filters).length > 0 || p.modified !== null || p.mine || p.locked || p.tag !== null || p.category !== null
  || hasFormValues(p.form);

/** An AFTS phrase: only `"` and `\` mean something inside the quotes. */
export const quote = (value: string): string => `"${value.replace(/[\\"]/g, '\\$&')}"`;

/** A phrase that matches only itself: `*` and `?` escaped too, which inside quotes would otherwise be wildcards. */
export const quoteExact = (value: string): string => `"${value.replace(/[\\"*?]/g, '\\$&')}"`;

/**
 * Linked to the category, or (`only` false) to it or any category below it. The repository finds the links by the
 * category's node reference; ANCESTOR also matches the category nodes themselves, which the scope (site libraries or a
 * root) and the documents-and-folders filter leave out.
 */
export const categoryQuery = (id: string, only: boolean): string =>
  `${only ? 'cm:categories' : 'ANCESTOR'}:${quote(`workspace://SpacesStore/${id}`)}`;

const TEXT_FIELDS = ['cm:name', 'cm:title', 'cm:description', 'cm:content', 'TAG'];

/**
 * The terms (words and "quoted phrases", wildcards kept) of the user's text, joined by AND unless OR
 * was typed, NOT before a term negating it. An unquoted upper-case AND, OR or NOT is an operator; one
 * with no term to act on is dropped, since the repository answers a dangling or doubled operator with
 * HTTP 500. No grouping: AND binds tighter than OR there too. Null when the text has no term.
 * A term needs a letter or digit, and is searched in name, title, description, content or tags.
 */
export function textQuery(text: string): string | null {
  let query = '';
  let terms = 0;
  let join = 'AND';
  let not = false;
  for (const [, phrase, word] of text.matchAll(/"([^"]*)"|(\S+)/g)) {
    if (word === 'AND' || word === 'OR') {
      join = word;
      not = false;
    } else if (word === 'NOT') {
      not = true;
    } else {
      const term = (phrase ?? word).replace(/\s+/g, ' ').trim();
      if (!/[\p{L}\p{N}]/u.test(term)) continue;
      if (terms++ === MAX_TERMS) break;
      const group = `(${TEXT_FIELDS.map((f) => `${f}:${quote(term)}`).join(' OR ')})`;
      query += `${terms > 1 ? ` ${join} ` : ''}${not ? 'NOT ' : ''}${group}`;
      join = 'AND';
      not = false;
    }
  }
  return query || null;
}

const SITE_LIBRARIES = 'PATH:"/app:company_home/st:sites/*/cm:documentLibrary//*"';

/**
 * Where to search: everything below the document library of every site, or of one site (by short
 * name), or everything below Shared Files or My Files (`rootId`, found by id: the folder names are
 * repository data). "All sites" means the sites only: user homes, Shared, the Data Dictionary and
 * other site containers (wiki, discussions, data lists, links) are outside. A user's home that is
 * not their own matches nothing, as the repository hides what the user may not read.
 */
export const scopeQuery = (siteId: string | null, rootId: string | null = null): string =>
  rootId ? `ANCESTOR:${quote(`workspace://SpacesStore/${rootId}`)}` : siteId ? `${SITE_LIBRARIES} AND SITE:${quote(siteId)}` : SITE_LIBRARIES;

const DOCUMENTS_AND_FOLDERS = 'TYPE:"cm:content" OR TYPE:"cm:folder"';

/** Documents and folders only: no system, discussion or data list nodes. */
export const BASE_FILTERS = [
  DOCUMENTS_AND_FOLDERS,
  '-TYPE:"cm:thumbnail" AND -TYPE:"cm:failedThumbnail" AND -TYPE:"cm:rating" AND -TYPE:"fm:forum" AND -TYPE:"fm:topic"' +
    ' AND -TYPE:"fm:post" AND -TYPE:"dl:dataList" AND -TYPE:"dl:dataListItem" AND -TYPE:"lnk:link" AND -TYPE:"st:site"' +
    ' AND -ASPECT:"st:siteContainer" AND -ASPECT:"sys:hidden"',
];

/** What `listings.exclude` hides, as a filter (EXACTTYPE: no subtypes); null when nothing is excluded. */
export function exclusionQuery({ types, aspects }: ListingExclude = getConfig().listings.exclude): string | null {
  const terms = [...types.map((t) => `-EXACTTYPE:${quote(t)}`), ...aspects.map((a) => `-ASPECT:${quote(a)}`)];
  return terms.length ? terms.join(' AND ') : null;
}

const TYPE_FILTER = { documents: 'TYPE:"cm:content"', folders: 'TYPE:"cm:folder"' };

/** The advanced search form a search uses: the one in the URL, when there is a search (words, field values or other filters). */
export const formOf = (p: SearchParams) => {
  const form = p.formId ? getSearchForm(p.formId) : undefined;
  return form && (textQuery(p.text) !== null || hasFilters(p)) ? form : undefined;
};

/**
 * What a search can find: the types of its advanced search form (only folders, say), else documents
 * and folders. Both the query without words and the first base filter use it, so a form search never
 * asks for other types.
 */
export const searchTypes = (p: SearchParams): string => {
  const types = formOf(p)?.appliesTo ?? [];
  return types.length ? types.map((name) => `TYPE:${quote(name)}`).join(' OR ') : DOCUMENTS_AND_FOLDERS;
};
/** Local midnight of a `YYYY-MM-DD` day, `days` later. */
const localDay = (day: string, days = 0) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d + days);
};
const instant = (date: Date) => quote(date.toISOString());

/**
 * Days are the user's local calendar days, sent as exact instants. A preset starts at local midnight
 * that long ago (last week: today and the 7 days before it); a custom range runs from local midnight
 * of `from` to the last millisecond of `to`.
 */
export function modifiedQuery({ modified, from, to }: Pick<SearchParams, 'modified' | 'from' | 'to'>, now = new Date()): string | null {
  if (!modified) return null;
  if (modified !== 'custom') {
    const [y, m, d] = [now.getFullYear(), now.getMonth(), now.getDate()];
    // Months back keep the day of the month, or the month's last day (31 May → 28/29 February).
    const monthsBack = (n: number) => new Date(y, m - n, Math.min(d, new Date(y, m - n + 1, 0).getDate()));
    const start = modified === 'week' ? new Date(y, m, d - 7) : monthsBack(modified === 'months3' ? 3 : 12);
    return `cm:modified:[${instant(start)} TO MAX]`;
  }
  if (!from && !to) return null;
  return `cm:modified:[${from ? instant(localDay(from)) : 'MIN'} TO ${to ? instant(new Date(localDay(to, 1).getTime() - 1)) : 'MAX'}]`;
}

/** Created or last modified by the user (by id). */
export const mineQuery = (userId: string): string => `cm:creator:${quote(userId)} OR cm:modifier:${quote(userId)}`;

/**
 * Locked nodes, including the original of a checked-out document (it carries a read-only lock and
 * `cm:checkedOut`). Ephemeral (in-memory) locks are not indexed. Checked on ACS 26.1: a working copy has
 * cm:lockable too (without a lock), and an expired lock keeps the aspect, so both are listed as well.
 */
export const LOCKED_QUERY = 'ASPECT:"cm:lockable" OR ASPECT:"cm:checkedOut"';

// Solr tags must be plain words, and facet ids can be property names (cm:author).
const facetTag = (index: number) => `facet${index}`;

/** `userId` is the signed-in user, needed by `mine`; `root` is the resolved root of `p.root`, which a search in a root needs. */
export function filterQueries(p: SearchParams, facets: SearchFacetConfig[], userId: string | null, root: BrowseRoot | null = null): RequestFilterQueriesInner[] {
  // Never a query without the scope the user chose: that would list everything in the sites instead.
  if (p.root && root?.kind !== p.root) throw new Error('search in a root that is not resolved');
  const base = [searchTypes(p), ...BASE_FILTERS.slice(1)];
  const excluded = exclusionQuery();
  if (excluded) base.push(excluded);
  const fq: RequestFilterQueriesInner[] = [{ query: scopeQuery(p.siteId, p.root && root ? root.id : null) }, ...base.map((query) => ({ query }))];
  if (p.type !== 'all') fq.push({ query: TYPE_FILTER[p.type], tags: ['type'] });
  if (p.mine && userId) fq.push({ query: mineQuery(userId) });
  if (p.locked) fq.push({ query: LOCKED_QUERY });
  if (p.tag !== null) fq.push({ query: `TAG:${quoteExact(p.tag)}` });
  if (p.category !== null) fq.push({ query: categoryQuery(p.category, p.categoryOnly) });
  facets.forEach((facet, i) => {
    const values = facet.kind === 'modified' ? [] : (p.filters[facet.id] ?? []);
    if (values.length) fq.push({ query: values.map((v) => `${facet.field}:${quote(v)}`).join(' OR '), tags: [facetTag(i)] });
  });
  const modified = modifiedQuery(p);
  if (modified && facets.some((f) => f.kind === 'modified')) fq.push({ query: modified, tags: ['modified'] });
  const formProfile = formOf(p);
  if (formProfile) {
    for (const query of compileSearchForm(formProfile, p.form)) fq.push({ query });
  }
  // A form's TYPE repeats the types above (and the type chip): send each filter once.
  return fq.filter((f, i) => fq.findIndex((g) => g.query === f.query) === i);
}

/** Relevance means nothing without words: such searches list the most recently modified first. */
export const effectiveSort = (p: SearchParams): SearchSort =>
  p.sort === 'relevance' && textQuery(p.text) === null ? 'modified' : p.sort;

const SORTS: Record<SearchSort, RequestSortDefinitionInner[]> = {
  relevance: [{ type: 'SCORE', ascending: false }],
  modified: [{ type: 'FIELD', field: 'cm:modified', ascending: false }],
  name: [{ type: 'FIELD', field: 'cm:name', ascending: true }],
};

// Private-use characters around matches: never typed, so the snippets parse without guessing.
export const MARK_START = '';
export const MARK_END = '';

export type HighlightField = 'name' | 'title' | 'description' | 'content';
const HIGHLIGHT_FIELDS: Record<string, HighlightField> = {
  'cm:name': 'name', 'cm:title': 'title', 'cm:description': 'description', 'cm:content': 'content',
};

const TYPE_COUNTS = [
  { query: TYPE_FILTER.documents, label: 'documents' },
  { query: TYPE_FILTER.folders, label: 'folders' },
];

/** The user's terms; without any, everything in scope when a filter narrows it, else null (no search). */
export const searchQuery = (p: SearchParams): string | null => textQuery(p.text) ?? (hasFilters(p) ? searchTypes(p) : null);

/** The request for one page of hits; facets and type counts come with the first page only. Null without a search. */
export function buildSearchRequest(
  p: SearchParams,
  facets: SearchFacetConfig[],
  skipCount = 0,
  userId: string | null = null,
  root: BrowseRoot | null = null,
): SearchRequest | null {
  const query = searchQuery(p);
  if (!query) return null;
  const valueFacets = facets.map((f, i) => ({ f, i })).filter(({ f }) => f.kind !== 'modified');
  return {
    query: { query, language: 'afts' },
    paging: { skipCount, maxItems: SEARCH_PAGE_SIZE },
    include: ['path', 'properties', 'isLocked', 'allowableOperations', 'aspectNames'],
    filterQueries: filterQueries(p, facets, userId, root),
    sort: SORTS[effectiveSort(p)],
    // Without words there is nothing to mark.
    ...(textQuery(p.text) && { highlight: {
      prefix: MARK_START,
      postfix: MARK_END,
      mergeContiguous: true,
      fields: [
        { field: 'cm:name', snippetCount: 1, fragmentSize: 300 },
        { field: 'cm:title', snippetCount: 1, fragmentSize: 300 },
        { field: 'cm:description', snippetCount: 1, fragmentSize: 160 },
        { field: 'cm:content', snippetCount: 3, fragmentSize: 160 },
      ],
    } }),
    ...(skipCount === 0 && {
      facetQueries: TYPE_COUNTS,
      ...(valueFacets.length > 0 && {
        facetFields: {
          facets: valueFacets.map(({ f, i }) => ({
            field: f.field, label: facetTag(i), mincount: 1, limit: FACET_LIMIT, excludeFilters: [facetTag(i)],
          })),
        },
      }),
    }),
  };
}

/** Counts of documents and folders without the type chip, for when a chip other than All is chosen. */
export function buildTypeCountsRequest(p: SearchParams, facets: SearchFacetConfig[], userId: string | null = null, root: BrowseRoot | null = null): SearchRequest | null {
  const query = searchQuery(p);
  if (!query) return null;
  return {
    query: { query, language: 'afts' },
    paging: { skipCount: 0, maxItems: 1 },
    filterQueries: filterQueries({ ...p, type: 'all' }, facets, userId, root),
    facetQueries: TYPE_COUNTS,
  };
}

export interface SearchHit extends AppNode {
  /** Site short name; null outside a site. */
  siteId: string | null;
  /** Shared Files or My Files when the hit is below it (only found by a search in that root). */
  root: RootKind | null;
  /** Folder names from the document library or the root (excluded) down to the parent. */
  folderPath: string[];
  /** Snippets per field that matched, with MARK_START/MARK_END around each match. */
  highlights: Partial<Record<HighlightField, string[]>>;
}

export interface FacetBucket {
  value: string;
  /** Readable text from the server (e.g. "Adobe PDF Document" for a mimetype), else the value. */
  label: string;
  count: number;
}

export interface TypeCounts {
  documents: number;
  folders: number;
}

export interface SearchResultPage extends Page<SearchHit> {
  /** Buckets per facet id; only on the first page. */
  facets: Record<string, FacetBucket[]>;
  /** Only on the first page. */
  typeCounts: TypeCounts | null;
}

/** The `SITE` facet values of nodes outside any site: Shared Files, and the rest (My Files too). */
export const NON_SITE = ['_REPOSITORY_', '_SHARED_FILES_'];

const clean = (snippet: string) => snippet.replace(/\s+/g, ' ').trim();

export function mapTypeCounts(res: ResultSetPaging): TypeCounts | null {
  const queries = res.list?.context?.facetQueries;
  if (!queries) return null;
  const count = (label: string) => queries.find((q) => q.label === label)?.count ?? 0;
  return { documents: count('documents'), folders: count('folders') };
}

/** `root`: the root that was searched in, so its hits are placed below it (the other places are the sites'). */
export function mapSearchResult(res: ResultSetPaging, facets: SearchFacetConfig[], root: BrowseRoot | null = null): SearchResultPage {
  const entries = res.list?.entries ?? [];
  const pagination = res.list?.pagination;
  const items = entries.map(({ entry }): SearchHit => {
    const node = mapNode(entry as unknown as Node);
    const where = locateNode(node, '', root ? [root] : []);
    const highlights: SearchHit['highlights'] = {};
    for (const h of entry.search?.highlight ?? []) {
      const field = HIGHLIGHT_FIELDS[h.field ?? ''];
      const snippets = (h.snippets ?? []).map(clean).filter(Boolean);
      if (field && snippets.length) highlights[field] = snippets;
    }
    return { ...node, siteId: where.siteId, root: where.root ?? null, folderPath: where.crumbs.slice(1, -1).map((c) => c.name), highlights };
  });
  const byTag = new Map((res.list?.context?.facetsFields ?? []).map((f) => [f.label, f.buckets ?? []]));
  const facetBuckets: Record<string, FacetBucket[]> = {};
  facets.forEach((facet, i) => {
    const buckets = byTag.get(facetTag(i));
    if (!buckets) return;
    facetBuckets[facet.id] = buckets
      // Nodes outside any site are bucketed under these placeholders; a search in a root lists them, and the facet is hidden then.
      .filter((b) => typeof b.label === 'string' && (b.count ?? 0) > 0 && !(facet.kind === 'site' && NON_SITE.includes(b.label!)))
      .map((b) => ({ value: b.label!, label: typeof b.display === 'string' && b.display ? b.display : b.label!, count: b.count ?? 0 }));
  });
  return {
    items,
    totalItems: pagination?.totalItems ?? items.length,
    hasMoreItems: pagination?.hasMoreItems ?? false,
    skipCount: pagination?.skipCount ?? 0,
    facets: facetBuckets,
    typeCounts: mapTypeCounts(res),
  };
}

export interface TextPart {
  text: string;
  mark: boolean;
}

/** Splits a snippet at the markers into plain and matched text; stray markers are dropped. */
export function parseHighlight(snippet: string): TextPart[] {
  const parts: TextPart[] = [];
  let mark = false;
  for (const piece of snippet.split(/([])/)) {
    if (piece === MARK_START) mark = true;
    else if (piece === MARK_END) mark = false;
    else if (piece) parts.push({ text: piece, mark });
  }
  return parts;
}

export const stripMarks = (snippet: string): string => snippet.replace(/[]/g, '');

export async function search(p: SearchParams, facets: SearchFacetConfig[], skipCount: number, userId: string | null, root: BrowseRoot | null = null): Promise<SearchResultPage> {
  const request = buildSearchRequest(p, facets, skipCount, userId, root);
  if (!request) throw new Error('search without a term or filter');
  return mapSearchResult(await apis.search.search(request), facets, root);
}

export async function searchTypeCounts(p: SearchParams, facets: SearchFacetConfig[], userId: string | null, root: BrowseRoot | null = null): Promise<TypeCounts | null> {
  const request = buildTypeCountsRequest(p, facets, userId, root);
  if (!request) throw new Error('search without a term or filter');
  return mapTypeCounts(await apis.search.search(request));
}
