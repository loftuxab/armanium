import { loadFormsConfig, type LocalText } from '../forms/formsConfig';
import { draftText } from './draft';
import { SUPPORTED_LANGUAGES, type Language } from '../i18n/languages';
import type { SearchFormProfile } from '../searchForms/config';
import { parseSearchForms } from '../searchForms/parse';

export interface AppConfig {
  appName: string;
  logoText: string;
  logoUrl: string | null;
  languages: Language[];
  defaultLanguage: Language;
  /** CSS custom property name (starts with "--") -> value. */
  theme: Record<string, string>;
  /** Facets in the Refine panel of the search page, in this order. */
  searchFacets: SearchFacetConfig[];
  /** The forms config file (property groups of the Properties tab), relative to the app base. */
  formsConfig: string;
  /** Edit documents in the browser with the OnlyOffice plugin of the repository (off: the plugin is never called). */
  onlineEdit: { enabled: boolean };
  /** Site administration; `createGroup` is who gets "Create site" (a group id with `GROUP_`), null: nobody. */
  sites: { createGroup: string | null };
  /** The Shared Files and My Files folders in the left panel (the repository's Shared folder and the user's home folder). */
  roots: { sharedFiles: boolean; myFiles: boolean };
  /** How users sign in: the password form (`basic`) or an OpenID Connect provider (`oidc`). */
  auth: { type: 'basic' } | { type: 'oidc'; oidc: OidcConfig };
  /** Extra property columns and status indicators in the browse listings; nodes of the `exclude` types (exact) or with its aspects are not listed. */
  listings: { columns: ListingColumn[]; indicators: ListingIndicator[]; exclude: ListingExclude };
  /** Files refused before upload: by name (`exclude`, see `uploadRefusal`) and by size (`maxSizeMb`, null: no limit). */
  upload: { exclude: string[]; maxSizeMb: number | null };
  /** Advanced search forms for the repository's own types, offered after the built-in Documents and Folders forms. */
  searchForms: SearchFormProfile[];
  /** Tags and categories in the Properties tab (off: that part is hidden and never requested). */
  classification: { tags: boolean; categories: boolean };
  /** Folder rules: the Rules tab and the listing indicator (off: neither, and no rule requests). */
  rules: { enabled: boolean };
}

/** The document views of the browse page: list, grid (thumbnails) and the large preview. */
export const LISTING_VIEWS = ['list', 'grid', 'preview'] as const;
export type ListingView = (typeof LISTING_VIEWS)[number];
/** Indicators also show in the details panel, near the node's name. */
export const INDICATOR_VIEWS = [...LISTING_VIEWS, 'details'] as const;
export type IndicatorView = (typeof INDICATOR_VIEWS)[number];
export const INDICATOR_ICONS = ['check', 'cross', 'clock', 'warning', 'info', 'star', 'flag', 'lock', 'dot'] as const;
export type IndicatorIcon = (typeof INDICATOR_ICONS)[number];
export const INDICATOR_TONES = ['neutral', 'info', 'success', 'warning', 'danger'] as const;
export type IndicatorTone = (typeof INDICATOR_TONES)[number];

interface ListingScope<V extends string = ListingView> {
  /** Types and aspects by exact name (no subtypes); absent: every node. */
  appliesTo?: string[];
  views: V[];
}

interface ListingEntry<V extends string = ListingView> extends ListingScope<V> {
  /** Prefixed property name, e.g. `cm:author`. */
  property: string;
}

export interface ListingColumn extends ListingEntry {
  /** The heading; absent: the property name. */
  label?: LocalText;
  /** `date`: a date-time value as the day only. */
  format?: 'date';
}

export interface IndicatorValue {
  /** The visible text, or the icon's text alternative. */
  label: LocalText;
  icon?: IndicatorIcon;
  tone: IndicatorTone;
}

export interface PropertyIndicator extends ListingEntry<IndicatorView> {
  /** By the property value as a string (`String(value)`); own keys only. */
  values: Record<string, IndicatorValue>;
  aspect?: undefined;
}

