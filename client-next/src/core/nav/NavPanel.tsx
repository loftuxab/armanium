import { useId, useRef, useState, type FormEvent } from 'react';
import { Button, Form, Input, TextField } from 'react-aria-components';
import { Link, useLocation, useMatch, useNavigate } from 'react-router-dom';
import { DEFAULT_SEARCH, MAX_TEXT, type SearchParams } from '../api/search';
import { searchUrl } from '../search/searchUrl';
import { searchOrigin } from '../search/common';
import type { BrowseRoot, RootKind } from '../api/roots';
import { useBrowseRoots, useDocumentLibrary, useFavourites } from '../hooks/queries';
import { useBrowseLocation } from '../hooks/useBrowseLocation';
import { useLandingSite } from '../hooks/useLandingSite';
import { useT } from '../i18n';
import { getConfig } from '../config/config';
import { CategoryFilter } from '../classification/CategoryTree';
import { TagField } from '../classification/Classification';
import { FolderIcon, HomeIcon } from '../browse/icons';
import { ShowMore } from '../browse/ShowMore';
import { FolderTree } from './FolderTree';
import { NavSection } from './NavSection';
import { SitesSection } from './SitesSection';

const Status = ({ children }: { children: string }) => <p className="muted nav-status" role="status">{children}</p>;
const Failed = ({ children }: { children: string }) => <p className="nav-status nav-error" role="alert">{children}</p>;

