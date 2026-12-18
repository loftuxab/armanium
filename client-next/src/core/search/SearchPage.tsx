import { useEffect, useId, useRef, useState } from 'react';
import { Button, GridList, GridListItem, ToggleButton, ToggleButtonGroup } from 'react-aria-components';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import type { AppNode } from '../api/nodes';
import { effectiveSort, formOf, searchQuery, stripMarks, textQuery, type HighlightField, type SearchHit, type SearchParams, type SearchSort, type SearchType } from '../api/search';
import type { SearchFacetConfig } from '../config/config';
import { DocumentPreviewView } from '../browse/DocumentPreviewView';
import { DocumentTable, InfoButton, selectedOf } from '../browse/DocumentTable';
import { FileChip, NodeBadges } from '../browse/FileChip';
import { ExpandIcon, FilterIcon, FolderIcon, GridIcon, ListIcon, TableIcon } from '../browse/icons';
import { ShowMore } from '../browse/ShowMore';
import { formatDateTime, formatDay, formatNumber, formatSize } from '../format';
import { usePersistedState } from '../hooks/usePersistedState';
import { useSearch, useSearchTypeCounts } from '../hooks/queries';
import { useRevealSelected } from '../hooks/useRevealSelected';
import { useIsMobile } from '../hooks/useIsMobile';
import { useOpenForDraft } from '../forms/PropertiesTab';
import { HeaderSearch } from '../shell/Header';
import { closeAsking, Sheet } from '../shell/Sheet';
import { SearchDetails } from './SearchDetails';
import { SearchFacets } from './SearchFacets';
import { SearchHitGrid } from './SearchHitGrid';
import { useLanguage, useT } from '../i18n';
import type { Messages } from '../i18n/en';
import { plainText } from '../markdown/plainText';
import { UserInText } from '../people/UserLink';
import { PageHeading, useDocumentTitle } from '../pages/PageHeading';
import { useChangeSearch } from '../routerLocation';
import { StateMessage } from '../pages/StateMessage';
import { localText } from '../browse/listings';
import { SearchFormPanel, withoutForm } from '../searchForms/SearchFormPanel';
import { closeSearchTarget, Highlight, HitWhere, ROOT_LABEL, useCategoryTitle, useFacetLabel, useOpenHit, useSearchState, useSiteTitle, type SearchEdit } from './common';
import { hasFilters, searchUrl, toggleValue, withoutFilters } from './searchUrl';
import { parseSearchView, SEARCH_VIEW_KEY } from './searchView';

const NONE = new Set<string>();

const SORT_LABEL: Record<SearchSort, keyof Messages> = { relevance: 'sortRelevance', modified: 'sortModified', name: 'sortName' };
const TYPE_LABEL: Record<SearchType, keyof Messages> = { all: 'typeAll', documents: 'typeDocuments', folders: 'typeFolders' };
export const MATCH_LABEL: Record<HighlightField, keyof Messages> = {
  name: 'matchName', title: 'matchTitle', description: 'matchDescription', content: 'matchContent',
};
const DATE_LABEL = { week: 'dateWeek', months3: 'dateMonths3', year: 'dateYear' } as const;

export { openPath } from './common';

/** Where focus goes once the URL shows the search a chip removal asked for. */
type FocusAfter = { url: string; chip: number | null };

/** `description`: more about the filter (a category's path), as a tooltip and read with the remove button. */
function RemovableChip({ text, description, onRemove }: { text: string; description?: string; onRemove: () => void }) {
  const t = useT();
  const id = useId();
  return (
    <li className="filter-chip">
      {description ? <span title={description}>{text}</span> : text}
      {description && <span id={id} hidden>{description}</span>}
      <Button className="filter-chip-remove" aria-label={t('removeFilter', { filter: text })} aria-describedby={description ? id : undefined} onPress={onRemove}>
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </Button>
    </li>
  );
}

function ValueChip({ facet, value, label, onRemove }: { facet: SearchFacetConfig; value: string; label?: string; onRemove: () => void }) {
  const siteTitle = useSiteTitle(facet.kind === 'site' ? value : null);
  const name = useFacetLabel()(facet);
  return <RemovableChip text={`${name}: ${facet.kind === 'site' ? siteTitle : (label ?? value)}`} onRemove={onRemove} />;
}