/** Shown for a node that has the aspect (exact name, as in its `aspectNames`). */
export interface AspectIndicator extends ListingScope<IndicatorView>, IndicatorValue {
  /** Prefixed aspect name, e.g. `cm:versionable`. */
  aspect: string;
  property?: undefined;
}

export type ListingIndicator = PropertyIndicator | AspectIndicator;

/** Prefixed type and aspect names. */
export interface ListingExclude {
  types: string[];
  aspects: string[];
}

export interface OidcConfig {
  /** The provider's issuer; its discovery document is read from `<issuer>/.well-known/openid-configuration`. */
  issuer: string;
  clientId: string;
  scope: string;
  /** `local`: logout ends the Alfresco session only; `idp`: also the provider's session. */
  logout: 'local' | 'idp';
}

/** The repository's administrators: the user's `isAdmin` capability stands for membership, so no request is made. */
export const DEFAULT_CREATE_GROUP = 'GROUP_ALFRESCO_ADMINISTRATORS';

/** `site`, `fileType`, `creator`, `tags` and `modified` are built in; `field` facets on any indexed property. */
export type FacetKind = 'site' | 'fileType' | 'creator' | 'tags' | 'modified' | 'field';

export interface SearchFacetConfig {
  /** Unique; the URL key of the facet's selections (`f.<id>`). Built-in facets use their kind. */
  id: string;
  kind: FacetKind;
  /** Search field the facet counts and filters on. */
  field: string;
  /** Values shown before "Show more" (1–25). */
  size: number;
  /** `field` facets only: the heading per language. */
  label?: Partial<Record<Language, string>>;
}

export const BUILT_IN_FIELDS: Record<Exclude<FacetKind, 'field'>, string> = {
  site: 'SITE',
  fileType: 'content.mimetype',
  creator: 'creator',
  tags: 'TAG',
  modified: 'cm:modified',
};
export const DEFAULT_FACET_SIZE = 5;
/** The most values the search asks for per facet (see FACET_LIMIT in api/search.ts). */
export const MAX_FACET_SIZE = 25;
// A prefixed name as the content model writes it (cm:author, my:status).
const PREFIXED = /^[A-Za-z][\w-]*:[A-Za-z_][\w.-]*$/;
// A property name as AFTS writes it (cm:author, content.mimetype); nothing that could extend a query.
const FIELD_NAME = /^[A-Za-z][\w.-]*(:[A-Za-z][\w.-]*)?$/;

const builtInFacet = (kind: Exclude<FacetKind, 'field'>): SearchFacetConfig => ({
  id: kind, kind, field: BUILT_IN_FIELDS[kind], size: DEFAULT_FACET_SIZE,
});

export const DEFAULT_CONFIG: AppConfig = {
  appName: 'Armanium',
  logoText: 'A',
  logoUrl: null,
  languages: [...SUPPORTED_LANGUAGES],
  defaultLanguage: 'en',
  theme: {},
  searchFacets: (['site', 'fileType', 'modified', 'creator', 'tags'] as const).map(builtInFacet),
  formsConfig: 'forms.config.json',
  onlineEdit: { enabled: false },
  sites: { createGroup: DEFAULT_CREATE_GROUP },
  roots: { sharedFiles: true, myFiles: true },
  auth: { type: 'basic' },
  listings: { columns: [], indicators: [], exclude: { types: [], aspects: [] } },
  upload: { exclude: [], maxSizeMb: null },
  searchForms: [],
  classification: { tags: true, categories: true },
  rules: { enabled: true },
};

const isLanguage = (v: unknown): v is Language =>
  (SUPPORTED_LANGUAGES as readonly unknown[]).includes(v);

const isNonEmptyString = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/** An https URL, or http on the local machine (a provider in development); tokens never travel over anything else. */
export function isSecureUrl(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  try {
    const url = new URL(v);
    return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname));
  } catch {
    return false;
  }
}

