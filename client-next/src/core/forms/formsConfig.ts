import { draftText } from '../config/draft';
import { SUPPORTED_LANGUAGES, type Language } from '../i18n/languages';

/** The flags of a config `pattern`, when parsed and when checked (resolve.ts). */
export const PATTERN_FLAGS = 'u';

/** A text per UI language; a missing language falls back to the repository's text. */
export type LocalText = Partial<Record<Language, string>>;

/** Built-in validators a property entry may name in `validator`. */
export const VALIDATORS = ['email', 'digits'] as const;
export type ValidatorName = (typeof VALIDATORS)[number];

export const WIDGETS = ['textarea'] as const;
export type WidgetName = (typeof WIDGETS)[number];

export interface PropertyConfig {
  /** Prefixed property name, e.g. `cm:title`. */
  name: string;
  label?: LocalText;
  /** Never editable in this client (e.g. written by code or workflows). */
  readOnly?: boolean;
  widget?: WidgetName;
  /** Labels of LIST constraint values (the API has none), per value and language. */
  options?: Record<string, LocalText>;
  /** A regular expression the whole value must match. */
  pattern?: string;
  patternMessage?: LocalText;
  min?: number;
  max?: number;
  minLength?: number;
  maxLength?: number;
  validator?: ValidatorName;
}

export interface GroupConfig {
  id: string;
  label?: LocalText;
  /** Types (subtypes included) and aspects; the group shows for a node that has any of them. */
  appliesTo: string[];
  properties: PropertyConfig[];
}

export interface FormsConfig {
  groups: GroupConfig[];
  /** Properties never shown. */
  hidden: string[];
  /** Peer associations shown without Add and Remove (e.g. written by code). */
  readOnlyAssociations: string[];
  autoGroups: { excludePrefixes: string[] };
  /** Aspects users may add and remove (Manage aspects). */
  aspects: { addable: string[] };
}

/**
 * Namespaces of the repository's own aspects and types, seen on stock nodes of ACS 26.1 (documents,
 * folders, sites, data lists, discussions, links, workflow packages): no automatic group for them.
 */
export const DEFAULT_EXCLUDE_PREFIXES = [
  'sys', 'cm', 'app', 'rn', 'exif', 'audio', 'webdav', 'usr', 'st', 'smf', 'fm', 'imap', 'ver2',
  'bpm', 'rule', 'dl', 'lnk', 'ia', 'blg', 'trx', 'srft', 'qshare', 'emailserver', 'act', 'cmis', 'cmisext',
];

export const DEFAULT_FORMS_CONFIG: FormsConfig = {
  groups: [{
    id: 'general',
    label: { en: 'General', sv: 'Allmänt', 'pt-BR': 'Geral' },
    appliesTo: ['cm:content', 'cm:folder'],
    properties: [{ name: 'cm:name' }, { name: 'cm:title' }, { name: 'cm:description', widget: 'textarea' }],
  }],
  hidden: [],
  readOnlyAssociations: [],
  autoGroups: { excludePrefixes: DEFAULT_EXCLUDE_PREFIXES },
  aspects: { addable: [] },
};

// A prefixed name as the content model writes it (cm:title, loftux:refNumber).
const QNAME = /^[A-Za-z][\w-]*:[A-Za-z_][\w.-]*$/;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isLanguage = (v: string): v is Language => (SUPPORTED_LANGUAGES as readonly string[]).includes(v);

type Warn = (field: string, why: string) => void;

function localText(raw: unknown, at: string, warn: Warn): LocalText | undefined {
  if (raw === undefined) return undefined;
  if (!isObject(raw)) return warn(at, 'expected an object with a text per language'), undefined;
  const text: LocalText = {};
  for (const [k, v] of Object.entries(raw)) {
    if (isLanguage(k) && typeof v === 'string' && v.trim() !== '') text[k] = v;
    else warn(`${at}.${k}`, `expected a non-empty text for one of ${SUPPORTED_LANGUAGES.join(', ')}`);
  }
  return Object.keys(text).length ? text : undefined;
}

function qnames(raw: unknown, at: string, warn: Warn): string[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) return warn(at, 'expected an array of prefixed names'), undefined;
  const ok = raw.filter((v): v is string => typeof v === 'string' && QNAME.test(v));
  if (ok.length !== raw.length) warn(at, 'entries that are not prefixed names (prefix:name) dropped');
  return [...new Set(ok)];
}

