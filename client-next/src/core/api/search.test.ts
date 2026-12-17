import type { ResultSetPaging } from '@alfresco/js-api';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG, type SearchFacetConfig } from '../config/config';
import {
  BASE_FILTERS,
  buildSearchRequest,
  categoryQuery,
  buildTypeCountsRequest,
  DEFAULT_SEARCH,
  effectiveSort,
  FACET_LIMIT,
  filterQueries,
  formOf,
  LOCKED_QUERY,
  MARK_END,
  MARK_START,
  mapSearchResult,
  MAX_TERMS,
  modifiedQuery,
  parseHighlight,
  quote,
  scopeQuery,
  SEARCH_PAGE_SIZE,
  searchQuery,
  searchTypes,
  stripMarks,
  textQuery,
  type SearchParams,
} from './search';

// Dates are local calendar days: test them in a zone that is not UTC and has daylight saving time.
vi.stubEnv('TZ', 'Europe/Stockholm');

const facets = DEFAULT_CONFIG.searchFacets; // site, fileType, modified, creator, tags
const params = (p: Partial<SearchParams>): SearchParams => ({ ...DEFAULT_SEARCH, text: 'report', ...p });
const field = (term: string) =>
  `(cm:name:${term} OR cm:title:${term} OR cm:description:${term} OR cm:content:${term} OR TAG:${term})`;
const LIBRARIES = 'PATH:"/app:company_home/st:sites/*/cm:documentLibrary//*"';

/**
 * The AFTS phrases of a query, or null when anything outside them is not the builder's own
 * structure (field names, AND, OR, NOT, parentheses): user text must never become query syntax.
 */
function phrases(query: string): string[] | null {
  const found: string[] = [];
  const rest = query.replace(/"((?:\\.|[^"\\])*)"/g, (_, body: string) => {
    found.push(body.replace(/\\(.)/g, '$1'));
    return 'P';
  });
  const fieldNames = '(cm:name|cm:title|cm:description|cm:content|TAG)';
  const group = `(NOT )?\\(${fieldNames}:P( OR ${fieldNames}:P){4}\\)`;
  return new RegExp(`^${group}( (AND|OR) ${group})*$`).test(rest) ? found : null;
}
const five = (...terms: string[]) => terms.flatMap((t) => Array(5).fill(t));
const g = (term: string) => field(`"${term}"`);