/**
 * Validates untrusted JSON field by field. Every missing or invalid field falls
 * back to its default; invalid (present but unusable) values are reported with console.warn,
 * or to `collect` when given (the configurator lists them).
 */
export function parseConfig(json: unknown, collect?: Warn): AppConfig {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    if (collect) collect('(file)', 'expected an object, using defaults');
    else console.warn('app.config.json: expected an object, using defaults');
    return { ...DEFAULT_CONFIG, languages: [...DEFAULT_CONFIG.languages], theme: {} };
  }
  const raw = json as Record<string, unknown>;
  const warn: Warn = collect ?? ((field, why) =>
    console.warn(`app.config.json: ignoring "${field}" (${why})`));

  const str = (field: 'appName' | 'logoText'): string => {
    if (raw[field] === undefined) return DEFAULT_CONFIG[field];
    if (isNonEmptyString(raw[field])) return raw[field].trim();
    warn(field, 'expected a non-empty string');
    return DEFAULT_CONFIG[field];
  };

  let logoUrl = DEFAULT_CONFIG.logoUrl;
  if (raw.logoUrl !== undefined && raw.logoUrl !== null) {
    if (isNonEmptyString(raw.logoUrl)) logoUrl = raw.logoUrl.trim();
    else warn('logoUrl', 'expected a non-empty string or null');
  }

  let languages = [...DEFAULT_CONFIG.languages];
  if (raw.languages !== undefined) {
    const valid = Array.isArray(raw.languages)
      ? [...new Set(raw.languages.filter(isLanguage))]
      : [];
    if (!Array.isArray(raw.languages) || valid.length !== raw.languages.length) {
      warn('languages', `unsupported entries dropped, supported: ${SUPPORTED_LANGUAGES.join(', ')}`);
    }
    if (valid.length > 0) languages = valid;
  }

  let defaultLanguage: Language = languages.includes(DEFAULT_CONFIG.defaultLanguage)
    ? DEFAULT_CONFIG.defaultLanguage
    : languages[0];
  if (raw.defaultLanguage !== undefined) {
    if (isLanguage(raw.defaultLanguage) && languages.includes(raw.defaultLanguage)) {
      defaultLanguage = raw.defaultLanguage;
    } else {
      warn('defaultLanguage', 'must be one of the configured languages');
    }
  }

  const theme: Record<string, string> = {};
  if (raw.theme !== undefined) {
    if (typeof raw.theme === 'object' && raw.theme !== null && !Array.isArray(raw.theme)) {
      for (const [key, value] of Object.entries(raw.theme)) {
        if (key.startsWith('--') && typeof value === 'string') theme[key] = value;
        else warn(`theme.${key}`, 'only CSS custom properties (--name) with string values are accepted');
      }
    } else {
      warn('theme', 'expected an object');
    }
  }

  let formsConfig = DEFAULT_CONFIG.formsConfig;
  if (raw.formsConfig !== undefined) {
    // A file next to the app: no other origin, no absolute or parent path.
    if (typeof raw.formsConfig === 'string' && /^[\w-]+(?:[./][\w-]+)*\.json$/.test(raw.formsConfig)) formsConfig = raw.formsConfig;
    else warn('formsConfig', 'expected a .json file path relative to the app base, like "forms.config.json"');
  }

  let onlineEdit = { ...DEFAULT_CONFIG.onlineEdit };
  if (raw.onlineEdit !== undefined) {
    const o = raw.onlineEdit as { enabled?: unknown } | null;
    if (typeof o === 'object' && o !== null && !Array.isArray(o) && typeof o.enabled === 'boolean') onlineEdit = { enabled: o.enabled };
    else warn('onlineEdit', 'expected { "enabled": true or false }');
  }

  let sites = { ...DEFAULT_CONFIG.sites };
  if (raw.sites !== undefined) {
    const o = raw.sites as { createGroup?: unknown } | null;
    const g = typeof o === 'object' && o !== null && !Array.isArray(o) ? o.createGroup : 0;
    // An empty string or null: nobody gets the button. The prefix may be left out, as in the repository's own documentation.
    if (g === null || (typeof g === 'string' && !g.trim())) sites = { createGroup: null };
    else if (typeof g === 'string') sites = { createGroup: g.trim().startsWith('GROUP_') ? g.trim() : `GROUP_${g.trim()}` };
    else if (g !== undefined) warn('sites', 'expected { "createGroup": a group id, "" or null }');
  }

  const roots = { ...DEFAULT_CONFIG.roots };
  if (raw.roots !== undefined) {
    const o = raw.roots as Record<string, unknown> | null;
    if (typeof o === 'object' && o !== null && !Array.isArray(o)) {
      for (const key of ['sharedFiles', 'myFiles'] as const) {
        if (typeof o[key] === 'boolean') roots[key] = o[key];
        else if (o[key] !== undefined) warn(`roots.${key}`, 'expected true or false');
      }
    } else {
      warn('roots', 'expected { "sharedFiles": true or false, "myFiles": true or false }');
    }
  }

  const classification = { ...DEFAULT_CONFIG.classification };
  if (raw.classification !== undefined) {
    const o = raw.classification as Record<string, unknown> | null;
    if (typeof o === 'object' && o !== null && !Array.isArray(o)) {
      for (const key of ['tags', 'categories'] as const) {
        if (typeof o[key] === 'boolean') classification[key] = o[key];
        else if (o[key] !== undefined) warn(`classification.${key}`, 'expected true or false');
      }
    } else {
      warn('classification', 'expected { "tags": true or false, "categories": true or false }');
    }
  }

  let rules = { ...DEFAULT_CONFIG.rules };
  if (raw.rules !== undefined) {
    const o = raw.rules as { enabled?: unknown } | null;
    if (isObject(o) && typeof o.enabled === 'boolean') rules = { enabled: o.enabled };
    else warn('rules', 'expected { "enabled": true or false }');
  }

  return {
    appName: str('appName'), logoText: str('logoText'), logoUrl, languages, defaultLanguage, theme,
    searchFacets: parseSearchFacets(raw.searchFacets, warn), formsConfig, onlineEdit, sites, roots,
    auth: parseAuth(raw.auth, warn), listings: parseListings(raw.listings, warn), upload: parseUpload(raw.upload, warn),
    searchForms: parseSearchForms(raw.searchForms, warn), classification, rules,
  };
}

