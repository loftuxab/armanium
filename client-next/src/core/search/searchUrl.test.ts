import { describe, expect, it } from 'vitest';
import { DEFAULT_SEARCH, MAX_TEXT } from '../api/search';
import { DEFAULT_CONFIG } from '../config/config';
import { closeSearchTarget, hasFilters, isoDay, parseSearchUrl, searchUrl, toggleValue, withoutFilters } from './searchUrl';

const facets = DEFAULT_CONFIG.searchFacets;
const parse = (query: string) => parseSearchUrl(new URLSearchParams(query), facets);

describe('parseSearchUrl', () => {
  it('reads defaults from a plain query', () => {
    expect(parse('q=annual%20report')).toEqual({ ...DEFAULT_SEARCH, text: 'annual report' });
    expect(parse('')).toEqual(DEFAULT_SEARCH);
  });

  it('reads every part', () => {
    expect(parse('q=x&site=swsdp&type=folders&sort=name&f.site=a&f.site=b&f.fileType=application%2Fpdf&modified=custom&from=2024-01-01&to=2024-02-29')).toEqual({
      text: 'x', siteId: 'swsdp', root: null, type: 'folders', sort: 'name',
      filters: { site: ['a', 'b'], fileType: ['application/pdf'] },
      modified: 'custom', from: '2024-01-01', to: '2024-02-29', mine: false, locked: false, tag: null, category: null, categoryOnly: false,
      formId: null, form: {},
    });
  });

  it('reads an advanced search form', () => {
    expect(parse('form=content&sf.name=plan&sf.created.from=2024-01-01&sf.created.to=2024-06-30&type=documents')).toEqual({
      ...DEFAULT_SEARCH,
      type: 'documents',
      formId: 'content',
      form: { name: 'plan', created: { from: '2024-01-01', to: '2024-06-30' } },
    });
    expect(parse('form=unknown&sf.name=x').formId).toBeNull();
  });

  it('keeps a select value only when it is one of the options', () => {
    expect(parse('form=content&sf.mimetype=pdf').form).toEqual({ mimetype: 'pdf' });
    expect(parse('form=content&sf.mimetype=application%2Fpdf').form).toEqual({});
  });

  it('reads the folder form, with only its own fields', () => {
    expect(parse('form=folder&sf.name=case&sf.mimetype=pdf&type=folders')).toMatchObject({
      type: 'folders', formId: 'folder', form: { name: 'case' },
    });
  });

  it('takes the type from the form, whatever type= says', () => {
    expect(parse('q=alpha&type=documents&form=folder').type).toBe('folders');
    expect(parse('q=alpha&form=content').type).toBe('documents');
    expect(parse('q=alpha&type=folders&form=unknown').type).toBe('folders');
  });

  it('reads the root scope, never together with a site, and drops an unknown one', () => {
    expect(parse('q=x&root=shared')).toEqual({ ...DEFAULT_SEARCH, text: 'x', root: 'shared' });
    expect(parse('q=x&root=my').root).toBe('my');
    expect(parse('q=x&root=shared&site=swsdp')).toMatchObject({ siteId: 'swsdp', root: null });
    for (const root of ['', 'home', 'Shared', 'shared,my']) expect(parse(`q=x&root=${root}`).root, root).toBeNull();
  });

  it('cuts the text at MAX_TEXT characters', () => {
    expect(parse(`q=${'a'.repeat(MAX_TEXT + 100)}`).text).toBe('a'.repeat(MAX_TEXT));
    expect(parse(`q=${'a'.repeat(MAX_TEXT)}`).text).toHaveLength(MAX_TEXT);
  });

  it('drops what is not valid', () => {
    expect(parse('q=x&type=sites&sort=size&f.unknown=a&f.site=&f.site=a&f.site=a&modified=decade&from=2024-01-01')).toEqual({
      ...DEFAULT_SEARCH, text: 'x', filters: { site: ['a'] },
    });
    expect(parse('q=x&modified=custom&from=2023-02-29&to=24-01-01')).toMatchObject({ modified: 'custom', from: null, to: null });
    expect(parse('q=x&modified=week&from=2024-01-01')).toMatchObject({ modified: 'week', from: null });
  });

  it('ignores the date range when no modified facet is configured', () => {
    expect(parseSearchUrl(new URLSearchParams('q=x&modified=week'), []).modified).toBeNull();
  });
});