/** Shared Files and My Files, as far as they are enabled and could be resolved; no pin, as these are no sites. */
function RootsSection({ current }: { current: RootKind | null }) {
  const { roots } = useBrowseRoots();
  if (roots.length === 0) return null;
  return (
    <div className="nav-section">
      <ul className="nav-list">
        {roots.map((r) => (
          <li key={r.kind} className="nav-site-row">
            <Link to={r.kind === 'shared' ? '/shared' : '/my'} className="nav-site" aria-current={r.kind === current ? 'true' : undefined}>
              <span className="nav-site-title">{r.label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The Home page, above everything else; left out when it is switched off. */
function HomeSection() {
  const t = useT();
  const current = useMatch('/home') !== null;
  if (!getConfig().home.enabled) return null;
  return (
    <div className="nav-home-section">
      <Link to="/home" className="nav-site nav-home" aria-current={current ? 'page' : undefined}>
        <HomeIcon />
        <span className="nav-site-title">{t('navHome')}</span>
      </Link>
    </div>
  );
}

/** The tree of a site's library, or of Shared Files or My Files (`rootId`, which then takes the place of the site). */
function FoldersSection({ siteId, rootId, currentId, ancestorIds }: { siteId: string | null; rootId: string | null; currentId: string | null; ancestorIds: string[] }) {
  const t = useT();
  const lib = useDocumentLibrary(rootId ? undefined : siteId ?? undefined);
  if (!siteId && !rootId) return null;
  const treeRoot = rootId ?? lib.data;
  return (
    <NavSection id="folders" title={t('navFolders')}>
      {lib.isError ? (
        <Failed>{t('loadError')}</Failed>
      ) : !treeRoot ? (
        <Status>{t('loading')}</Status>
      ) : (
        <FolderTree key={treeRoot} rootId={treeRoot} currentId={currentId} ancestorIds={ancestorIds} />
      )}
    </NavSection>
  );
}

/** The user's favourites, a page at a time: in the navigation panel and on the Favourites page. */
export function FavouritesList() {
  const t = useT();
  const favourites = useFavourites();
  const items = favourites.data?.pages.flatMap((p) => p.items) ?? [];
  return favourites.isError ? (
    <Failed>{t('loadError')}</Failed>
  ) : !favourites.data ? (
    <Status>{t('loading')}</Status>
  ) : items.length === 0 ? (
    <p className="muted nav-status">{t('navNoFavourites')}</p>
  ) : (
    <>
      <ul className="nav-list">
        {items.map((f) => (
          <li key={f.id}>
            <Link to={`${f.isFolder ? '/browse' : '/document'}/${f.id}`} className="nav-favourite">
              {/* Not decoration: it tells folders from documents (the name says "Folder" too). */}
              {f.isFolder && <span className="nav-favourite-icon" role="img" aria-label={t('folder')}><FolderIcon /></span>}
              <span className="nav-favourite-name">{f.name}</span>
            </Link>
          </li>
        ))}
      </ul>
      {(favourites.hasNextPage || favourites.data.pages.length > 1) && (
        <ShowMore
          shown={items.length}
          total={favourites.data.pages[0]?.totalItems ?? items.length}
          hasMore={favourites.hasNextPage}
          loading={favourites.isFetchingNextPage}
          onMore={() => void favourites.fetchNextPage()}
        />
      )}
    </>
  );
}

function FavouritesSection() {
  const t = useT();
  const total = useFavourites().data?.pages[0]?.totalItems;
  return (
    <NavSection id="favourites" title={t('navFavourites')} count={total} defaultOpen={false}>
      <FavouritesList />
    </NavSection>
  );
}

/**
 * Entry into the search, scoped to the site or to Shared Files or My Files: the results view (with its Refine panel)
 * is the one place where filters apply, so nothing here filters the folder list in place.
 */
function FilterSection({ scope }: { scope: { siteId: string } | { root: BrowseRoot } }) {
  const t = useT();
  const navigate = useNavigate();
  const origin = searchOrigin(useLocation());
  const [text, setText] = useState('');
  const quickId = useId();
  const q = text.trim();
  const where = 'root' in scope ? { root: scope.root.kind } : scope;
  const label = 'root' in scope ? t('filterRootSearch', { root: scope.root.label }) : t('filterSiteSearch');
  const href = (quick: Partial<SearchParams>) => `/search?${searchUrl({ ...DEFAULT_SEARCH, text: q, ...where, ...quick }).toString()}`;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (q) navigate(href({}), { state: origin });
  };
  return (
    <NavSection id="filter" title={t('navFilter')}>
      <div className="nav-filter-section">
        <Form role="search" aria-label={label} className="nav-filter-search" onSubmit={submit}>
          <TextField aria-label={label} value={text} onChange={setText}>
            <Input type="search" maxLength={MAX_TEXT} placeholder={`${label}…`} />
          </TextField>
          <Button type="submit" className="btn">{t('searchButton')}</Button>
        </Form>
        <span className="nav-filter-label" id={quickId}>{t('quickFilters')}</span>
        <ul className="quick-filters" aria-labelledby={quickId}>
          <li><Link to={href({ mine: true })} state={origin}>{t('quickMine')}</Link></li>
          <li><Link to={href({ modified: 'week' })} state={origin}>{t('quickWeek')}</Link></li>
          <li><Link to={href({ locked: true })} state={origin}>{t('quickLocked')}</Link></li>
        </ul>
        {getConfig().classification.tags && (
          <TagField label={t('searchTag')} action={t('tagSearch')} onTag={(tag) => (navigate(href({ tag }), { state: origin }), true)} />
        )}
        <CategoryFilter to={(c) => href({ category: c.id })} state={origin} />
      </div>
    </NavSection>
  );
}

/** What the trashcan is for, and the way to it; nothing is requested, so the section has no count. */
function TrashcanSection() {
  const t = useT();
  const current = useMatch('/trashcan') !== null;
  return (
    <NavSection id="trashcan" title={t('navTrashcan')}>
      <p className="muted nav-status">{t('navTrashcanText')}</p>
      <Link to="/trashcan" className="nav-site" aria-current={current ? 'page' : undefined}>
        <span className="nav-site-title">{t('trashShow')}</span>
      </Link>
    </NavSection>
  );
}

/** Left panel on the browse and search routes: Shared Files and My Files, sites, folder tree, favourites, the trashcan. */
export function NavPanel() {
  const folderId = useMatch('/browse/:folderId')?.params.folderId;
  const sitePageId = useMatch('/site/:siteId')?.params.siteId;
  const { siteId: nodeSiteId, root: nodeRoot, crumbs, isPending } = useBrowseLocation(folderId);
  const { roots } = useBrowseRoots();
  // The root pages (`/shared`, `/my`) redirect, and the row stays marked meanwhile like a site's does.
  const onShared = useMatch('/shared') !== null;
  const onMy = useMatch('/my') !== null;
  const rootPage: RootKind | null = onShared ? 'shared' : onMy ? 'my' : null;
  const root = nodeRoot ?? rootPage;
  const rootHere = roots.find((r) => r.kind === root) ?? null;
  // Where to filter: the site or root; kept while the next folder loads (e.g. a site page redirecting to its library), so typing is not lost.
  const filterScope = useRef<{ siteId: string } | { root: BrowseRoot } | null>(null);
  if (!folderId || !isPending) {
    const site = sitePageId ?? nodeSiteId;
    filterScope.current = site ? { siteId: site } : rootHere ? { root: rootHere } : null;
  }
  // Until the folder is known, and outside any site (e.g. on /search), use the site we would land in.
  const landing = useLandingSite();
  // Inside a root no site is current, and the tree is the root's, not the landing site's.
  const siteId = root ? null : nodeSiteId ?? landing.siteId;
  return (
    <>
      <HomeSection />
      <RootsSection current={root} />
      <SitesSection currentSiteId={siteId} />
      <FoldersSection
        siteId={siteId}
        rootId={rootHere?.id ?? null}
        currentId={folderId ?? null}
        ancestorIds={nodeSiteId || nodeRoot ? crumbs.slice(1, -1).map((c) => c.id) : []}
      />
      <FavouritesSection />
      {/* Only inside a site or a root: on a site's page, or in a folder that belongs to one. */}
      {filterScope.current && <FilterSection key={'root' in filterScope.current ? `root:${filterScope.current.root.kind}` : filterScope.current.siteId} scope={filterScope.current} />}
      <TrashcanSection />
    </>
  );
}