function parseUpload(raw: unknown, warn: Warn): AppConfig['upload'] {
  const upload: AppConfig['upload'] = { exclude: [], maxSizeMb: null };
  if (raw === undefined) return upload;
  if (!isObject(raw)) return warn('upload', 'expected { "exclude": [...], "maxSizeMb": a number or null }'), upload;
  if (raw.exclude !== undefined) {
    const names = Array.isArray(raw.exclude) ? raw.exclude.filter(isNonEmptyString).map((n) => n.trim()) : [];
    if (!Array.isArray(raw.exclude) || names.length !== raw.exclude.length) warn('upload.exclude', 'expected an array of file names or extensions (".exe")');
    upload.exclude = [...new Set(names)];
  }
  if (typeof raw.maxSizeMb === 'number' && Number.isFinite(raw.maxSizeMb) && raw.maxSizeMb > 0) upload.maxSizeMb = raw.maxSizeMb;
  else if (raw.maxSizeMb !== undefined && raw.maxSizeMb !== null) warn('upload.maxSizeMb', 'expected a positive number of megabytes or null');
  return upload;
}

/** Prefixed names only: they go into search queries. */
function prefixedNames(raw: unknown, at: string, warn: Warn): string[] {
  if (raw === undefined) return [];
  const names = Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string' && PREFIXED.test(v)) : [];
  if (!Array.isArray(raw) || names.length !== raw.length) warn(at, 'expected an array of prefixed names (prefix:name)');
  return [...new Set(names)];
}

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** An unusable `oidc` block is a config error like any other: the default (password login) is used. */
function parseAuth(raw: unknown, warn: (field: string, why: string) => void): AppConfig['auth'] {
  if (raw === undefined || (isObject(raw) && raw.type === 'basic')) return DEFAULT_CONFIG.auth;
  if (!isObject(raw) || raw.type !== 'oidc') {
    warn('auth', 'expected { "type": "basic" } or { "type": "oidc", "oidc": { ... } }');
    return DEFAULT_CONFIG.auth;
  }
  const o = isObject(raw.oidc) ? raw.oidc : {};
  if (!isSecureUrl(o.issuer)) {
    warn('auth', '"oidc.issuer" must be an https URL (http only for localhost)');
    return DEFAULT_CONFIG.auth;
  }
  if (!isNonEmptyString(o.clientId)) {
    warn('auth', '"oidc.clientId" must be a non-empty string');
    return DEFAULT_CONFIG.auth;
  }
  let scope = 'openid profile email';
  if (isNonEmptyString(o.scope)) scope = o.scope.trim();
  else if (o.scope !== undefined) warn('auth.oidc.scope', 'expected a non-empty string');
  let logout: OidcConfig['logout'] = 'local';
  if (o.logout === 'local' || o.logout === 'idp') logout = o.logout;
  else if (o.logout !== undefined) warn('auth.oidc.logout', 'expected "local" or "idp"');
  return { type: 'oidc', oidc: { issuer: o.issuer, clientId: o.clientId.trim(), scope, logout } };
}

