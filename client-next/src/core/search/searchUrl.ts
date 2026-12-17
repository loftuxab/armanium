import { DEFAULT_SEARCH, hasFilters, MAX_TEXT, type DateRange, type SearchParams, type SearchSort, type SearchType } from '../api/search';
import { categoryId } from '../api/categories';
import type { RootKind } from '../api/roots';
import { getConfig, type AppConfig, type SearchFacetConfig } from '../config/config';
import { compactFormValues, type SearchFormValue, type SearchFormValues } from '../searchForms/compile';
import { getSearchForm } from '../searchForms/registry';

// The search state lives in the URL: q, site or root (shared | my, never both), type, sort, f.<facet id> (repeated), modified, from, to,
// mine=1, locked=1, tag, category (an id) with subcats=0 when its subcategories are left out,
// form=<profile id> with sf.<field> (text) or sf.<field>.from / sf.<field>.to (date range); the form's text field is q.
// Defaults are left out, so a plain search is just `?q=…`. `sel` (the selected hit) is kept by the page.

const TYPES: SearchType[] = ['all', 'documents', 'folders'];
const SORTS: SearchSort[] = ['relevance', 'modified', 'name'];
const ROOTS: RootKind[] = ['shared', 'my'];
const RANGES: DateRange[] = ['week', 'months3', 'year', 'custom'];
/** Selected values per facet read from a URL; more is a hand-made URL, not a click path. */
const MAX_VALUES = 50;

const pick = <T extends string>(allowed: T[], raw: string | null, fallback: T): T =>
  allowed.includes(raw as T) ? (raw as T) : fallback;

/** `YYYY-MM-DD` that is a real date, else null. */
export function isoDay(raw: string | null): string | null {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const date = new Date(`${raw}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(raw) ? raw : null;
}

/** Untrusted URL → valid search state; unknown facets and values are dropped, and so are tag and category when switched off. */
export function parseSearchUrl(url: URLSearchParams, facets: SearchFacetConfig[], classification: AppConfig['classification'] = getConfig().classification): SearchParams {
  const filters: Record<string, string[]> = {};
  for (const facet of facets) {
    if (facet.kind === 'modified') continue;
    const values = [...new Set(url.getAll(`f.${facet.id}`).filter((v) => v.trim() !== ''))].slice(0, MAX_VALUES);
    if (values.length) filters[facet.id] = values;
  }
  const modified = facets.some((f) => f.kind === 'modified') ? pick<DateRange | ''>([...RANGES, ''], url.get('modified'), '') || null : null;
  const siteId = url.get('site') || null;
  const category = classification.categories ? categoryId(url.get('category')) : null;
  const formIdRaw = url.get('form');
  const formProfile = formIdRaw ? getSearchForm(formIdRaw) : undefined;
  const form: SearchFormValues = {};
  if (formProfile) {
    for (const field of formProfile.fields) {
      if (field.widget === 'dateRange') {
        const from = isoDay(url.get(`sf.${field.id}.from`));
        const to = isoDay(url.get(`sf.${field.id}.to`));
        if (from || to) form[field.id] = { from, to };
      } else {
        const text = url.get(`sf.${field.id}`)?.trim().slice(0, MAX_TEXT);
        // A select keeps only one of its options, so a hand-edited URL cannot widen the search.
        if (text && (field.widget !== 'select' || field.options?.some((o) => o.value === text))) form[field.id] = text;
      }
    }
  }
  return {
    text: (url.get('q') ?? '').slice(0, MAX_TEXT),
    siteId,
    // An unknown value is no scope; whether the root exists for this user is for the page to find out (it has the roots).
    root: siteId ? null : pick<RootKind | ''>([...ROOTS, ''], url.get('root'), '') || null,
    // A form finds its own kind only: another type would rule out every hit, with no type chips to fix it.
    type: formProfile ? formProfile.kind : pick(TYPES, url.get('type'), 'all'),
    sort: pick(SORTS, url.get('sort'), 'relevance'),
    filters,
    modified,
    from: modified === 'custom' ? isoDay(url.get('from')) : null,
    to: modified === 'custom' ? isoDay(url.get('to')) : null,
    mine: url.get('mine') === '1',
    locked: url.get('locked') === '1',
    tag: (classification.tags && url.get('tag')?.trim().slice(0, MAX_TEXT)) || null,
    category,
    categoryOnly: !!category && url.get('subcats') === '0',
    formId: formProfile ? formProfile.id : null,
    form: compactFormValues(form),
  };
}

export function searchUrl(p: SearchParams): URLSearchParams {
  const url = new URLSearchParams();
  url.set('q', p.text);
  if (p.siteId) url.set('site', p.siteId);
  else if (p.root) url.set('root', p.root);
  if (p.type !== DEFAULT_SEARCH.type) url.set('type', p.type);
  if (p.sort !== DEFAULT_SEARCH.sort) url.set('sort', p.sort);
  for (const [id, values] of Object.entries(p.filters)) for (const v of values) url.append(`f.${id}`, v);
  if (p.modified) url.set('modified', p.modified);
  if (p.modified === 'custom' && p.from) url.set('from', p.from);
  if (p.modified === 'custom' && p.to) url.set('to', p.to);
  if (p.mine) url.set('mine', '1');
  if (p.locked) url.set('locked', '1');
  if (p.tag) url.set('tag', p.tag);
  if (p.category) url.set('category', p.category);
  if (p.category && p.categoryOnly) url.set('subcats', '0');
  if (p.formId) {
    // The form alone too: with words, its types restrict the hits.
    url.set('form', p.formId);
    for (const [id, value] of Object.entries(compactFormValues(p.form))) writeFormValue(url, id, value);
  }
  return url;
}

function writeFormValue(url: URLSearchParams, id: string, value: SearchFormValue) {
  if (typeof value === 'string') url.set(`sf.${id}`, value);
  else {
    if (value.from) url.set(`sf.${id}.from`, value.from);
    if (value.to) url.set(`sf.${id}.to`, value.to);
  }
}

export { hasFilters };

/** The same search without facet, date, quick-filter, tag, category and advanced-form selections; without its form, of all types. */
export const withoutFilters = (p: SearchParams): SearchParams =>
  ({ ...p, filters: {}, modified: null, from: null, to: null, mine: false, locked: false, tag: null, category: null, categoryOnly: false, formId: null, form: {},
    type: p.formId ? DEFAULT_SEARCH.type : p.type });

/**
 * Where "Close search" goes: where the search started (router state `{ from }`), else the searched
 * site or root, else the start page. `from` must be a path of this app: one leading `/`, no backslash (browsers
 * read `/\\host` as another origin), no control characters, and not the search itself.
 */
export function closeSearchTarget(state: unknown, siteId: string | null, root: RootKind | null = null): string {
  const from = (state as { from?: unknown } | null)?.from;
  // eslint-disable-next-line no-control-regex
  if (typeof from === 'string' && /^\/(?![/\\])[^\\\u0000-\u001f\u007f]*$/.test(from) && !/^\/search(?:[/?#]|$)/.test(from)) return from;
  return siteId ? `/site/${encodeURIComponent(siteId)}` : root ? `/${root}` : '/';
}

/** Adds or removes one facet value. */
export function toggleValue(p: SearchParams, facetId: string, value: string, on: boolean): SearchParams {
  const current = (p.filters[facetId] ?? []).filter((v) => v !== value);
  const values = on ? [...current, value] : current;
  const filters = { ...p.filters };
  if (values.length) filters[facetId] = values;
  else delete filters[facetId];
  return { ...p, filters };
}
