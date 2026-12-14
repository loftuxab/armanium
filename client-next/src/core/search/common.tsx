import { useLocation, useNavigate, useSearchParams, type Location } from 'react-router-dom';
import { parseHighlight, type SearchHit, type SearchParams } from '../api/search';
import type { RootKind } from '../api/roots';
import { getConfig, type SearchFacetConfig } from '../config/config';
import { useBrowseRoots, useCategory, useSite } from '../hooks/queries';
import { useLanguage, useT, type Language, type Translate } from '../i18n';
import type { Messages } from '../i18n/en';
import { useChangeSearch } from '../routerLocation';
import { parseSearchUrl, searchUrl } from './searchUrl';

export { closeSearchTarget } from './searchUrl';

/** Text with the matched words in `<mark>`; built from the parsed markers, never from server HTML. */
export function Highlight({ snippet }: { snippet: string }) {
  return <>{parseHighlight(snippet).map((part, i) => (part.mark ? <mark key={i}>{part.text}</mark> : part.text))}</>;
}

/** A site's title; the short name is no name for people, so it is never shown. */
export function useSiteTitle(siteId: string | null): string {
  const t = useT();
  const site = useSite(siteId);
  if (!siteId) return '';
  return site.data?.title ?? (site.isError ? t('siteUnknown') : '…');
}

/** A category's name and its path from the top ("General / Regions / AFRICA"); "…" while loading, never the id. */
export function useCategoryTitle(id: string | null): { name: string; path: string } {
  const t = useT();
  const category = useCategory(id);
  if (category.data) return { name: category.data.name, path: category.data.path.join(' / ') };
  const text = !id ? '' : category.isError ? t('categoryUnknown') : '…';
  return { name: text, path: text };
}

export function SiteTitle({ siteId }: { siteId: string }) {
  return <>{useSiteTitle(siteId)}</>;
}

/** The name of a root in the UI language. */
export const ROOT_LABEL: Record<RootKind, keyof Messages> = { shared: 'rootSharedFiles', my: 'rootMyFiles' };

/** Where a hit is: its site or root, then its folders. */
export function HitWhere({ hit }: { hit: SearchHit }) {
  const t = useT();
  return (
    <>
      {hit.siteId && <SiteTitle siteId={hit.siteId} />}
      {hit.root && t(ROOT_LABEL[hit.root])}
      {hit.folderPath.length > 0 && <span className="muted"> / {hit.folderPath.join(' / ')}</span>}
    </>
  );
}

const BUILT_IN_LABEL = {
  site: 'facetSite',
  fileType: 'facetFileType',
  creator: 'facetCreator',
  tags: 'facetTags',
  modified: 'facetModified',
} as const;

export function facetLabel(facet: SearchFacetConfig, t: Translate, language: Language): string {
  if (facet.kind !== 'field') return t(BUILT_IN_LABEL[facet.kind]);
  return facet.label?.[language] ?? facet.label?.en ?? Object.values(facet.label ?? {})[0] ?? facet.field;
}

export const useFacetLabel = () => {
  const t = useT();
  const { language } = useLanguage();
  return (facet: SearchFacetConfig) => facetLabel(facet, t, language);
};

/** Router state of a search: where the user was when it started, so "Close search" can go back there. */
export interface SearchOrigin {
  from: string;
}

/** The state for a navigation to a search from `location`; from a search, that search's own origin (if any). */
export function searchOrigin(location: Location): SearchOrigin | null {
  if (location.pathname === '/search' || location.pathname === '/search/advanced') {
    return (location.state as SearchOrigin | null) ?? null;
  }
  return { from: `${location.pathname}${location.search}` };
}

/** Router state of a page opened from a search: that search (with the opened hit selected), and its own origin. */
export interface OpenedFromSearch {
  fromSearch: string;
  searchState: SearchOrigin | null;
}

/** The state for opening hit `id` from the search at `location`. */
export function openedFromSearch(location: Location, id: string): OpenedFromSearch {
  const params = new URLSearchParams(location.search);
  params.set('sel', id);
  return { fromSearch: `${location.pathname}?${params}`, searchState: (location.state as SearchOrigin | null) ?? null };
}

/** The search a page was opened from, if any; only a search page's own path counts. */
export function readOpenedFromSearch(state: unknown): OpenedFromSearch | null {
  const from = (state as Partial<OpenedFromSearch> | null)?.fromSearch;
  if (typeof from !== 'string' || !/^\/search(\/advanced)?\?/.test(from)) return null;
  const searchState = (state as OpenedFromSearch).searchState;
  return { fromSearch: from, searchState: typeof searchState?.from === 'string' ? searchState : null };
}

/** Where a hit opens: a folder in browse, a document on its own page. */
export const openPath = (hit: { id: string; isFolder: boolean }) => `${hit.isFolder ? '/browse' : '/document'}/${hit.id}`;

/** Open a hit so its page can offer "Back to search". `stateFor` is for links. */
export function useOpenHit() {
  const location = useLocation();
  const navigate = useNavigate();
  return {
    open: (hit: { id: string; isFolder: boolean }) => navigate(openPath(hit), { state: openedFromSearch(location, hit.id) }),
    stateFor: (id: string) => openedFromSearch(location, id),
  };
}

/** A change of the search, applied to the search the browser shows now (see `latestSearchParams`). */
export type SearchEdit = (current: SearchParams) => SearchParams;

/**
 * The search in the URL and a way to change it. A change is a new history entry (Back returns to
 * the previous results) and drops the selection, which may not be among the new results.
 */
export function useSearchState() {
  const facets = getConfig().searchFacets;
  const [url] = useSearchParams();
  const change = useChangeSearch();
  const { state } = useLocation();
  const { roots, isPending, failed } = useBrowseRoots();
  // A root that is switched off or cannot be read is no scope (while the roots load, or one failed to answer, it is kept
  // and nothing is searched: another scope would give wrong results, see `rootFailed`).
  const parse = (from: URLSearchParams): SearchParams => {
    const found = parseSearchUrl(from, facets);
    return found.root && !isPending && !failed.includes(found.root) && !roots.some((r) => r.kind === found.root) ? { ...found, root: null } : found;
  };
  const params = parse(url);
  // The router state (where the search started) goes along with every change of the search.
  const update = (edit: SearchEdit) => change((latest) => searchUrl(edit(parse(latest))), { state });
  return { params, facets, selectedId: url.get('sel'), update, rootFailed: !!params.root && failed.includes(params.root) };
}