function parseSearchFacets(raw: unknown, warn: (field: string, why: string) => void): SearchFacetConfig[] {
  if (raw === undefined) return DEFAULT_CONFIG.searchFacets;
  if (!Array.isArray(raw)) {
    warn('searchFacets', 'expected an array');
    return DEFAULT_CONFIG.searchFacets;
  }
  const facets: SearchFacetConfig[] = [];
  raw.forEach((entry: unknown, i) => {
    const at = `searchFacets[${i}]`;
    const e = (typeof entry === 'object' && entry !== null && !Array.isArray(entry) ? entry : {}) as Record<string, unknown>;
    let facet: SearchFacetConfig;
    if (e.type === 'field') {
      const label = typeof e.label === 'object' && e.label !== null && !Array.isArray(e.label)
        ? Object.fromEntries(Object.entries(e.label).filter(([k, v]) => isLanguage(k) && isNonEmptyString(v)))
        : {};
      if (typeof e.field !== 'string' || !FIELD_NAME.test(e.field)) return warn(at, 'a field facet needs a property name in "field"');
      if (Object.keys(label).length === 0) return warn(at, 'a field facet needs "label" with a text per language');
      facet = { id: e.field, kind: 'field', field: e.field, size: DEFAULT_FACET_SIZE, label };
    } else if (typeof e.type === 'string' && Object.hasOwn(BUILT_IN_FIELDS, e.type)) {
      facet = builtInFacet(e.type as Exclude<FacetKind, 'field'>);
    } else {
      return warn(at, `"type" must be one of ${[...Object.keys(BUILT_IN_FIELDS), 'field'].join(', ')}`);
    }
    if (e.size !== undefined) {
      if (Number.isInteger(e.size) && (e.size as number) >= 1 && (e.size as number) <= MAX_FACET_SIZE) facet.size = e.size as number;
      else warn(`${at}.size`, `expected a whole number from 1 to ${MAX_FACET_SIZE}`);
    }
    if (facets.some((f) => f.id === facet.id)) return warn(at, `duplicate facet "${facet.id}"`);
    facets.push(facet);
  });
  return facets;
}

export type Warn = (field: string, why: string) => void;
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => (list as readonly unknown[]).includes(v);

