import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button, Input, Label, TextField, ToggleButton } from 'react-aria-components';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import type { AppNode } from '../api/nodes';
import { DEFAULT_SEARCH, searchQuery, type SearchHit, type SearchParams } from '../api/search';
import { DocumentPreviewView } from '../browse/DocumentPreviewView';
import { DocumentTable } from '../browse/DocumentTable';
import { FileChip, NodeBadges } from '../browse/FileChip';
import { ExpandIcon, FolderIcon, GridIcon, ListIcon } from '../browse/icons';
import { localText } from '../browse/listings';
import { ShowMore } from '../browse/ShowMore';
import { getConfig } from '../config/config';
import { formatDateTime, formatDay, formatNumber, formatSize } from '../format';
import { usePersistedState } from '../hooks/usePersistedState';
import { useSearch } from '../hooks/queries';
import { useIsMobile } from '../hooks/useIsMobile';
import { useLanguage, useT, type Translate } from '../i18n';
import type { Language } from '../i18n/languages';
import { PageHeading, useDocumentTitle } from '../pages/PageHeading';
import { StateMessage } from '../pages/StateMessage';
import { useChangeSearch } from '../routerLocation';
import { SearchHitGrid } from '../search/SearchHitGrid';
import { ROOT_LABEL, SiteTitle, openPath, useOpenHit } from '../search/common';
import { closeSearchTarget, isoDay, parseSearchUrl, searchUrl } from '../search/searchUrl';
import { parseSearchView, SEARCH_VIEW_KEY } from '../search/searchView';
import { readStored, writeStored } from '../storage';
import { compactFormValues, hasFormValues, type SearchFormValue, type SearchFormValues } from './compile';
import { DEFAULT_CONTENT_SEARCH_FORM, type SearchFormField, type SearchFormProfile } from './config';
import { getSearchForm, getSearchForms } from './registry';

const NONE = new Set<string>();

const FORM_OPEN_KEY = 'advancedSearch.formOpen';

function emptyValues(profile: SearchFormProfile): SearchFormValues {
  const values: SearchFormValues = {};
  for (const field of profile.fields) {
    values[field.id] = field.widget === 'dateRange' ? { from: null, to: null } : '';
  }
  return values;
}

function valuesFromParams(profile: SearchFormProfile, params: SearchParams): SearchFormValues {
  const base = emptyValues(profile);
  if (params.formId !== profile.id) return base;
  return { ...base, ...params.form };
}

/** The values another form keeps when the user switches to it: those of the fields both have. */
function carryValues(to: SearchFormProfile, values: SearchFormValues): SearchFormValues {
  const next = emptyValues(to);
  for (const field of to.fields) {
    if (values[field.id] !== undefined) next[field.id] = values[field.id];
  }
  return next;
}

const KIND_LEAD = { documents: 'advancedSearchLead', folders: 'advancedSearchLeadFolders' } as const;

function toSearchParams(profile: SearchFormProfile, values: SearchFormValues): SearchParams | null {
  const form = compactFormValues(values);
  if (!hasFormValues(form)) return null;
  return {
    ...DEFAULT_SEARCH,
    type: profile.kind,
    formId: profile.id,
    form,
  };
}

function readFormOpen(): boolean {
  const raw = readStored(FORM_OPEN_KEY);
  if (raw === '0') return false;
  if (raw === '1') return true;
  return true;
}

function fieldSummary(
  field: SearchFormField,
  value: SearchFormValue | undefined,
  language: Language,
  t: Translate,
): string | null {
  if (value === undefined) return null;
  const label = localText(field.label, language, field.property);
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) return null;
    if (field.widget === 'select') {
      const option = field.options?.find((o) => o.value === text);
      return option ? `${label}: ${localText(option.label, language, option.value)}` : null;
    }
    return `${label}: ${text}`;
  }
  if (!value.from && !value.to) return null;
  const from = value.from && formatDay(value.from, language);
  const to = value.to && formatDay(value.to, language);
  const span = from && to ? t('dateBetween', { from, to }) : from ? t('dateFromOnly', { from }) : t('dateToOnly', { to: to! });
  return `${label}: ${span}`;
}

function formSummary(profile: SearchFormProfile, values: SearchFormValues, language: Language, t: Translate): string {
  const parts = profile.fields
    .map((field) => fieldSummary(field, values[field.id], language, t))
    .filter((p): p is string => !!p);
  return parts.length ? parts.join(' · ') : t('advancedSearchNoCriteria');
}

function Chevron({ points }: { points: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points={points} />
    </svg>
  );
}