describe('searchUrl', () => {
  it('leaves defaults out', () => {
    expect(searchUrl({ ...DEFAULT_SEARCH, text: 'a b' }).toString()).toBe('q=a+b');
  });

  it('writes and round-trips form fields', () => {
    const p = {
      ...DEFAULT_SEARCH,
      type: 'documents' as const,
      formId: 'content',
      form: { name: 'plan', modified: { from: null, to: '2024-12-31' } },
    };
    expect(searchUrl(p).toString()).toBe('q=&type=documents&form=content&sf.name=plan&sf.modified.to=2024-12-31');
    expect(parseSearchUrl(searchUrl(p), facets)).toEqual({
      ...p,
      form: { name: 'plan', modified: { from: null, to: '2024-12-31' } },
    });
  });

  it('writes and round-trips a form without values, with words', () => {
    const p = { ...DEFAULT_SEARCH, text: 'project', type: 'folders' as const, formId: 'folder' };
    expect(searchUrl(p).toString()).toBe('q=project&type=folders&form=folder');
    expect(parseSearchUrl(searchUrl(p), facets)).toEqual(p);
  });

  it('round-trips through parseSearchUrl', () => {
    const p = {
      ...DEFAULT_SEARCH,
      text: 'x "y z"', siteId: 's', root: null, type: 'documents' as const, sort: 'modified' as const,
      filters: { site: ['a', 'b'], creator: ['c'] }, modified: 'custom' as const, from: '2024-01-01', to: null,
      mine: true, locked: true, tag: 'q2 "plan" \\ & é', category: 'cat-1', categoryOnly: true,
    };
    expect(parseSearchUrl(searchUrl(p), facets)).toEqual(p);
    expect(searchUrl({ ...DEFAULT_SEARCH, mine: true, locked: true }).toString()).toBe('q=&mine=1&locked=1');
    expect(parseSearchUrl(new URLSearchParams('mine=yes&locked=0'), facets)).toMatchObject({ mine: false, locked: false });
    expect(searchUrl({ ...p, modified: 'year' }).has('from')).toBe(false);
  });

  it('round-trips a tag, independent of the configured facets, trimmed and empty as none', () => {
    const p = { ...DEFAULT_SEARCH, siteId: 'demo', tag: 'project plan' };
    expect(searchUrl(p).toString()).toBe('q=&site=demo&tag=project+plan');
    expect(parseSearchUrl(searchUrl(p), [])).toEqual(p);
    expect(parse('tag=%20finance%20').tag).toBe('finance');
    expect(parse('tag=%20%20').tag).toBeNull();
    expect(parse(`tag=${'x'.repeat(MAX_TEXT + 5)}`).tag).toHaveLength(MAX_TEXT);
  });

  it('round-trips a category, subcategories included unless subcats=0, and drops an id that is no node id', () => {
    const p = { ...DEFAULT_SEARCH, siteId: 'demo', category: '31f3a5c2-0b1e-4c8e-9d7a-2f0c1b2a3d4e' };
    expect(searchUrl(p).toString()).toBe('q=&site=demo&category=31f3a5c2-0b1e-4c8e-9d7a-2f0c1b2a3d4e');
    expect(parseSearchUrl(searchUrl(p), [])).toEqual(p);
    const only = { ...p, categoryOnly: true };
    expect(searchUrl(only).toString()).toBe('q=&site=demo&category=31f3a5c2-0b1e-4c8e-9d7a-2f0c1b2a3d4e&subcats=0');
    expect(parseSearchUrl(searchUrl(only), [])).toEqual(only);
    expect(parse('category=a&subcats=1').categoryOnly).toBe(false);
    for (const bad of ['-root-', 'a"b', 'a b', 'a:b', 'a/b', '', 'x'.repeat(101), 'workspace://SpacesStore/a']) {
      expect(parse(`category=${encodeURIComponent(bad)}&subcats=0`)).toMatchObject({ category: null, categoryOnly: false });
    }
  });

  it('ignores tag and category when the config switches them off', () => {
    const url = new URLSearchParams('q=&tag=finance&category=c1&subcats=0');
    expect(parseSearchUrl(url, [], { tags: false, categories: true })).toMatchObject({ tag: null, category: 'c1', categoryOnly: true });
    expect(parseSearchUrl(url, [], { tags: true, categories: false })).toMatchObject({ tag: 'finance', category: null, categoryOnly: false });
  });

  it('round-trips a root scope, as root and not site', () => {
    for (const root of ['shared', 'my'] as const) {
      const p = { ...DEFAULT_SEARCH, text: 'x', root, mine: true };
      expect(searchUrl(p).toString()).toBe(`q=x&root=${root}&mine=1`);
      expect(parseSearchUrl(searchUrl(p), facets)).toEqual(p);
    }
    // Should both be set, the site wins and the URL names only one.
    expect(searchUrl({ ...DEFAULT_SEARCH, siteId: 's', root: 'my' }).toString()).toBe('q=&site=s');
  });
});