export function localText(raw: unknown, at: string, warn: Warn): LocalText | undefined {
  if (!isObject(raw)) {
    if (raw !== undefined) warn(at, 'expected an object with a text per language');
    return undefined;
  }
  const text: LocalText = {};
  for (const [k, v] of Object.entries(raw)) {
    if (isLanguage(k) && isNonEmptyString(v)) text[k] = v.trim();
    else warn(`${at}.${k}`, `expected a non-empty text for one of ${SUPPORTED_LANGUAGES.join(', ')}`);
  }
  return Object.keys(text).length ? text : undefined;
}

/** `property`, `appliesTo` and `views` of a column or indicator; null when the entry is unusable. */
function listingEntry<V extends string>(e: Record<string, unknown>, at: string, warn: Warn, known: readonly V[]): ListingEntry<V> | null {
  if (typeof e.property !== 'string' || !PREFIXED.test(e.property)) return warn(at, 'needs "property" as a prefixed name (prefix:name)'), null;
  const scope = listingScope(e, at, warn, known);
  return scope && { property: e.property, ...scope };
}

/** `appliesTo` and `views` (one or more of `known`) of a column or indicator; null when the entry is unusable. */
function listingScope<V extends string>(e: Record<string, unknown>, at: string, warn: Warn, known: readonly V[]): ListingScope<V> | null {
  const entry: ListingScope<V> = { views: ['list' as V] };
  if (e.appliesTo !== undefined) {
    const names = Array.isArray(e.appliesTo) ? e.appliesTo.filter((v): v is string => typeof v === 'string' && PREFIXED.test(v)) : [];
    // Dropping a bad name must never widen the entry to every node.
    if (names.length === 0) return warn(`${at}.appliesTo`, 'expected an array of prefixed type or aspect names'), null;
    if (!Array.isArray(e.appliesTo) || names.length !== e.appliesTo.length) warn(`${at}.appliesTo`, 'entries that are not prefixed names dropped');
    entry.appliesTo = [...new Set(names)];
  }
  if (e.views !== undefined) {
    const views = Array.isArray(e.views) ? [...new Set(e.views.filter((v) => oneOf(known, v)))] : [];
    if (!Array.isArray(e.views) || e.views.some((v) => !oneOf(known, v))) warn(`${at}.views`, `unknown views dropped, known: ${known.join(', ')}`);
    if (views.length > 0) entry.views = views;
  }
  return entry;
}

export function parseColumn(e: Record<string, unknown>, at: string, warn: Warn): ListingColumn | null {
  const entry = listingEntry(e, at, warn, LISTING_VIEWS);
  if (!entry) return null;
  const column: ListingColumn = entry;
  const label = localText(e.label, `${at}.label`, warn);
  if (label) column.label = label;
  if (e.format === 'date') column.format = 'date';
  else if (e.format !== undefined) warn(`${at}.format`, 'expected "date"');
  return column;
}

/** `label`, `icon` and `tone` of an indicator value, or of an aspect indicator; null without a label. */
function indicatorValue(raw: unknown, where: string, warn: Warn): IndicatorValue | null {
  const label = isObject(raw) ? localText(raw.label, `${where}.label`, warn) : undefined;
  if (!isObject(raw) || !label) return warn(where, 'needs "label" with a text per language'), null;
  const value: IndicatorValue = { label, tone: 'neutral' };
  if (oneOf(INDICATOR_ICONS, raw.icon)) value.icon = raw.icon;
  else if (raw.icon !== undefined) warn(`${where}.icon`, `expected one of ${INDICATOR_ICONS.join(', ')}`);
  if (oneOf(INDICATOR_TONES, raw.tone)) value.tone = raw.tone;
  else if (raw.tone !== undefined) warn(`${where}.tone`, `expected one of ${INDICATOR_TONES.join(', ')}`);
  return value;
}

