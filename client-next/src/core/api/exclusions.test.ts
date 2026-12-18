import type { Node } from '@alfresco/js-api';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG, type AppConfig } from '../config/config';

// listings.exclude as app.config.json sets it, for the code that reads it through getConfig.
const config = vi.hoisted(() => ({ current: null as AppConfig | null }));
vi.mock('../config/config', async (original) => {
  const real = await original<typeof import('../config/config')>();
  return { ...real, getConfig: () => config.current ?? real.DEFAULT_CONFIG };
});
const listNodeChildren = vi.hoisted(() => vi.fn());
vi.mock('./client', () => ({ apis: { nodes: { listNodeChildren } } }));

const { listChildren, withoutExcluded } = await import('./nodes');
const { BASE_FILTERS, buildSearchRequest, DEFAULT_SEARCH, exclusionQuery } = await import('./search');
const { listPickable, pickSearchRequest } = await import('./associations');

const exclude = (types: string[], aspects: string[]) => {
  config.current = { ...DEFAULT_CONFIG, listings: { ...DEFAULT_CONFIG.listings, exclude: { types, aspects } } };
};
afterEach(() => {
  config.current = null;
  listNodeChildren.mockReset();
});

const apiNode = (id: string, nodeType: string, aspectNames: string[] = []) =>
  ({ id, name: id, nodeType, aspectNames, isFolder: false, isFile: true }) as unknown as Node;
const answer = (entries: Node[], pagination: object) => ({ list: { entries: entries.map((entry) => ({ entry })), pagination } });

describe('withoutExcluded', () => {
  const page = (...nodes: Node[]) => ({ items: nodes.map((n) => ({ ...n, aspectNames: n.aspectNames ?? [] })) as never[], totalItems: 10, hasMoreItems: true, skipCount: 50 });

  it('leaves out nodes of an excluded type, exactly (no subtypes), and nodes with an excluded aspect', () => {
    const result = withoutExcluded(
      page(apiNode('a', 'my:secret'), apiNode('b', 'my:secretSub'), apiNode('c', 'cm:content', ['cm:titled', 'my:hidden']), apiNode('d', 'cm:content')),
      { types: ['my:secret'], aspects: ['my:hidden'] },
    );
    expect(result.items.map((n: { id: string }) => n.id)).toEqual(['b', 'd']);
    // Paging as the server gave it; the total is corrected by the caller (useChildren) over all loaded pages.
    expect(result).toMatchObject({ totalItems: 10, hasMoreItems: true, skipCount: 50, excluded: 2 });
  });

  it('changes nothing without exclusions', () => {
    const p = page(apiNode('a', 'my:secret'));
    expect(withoutExcluded(p, { types: [], aspects: [] })).toBe(p);
  });
});

describe('folder children with listings.exclude', () => {
  it('filters each page in the client and keeps the paging; a page may come back shorter', async () => {
    exclude(['my:secret'], ['my:hidden']);
    listNodeChildren.mockResolvedValueOnce(answer([apiNode('a', 'my:secret'), apiNode('b', 'cm:content', ['my:hidden']), apiNode('c', 'cm:content')], { totalItems: 60, hasMoreItems: true, skipCount: 0 }));
    const first = await listChildren('f', { kind: 'files' });
    expect(first).toMatchObject({ totalItems: 60, hasMoreItems: true, skipCount: 0, excluded: 2 });
    expect(first.items.map((n) => n.id)).toEqual(['c']);
    expect(listNodeChildren.mock.calls[0][1].include).toContain('aspectNames');
  });

  it('reads on past a page whose nodes were all excluded, so it never looks like the end of the list', async () => {
    exclude(['my:secret'], []);
    const secret = (n: number) => Array.from({ length: n }, (_, i) => apiNode(`s${i}`, 'my:secret'));
    listNodeChildren
      .mockResolvedValueOnce(answer(secret(50), { totalItems: 120, hasMoreItems: true, skipCount: 50 }))
      .mockResolvedValueOnce(answer([...secret(10), apiNode('kept', 'cm:content')], { totalItems: 120, hasMoreItems: true, skipCount: 100 }));
    const page = await listChildren('f', { kind: 'files', skipCount: 50 });
    expect(page).toMatchObject({ totalItems: 120, hasMoreItems: true, skipCount: 100, excluded: 60 });
    expect(page.items.map((n) => n.id)).toEqual(['kept']);
    expect(listNodeChildren.mock.calls.map((c) => c[1].skipCount)).toEqual([50, 100]);
  });

  it('ends empty when every page left is excluded; without exclusions an empty page is not read past', async () => {
    exclude([], ['my:hidden']);
    const hidden = apiNode('h', 'cm:content', ['my:hidden']);
    listNodeChildren
      .mockResolvedValueOnce(answer([hidden], { totalItems: 2, hasMoreItems: true, skipCount: 0 }))
      .mockResolvedValueOnce(answer([hidden], { totalItems: 2, hasMoreItems: false, skipCount: 1 }));
    expect(await listPickable('f', 'cm:content', 0)).toMatchObject({ items: [], hasMoreItems: false, skipCount: 1, excluded: 2 });
    expect(listNodeChildren).toHaveBeenCalledTimes(2);
    config.current = null;
    listNodeChildren.mockReset().mockResolvedValueOnce(answer([], { totalItems: 5, hasMoreItems: true, skipCount: 0 }));
    expect(await listChildren('f', { kind: 'files' })).toMatchObject({ items: [], hasMoreItems: true });
    expect(listNodeChildren).toHaveBeenCalledTimes(1);
  });

  it('filters what the association picker lists, asking for the aspects', async () => {
    exclude([], ['my:hidden']);
    listNodeChildren.mockResolvedValueOnce(answer([apiNode('a', 'cm:content', ['my:hidden']), apiNode('b', 'cm:content')], { totalItems: 2, hasMoreItems: false, skipCount: 0 }));
    const page = await listPickable('f', 'cm:content', 0);
    expect(page.items.map((n) => n.id)).toEqual(['b']);
    expect(listNodeChildren.mock.calls[0][1].include).toContain('aspectNames');
  });
});

describe('search with listings.exclude', () => {
  it('is a filter of exact types and aspects, quoted', () => {
    expect(exclusionQuery({ types: ['my:secret', 'my:other'], aspects: ['my:hidden'] })).toBe('-EXACTTYPE:"my:secret" AND -EXACTTYPE:"my:other" AND -ASPECT:"my:hidden"');
    expect(exclusionQuery({ types: [], aspects: [] })).toBeNull();
  });

  it('adds the filter to every search, so hits, counts and facets leave the nodes out', () => {
    const queries = () => buildSearchRequest({ ...DEFAULT_SEARCH, text: 'report' }, DEFAULT_CONFIG.searchFacets)!.filterQueries!.map((f) => f.query);
    expect(queries()).not.toContainEqual(expect.stringContaining('EXACTTYPE'));
    exclude(['my:secret'], ['my:hidden']);
    expect(queries()).toEqual(expect.arrayContaining([BASE_FILTERS[1], '-EXACTTYPE:"my:secret" AND -ASPECT:"my:hidden"']));
  });

  it('adds it to the association picker search too', () => {
    exclude(['my:secret'], []);
    expect(pickSearchRequest('budget', 'cm:person', [], 0)!.filterQueries!.map((f) => f.query)).toContain('-EXACTTYPE:"my:secret"');
  });
});