function CategoryChip({ id, onRemove }: { id: string; onRemove: () => void }) {
  const t = useT();
  const { name, path } = useCategoryTitle(id);
  return <RemovableChip text={`${t('searchCategory')}: ${name}`} description={path} onRemove={onRemove} />;
}

function ActiveFilters({ params, facets, buckets, update, focusAfter }: {
  params: SearchParams;
  facets: SearchFacetConfig[];
  buckets: Record<string, { value: string; label: string }[]>;
  update: (edit: SearchEdit) => void;
  focusAfter: { current: FocusAfter | null };
}) {
  const t = useT();
  const { language } = useLanguage();
  const facetLabel = useFacetLabel();
  const formProfile = formOf(params);
  if (!hasFilters(params) && !formProfile) return null;
  const modifiedFacet = facets.find((f) => f.kind === 'modified');
  let range = '';
  if (params.modified === 'custom') {
    const from = params.from && formatDay(params.from, language);
    const to = params.to && formatDay(params.to, language);
    range = from && to ? t('dateBetween', { from, to }) : from ? t('dateFromOnly', { from }) : to ? t('dateToOnly', { to }) : t('dateCustom');
  } else if (params.modified) {
    range = t(DATE_LABEL[params.modified]);
  }
  // The form first: removing it leaves the form search, its values and its kind of hits.
  const formChips = formProfile
    ? [{ key: 'form', text: localText(formProfile.label, language, formProfile.id), next: withoutForm }, ...formProfile.fields.flatMap((field) => {
        const value = params.form[field.id];
        if (value === undefined) return [];
        const label = localText(field.label, language, field.property);
        let text: string;
        if (typeof value === 'string') {
          if (!value.trim()) return [];
          // A select's value is the option's id in the URL; the chip says what the user picked.
          const option = field.widget === 'select' ? field.options?.find((o) => o.value === value) : undefined;
          text = `${label}: ${option ? localText(option.label, language, option.value) : value}`;
        } else {
          if (!value.from && !value.to) return [];
          const from = value.from && formatDay(value.from, language);
          const to = value.to && formatDay(value.to, language);
          const span = from && to ? t('dateBetween', { from, to }) : from ? t('dateFromOnly', { from }) : t('dateToOnly', { to: to! });
          text = `${label}: ${span}`;
        }
        return [{
          key: `form:${field.id}`,
          text,
          next: (p: SearchParams) => {
            const form = { ...p.form };
            delete form[field.id];
            return { ...p, form };
          },
        }];
      })]
    : [];
  // Chips in order; the quick filters read as one word each, "Modified last week" stays a Modified chip.
  const chips: { key: string; next: SearchEdit; text?: string; facet?: SearchFacetConfig; value?: string; category?: string }[] = [
    ...(params.mine ? [{ key: 'mine', text: t('quickMine'), next: (p: SearchParams) => ({ ...p, mine: false }) }] : []),
    ...(params.locked ? [{ key: 'locked', text: t('quickLocked'), next: (p: SearchParams) => ({ ...p, locked: false }) }] : []),
    ...(params.tag !== null ? [{ key: 'tag', text: `${t('searchTag')}: ${params.tag}`, next: (p: SearchParams) => ({ ...p, tag: null }) }] : []),
    ...(params.category !== null
      ? [{ key: 'category', category: params.category, next: (p: SearchParams) => ({ ...p, category: null, categoryOnly: false }) }]
      : []),
    ...formChips,
    ...facets.flatMap((facet) =>
      (params.filters[facet.id] ?? []).map((value) => ({ key: `${facet.id}\n${value}`, facet, value, next: (p: SearchParams) => toggleValue(p, facet.id, value, false) })),
    ),
    ...(params.modified && modifiedFacet
      ? [{ key: 'modified', text: `${facetLabel(modifiedFacet)}: ${range}`, next: (p: SearchParams) => ({ ...p, modified: null, from: null, to: null }) }]
      : []),
  ];
  // The removed chip's place: the chip now there, or the last one; found among the chips left (the form's takes its fields' along).
  const remove = (edit: SearchEdit, chip: number | null) =>
    update((p) => {
      const next = edit(p);
      focusAfter.current = { url: searchUrl(next).toString(), chip };
      return next;
    });
  return (
    <div className="active-filters">
      <ul aria-label={t('activeFilters')}>
        {chips.map((c, i) =>
          c.category ? (
            <CategoryChip key={c.key} id={c.category} onRemove={() => remove(c.next, i)} />
          ) : c.facet ? (
            <ValueChip
              key={c.key}
              facet={c.facet}
              value={c.value!}
              label={buckets[c.facet.id]?.find((b) => b.value === c.value)?.label}
              onRemove={() => remove(c.next, i)}
            />
          ) : (
            <RemovableChip key={c.key} text={c.text!} onRemove={() => remove(c.next, i)} />
          ),
        )}
      </ul>
      <Button className="link-btn" onPress={() => remove(withoutFilters, null)}>{t('clearFilters')}</Button>
    </div>
  );
}

