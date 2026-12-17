import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button, Form, Input, TextField, ToggleButton, ToggleButtonGroup } from 'react-aria-components';
import { Link, useLocation, useMatch, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { getConfig } from '../config/config';
import { confirmLeave } from '../forms/leaveGuard';
import { SlidersIcon } from '../browse/icons';
import { useBrowseRoots, useSite } from '../hooks/queries';
import { useBrowseLocation } from '../hooks/useBrowseLocation';
import { useIsMobile } from '../hooks/useIsMobile';
import { LANGUAGE_NAMES, useLanguage, useT, type Language } from '../i18n';
import { DEFAULT_SEARCH, MAX_TEXT, searchQuery } from '../api/search';
import type { RootKind } from '../api/roots';
import { MessageCentre } from '../notifications';
import { latestSearchParams } from '../routerLocation';
import { parseSearchUrl, searchUrl } from '../search/searchUrl';
import { ROOT_LABEL, searchOrigin } from '../search/common';
import { plainText } from '../markdown/plainText';
import { PaletteButton } from '../palette/CommandPalette';
import { MenuDrawer } from './MobileNav';

export function Header() {
  const config = getConfig();
  const { user } = useAuth();
  const mobile = useIsMobile();
  const folderId = useMatch('/browse/:folderId')?.params.folderId;
  const documentId = useMatch('/document/:id')?.params.id;
  const nodeId = folderId ?? documentId;
  const location = useBrowseLocation(nodeId);
  // Keep showing the site (or root) while the next node of it loads, so the header does not jump.
  const shown = useRef({ site: location.site, root: location.root });
  if (location.site || location.root || !nodeId) shown.current = { site: location.site, root: location.root };
  const { site, root } = shown.current;
  const search = <HeaderSearch siteId={site?.id ?? null} root={root ?? null} />;

  return (
    <header className="app-header">
      {mobile && (
        // On a phone the search, the language and Log out are in the drawer, with the navigation.
        <MenuDrawer
          top={
            <>
              <span className="user-name">{user?.displayName}</span>
              {search}
            </>
          }
          bottom={
            <>
              <LanguageSwitch />
              <LogoutButton />
            </>
          }
        />
      )}
      <div className="brand">
        <div className="logo" aria-hidden="true">
          {config.logoUrl ? <img src={config.logoUrl} alt="" /> : config.logoText}
        </div>
        <span className="app-name">{config.appName}</span>
        {site && (
          <div className="site-info">
            <span className="site-title">{site.title}</span>
            {site.description && <span className="site-description">{plainText(site.description)}</span>}
          </div>
        )}
      </div>

      {!mobile && search}
      {!mobile && <PaletteButton />}
      {!mobile && <LanguageSwitch />}
      {!mobile && <span className="user-name">{user?.displayName}</span>}
      <MessageCentre />
      {!mobile && <LogoutButton />}
    </header>
  );
}

function LanguageSwitch() {
  const t = useT();
  const { language, languages, setLanguage } = useLanguage();
  if (languages.length < 2) return null;
  // Unsaved form values are in the old language's version (mltext): ask, rather than carry them over.
  const choose = (next: Language) => void confirmLeave().then((ok) => ok && setLanguage(next));
  if (languages.length > 2) {
    // Controlled: React puts the current language back at once, so a declined switch leaves it shown.
    return (
      <select className="header-scope lang-select" aria-label={t('language')} value={language} onChange={(e) => choose(e.target.value as Language)}>
        {languages.map((code) => (
          <option key={code} value={code} lang={code}>
            {LANGUAGE_NAMES[code]}
          </option>
        ))}
      </select>
    );
  }
  return (
    <ToggleButtonGroup
      className="lang-switch"
      aria-label={t('language')}
      selectionMode="single"
      disallowEmptySelection
      selectedKeys={[language]}
      onSelectionChange={(keys) => {
        const next = [...keys][0] as Language | undefined;
        if (next) choose(next);
      }}
    >
      {languages.map((code) => (
        <ToggleButton key={code} id={code} lang={code}>
          {code.toUpperCase()}
          {/* WCAG 2.5.3: the accessible name must start with the visible text. */}
          <span className="visually-hidden"> – {LANGUAGE_NAMES[code]}</span>
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  );
}

function LogoutButton() {
  const t = useT();
  const { logout } = useAuth();
  return (
    <Button className="header-icon-btn" aria-label={t('logout')} onPress={() => void confirmLeave().then((ok) => (ok ? logout() : undefined))}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 3v9" />
        <path d="M6.5 7.5a8 8 0 1 0 11 0" />
      </svg>
    </Button>
  );
}

/**
 * Opens the search page for `text` in scope `to` ('' all sites, a site's short name, or `root:` and the root's kind), as
 * the header field submits it; false when there is nothing to search.
 */
export function useSubmitSearch() {
  const config = getConfig();
  const navigate = useNavigate();
  const location = useLocation();
  const onSearch = useMatch('/search') !== null;
  return (text: string, to: string): boolean => {
    // On the results page the filters stay, so the scope can be widened (or the words changed) without losing them.
    const current = onSearch ? parseSearchUrl(latestSearchParams(), config.searchFacets) : DEFAULT_SEARCH;
    const filters = { ...current.filters };
    // A site or root scope makes Site facet selections meaningless (that facet is hidden then).
    if (to) for (const f of config.searchFacets) if (f.kind === 'site') delete filters[f.id];
    const toRoot = to.startsWith('root:') ? (to.slice('root:'.length) as RootKind) : null;
    const next = { ...current, text: text.trim(), siteId: to && !toRoot ? to : null, root: toRoot, filters };
    if (!searchQuery(next)) return false;
    // %20 rather than + for spaces, as links to searches have always had (a typed + is %2B).
    navigate(`/search?${searchUrl(next).toString().replace(/\+/g, '%20')}`, { state: searchOrigin(location) });
    return true;
  };
}

// What was last typed in the header's field, submitted or not: the palette's advanced search entry carries it along.
let typed = '';

/**
 * The advanced search on the search page, with `text` (the header field's words) as `q`; on the search page the search
 * shown there is kept, elsewhere it starts from all sites.
 */
export function advancedSearchPath(onSearch: boolean, search: string, text = typed): string {
  const url = new URLSearchParams(onSearch ? search : '');
  const q = text.trim().slice(0, MAX_TEXT);
  if (q || onSearch) url.set('q', q);
  const query = url.toString().replace(/\+/g, '%20');
  return query ? `/search?${query}` : '/search';
}

/**
 * Search all sites or, besides that, the site or Shared Files or My Files the user is in (on the search page: the one searched).
 * `chips`: the mobile search page's own field, with the scope as chips that search at once.
 */
export function HeaderSearch({ siteId, root = null, chips = false }: { siteId: string | null; root?: RootKind | null; chips?: boolean }) {
  const t = useT();
  const config = getConfig();
  const location = useLocation();
  const [query, setQuery] = useState('');
  useEffect(() => {
    typed = query;
  }, [query]);
  // On the search page the field and the scope show the search in the URL.
  const onSearch = useMatch('/search') !== null;
  // Leaving the search, however it happens, empties the field.
  useEffect(() => {
    if (!onSearch) setQuery('');
  }, [onSearch]);
  const [url] = useSearchParams();
  const urlSearch = onSearch ? parseSearchUrl(url, config.searchFacets) : null;
  const urlQuery = urlSearch?.text ?? null;
  const urlSite = urlSearch?.siteId ?? null;
  const urlRoot = urlSearch?.root ?? null;
  // A scope is '' (all sites), a site's short name, or `root:` and the root's kind.
  const urlScope = urlSearch ? urlSite ?? (urlRoot ? `root:${urlRoot}` : '') : null;
  const [scope, setScope] = useState('');
  // The search this field just submitted: its URL needs no sync, which would undo edits made since.
  const submitted = useRef<string | null>(null);
  useEffect(() => {
    if (urlQuery === null) return;
    const own = submitted.current === `${urlQuery}\n${urlScope}`;
    submitted.current = null;
    if (own) return;
    setQuery(urlQuery);
    setScope(urlScope ?? '');
  }, [urlQuery, urlScope]);
  // Besides all sites, the site or root the user is in (on the search page: the one searched); a root only when it is on offer.
  const scopeSiteId = onSearch ? urlSite : siteId;
  const scopeSite = useSite(scopeSiteId);
  const { roots, failed } = useBrowseRoots();
  const scopeRoot = onSearch ? urlRoot : root;
  // A root that failed to answer stays the scope the URL names: searching again must not widen it to all sites.
  const here = roots.find((r) => r.kind === scopeRoot) ?? (scopeRoot && failed.includes(scopeRoot) ? { kind: scopeRoot, label: t(ROOT_LABEL[scopeRoot]) } : undefined);
  const option = here
    ? { value: `root:${here.kind}`, title: here.label }
    : scopeSiteId ? { value: scopeSiteId, title: scopeSite.data?.title ?? t('loading') } : null;
  const scopeValue = scope && scope === option?.value ? scope : '';

  const search = (e: FormEvent) => {
    e.preventDefault();
    go(scopeValue);
  };
  const submitSearch = useSubmitSearch();
  const go = (to: string) => {
    if (submitSearch(query, to)) submitted.current = `${query.trim()}\n${to}`;
  };
  const searchLabel = option && scopeValue ? t('searchInSiteLabel', { site: option.title }) : t('searchLabel');

  return (
    <Form className="header-search" role="search" onSubmit={search}>
      <TextField aria-label={searchLabel} value={query} onChange={setQuery}>
        <Input type="search" maxLength={MAX_TEXT} placeholder={scopeValue ? `${searchLabel}…` : t('searchPlaceholder')} />
      </TextField>
      {!chips && (
        <select className="header-scope" aria-label={t('searchScope')} value={scopeValue} onChange={(e) => setScope(e.target.value)}>
          <option value="">{t('scopeAllSites')}</option>
          {option && <option value={option.value}>{option.title}</option>}
        </select>
      )}
      <Button type="submit" className="header-search-btn">{t('searchButton')}</Button>
      {!chips && (
        // Part of the search control: opens the advanced search section of the search page with the words typed, keeping a search shown there.
        <Link
          to={advancedSearchPath(onSearch, location.search, query)}
          state={{ ...searchOrigin(location), advanced: true }}
          className="header-advanced"
          aria-label={t('advancedSearchLink')}
          title={t('advancedSearchLink')}
        >
          <SlidersIcon />
        </Link>
      )}
      {chips && (
        <ToggleButtonGroup
          className="scope-chips"
          aria-label={t('searchScope')}
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={[`scope:${scopeValue}`]}
          onSelectionChange={(keys) => {
            const next = String([...keys][0] ?? '').slice('scope:'.length);
            setScope(next);
            go(next);
          }}
        >
          <ToggleButton id="scope:">{t('scopeAllSites')}</ToggleButton>
          {option && <ToggleButton id={`scope:${option.value}`}>{option.title}</ToggleButton>}
        </ToggleButtonGroup>
      )}
    </Form>
  );
}