function parseIndicator(e: Record<string, unknown>, at: string, warn: Warn): ListingIndicator | null {
  if ((e.property === undefined) === (e.aspect === undefined)) return warn(at, 'needs either "property" with "values", or "aspect" with "label"'), null;
  if (e.aspect !== undefined) {
    if (typeof e.aspect !== 'string' || !PREFIXED.test(e.aspect)) return warn(at, 'needs "aspect" as a prefixed name (prefix:name)'), null;
    const scope = listingScope(e, at, warn, INDICATOR_VIEWS);
    const value = scope && indicatorValue(e, at, warn);
    return value && { aspect: e.aspect, ...scope!, ...value };
  }
  const entry = listingEntry(e, at, warn, INDICATOR_VIEWS);
  if (!entry) return null;
  if (!isObject(e.values)) return warn(at, 'needs "values": an object of property values'), null;
  const values: [string, IndicatorValue][] = [];
  for (const [key, raw] of Object.entries(e.values)) {
    const value = indicatorValue(raw, `${at}.values.${key}`, warn);
    if (value) values.push([key, value]);
  }
  if (values.length === 0) return warn(at, 'no usable entry in "values"'), null;
  // fromEntries defines own properties: a key such as "__proto__" stays data.
  return { ...entry, values: Object.fromEntries(values) };
}

function parseListings(raw: unknown, warn: Warn): AppConfig['listings'] {
  const listings: AppConfig['listings'] = { columns: [], indicators: [], exclude: { types: [], aspects: [] } };
  if (raw === undefined) return listings;
  if (!isObject(raw)) return warn('listings', 'expected { "columns": [...], "indicators": [...], "exclude": {...} }'), listings;
  const parse = <T extends ListingScope<string> & { property?: string; aspect?: string }>(key: 'columns' | 'indicators', one: (e: Record<string, unknown>, at: string, warn: Warn) => T | null): T[] => {
    const list = raw[key];
    const out: T[] = [];
    if (list === undefined) return out;
    if (!Array.isArray(list)) return warn(`listings.${key}`, 'expected an array'), out;
    list.forEach((e: unknown, i) => {
      const at = `listings.${key}[${i}]`;
      const parsed = one(isObject(e) ? e : {}, at, warn);
      if (!parsed) return;
      // An aspect indicator and a property one are never the same: one of the two names is undefined.
      if (out.some((p) => p.property === parsed.property && p.aspect === parsed.aspect)) {
        return warn(at, parsed.aspect === undefined ? `duplicate property "${parsed.property}"` : `duplicate aspect "${parsed.aspect}"`);
      }
      out.push(parsed);
    });
    return out;
  };
  const exclude = { types: [] as string[], aspects: [] as string[] };
  if (isObject(raw.exclude)) {
    exclude.types = prefixedNames(raw.exclude.types, 'listings.exclude.types', warn);
    exclude.aspects = prefixedNames(raw.exclude.aspects, 'listings.exclude.aspects', warn);
  } else if (raw.exclude !== undefined) {
    warn('listings.exclude', 'expected { "types": [...], "aspects": [...] }');
  }
  return { columns: parse('columns', parseColumn), indicators: parse('indicators', parseIndicator), exclude };
}

let loaded: AppConfig = DEFAULT_CONFIG;

/** Loaded before the first render from app.config.json under the app base path, then the forms config it names. */
export async function loadConfig(): Promise<AppConfig> {
  try {
    // The DEV constant here too: the production build then has no draft branch at all.
    const draft = import.meta.env.DEV ? draftText('app.config.json') : null;
    if (draft !== null) loaded = parseConfig(JSON.parse(draft));
    else {
      const res = await fetch('app.config.json', { cache: 'no-cache' });
      if (res.ok) loaded = parseConfig(await res.json());
      else console.warn(`app.config.json: HTTP ${res.status}, using defaults`);
    }
  } catch (err) {
    console.warn('app.config.json: could not be loaded, using defaults', err);
  }
  await loadFormsConfig(loaded.formsConfig);
  return loaded;
}

export function getConfig(): AppConfig {
  return loaded;
}