describe('textQuery', () => {
  it('requires every term in name, title, description, content or tags', () => {
    expect(textQuery('meeting notes')).toBe(`${g('meeting')} AND ${g('notes')}`);
    expect(textQuery('"meeting notes"')).toBe(field('"meeting notes"'));
    expect(textQuery('  meeting   "big  dog" ')).toBe(`${g('meeting')} AND ${g('big dog')}`);
  });
  it('is null without a term', () => {
    expect(textQuery('')).toBeNull();
    expect(textQuery('  ')).toBeNull();
    expect(textQuery('*** ( )')).toBeNull();
    expect(textQuery('- "" " "')).toBeNull();
  });
  it('keeps an unbalanced quote as a character of the word', () => {
    expect(phrases(textQuery('"open phrase')!)).toEqual(five('"open', 'phrase'));
  });
  it('keeps wildcards inside the quoted phrase', () => {
    expect(textQuery('Lor*')).toBe(g('Lor*'));
    expect(textQuery('pr?ject')).toBe(g('pr?ject'));
    expect(textQuery('"lorem ips*"')).toBe(g('lorem ips*'));
    expect(textQuery('proj* "big * dog"')).toBe(`${g('proj*')} AND ${g('big * dog')}`);
  });
  it('needs a letter or digit in a term', () => {
    expect(textQuery('* ? ** "*"')).toBeNull();
    expect(textQuery('a * ?')).toBe(g('a'));
  });
  it(`keeps at most ${MAX_TERMS} terms`, () => {
    const query = textQuery(Array.from({ length: 30 }, (_, i) => `w${i}`).join(' '))!;
    expect(phrases(query)).toHaveLength(MAX_TERMS * 5);
  });
  it('joins terms with AND, or with OR when typed', () => {
    expect(textQuery('a AND b')).toBe(`${g('a')} AND ${g('b')}`);
    expect(textQuery('a OR b')).toBe(`${g('a')} OR ${g('b')}`);
    expect(textQuery('a b OR c')).toBe(`${g('a')} AND ${g('b')} OR ${g('c')}`);
    expect(textQuery('a OR b c')).toBe(`${g('a')} OR ${g('b')} AND ${g('c')}`);
  });
  it('leaves AND binding tighter than OR to the repository, without grouping', () => {
    expect(textQuery('a OR b AND c')).toBe(`${g('a')} OR ${g('b')} AND ${g('c')}`);
  });
  it('lets the last of several binary operators win', () => {
    expect(textQuery('a AND OR b')).toBe(`${g('a')} OR ${g('b')}`);
    expect(textQuery('a OR AND b')).toBe(`${g('a')} AND ${g('b')}`);
  });
  it('negates the next term with NOT', () => {
    expect(textQuery('NOT a')).toBe(`NOT ${g('a')}`);
    expect(textQuery('a NOT b')).toBe(`${g('a')} AND NOT ${g('b')}`);
    expect(textQuery('a AND NOT b')).toBe(`${g('a')} AND NOT ${g('b')}`);
    expect(textQuery('a OR NOT b')).toBe(`${g('a')} OR NOT ${g('b')}`);
    expect(textQuery('NOT "big dog"')).toBe(`NOT ${g('big dog')}`);
    expect(textQuery('NOT a b')).toBe(`NOT ${g('a')} AND ${g('b')}`);
  });
  it('treats repeated NOT as one', () => {
    expect(textQuery('NOT NOT a')).toBe(`NOT ${g('a')}`);
  });
  it('drops an operator with no term to act on', () => {
    expect(textQuery('AND a')).toBe(g('a'));
    expect(textQuery('OR a')).toBe(g('a'));
    expect(textQuery('a OR')).toBe(g('a'));
    expect(textQuery('a AND')).toBe(g('a'));
    expect(textQuery('a NOT')).toBe(g('a'));
    expect(textQuery('a AND * ')).toBe(g('a'));
    expect(textQuery('a AND * b')).toBe(`${g('a')} AND ${g('b')}`);
    expect(textQuery('a NOT AND b')).toBe(`${g('a')} AND ${g('b')}`);
  });
  it('is null when the text has operators only', () => {
    expect(textQuery('AND OR NOT')).toBeNull();
    expect(textQuery('NOT')).toBeNull();
    expect(textQuery('AND * OR')).toBeNull();
  });
  it('searches for lower-case, quoted and longer words as words', () => {
    expect(phrases(textQuery('a and b')!)).toEqual(five('a', 'and', 'b'));
    expect(phrases(textQuery('a Or Not b')!)).toEqual(five('a', 'Or', 'Not', 'b'));
    expect(phrases(textQuery('a "OR" b')!)).toEqual(five('a', 'OR', 'b'));
    expect(textQuery('"AND"')).toBe(g('AND'));
    expect(phrases(textQuery('ANDY NOTE ORE')!)).toEqual(five('ANDY', 'NOTE', 'ORE'));
  });
  it.each(['"', '\\', ':', '*', '?', '(', ')', '[', ']', '{', '}', '~', '^', '!', '+', '-'])(
    'keeps %s inside a phrase, as text',
    (c) => {
      const query = textQuery(`x${c}y ${c}z`)!;
      expect(phrases(query)).toEqual(five(`x${c}y`, `${c}z`));
    },
  );
  it.each(['TO', 'cm:name:"x"'])('treats %s as a word', (word) => {
    expect(phrases(textQuery(`a ${word} b`)!)).toEqual(five('a', word, 'b'));
  });
  it('cannot be closed or extended by hostile input', () => {
    for (const text of ['budget (2011)', 'a:b"c', 'x" OR cm:name:"*', '\\" OR TEXT:*', 'a\\', '") OR (TEXT:"x', 'NOT -+!^~ {a TO b] [c}', 'NOT ")" OR "(a"']) {
      expect(phrases(textQuery(text)!), text).not.toBeNull();
    }
    expect(phrases(textQuery('x" OR cm:name:"*')!)).toEqual(five('x"', 'cm:name:"*'));
  });
  it('escapes quotes and backslashes', () => {
    expect(quote('a"b\\c')).toBe('"a\\"b\\\\c"');
  });
});