describe('filter helpers', () => {
  it('toggles single values and drops empty facets', () => {
    const one = toggleValue(DEFAULT_SEARCH, 'site', 'a', true);
    const two = toggleValue(one, 'site', 'b', true);
    expect(two.filters).toEqual({ site: ['a', 'b'] });
    expect(toggleValue(toggleValue(two, 'site', 'a', false), 'site', 'b', false).filters).toEqual({});
    expect(toggleValue(one, 'site', 'a', true).filters).toEqual({ site: ['a'] });
  });
  it('knows whether filters are set and clears them', () => {
    const p = { ...DEFAULT_SEARCH, text: 'x', type: 'folders' as const, filters: { site: ['a'] }, modified: 'week' as const };
    expect(hasFilters(p)).toBe(true);
    expect(withoutFilters(p)).toEqual({ ...DEFAULT_SEARCH, text: 'x', type: 'folders' });
    expect(hasFilters(withoutFilters(p))).toBe(false);
    for (const quick of [{ mine: true }, { locked: true }, { tag: 'finance' }, { category: 'c1' }, { category: 'c1', categoryOnly: true }]) {
      expect(hasFilters({ ...DEFAULT_SEARCH, ...quick })).toBe(true);
      expect(withoutFilters({ ...DEFAULT_SEARCH, ...quick })).toEqual(DEFAULT_SEARCH);
    }
  });
  it('clears a form with its kind: all types again', () => {
    const p = { ...DEFAULT_SEARCH, text: 'alpha', type: 'folders' as const, formId: 'folder', form: { name: 'a' } };
    expect(withoutFilters(p)).toEqual({ ...DEFAULT_SEARCH, text: 'alpha' });
    expect(withoutFilters({ ...p, form: {} })).toEqual({ ...DEFAULT_SEARCH, text: 'alpha' });
  });
  it('validates days', () => {
    expect(isoDay('2024-02-29')).toBe('2024-02-29');
    expect(isoDay('2023-02-29')).toBeNull();
    expect(isoDay('2024-1-1')).toBeNull();
    expect(isoDay(null)).toBeNull();
  });
});

describe('closeSearchTarget', () => {
  it('goes back to a path of this app', () => {
    expect(closeSearchTarget({ from: '/browse/abc?sel=x' }, null)).toBe('/browse/abc?sel=x');
    expect(closeSearchTarget({ from: '/site/swsdp' }, 'other')).toBe('/site/swsdp');
  });
  it('falls back to the searched site, else the start page', () => {
    expect(closeSearchTarget(null, 'my site')).toBe('/site/my%20site');
    expect(closeSearchTarget(undefined, null)).toBe('/');
    expect(closeSearchTarget({ from: 42 }, null)).toBe('/');
  });
  it('falls back to the searched root, which has a page of its own', () => {
    expect(closeSearchTarget(null, null, 'shared')).toBe('/shared');
    expect(closeSearchTarget(undefined, null, 'my')).toBe('/my');
    expect(closeSearchTarget({ from: '/browse/abc' }, null, 'my')).toBe('/browse/abc');
    expect(closeSearchTarget(null, 's', null)).toBe('/site/s');
  });
  it('rejects anything that could leave the app or loop back into the search', () => {
    for (const from of [
      '//evil.example/x', '/\\evil.example', '/\\/evil', '/a\\b', 'https://evil.example', 'browse/x', '',
      '/a\u0000b', '/a\nb', '/a\tb', '/a\u007fb', '/search', '/search?q=x', '/search/x',
    ]) {
      expect(closeSearchTarget({ from }, 's'), JSON.stringify(from)).toBe('/site/s');
    }
    // Every accepted path stays on this origin.
    for (const from of ['/browse/x', '/site/a%2Fb', '/document/1?x=//y', '/searching']) {
      expect(new URL(closeSearchTarget({ from }, null), 'https://app.example').origin).toBe('https://app.example');
    }
  });
});