const hitLocation = (doc: AppNode) => <HitWhere hit={doc as SearchHit} />;

const hitPart = (hit: SearchHit, part: 'type' | 'badges' | 'details') => `hit-${hit.id}-${part}`;
/** The row is named by the name alone (`textValue`, also used by typeahead); everything else describes it. */
const hitDescribedBy = (hit: SearchHit) => (['type', 'badges', 'details'] as const).map((part) => hitPart(hit, part)).join(' ');

function HitRow({ hit }: { hit: SearchHit }) {
  const t = useT();
  const { language } = useLanguage();
  const h = hit.highlights;
  // The name's own highlight is used only when it is the name, so a snippet never stands in for it.
  const name = h.name?.find((s) => stripMarks(s) === hit.name);
  // A description is markdown: its snippet without the markup (the match marks are kept).
  const description = h.description?.[0];
  const snippet = h.content?.[0] ?? (description !== undefined ? plainText(description) : undefined) ?? h.title?.[0];
  const matched = (Object.keys(MATCH_LABEL) as HighlightField[]).filter((f) => h[f]).map((f) => t(MATCH_LABEL[f]));
  return (
    <>
      {hit.isFolder ? (
        <span className="hit-folder" id={hitPart(hit, 'type')}><FolderIcon /><span className="visually-hidden">{t('folder')}</span></span>
      ) : (
        <FileChip node={hit} id={hitPart(hit, 'type')} />
      )}
      <div className="hit-body">
        <span className="hit-name-line">
          <span className="hit-name">{name ? <Highlight snippet={name} /> : hit.name}</span>
          <span className="hit-badges" id={hitPart(hit, 'badges')}><NodeBadges node={hit} /></span>
        </span>
        <div className="hit-details" id={hitPart(hit, 'details')}>
          {hit.title && <span className="doc-sub">{hit.title}</span>}
          <span className="hit-where"><HitWhere hit={hit} /></span>
          {snippet && <p className="hit-snippet">… <Highlight snippet={snippet} /> …</p>}
          <span className="hit-meta">
            <span>
              <UserInText text={(user) => t('hitModified', { date: formatDateTime(hit.modifiedAt, language), user })} id={hit.modifiedById} name={hit.modifiedBy} />
            </span>
            {hit.versionLabel && <span className="mono">{t('versionShort', { version: hit.versionLabel })}</span>}
            {hit.isFile && <span>{formatSize(hit.sizeInBytes, language)}</span>}
            {matched.length > 0 && <span>{t('matchedIn', { fields: matched.join(', ') })}</span>}
          </span>
        </div>
      </div>
    </>
  );
}

/** Mobile: the Refine panel's facets in a sheet, from a button that counts the filters in use. */
function FilterSheet({ params, total, update }: { params: SearchParams; total: number | null; update: (edit: SearchEdit) => void }) {
  const t = useT();
  const { language } = useLanguage();
  const [open, setOpen] = useState(false);
  const count = Number(params.mine) + Number(params.locked) + Number(params.tag !== null) + Number(params.category !== null) + Number(params.modified !== null)
    + Object.values(params.filters).flat().length + Object.keys(params.form).length + Number(!!formOf(params));
  return (
    <>
      <Button className="btn filter-btn" onPress={() => setOpen(true)}>
        <FilterIcon />
        {t('navFilter')}
        {count > 0 && (
          <>
            <span className="filter-count" aria-hidden="true">{formatNumber(count, language)}</span>
            <span className="visually-hidden">{t('filterCount', { count: formatNumber(count, language) })}</span>
          </>
        )}
      </Button>
      <Sheet
        side="bottom"
        isOpen={open}
        onClose={() => setOpen(false)}
        title={t('navFilter')}
        footer={
          <>
            {hasFilters(params) && <Button className="btn" onPress={() => update(withoutFilters)}>{t('clearFilters')}</Button>}
            <Button className="btn btn-primary" onPress={() => setOpen(false)}>
              {t('showResults')}
              {total !== null && ` (${formatNumber(total, language)})`}
            </Button>
          </>
        }
      >
        <SearchFacets />
      </Sheet>
    </>
  );
}