describe('scopeQuery', () => {
  it('limits all sites to the document libraries and one site to its own', () => {
    expect(scopeQuery(null)).toBe(LIBRARIES);
    expect(scopeQuery('swsdp')).toBe(`${LIBRARIES} AND SITE:"swsdp"`);
    expect(scopeQuery('a" OR TEXT:"b')).toBe(`${LIBRARIES} AND SITE:"a\\" OR TEXT:\\"b"`);
  });

  it('limits a root to everything below its folder, by id and not by path', () => {
    expect(scopeQuery(null, 'abc-123')).toBe('ANCESTOR:"workspace://SpacesStore/abc-123"');
    // A root is no site: only the root's own filter is there, never the sites' libraries.
    expect(scopeQuery(null, 'x" OR ANCESTOR:"y')).toBe('ANCESTOR:"workspace://SpacesStore/x\\" OR ANCESTOR:\\"y"');
    expect(scopeQuery(null, 'abc')).not.toContain('PATH');
  });
});

describe('modifiedQuery', () => {
  const range = (modified: 'week' | 'months3' | 'year', now: Date) => modifiedQuery({ modified, from: null, to: null }, now);
  it('starts the presets at local midnight that long ago', () => {
    expect(new Date(2024, 0, 1).getTimezoneOffset()).toBe(-60); // the zone above is in effect
    const now = new Date(2024, 2, 15, 0, 30); // 15 March, 00:30 local = 14 March 23:30 UTC
    expect(range('week', now)).toBe('cm:modified:["2024-03-07T23:00:00.000Z" TO MAX]');
    expect(range('months3', now)).toBe('cm:modified:["2023-12-14T23:00:00.000Z" TO MAX]');
    expect(range('year', now)).toBe('cm:modified:["2023-03-14T23:00:00.000Z" TO MAX]');
    // Months back keep the day, or end at the shorter month's last day.
    expect(range('months3', new Date(2024, 4, 31, 12))).toBe('cm:modified:["2024-02-28T23:00:00.000Z" TO MAX]');
    expect(range('year', new Date(2024, 1, 29, 12))).toBe('cm:modified:["2023-02-27T23:00:00.000Z" TO MAX]');
    // Summer time: local midnight is 22:00 UTC.
    expect(range('week', new Date(2024, 6, 10, 12))).toBe('cm:modified:["2024-07-02T22:00:00.000Z" TO MAX]');
  });
  it('sends a custom range as local days, from midnight to the last millisecond, open at a missing end', () => {
    expect(modifiedQuery({ modified: 'custom', from: '2024-01-01', to: '2024-12-31' }))
      .toBe('cm:modified:["2023-12-31T23:00:00.000Z" TO "2024-12-31T22:59:59.999Z"]');
    expect(modifiedQuery({ modified: 'custom', from: '2024-01-01', to: null })).toBe('cm:modified:["2023-12-31T23:00:00.000Z" TO MAX]');
    expect(modifiedQuery({ modified: 'custom', from: null, to: '2024-12-31' })).toBe('cm:modified:[MIN TO "2024-12-31T22:59:59.999Z"]');
    // The day summer time starts has 23 hours.
    expect(modifiedQuery({ modified: 'custom', from: '2024-03-31', to: '2024-03-31' }))
      .toBe('cm:modified:["2024-03-30T23:00:00.000Z" TO "2024-03-31T21:59:59.999Z"]');
    // Modified at 00:30 local on 5 March (23:30 UTC on the 4th) is in a range of 5 March, not of the 4th.
    const at = Date.parse('2024-03-04T23:30:00.000Z');
    const bounds = (day: string) =>
      [...modifiedQuery({ modified: 'custom', from: day, to: day })!.matchAll(/"([^"]+)"/g)].map((m) => Date.parse(m[1]));
    expect(at >= bounds('2024-03-05')[0] && at <= bounds('2024-03-05')[1]).toBe(true);
    expect(at >= bounds('2024-03-04')[0] && at <= bounds('2024-03-04')[1]).toBe(false);
  });
  it('is null without a range', () => {
    expect(modifiedQuery({ modified: null, from: '2024-01-01', to: null })).toBeNull();
    expect(modifiedQuery({ modified: 'custom', from: null, to: null })).toBeNull();
  });
});