function TextFieldRow({
  field,
  value,
  onChange,
}: {
  field: SearchFormField;
  value: string;
  onChange: (v: string) => void;
}) {
  const { language } = useLanguage();
  const label = localText(field.label, language, field.property);
  return (
    <TextField className="field" value={value} onChange={onChange}>
      <Label>{label}</Label>
      <Input />
    </TextField>
  );
}

function SelectRow({
  field,
  value,
  onChange,
}: {
  field: SearchFormField;
  value: string;
  onChange: (v: string) => void;
}) {
  const t = useT();
  const { language } = useLanguage();
  const id = useId();
  const label = localText(field.label, language, field.property);
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t('advancedSearchAny')}</option>
        {field.options?.map((option) => (
          <option key={option.value} value={option.value}>
            {localText(option.label, language, option.value)}
          </option>
        ))}
      </select>
    </div>
  );
}

function DateRangeRow({
  field,
  value,
  onChange,
}: {
  field: SearchFormField;
  value: { from: string | null; to: string | null };
  onChange: (v: { from: string | null; to: string | null }) => void;
}) {
  const t = useT();
  const { language } = useLanguage();
  const fromId = useId();
  const toId = useId();
  const label = localText(field.label, language, field.property);
  return (
    <fieldset className="field-set advanced-search-range">
      <legend>{label}</legend>
      <div className="advanced-search-range-fields">
        <div className="field">
          <label htmlFor={fromId}>{t('advancedSearchFrom')}</label>
          <input
            id={fromId}
            type="date"
            value={value.from ?? ''}
            onChange={(e) => onChange({ ...value, from: isoDay(e.target.value || null) })}
          />
        </div>
        <div className="field">
          <label htmlFor={toId}>{t('advancedSearchTo')}</label>
          <input
            id={toId}
            type="date"
            value={value.to ?? ''}
            onChange={(e) => onChange({ ...value, to: isoDay(e.target.value || null) })}
          />
        </div>
      </div>
    </fieldset>
  );
}

/** Where a hit is: its site or root, then its folders. */
function HitWhere({ hit }: { hit: SearchHit }) {
  const t = useT();
  return (
    <>
      {hit.siteId && <SiteTitle siteId={hit.siteId} />}
      {hit.root && t(ROOT_LABEL[hit.root])}
      {hit.folderPath.length > 0 && <span className="muted"> / {hit.folderPath.join(' / ')}</span>}
    </>
  );
}

const hitLocation = (doc: AppNode) => <HitWhere hit={doc as SearchHit} />;

/** Phone layout: a card per hit, as on the mobile search page. */
function AdvancedHit({ hit }: { hit: SearchHit }) {
  const t = useT();
  const { stateFor } = useOpenHit();
  const { language } = useLanguage();
  return (
    <Link className="hit advanced-search-hit" to={openPath(hit)} state={stateFor(hit.id)}>
      {hit.isFolder ? (
        <span className="hit-folder"><FolderIcon /><span className="visually-hidden">{t('folder')}</span></span>
      ) : (
        <FileChip node={hit} />
      )}
      <div className="hit-body">
        <span className="hit-name-line">
          <span className="hit-name">{hit.name}</span>
          <span className="hit-badges"><NodeBadges node={hit} /></span>
        </span>
        <div className="hit-details">
          {hit.title && <span className="doc-sub">{hit.title}</span>}
          <span className="hit-where"><HitWhere hit={hit} /></span>
          <span className="hit-meta">
            <span>{t('hitModified', { date: formatDateTime(hit.modifiedAt, language), user: hit.modifiedBy })}</span>
            {hit.isFile && <span>{formatSize(hit.sizeInBytes, language)}</span>}
          </span>
        </div>
      </div>
    </Link>
  );
}

/**
 * Core advanced search for the default `content` profile (`cm:content`: name, title,
 * description, file type, created and modified ranges). The form stays on this page with the current
 * criteria so the user can refine; it can collapse to a rail (like the side panels) to free
 * space for results.
 */