/** Leaves the search for where it started (see `closeSearchTarget`); first in the page's tab order. */
function CloseSearch({ siteId, root }: { siteId: string | null; root: SearchParams['root'] }) {
  const t = useT();
  const { state } = useLocation();
  return (
    <Link className="btn close-search" to={closeSearchTarget(state, siteId, root)}>
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
        <path d="M6 6l12 12M18 6L6 18" />
      </svg>
      {t('closeSearch')}
    </Link>
  );
}

/** `/search`: the search in the URL (see searchUrl.ts); facets are in the left panel, the selected hit in the right. */
export function SearchPage() {
  const t = useT();
  const { language } = useLanguage();
  const { open } = useOpenHit();
  const [url] = useSearchParams();
  const change = useChangeSearch();
  const { state } = useLocation();
  const { params, facets, selectedId, update, rootFailed } = useSearchState();
  const navigate = useNavigate();
  const location = useLocation();
  // On a phone the header's field is in the drawer: the page has its own, and the panels open in sheets.
  const mobile = useIsMobile();
  // The form section is open for a form search (on a phone it would push the hits off screen there); the header's
  // advanced search button and the palette open it too (router state `advanced`, taken once so that a later change of
  // the search does not open it again).
  const [formOpen, setFormOpen] = useState((!mobile && !!params.formId) || !!(state as { advanced?: boolean } | null)?.advanced);
  useEffect(() => {
    if (params.formId && !mobile) setFormOpen(true);
  }, [params.formId]);
  useEffect(() => {
    const { advanced, ...rest } = (state ?? {}) as { advanced?: boolean };
    if (!advanced) return;
    setFormOpen(true);
    navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: Object.keys(rest).length ? rest : null });
  }, [state]);
  const [savedView, setView] = usePersistedState(SEARCH_VIEW_KEY, parseSearchView);
  // The table has no room on a phone: its hits are the list there.
  const view = mobile && savedView === 'table' ? 'list' : savedView;
  const [infoOpen, setInfoOpen] = useState(false);
  useOpenForDraft(mobile, [selectedId], setInfoOpen);
  const close = (
    <>
      <CloseSearch siteId={params.siteId} root={params.root} />
      {mobile && <HeaderSearch siteId={null} chips />}
    </>
  );
  // On a phone a search in the form closes it, and focus goes to the heading above the hits.
  const searchForm = (edit: SearchEdit) => {
    if (!mobile) return update(edit);
    setFormOpen(false);
    update((p) => {
      const next = edit(p);
      focusAfter.current = { url: searchUrl(next).toString(), chip: null };
      return next;
    });
  };
  // Keyed: the same panel in every state of the page, so a new state keeps its focus and the form picked.
  const formPanel = <SearchFormPanel key="form" params={params} update={update} onSearch={searchForm} open={formOpen} onOpenChange={setFormOpen} />;
  // In every state of the page: unsaved properties carried over from the side panel need it (useOpenForDraft).
  const details = mobile && (
    <Sheet side="bottom" isOpen={infoOpen} onClose={() => closeAsking(() => setInfoOpen(false))} title={t('panelDetails')}>
      <SearchDetails />
    </Sheet>
  );
  const results = useSearch(params);
  const typeCounts = useSearchTypeCounts(params);
  const siteTitle = useSiteTitle(params.siteId);
  const category = useCategoryTitle(params.category).path;
  const text = params.text.trim();
  const noSearch = searchQuery(params) === null;
  const formProfile = formOf(params);
  const formSearch = !!formProfile;
  const hasWords = textQuery(params.text) !== null;
  // A removed chip takes focus with it: once the URL shows the new search, focus goes to the chip now
  // in its place, or to the page's heading when none is left (as the PageHeading rule does for a new page).
  const focusAfter = useRef<FocusAfter | null>(null);
  const current = new URLSearchParams(url);
  current.delete('sel');
  const currentUrl = current.toString();
  useEffect(() => {
    const target = focusAfter.current;
    if (!target || target.url !== currentUrl) return;
    focusAfter.current = null;
    const buttons = document.querySelectorAll<HTMLElement>('main .filter-chip-remove');
    const chip = target.chip !== null ? buttons[Math.min(target.chip, buttons.length - 1)] : undefined;
    (chip ?? document.querySelector<HTMLElement>('main h1'))?.focus();
  });
  useDocumentTitle(
    text ? `${t('searchTitle')}: ${text}` : noSearch ? t('searchTitle') : params.category ? `${t('searchCategory')}: ${category}` : t('filteredTitle'),
  );
  useRevealSelected(selectedId, !!results.data?.pages.some((p) => p.items.some((h) => h.id === selectedId)));

  if (!text && noSearch) {
    return (
      <div className="search-page">
        {close}
        {formPanel}
        <StateMessage title={t('searchTitle')} text={t('searchStartText')} />
        {details}
      </div>
    );
  }
  if (results.isError || rootFailed) {
    return (
      <div className="search-page">
        {close}
        {formPanel}
        <StateMessage role="alert" title={t('searchErrorTitle')} text={t('searchErrorText')} />
        {details}
      </div>
    );
  }

  const pages = results.data?.pages ?? [];
  const first = pages[0];
  const hits = pages.flatMap((p) => p.items);
  const fileHits = hits.filter((h) => h.isFile);
  const total = first?.totalItems ?? 0;
  const loading = !noSearch && (results.isPending || results.isPlaceholderData);
  const counts = params.type === 'all' ? first?.typeCounts : typeCounts.data;
  const count = (type: SearchType) =>
    !counts ? null : type === 'all' ? counts.documents + counts.folders : counts[type];
  const previewTotal = counts?.documents ?? (params.type === 'folders' ? 0 : total);
  const more = (
    <ShowMore
      shown={hits.length}
      total={total}
      hasMore={results.hasNextPage}
      loading={results.isFetchingNextPage}
      onMore={() => void results.fetchNextPage()}
      label={t('showingRange', { shown: formatNumber(hits.length, language), total: formatNumber(total, language) })}
    />
  );

  // Replace, not push: arrowing through rows must not fill the history.
  const select = (id: string | null) =>
    change((latest) => {
      if (id) latest.set('sel', id);
      else latest.delete('sel');
      return latest;
    }, { replace: true, state });

  const heading = loading
    ? t('searching')
    : text
      ? t(total === 1 ? 'searchResultsOne' : 'searchResultsMany', { count: formatNumber(total, language), q: text })
      : params.category
        ? t(total === 1 ? 'categoryResultsOne' : 'categoryResultsMany', { count: formatNumber(total, language), category })
        : t(total === 1 ? 'filterResultsOne' : 'filterResultsMany', { count: formatNumber(total, language) });

  return (
    <div className="search-page" aria-busy={loading}>
      {formPanel}
      <div className="search-head">
        {close}
        {/* The count and the scope are announced whenever a search finishes. */}
        <div role="status" className="search-summary">
          <PageHeading>{heading}</PageHeading>{' '}
          <span className="muted">{params.siteId ? t('searchInSite', { site: siteTitle }) : params.root ? t('searchInSite', { site: t(ROOT_LABEL[params.root]) }) : t('searchInAllSites')}</span>
        </div>
        {mobile && <FilterSheet params={params} total={loading ? null : total} update={update} />}
        <ActiveFilters params={params} facets={facets} buckets={first?.facets ?? {}} update={update} focusAfter={focusAfter} />
        <div className="search-bar">
          {/* A form search finds the form's kind of hits only. */}
          {!formSearch && <ToggleButtonGroup
            className="type-tabs"
            aria-label={t('hitType')}
            selectionMode="single"
            disallowEmptySelection
            selectedKeys={[params.type]}
            onSelectionChange={(keys) => {
              const next = [...keys][0] as SearchType | undefined;
              if (next) update((p) => ({ ...p, type: next }));
            }}
          >
            {(['all', 'documents', 'folders'] as const).map((type) => (
              <ToggleButton key={type} id={type}>
                {t(TYPE_LABEL[type])}
                {count(type) !== null && <span className="type-count">{formatNumber(count(type)!, language)}</span>}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>}
          <div className="search-bar-tools">
            <label className="sort-field">
              {t('searchSort')}
              <select value={effectiveSort(params)} onChange={(e) => {
                const sort = e.target.value as SearchSort;
                update((p) => ({ ...p, sort }));
              }}>
                {/* Without words there is no relevance to sort by. */}
                {(Object.keys(SORT_LABEL) as SearchSort[]).filter((s) => hasWords || s !== 'relevance').map((s) => (
                  <option key={s} value={s}>{t(SORT_LABEL[s])}</option>
                ))}
              </select>
            </label>
            <div role="group" aria-label={t('viewMode')} className="view-switch">
              <ToggleButton aria-label={t('viewList')} isSelected={view === 'list'} onChange={() => setView('list')}>
                <ListIcon />
              </ToggleButton>
              {!mobile && (
                <ToggleButton aria-label={t('viewTable')} isSelected={view === 'table'} onChange={() => setView('table')}>
                  <TableIcon />
                </ToggleButton>
              )}
              <ToggleButton aria-label={t('viewGrid')} isSelected={view === 'grid'} onChange={() => setView('grid')}>
                <GridIcon />
              </ToggleButton>
              <ToggleButton aria-label={t('viewPreview')} isSelected={view === 'preview'} onChange={() => setView('preview')}>
                <ExpandIcon />
              </ToggleButton>
            </div>
          </div>
        </div>
      </div>

      {!noSearch && results.isPending ? (
        <p className="loading-indicator">{t('loading')}</p>
      ) : hits.length === 0 ? (
        <p className="muted search-hint">{t('searchNoResultsHint')}</p>
      ) : view === 'preview' ? (
        fileHits.length === 0 ? (
          <>
            <p className="muted search-hint">{t('searchPreviewEmpty')}</p>
            {more}
          </>
        ) : (
          <DocumentPreviewView
            key={searchUrl(params).toString()}
            docs={fileHits}
            currentId={selectedId}
            onCurrent={select}
            checked={NONE}
            onCheck={() => {}}
            onOpen={(id) => open({ id, isFolder: false })}
            onInfo={mobile ? (id) => (select(id), setInfoOpen(true)) : undefined}
            total={previewTotal}
            hasMore={results.hasNextPage}
            loadingMore={results.isFetchingNextPage}
            onMore={() => void results.fetchNextPage()}
          />
        )
      ) : (
        <>
          {view === 'table' ? (
            // The same table as a folder's documents, with where each one is, and the columns of the form searched.
            <DocumentTable
              docs={hits}
              currentId={selectedId}
              onCurrent={select}
              checked={NONE}
              onCheck={() => {}}
              onOpen={(id) => {
                const hit = hits.find((h) => h.id === id);
                if (hit) open(hit);
              }}
              checkable={false}
              location={hitLocation}
              label={t('searchResults')}
              columns={formProfile?.columns}
            />
          ) : view === 'grid' ? (
            <SearchHitGrid
              hits={hits}
              selectedId={selectedId}
              onSelect={select}
              onOpen={open}
              onInfo={mobile ? (id) => (select(id), setInfoOpen(true)) : undefined}
            />
          ) : (
            <GridList
              aria-label={t('searchResults')}
              className="hit-list"
              selectionMode="single"
              selectionBehavior="replace"
              selectedKeys={selectedId ? [selectedId] : []}
              onSelectionChange={(keys) => select(selectedOf(keys))}
              onAction={(key) => {
                const hit = hits.find((h) => h.id === key);
                if (hit) open(hit);
              }}
              items={hits}
              // Rows are cached per item object; the language changes their text, the layout their Details button.
              dependencies={[language, mobile]}
            >
              {(hit) => (
                <GridListItem id={hit.id} textValue={hit.name} className="hit" render={(props) => <div {...props} aria-describedby={hitDescribedBy(hit)} />}>
                  <HitRow hit={hit} />
                  {mobile && <InfoButton node={hit} onInfo={(id) => (select(id), setInfoOpen(true))} />}
                </GridListItem>
              )}
            </GridList>
          )}
          {more}
        </>
      )}
      {details}
    </div>
  );
}