describe('buildSearchRequest', () => {
  it('is null without a term', () => {
    expect(buildSearchRequest(params({ text: ' * ' }), facets)).toBeNull();
    expect(buildTypeCountsRequest(params({ text: '' }), facets)).toBeNull();
  });

  it('builds the first page: scope, type restrictions, facets, type counts, relevance, highlight', () => {
    const request = buildSearchRequest(params({}), facets)!;
    expect(request.query).toEqual({ query: field('"report"'), language: 'afts' });
    expect(request.paging).toEqual({ skipCount: 0, maxItems: SEARCH_PAGE_SIZE });
    // aspectNames: the badges of checked-out originals and working copies (M3b).
    expect(request.include).toEqual(['path', 'properties', 'isLocked', 'allowableOperations', 'aspectNames']);
    expect(request.filterQueries).toEqual([{ query: LIBRARIES }, ...BASE_FILTERS.map((query) => ({ query }))]);
    expect(BASE_FILTERS.join(' ')).toMatch(/TYPE:"cm:content" OR TYPE:"cm:folder"/);
    for (const excluded of ['cm:thumbnail', 'fm:post', 'fm:topic', 'dl:dataListItem', 'st:site']) expect(BASE_FILTERS[1]).toContain(`-TYPE:"${excluded}"`);
    expect(BASE_FILTERS[1]).toContain('-ASPECT:"sys:hidden"');
    expect(request.sort).toEqual([{ type: 'SCORE', ascending: false }]);
    expect(request.facetFields!.facets).toEqual([
      { field: 'SITE', label: 'facet0', mincount: 1, limit: FACET_LIMIT, excludeFilters: ['facet0'] },
      { field: 'content.mimetype', label: 'facet1', mincount: 1, limit: FACET_LIMIT, excludeFilters: ['facet1'] },
      { field: 'creator', label: 'facet3', mincount: 1, limit: FACET_LIMIT, excludeFilters: ['facet3'] },
      { field: 'TAG', label: 'facet4', mincount: 1, limit: FACET_LIMIT, excludeFilters: ['facet4'] },
    ]);
    expect(request.facetQueries).toEqual([
      { query: 'TYPE:"cm:content"', label: 'documents' },
      { query: 'TYPE:"cm:folder"', label: 'folders' },
    ]);
    expect(request.highlight).toMatchObject({ prefix: MARK_START, postfix: MARK_END });
    expect(request.highlight!.fields!.map((f) => f.field)).toEqual(['cm:name', 'cm:title', 'cm:description', 'cm:content']);
  });

  it('pages without facets', () => {
    const request = buildSearchRequest(params({}), facets, 50)!;
    expect(request.paging).toEqual({ skipCount: 50, maxItems: SEARCH_PAGE_SIZE });
    expect(request.facetFields).toBeUndefined();
    expect(request.facetQueries).toBeUndefined();
    expect(request.highlight).toBeDefined();
  });

  const sharedRoot = { kind: 'shared' as const, id: 'sh-1', label: 'Shared Files', canCreate: true };

  it('scopes a root search to the root, in the search and in the type counts', () => {
    const p = params({ root: 'shared' });
    expect(buildSearchRequest(p, facets, 0, null, sharedRoot)!.filterQueries![0]).toEqual({ query: 'ANCESTOR:"workspace://SpacesStore/sh-1"' });
    expect(buildTypeCountsRequest(p, facets, null, sharedRoot)!.filterQueries![0]).toEqual({ query: 'ANCESTOR:"workspace://SpacesStore/sh-1"' });
  });

  it('never searches without the scope: a root search needs its root, and the right one', () => {
    expect(() => buildSearchRequest(params({ root: 'my' }), facets)).toThrow(/not resolved/);
    expect(() => buildSearchRequest(params({ root: 'my' }), facets, 0, null, sharedRoot)).toThrow(/not resolved/);
    expect(() => buildTypeCountsRequest(params({ root: 'shared' }), facets)).toThrow(/not resolved/);
    // A root given to a search that is none of its business changes nothing.
    expect(buildSearchRequest(params({}), facets, 0, null, sharedRoot)!.filterQueries![0]).toEqual({ query: LIBRARIES });
  });

  it('scopes to one site', () => {
    expect(buildSearchRequest(params({ siteId: 'swsdp' }), facets)!.filterQueries![0]).toEqual({ query: `${LIBRARIES} AND SITE:"swsdp"` });
  });

  it.each([
    ['modified', [{ type: 'FIELD', field: 'cm:modified', ascending: false }]],
    ['name', [{ type: 'FIELD', field: 'cm:name', ascending: true }]],
  ] as const)('sorts by %s', (sort, expected) => {
    expect(buildSearchRequest(params({ sort }), facets)!.sort).toEqual(expected);
  });

  it('sorts searches without words by last modified, as relevance means nothing there', () => {
    const sortOf = (p: Partial<SearchParams>) => buildSearchRequest(params(p), facets)!.sort;
    expect(sortOf({ text: '', locked: true })).toEqual([{ type: 'FIELD', field: 'cm:modified', ascending: false }]);
    expect(sortOf({ text: '', locked: true, sort: 'name' })).toEqual([{ type: 'FIELD', field: 'cm:name', ascending: true }]);
    expect(sortOf({ text: 'report' })).toEqual([{ type: 'SCORE', ascending: false }]);
    expect(effectiveSort(params({ text: ' * ', sort: 'relevance' }))).toBe('modified');
    expect(effectiveSort(params({ sort: 'relevance' }))).toBe('relevance');
  });

  it('restricts the type with a tagged filter', () => {
    const extra = (p: Partial<SearchParams>) => buildSearchRequest(params(p), facets)!.filterQueries!.slice(1 + BASE_FILTERS.length);
    expect(extra({ type: 'documents' })).toEqual([{ query: 'TYPE:"cm:content"', tags: ['type'] }]);
    expect(extra({ type: 'folders' })).toEqual([{ query: 'TYPE:"cm:folder"', tags: ['type'] }]);
    expect(extra({ type: 'all' })).toEqual([]);
  });

  it('adds advanced search form filters (TYPE from the profile and field clauses)', () => {
    const request = buildSearchRequest(params({
      text: '',
      type: 'documents',
      formId: 'content',
      form: { name: 'plan', title: 'annual' },
    }), facets)!;
    // Only the form's type, once: in the query and as the first base filter, not documents OR folders.
    expect(request.query.query).toBe('TYPE:"cm:content"');
    expect(request.filterQueries![1]).toEqual({ query: 'TYPE:"cm:content"' });
    expect(request.filterQueries!.slice(1 + BASE_FILTERS.length)).toEqual([
      { query: 'cm:name:"*plan*"' },
      { query: 'cm:title:"*annual*"' },
    ]);
    expect(request.filterQueries!.filter((f) => f.query?.includes('TYPE:"cm:folder"'))).toEqual([]);
  });

  it('restricts a search with words to the form\'s types, without field values', () => {
    const p = params({ text: 'project', type: 'folders', formId: 'folder' });
    expect(formOf(p)?.id).toBe('folder');
    expect(searchTypes(p)).toBe('TYPE:"cm:folder"');
    expect(searchQuery(p)).toBe(textQuery('project'));
    const queries = filterQueries(p, facets, null).map((f) => f.query ?? '');
    expect(queries.filter((q) => q.startsWith('TYPE:'))).toEqual(['TYPE:"cm:folder"']);
    expect(queries.some((q) => q.includes('cm:content"'))).toBe(false);
  });

  it('is no search with a form alone, neither words nor values', () => {
    const p = params({ text: '  ', type: 'folders', formId: 'folder' });
    expect(formOf(p)).toBeUndefined();
    expect(searchQuery(p)).toBeNull();
    expect(buildSearchRequest(p, facets)).toBeNull();
    expect(formOf(params({ text: 'x', formId: 'unknown' }))).toBeUndefined();
  });

  it('asks only for folders with the folder form', () => {
    const request = buildSearchRequest(params({ text: '', type: 'folders', formId: 'folder', form: { name: 'case' } }), facets)!;
    expect(request.query.query).toBe('TYPE:"cm:folder"');
    const queries = request.filterQueries!.map((f) => f.query ?? '');
    expect(queries.filter((q) => q.startsWith('TYPE:'))).toEqual(['TYPE:"cm:folder"']);
    expect(queries.some((q) => q.includes('cm:content"'))).toBe(false);
    expect(queries).toContain('cm:name:"*case*"');
  });

  it('ORs the values of one facet and ANDs facets and dates, each tagged for its own counts', () => {
    const request = buildSearchRequest(
      params({
        filters: { site: ['a', 'b'], fileType: ['application/pdf'], creator: ['x"y'], unknown: ['z'] },
        modified: 'custom', from: '2024-01-01', to: null,
      }),
      facets,
    )!;
    expect(request.filterQueries!.slice(1 + BASE_FILTERS.length)).toEqual([
      { query: 'SITE:"a" OR SITE:"b"', tags: ['facet0'] },
      { query: 'content.mimetype:"application/pdf"', tags: ['facet1'] },
      { query: 'creator:"x\\"y"', tags: ['facet3'] },
      { query: 'cm:modified:["2023-12-31T23:00:00.000Z" TO MAX]', tags: ['modified'] },
    ]);
  });

  it('ignores the date range and facet values when those facets are not configured', () => {
    const onlyField: SearchFacetConfig[] = [{ id: 'cm:author', kind: 'field', field: 'cm:author', size: 5, label: { en: 'Author' } }];
    const request = buildSearchRequest(params({ filters: { site: ['a'], 'cm:author': ['Ann'] }, modified: 'week' }), onlyField)!;
    expect(request.filterQueries!.slice(1 + BASE_FILTERS.length)).toEqual([{ query: 'cm:author:"Ann"', tags: ['facet0'] }]);
    expect(request.facetFields!.facets).toEqual([{ field: 'cm:author', label: 'facet0', mincount: 1, limit: FACET_LIMIT, excludeFilters: ['facet0'] }]);
    expect(buildSearchRequest(params({}), [])!.facetFields).toBeUndefined();
  });

  it('filters on tags like any facet', () => {
    expect(buildSearchRequest(params({ filters: { tags: ['q2', 'fas "2"'] } }), facets)!.filterQueries!.slice(1 + BASE_FILTERS.length))
      .toEqual([{ query: 'TAG:"q2" OR TAG:"fas \\"2\\""', tags: ['facet4'] }]);
  });

  it('keeps to what the signed-in user created or modified, with the id escaped', () => {
    const extra = (userId: string | null) =>
      buildSearchRequest(params({ mine: true }), facets, 0, userId)!.filterQueries!.slice(1 + BASE_FILTERS.length);
    expect(extra('ann')).toEqual([{ query: 'cm:creator:"ann" OR cm:modifier:"ann"' }]);
    const hostile = extra('x" OR TYPE:"cm:content\\')[0].query!;
    expect(hostile).toBe('cm:creator:"x\\" OR TYPE:\\"cm:content\\\\" OR cm:modifier:"x\\" OR TYPE:\\"cm:content\\\\"');
    // Without a user there is nothing to match against.
    expect(extra(null)).toEqual([]);
  });

  it('keeps to exactly one tag, quoted and escaped, whatever facets are configured', () => {
    const extra = (tag: string) => buildSearchRequest(params({ text: '', tag }), [])!.filterQueries!.slice(1 + BASE_FILTERS.length);
    expect(extra('project plan')).toEqual([{ query: 'TAG:"project plan"' }]);
    const hostile = extra('x" OR TYPE:"cm:content\\')[0].query!;
    expect(hostile).toBe('TAG:"x\\" OR TYPE:\\"cm:content\\\\"');
    // No wildcards in a tag's name: the filter is for exactly that tag.
    expect(extra('fin*?')).toEqual([{ query: 'TAG:"fin\\*\\?"' }]);
    expect(buildSearchRequest(params({ text: '', tag: 'finance' }), [])!.query).toEqual({ query: 'TYPE:"cm:content" OR TYPE:"cm:folder"', language: 'afts' });
  });

  it('keeps to one category, with or without the categories below it, among documents and folders in scope', () => {
    const extra = (only: boolean) => buildSearchRequest(params({ text: '', category: 'c-1', categoryOnly: only }), [])!.filterQueries!;
    expect(extra(false).slice(1 + BASE_FILTERS.length)).toEqual([{ query: 'ANCESTOR:"workspace://SpacesStore/c-1"' }]);
    expect(extra(true).slice(1 + BASE_FILTERS.length)).toEqual([{ query: 'cm:categories:"workspace://SpacesStore/c-1"' }]);
    expect(categoryQuery('c-1', false)).toBe('ANCESTOR:"workspace://SpacesStore/c-1"');
    // ANCESTOR matches the cm:category nodes too: the scope and the type filter, always there, leave them out.
    expect(extra(false).slice(0, 2).map((f) => f.query)).toEqual([scopeQuery(null), 'TYPE:"cm:content" OR TYPE:"cm:folder"']);
    expect(buildSearchRequest(params({ text: '', category: 'c-1' }), [])!.query).toEqual({ query: 'TYPE:"cm:content" OR TYPE:"cm:folder"', language: 'afts' });
  });

  it('keeps to locked and checked-out nodes', () => {
    expect(buildSearchRequest(params({ locked: true }), facets)!.filterQueries!.slice(1 + BASE_FILTERS.length)).toEqual([{ query: LOCKED_QUERY }]);
    expect(LOCKED_QUERY).toBe('ASPECT:"cm:lockable" OR ASPECT:"cm:checkedOut"');
  });

  it('searches without words when a filter narrows the results', () => {
    expect(buildSearchRequest(params({ text: '' }), facets)).toBeNull();
    for (const p of [{ mine: true }, { locked: true }, { modified: 'week' as const }, { filters: { fileType: ['x'] } }]) {
      const request = buildSearchRequest(params({ text: ' * ', ...p }), facets, 0, 'ann')!;
      expect(request.query).toEqual({ query: 'TYPE:"cm:content" OR TYPE:"cm:folder"', language: 'afts' });
      expect(request.highlight).toBeUndefined();
      expect(request.filterQueries![0]).toEqual({ query: LIBRARIES });
    }
    expect(buildTypeCountsRequest(params({ text: '', locked: true, type: 'folders' }), facets)!.query!.query).toBe('TYPE:"cm:content" OR TYPE:"cm:folder"');
  });

  it('counts documents and folders without the type chip', () => {
    const request = buildTypeCountsRequest(params({ type: 'folders', filters: { fileType: ['x'] } }), facets)!;
    expect(request.paging).toEqual({ skipCount: 0, maxItems: 1 });
    expect(request.filterQueries!.some((f) => f.tags?.includes('type'))).toBe(false);
    expect(request.filterQueries!.some((f) => f.tags?.includes('facet1'))).toBe(true);
    expect(request.facetQueries).toHaveLength(2);
  });
});