export function AdvancedSearchPage() {
  const t = useT();
  const { language } = useLanguage();
  const navigate = useNavigate();
  const { open } = useOpenHit();
  const { state } = useLocation();
  const [url] = useSearchParams();
  const change = useChangeSearch();
  const params = parseSearchUrl(url, getConfig().searchFacets);
  // The form in the URL; without a search there, the one the user picked (documents at first).
  const [pickedId, setPickedId] = useState(params.formId ?? DEFAULT_CONTENT_SEARCH_FORM.id);
  const profile = (params.formId && getSearchForm(params.formId)) || getSearchForm(pickedId) || DEFAULT_CONTENT_SEARCH_FORM;
  const forms = getSearchForms();
  const kindId = useId();
  const active = searchQuery(params) !== null && params.formId === profile.id;
  const selectedId = url.get('sel');
  const [savedView, setView] = usePersistedState(SEARCH_VIEW_KEY, parseSearchView);
  // Folders have nothing to preview: they list, and the saved choice comes back for documents.
  const folders = profile.kind === 'folders';
  const view = folders && savedView === 'preview' ? 'list' : savedView;
  const mobile = useIsMobile();
  const [values, setValues] = useState<SearchFormValues>(() => valuesFromParams(profile, params));
  const [formOpen, setFormOpen] = useState(readFormOpen);
  const title = localText(profile.title, language, t('advancedSearchTitle'));
  useDocumentTitle(title);

  const select = (id: string | null) =>
    change((latest) => {
      if (id) latest.set('sel', id);
      else latest.delete('sel');
      return latest;
    }, { replace: true, state });


  const formKey = searchUrl({ ...DEFAULT_SEARCH, formId: params.formId, form: params.form }).toString();
  // A new search in the URL (Back included) resets the form to it; picking another form does not.
  useEffect(() => {
    if (params.formId) setPickedId(params.formId);
    setValues(valuesFromParams(profile, params));
  }, [formKey]);

  useEffect(() => {
    writeStored(FORM_OPEN_KEY, formOpen ? '1' : '0');
  }, [formOpen]);

  // Hide/show swaps the toggle button; keep focus on it like SidePanel.
  const toggleRef = useRef<HTMLButtonElement>(null);
  const moveFocus = useRef(false);
  useEffect(() => {
    if (moveFocus.current) toggleRef.current?.focus();
    moveFocus.current = false;
  }, [formOpen]);

  const setOpen = (next: boolean) => {
    moveFocus.current = true;
    setFormOpen(next);
  };

  const setField = (id: string, value: SearchFormValues[string]) =>
    setValues((prev) => ({ ...prev, [id]: value }));

  const applyUrl = (next: SearchParams | null) => {
    navigate(
      { pathname: '/search/advanced', search: next ? `?${searchUrl(next)}` : '' },
      { replace: false, state },
    );
  };

  const closeTo = closeSearchTarget(state, params.siteId, params.root);

  // Another kind changes the form at once; shown results follow it, with the values the forms share.
  const switchForm = (id: string) => {
    const next = getSearchForm(id);
    if (!next || next === profile) return;
    const carried = carryValues(next, values);
    setPickedId(next.id);
    // With results shown the URL leads: the form follows the new search (or Back) from there.
    if (active) applyUrl(toSearchParams(next, carried));
    else setValues(carried);
  };

  const clear = () => {
    setValues(emptyValues(profile));
    applyUrl(null);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next = toSearchParams(profile, values);
    if (!next) return;
    applyUrl(next);
  };

  // With the form's buttons, or in the rail when the form is hidden: always one Close search.
  const closeLink = (
    <Link className="btn close-search" to={closeTo}>
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
        <path d="M6 6l12 12M18 6L6 18" />
      </svg>
      {t('closeSearch')}
    </Link>
  );

  const canSubmit = hasFormValues(values);
  const results = useSearch(active ? params : DEFAULT_SEARCH);
  const pages = results.data?.pages ?? [];
  const hits = pages.flatMap((p) => p.items);
  const fileHits = hits.filter((h) => h.isFile);
  const total = pages[0]?.totalItems ?? 0;
  const loading = active && (results.isPending || results.isPlaceholderData);
  const textFields = profile.fields.filter((f) => f.widget === 'text' || f.widget === 'select');
  const rangeFields = profile.fields.filter((f) => f.widget === 'dateRange');
  // With several forms, the collapsed rail also says which one is in use.
  const criteria = formSummary(profile, values, language, t);
  const summary = forms.length > 1 ? `${localText(profile.label, language, profile.id)} · ${criteria}` : criteria;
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


  return (
    <div className="advanced-search-page">
      {formOpen ? (
        <section className="advanced-search-panel" aria-label={title}>
          <div className="advanced-search-panel-header">
            <PageHeading>{title}</PageHeading>
            <Button
              ref={toggleRef}
              className="icon-btn"
              aria-label={t('hidePanel', { name: title })}
              aria-expanded={true}
              aria-controls="advanced-search-form-body"
              onPress={() => setOpen(false)}
            >
              <Chevron points="6 9 12 15 18 9" />
            </Button>
          </div>
          <div id="advanced-search-form-body">
            {/* A list, not tabs: an installation may add many forms. */}
            {forms.length > 1 && (
              <div className="field advanced-search-kind">
                <label htmlFor={kindId}>{t('advancedSearchKind')}</label>
                <select id={kindId} value={profile.id} onChange={(e) => switchForm(e.target.value)}>
                  {forms.map((form) => (
                    <option key={form.id} value={form.id}>{localText(form.label, language, form.id)}</option>
                  ))}
                </select>
              </div>
            )}
            <p className="muted advanced-search-lead">
              {profile.lead ? localText(profile.lead, language, t(KIND_LEAD[profile.kind])) : t(KIND_LEAD[profile.kind])}
            </p>
            <form className="advanced-search-form prop-form" onSubmit={submit}>
              <div className="advanced-search-fields">
                {textFields.map((field) => {
                  const Row = field.widget === 'select' ? SelectRow : TextFieldRow;
                  return (
                    <Row
                      key={field.id}
                      field={field}
                      value={typeof values[field.id] === 'string' ? (values[field.id] as string) : ''}
                      onChange={(v) => setField(field.id, v)}
                    />
                  );
                })}
              </div>
              <div className="advanced-search-ranges">
                {rangeFields.map((field) => (
                  <DateRangeRow
                    key={field.id}
                    field={field}
                    value={(values[field.id] as { from: string | null; to: string | null }) ?? { from: null, to: null }}
                    onChange={(v) => setField(field.id, v)}
                  />
                ))}
              </div>
              <div className="advanced-search-actions">
                <Button type="submit" className="btn btn-primary" isDisabled={!canSubmit}>
                  {t('searchButton')}
                </Button>
                <Button type="button" className="btn" onPress={clear}>
                  {t('advancedSearchClear')}
                </Button>
                <Link className="btn" to="/search">{t('advancedSearchBack')}</Link>
                {closeLink}
              </div>
            </form>
          </div>
        </section>
      ) : (
        <div className="advanced-search-rail" aria-label={title}>
          <Button
            ref={toggleRef}
            className="icon-btn"
            aria-label={t('showPanel', { name: title })}
            aria-expanded={false}
            onPress={() => setOpen(true)}
          >
            <Chevron points="6 15 12 9 18 15" />
          </Button>
          <div className="advanced-search-rail-body">
            <span className="advanced-search-rail-title">{title}</span>
            <span className="advanced-search-rail-summary muted">{summary}</span>
          </div>
          <Link className="btn" to="/search">{t('advancedSearchBack')}</Link>
          {closeLink}
        </div>
      )}

      {active && (
        <section className="advanced-search-results" aria-busy={loading}>
          <div className="advanced-search-results-bar">
            <div role="status" className="search-summary">
              <h2 className="advanced-search-results-title">
                {loading
                  ? t('searching')
                  : t(total === 1 ? 'filterResultsOne' : 'filterResultsMany', { count: formatNumber(total, language) })}
              </h2>
              <span className="muted">{t('searchInAllSites')}</span>
            </div>
            <div role="group" aria-label={t('viewMode')} className="view-switch">
              <ToggleButton aria-label={t('viewList')} isSelected={view === 'list'} onChange={() => setView('list')}>
                <ListIcon />
              </ToggleButton>
              <ToggleButton aria-label={t('viewGrid')} isSelected={view === 'grid'} onChange={() => setView('grid')}>
                <GridIcon />
              </ToggleButton>
              {!folders && (
                <ToggleButton aria-label={t('viewPreview')} isSelected={view === 'preview'} onChange={() => setView('preview')}>
                  <ExpandIcon />
                </ToggleButton>
              )}
            </div>
          </div>
          {results.isError ? (
            <StateMessage role="alert" title={t('searchErrorTitle')} text={t('searchErrorText')} />
          ) : results.isPending ? (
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
                total={total}
                hasMore={results.hasNextPage}
                loadingMore={results.isFetchingNextPage}
                onMore={() => void results.fetchNextPage()}
              />
            )
          ) : (
            <>
              {view === 'grid' ? (
                <SearchHitGrid
                  hits={hits}
                  selectedId={selectedId}
                  onSelect={select}
                  onOpen={open}
                />
              ) : mobile ? (
                <ul className="hit-list advanced-search-hit-list" aria-label={t('searchResults')}>
                  {hits.map((hit) => (
                    <li key={hit.id}><AdvancedHit hit={hit} /></li>
                  ))}
                </ul>
              ) : (
                // The same table as a folder's documents, with where each one is.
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
                  folders={folders}
                  columns={profile.columns}
                />
              )}
              {more}
            </>
          )}
        </section>
      )}
    </div>
  );
}