function parseProperty(raw: unknown, at: string, warn: Warn): PropertyConfig | null {
  if (!isObject(raw) || typeof raw.name !== 'string' || !QNAME.test(raw.name)) {
    warn(at, 'a property needs "name" as a prefixed name (prefix:name)');
    return null;
  }
  const p: PropertyConfig = { name: raw.name };
  const label = localText(raw.label, `${at}.label`, warn);
  if (label) p.label = label;
  if (raw.readOnly !== undefined) {
    if (typeof raw.readOnly === 'boolean') p.readOnly = raw.readOnly;
    else warn(`${at}.readOnly`, 'expected true or false');
  }
  if (raw.widget !== undefined) {
    if ((WIDGETS as readonly unknown[]).includes(raw.widget)) p.widget = raw.widget as WidgetName;
    else warn(`${at}.widget`, `expected one of ${WIDGETS.join(', ')}`);
  }
  if (raw.options !== undefined) {
    if (isObject(raw.options)) {
      const options: Record<string, LocalText> = {};
      for (const [value, text] of Object.entries(raw.options)) {
        const parsed = localText(text, `${at}.options.${value}`, warn);
        if (parsed) options[value] = parsed;
      }
      p.options = options;
    } else warn(`${at}.options`, 'expected an object of value labels');
  }
  if (raw.pattern !== undefined) {
    try {
      if (typeof raw.pattern !== 'string') throw new Error();
      new RegExp(raw.pattern, PATTERN_FLAGS);
      p.pattern = raw.pattern;
    } catch {
      warn(`${at}.pattern`, 'expected a valid regular expression');
    }
  }
  const message = localText(raw.patternMessage, `${at}.patternMessage`, warn);
  if (message) p.patternMessage = message;
  for (const key of ['min', 'max'] as const) {
    if (raw[key] === undefined) continue;
    if (typeof raw[key] === 'number' && Number.isFinite(raw[key])) p[key] = raw[key];
    else warn(`${at}.${key}`, 'expected a number');
  }
  for (const key of ['minLength', 'maxLength'] as const) {
    if (raw[key] === undefined) continue;
    if (Number.isInteger(raw[key]) && (raw[key] as number) >= 0) p[key] = raw[key] as number;
    else warn(`${at}.${key}`, 'expected a whole number of 0 or more');
  }
  if (raw.validator !== undefined) {
    if ((VALIDATORS as readonly unknown[]).includes(raw.validator)) p.validator = raw.validator as ValidatorName;
    else warn(`${at}.validator`, `expected one of ${VALIDATORS.join(', ')}`);
  }
  return p;
}

function parseGroups(raw: unknown, warn: Warn): GroupConfig[] {
  if (raw === undefined) return DEFAULT_FORMS_CONFIG.groups;
  if (!Array.isArray(raw)) return warn('groups', 'expected an array'), DEFAULT_FORMS_CONFIG.groups;
  const groups: GroupConfig[] = [];
  raw.forEach((entry: unknown, i) => {
    const at = `groups[${i}]`;
    if (!isObject(entry) || typeof entry.id !== 'string' || entry.id.trim() === '') return warn(at, 'a group needs "id"');
    if (groups.some((g) => g.id === entry.id)) return warn(at, `duplicate group "${entry.id}"`);
    const appliesTo = qnames(entry.appliesTo, `${at}.appliesTo`, warn);
    if (!appliesTo?.length) return warn(at, 'a group needs "appliesTo" with at least one type or aspect');
    if (!Array.isArray(entry.properties)) return warn(at, 'a group needs "properties" (an array)');
    const properties = entry.properties
      .map((p: unknown, j) => parseProperty(p, `${at}.properties[${j}]`, warn))
      .filter((p): p is PropertyConfig => p !== null);
    const group: GroupConfig = { id: entry.id, appliesTo, properties };
    const label = localText(entry.label, `${at}.label`, warn);
    if (label) group.label = label;
    groups.push(group);
  });
  return groups;
}

/**
 * Validates untrusted JSON like `parseConfig`: a missing key gets its default, an invalid entry is
 * dropped with console.warn, or reported to `collect` when given; it never throws.
 */
export function parseFormsConfig(json: unknown, collect?: Warn): FormsConfig {
  const warn: Warn = collect ?? ((field, why) => console.warn(`forms config: ignoring "${field}" (${why})`));
  if (!isObject(json)) {
    warn('(file)', 'expected an object, using defaults');
    return DEFAULT_FORMS_CONFIG;
  }
  const section = (key: string): Record<string, unknown> => {
    if (json[key] === undefined || isObject(json[key])) return (json[key] ?? {}) as Record<string, unknown>;
    warn(key, 'expected an object');
    return {};
  };
  const excluded = section('autoGroups').excludePrefixes;
  let excludePrefixes = DEFAULT_EXCLUDE_PREFIXES;
  if (excluded !== undefined) {
    if (Array.isArray(excluded) && excluded.every((p) => typeof p === 'string' && /^[A-Za-z][\w-]*$/.test(p))) excludePrefixes = excluded;
    else warn('autoGroups.excludePrefixes', 'expected an array of namespace prefixes');
  }
  const addable = qnames(section('aspects').addable, 'aspects.addable', warn);
  return {
    groups: parseGroups(json.groups, warn),
    hidden: qnames(json.hidden, 'hidden', warn) ?? [],
    readOnlyAssociations: qnames(json.readOnlyAssociations, 'readOnlyAssociations', warn) ?? [],
    autoGroups: { excludePrefixes },
    aspects: { addable: addable ?? [] },
  };
}

let loaded: FormsConfig = DEFAULT_FORMS_CONFIG;

/** Fetched once at start (see loadConfig); a missing or unreadable file means the built-in defaults. */
export async function loadFormsConfig(path: string): Promise<FormsConfig> {
  try {
    // The preview's draft stands for whatever path app.config.json names.
    // The DEV constant here too: the production build then has no draft branch at all.
    const draft = import.meta.env.DEV ? draftText('forms.config.json') : null;
    if (draft !== null) loaded = parseFormsConfig(JSON.parse(draft));
    else {
      const res = await fetch(path, { cache: 'no-cache' });
      if (res.ok) loaded = parseFormsConfig(await res.json());
      else console.warn(`${path}: HTTP ${res.status}, using the built-in forms config`);
    }
  } catch (err) {
    console.warn(`${path}: could not be loaded, using the built-in forms config`, err);
  }
  return loaded;
}

export const getFormsConfig = (): FormsConfig => loaded;