describe('mapSearchResult', () => {
  const response = {
    list: {
      pagination: { count: 1, hasMoreItems: true, totalItems: 22, skipCount: 0, maxItems: 25 },
      context: {
        facetQueries: [{ label: 'folders', count: 10 }, { label: 'documents', count: 12 }],
        facetsFields: [
          { label: 'facet0', buckets: [{ label: 'swsdp', count: 19 }, { label: '_REPOSITORY_', count: 3 }, { label: '_SHARED_FILES_', count: 2 }] },
          { label: 'facet1', buckets: [{ label: 'application/pdf', display: 'Adobe PDF Document', count: 1 }, { label: 'text/x-odd', count: 0 }] },
          { label: 'facet3', buckets: [{ label: 'abeecher', display: 'Alice Beecher', count: 5 }] },
        ],
      },
      entries: [
        {
          entry: {
            id: 'n1', name: 'Project Contract.pdf', nodeType: 'cm:content', isFile: true, isFolder: false,
            modifiedAt: '2011-06-14T10:28:54.714+0000', modifiedByUser: { id: 'admin', displayName: 'Administrator' },
            createdAt: '2011-02-15T21:26:54.600+0000', createdByUser: { id: 'abeecher', displayName: 'Alice Beecher' },
            content: { mimeType: 'application/pdf', sizeInBytes: 381778 },
            properties: { 'cm:title': 'Project Contract', 'cm:versionLabel': '1.1' },
            path: {
              elements: ['Company Home', 'Sites', 'swsdp', 'documentLibrary', 'Agency Files', 'Contracts'].map((name, i) => ({ id: `p${i}`, name })),
            },
            search: {
              score: 1,
              highlight: [
                { field: 'cm:name', snippets: [`${MARK_START}Project${MARK_END} Contract.pdf`] },
                { field: 'cm:content', snippets: [`....\t\r \u00a0\n\n${MARK_START}Project${MARK_END}\t\r Plan`, '  '] },
                { field: 'TAG', snippets: ['ignored'] },
              ],
            },
          },
        },
      ],
    },
  } as unknown as ResultSetPaging;

  it('maps hits to AppNode plus site, folder path and highlights', () => {
    const page = mapSearchResult(response, facets);
    expect(page).toMatchObject({ totalItems: 22, hasMoreItems: true, skipCount: 0 });
    const [hit] = page.items;
    expect(hit).toMatchObject({
      id: 'n1', name: 'Project Contract.pdf', title: 'Project Contract', isFile: true, mimeType: 'application/pdf',
      versionLabel: '1.1', modifiedBy: 'Administrator', siteId: 'swsdp', folderPath: ['Agency Files', 'Contracts'],
    });
    expect(hit.highlights).toEqual({
      name: [`${MARK_START}Project${MARK_END} Contract.pdf`],
      content: [`.... ${MARK_START}Project${MARK_END} Plan`],
    });
  });

  it('maps facets by id with readable labels, without empty buckets or the non-site value', () => {
    const page = mapSearchResult(response, facets);
    expect(page.facets).toEqual({
      site: [{ value: 'swsdp', label: 'swsdp', count: 19 }],
      fileType: [{ value: 'application/pdf', label: 'Adobe PDF Document', count: 1 }],
      creator: [{ value: 'abeecher', label: 'Alice Beecher', count: 5 }],
    });
    expect(page.typeCounts).toEqual({ documents: 12, folders: 10 });
  });

  it('places a hit below the root searched in, not at the Company Home path', () => {
    const inRoot = (elements: string[]) => ({
      list: { entries: [{ entry: { id: 'n2', name: 'a.txt', isFile: true, isFolder: false, path: { elements: elements.map((name, i) => ({ id: `q${i}`, name })) } } }] },
    }) as unknown as ResultSetPaging;
    const root = { kind: 'shared' as const, id: 'q1', label: 'Shared Files', canCreate: true };
    // The root's own folder name ("Shared") is repository data; the hit's folders start below it.
    expect(mapSearchResult(inRoot(['Company Home', 'Shared', 'Policies', 'Old']), facets, root).items[0])
      .toMatchObject({ siteId: null, root: 'shared', folderPath: ['Policies', 'Old'] });
    expect(mapSearchResult(inRoot(['Company Home', 'Shared']), facets, root).items[0]).toMatchObject({ root: 'shared', folderPath: [] });
    // Without the root (a search in the sites) the same path is no root.
    expect(mapSearchResult(inRoot(['Company Home', 'Shared', 'Policies']), facets).items[0]).toMatchObject({ siteId: null, root: null });
  });

  it('has no facets or counts on later pages', () => {
    const later = { list: { ...response.list, context: {} } } as ResultSetPaging;
    expect(mapSearchResult(later, facets)).toMatchObject({ facets: {}, typeCounts: null });
  });
});

describe('parseHighlight', () => {
  it('splits a snippet into plain and marked text', () => {
    expect(parseHighlight(`a ${MARK_START}b${MARK_END} c ${MARK_START}d${MARK_END}`)).toEqual([
      { text: 'a ', mark: false },
      { text: 'b', mark: true },
      { text: ' c ', mark: false },
      { text: 'd', mark: true },
    ]);
  });
  it('keeps markup in the text as text', () => {
    expect(parseHighlight(`<img src=x onerror=alert(1)>${MARK_START}<b>x</b>${MARK_END}`)).toEqual([
      { text: '<img src=x onerror=alert(1)>', mark: false },
      { text: '<b>x</b>', mark: true },
    ]);
  });
  it('drops stray markers', () => {
    expect(parseHighlight(`${MARK_END}a${MARK_START}${MARK_START}b`)).toEqual([
      { text: 'a', mark: false },
      { text: 'b', mark: true },
    ]);
    expect(parseHighlight('')).toEqual([]);
    expect(stripMarks(`${MARK_START}a${MARK_END}b`)).toBe('ab');
  });
});
