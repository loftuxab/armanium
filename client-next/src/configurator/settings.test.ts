import shippedApp from '../../public/app.config.json?raw';
import shippedForms from '../../public/forms.config.json?raw';
import sampleForms from '../../public/forms.config.sample.json?raw';
import configMd from '../../../docs/CONFIG.md?raw';
import configSource from '../core/config/config.ts?raw';
import formsSource from '../core/forms/formsConfig.ts?raw';
import searchFormsSource from '../core/searchForms/parse.ts?raw';
import { describe, expect, it } from 'vitest';
import { parseConfig } from '../core/config/config';
import { parseFormsConfig } from '../core/forms/formsConfig';
import { DEFAULT_APP_TEXT, DEFAULT_FORMS_TEXT } from './defaults';
import { appendItem, setValue, type Path } from './jsonText';
import { APP_FILE, FORMS_FILE } from './references';
import { CATALOGUES, children, initial, lookup, otherShapes, shapeOf, type Catalogue } from './settings';

const FILES = [
  { file: APP_FILE, catalogue: CATALOGUES[APP_FILE], defaults: DEFAULT_APP_TEXT, parse: parseConfig },
  { file: FORMS_FILE, catalogue: CATALOGUES[FORMS_FILE], defaults: DEFAULT_FORMS_TEXT, parse: parseFormsConfig },
] as const;

/** Every path to a value in `value` (containers too), the root excluded. */
function paths(value: unknown, at: Path = []): Path[] {
  const below = Array.isArray(value) ? value.flatMap((v, i) => paths(v, [...at, i]))
    : value && typeof value === 'object' ? Object.entries(value).flatMap(([k, v]) => paths(v, [...at, k])) : [];
  return at.length ? [at, ...below] : below;
}

const unknownPaths = (catalogue: Catalogue, value: unknown) => paths(value).filter((p) => !lookup(catalogue, p)).map((p) => p.join('.'));

// The JSON blocks of CONFIG.md that are a whole app.config.json, or a part of one that starts with a top-level key.
const docBlocks = [...configMd.split('## forms.config.json')[0].matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1]).flatMap((block) => {
  for (const candidate of [block, `{${block}}`]) {
    try {
      const value = JSON.parse(candidate) as Record<string, unknown>;
      return Object.keys(value).some((k) => k in CATALOGUES[APP_FILE]) ? [value] : [];
    } catch { /* the next form */ }
  }
  return [];
});

describe('every path in the shipped and documented files is a setting', () => {
  it('in app.config.json: the defaults, the shipped file and the examples of CONFIG.md', () => {
    // The complete example, the listings, search forms and OpenID Connect examples.
    expect(docBlocks.length).toBeGreaterThanOrEqual(4);
    expect(docBlocks.some((b) => 'appName' in b && 'searchForms' in b)).toBe(true);
    for (const value of [JSON.parse(DEFAULT_APP_TEXT), JSON.parse(shippedApp), ...docBlocks]) expect(unknownPaths(CATALOGUES[APP_FILE], value)).toEqual([]);
  });

  it('in forms.config.json: the defaults, the shipped file and the sample', () => {
    for (const text of [DEFAULT_FORMS_TEXT, shippedForms, sampleForms]) expect(unknownPaths(CATALOGUES[FORMS_FILE], JSON.parse(text))).toEqual([]);
  });

  it('and a key no setting has is not one', () => {
    expect(lookup(CATALOGUES[APP_FILE], ['nope'])).toBeNull();
    expect(lookup(CATALOGUES[APP_FILE], ['listings', 'columns', 0, 'nope'])).toBeNull();
    expect(lookup(CATALOGUES[APP_FILE], ['upload', 'exclude', 3])).toEqual({ pattern: 'upload.exclude', path: ['upload', 'exclude'] });
    expect(lookup(CATALOGUES[APP_FILE], ['theme', '--x'])).toEqual({ pattern: 'theme.*', path: ['theme', '--x'] });
  });
});

/**
 * Writes the setting's example into the default document with the text edits: every list of objects on the way gets
 * its item's example appended, a key of a map is the first key of the map's example. Returns the text and the path.
 */
function writeExample(catalogue: Catalogue, defaults: string, pattern: string): { text: string; path: Path } {
  let text = defaults;
  // auth.type and auth.oidc.* only count with a usable block around them.
  if (pattern.startsWith('auth.')) text = setValue(text, ['auth'], catalogue.auth.example).text;
  const path: Path = [];
  let at = '';
  const segments = pattern.match(/\[\]|[^.[\]]+/g)!;
  segments.forEach((segment, i) => {
    const last = i === segments.length - 1;
    if (segment === '[]') {
      // An item in another shape than its example's (an aspect indicator): the list's example item that has the key.
      const key = segments[i + 1];
      const shaped = catalogue[`${at}[]`].shapes && (catalogue[at].example as Record<string, unknown>[]).find((e) => key in e);
      text = appendItem(text, path, shaped && !(key in (catalogue[`${at}[]`].example as object)) ? shaped : catalogue[`${at}[]`].example).text;
      path.push((valueAt(text, path) as unknown[]).length - 1);
      at += '[]';
      return;
    }
    // A key of a map: the first the text has, else the first of the map's example.
    path.push(segment === '*' ? [...Object.keys(valueAt(text, path) ?? {}), ...Object.keys(catalogue[at].example as object)][0] : segment);
    at = at ? `${at}.${segment}` : segment;
    if (last) text = setValue(text, path, catalogue[pattern].example).text;
  });
  return { text, path };
}

const valueAt = (text: string, path: Path): unknown => path.reduce<unknown>((v, k) => (v as Record<string, unknown>)?.[k], JSON.parse(text));

describe('every setting\'s example, written into the default document, is read by the client without a warning', () => {
  for (const { file, catalogue, defaults, parse } of FILES) {
    for (const pattern of Object.keys(catalogue).filter((p) => p)) {
      it(`${file}: ${pattern}`, () => {
        const { text, path } = writeExample(catalogue, defaults, pattern);
        const warnings: string[] = [];
        const parsed = parse(JSON.parse(text), (at, why) => warnings.push(`${at} ${why}`));
        expect(warnings).toEqual([]);
        // The parsed config has a facet's `type` as `kind`.
        const parsedPath = path.map((k, i) => (k === 'type' && path[0] === 'searchFacets' && i === 2 ? 'kind' : k));
        const facet = ({ type, ...rest }: { type: string }) => ({ ...rest, kind: type });
        const example = catalogue[pattern].example;
        const expected = pattern === 'searchFacets' ? (example as { type: string }[]).map(facet) : pattern === 'searchFacets[]' ? facet(example as { type: string }) : example;
        const got = valueAt(JSON.stringify(parsed), parsedPath);
        if (expected && typeof expected === 'object') expect(JSON.parse(JSON.stringify(got))).toMatchObject(JSON.parse(JSON.stringify(expected)));
        else expect(got).toEqual(expected);
      });
    }
  }
});

describe('values written as text in the catalogue are the ones the parser takes', () => {
  // Core has no constant for these: each listed value passes, another one warns, and the default is what the client uses.
  const app = CATALOGUES[APP_FILE];
  const warningsWith = (pattern: string, value: unknown) => {
    const { text, path } = writeExample(app, DEFAULT_APP_TEXT, pattern);
    const warnings: string[] = [];
    const parsed = parseConfig(JSON.parse(setValue(text, path, value).text), (at, why) => warnings.push(`${at} ${why}`));
    return { warnings, parsed };
  };
  for (const pattern of ['auth.type', 'auth.oidc.logout', 'listings.columns[].format', 'searchForms[].columns[].format', 'searchForms[].kind']) {
    it(pattern, () => {
      const kind = app[pattern].kind as { values: readonly string[] };
      for (const v of kind.values) expect(warningsWith(pattern, v).warnings, v).toEqual([]);
      expect(warningsWith(pattern, 'not-a-value').warnings).not.toEqual([]);
    });
  }
  it('the defaults of auth.type, auth.oidc.logout and auth.oidc.scope, a form\'s kind and a field\'s widget', () => {
    const parsed = parseConfig({ auth: { type: 'oidc', oidc: { issuer: 'https://idp.example.com', clientId: 'c' } }, searchForms: [{ id: 'f', label: { en: 'F' }, appliesTo: ['cm:content'], fields: [{ id: 'n', property: 'cm:name', label: { en: 'N' } }] }] }, () => {});
    expect(parseConfig({}, () => {}).auth.type).toBe(app['auth.type'].default);
    expect(parsed.auth).toMatchObject({ oidc: { logout: app['auth.oidc.logout'].default, scope: app['auth.oidc.scope'].default } });
    expect(parsed.searchForms[0].kind).toBe(app['searchForms[].kind'].default);
    expect(parsed.searchForms[0].fields[0].widget).toBe(app['searchForms[].fields[].widget'].default);
  });
});

describe('the catalogue', () => {
  it('has every key the parsers read', () => {
    // Keys read from the raw file: `raw.key`, `e.key`, `o.key`, `entry.key`, `json.key`, `section('key')`, `str('key')`,
    // and the keys of `for (const key of [...])`.
    const read = new Set<string>();
    const NOT_KEYS = new Set(['length', 'filter', 'map', 'trim', 'startsWith', 'some', 'every', 'includes', 'forEach', 'test']);
    for (const code of [configSource, formsSource, searchFormsSource]) {
      const source = code.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      for (const m of source.matchAll(/\b(?:raw|e|o|entry|json)((?:\.\w+)+)/g)) for (const k of m[1].split('.').slice(1)) if (!NOT_KEYS.has(k)) read.add(k);
      for (const m of source.matchAll(/\b(?:section|str)\('(\w+)'\)/g)) read.add(m[1]);
      for (const m of source.matchAll(/for \(const key of \[([^\]]+)\]/g)) for (const k of m[1].matchAll(/'(\w+)'/g)) read.add(k[1]);
    }
    const keys = new Set(Object.values(CATALOGUES).flatMap((c) => Object.keys(c).flatMap((p) => p.split(/\.|\[\]/))));
    expect(read.size).toBeGreaterThan(40);
    expect([...read].filter((k) => !keys.has(k))).toEqual([]);
  });

  it('describes every setting, and its lists of objects have an item', () => {
    for (const catalogue of Object.values(CATALOGUES)) {
      for (const [pattern, s] of Object.entries(catalogue)) {
        expect(s.help.length, pattern).toBeGreaterThan(10);
        if (s.kind.type === 'objects') expect(catalogue[`${pattern}[]`], pattern).toBeDefined();
        if (s.kind.type === 'map') expect(catalogue[`${pattern}.*`], pattern).toBeDefined();
      }
    }
  });

  it('gives a new item the keys it needs', () => {
    const app = CATALOGUES[APP_FILE];
    expect(initial(app, 'listings.columns[]')).toEqual({ property: '' });
    expect(initial(app, 'listings.indicators[]')).toEqual({ property: '', values: {} });
    expect(initial(app, 'searchForms[]')).toEqual({ id: '', label: {}, appliesTo: [], fields: [] });
    expect(initial(app, 'onlineEdit')).toEqual({ enabled: false });
    expect(initial(CATALOGUES[FORMS_FILE], 'groups[].properties[]')).toEqual({ name: '' });
    expect(children(app, 'auth').map(([k]) => k)).toEqual(['type', 'oidc']);
    expect(children(app, 'listings.indicators[].values')).toEqual([['*', 'listings.indicators[].values.*']]);
  });

  it('knows the shape of an indicator: by property value unless it has a key only the aspect form has', () => {
    const app = CATALOGUES[APP_FILE];
    expect(shapeOf(app, 'listings.indicators[]', {})).toBe('by property value');
    expect(shapeOf(app, 'listings.indicators[]', { aspect: '' })).toBe('by aspect');
    expect(shapeOf(app, 'listings.indicators[]', { label: {}, views: ['list'] })).toBe('by aspect');
    // The marking key decides, as in the client's parser: an aspect entry with a stray values is by aspect.
    expect(shapeOf(app, 'listings.indicators[]', { aspect: 'cm:titled', values: {} })).toBe('by aspect');
    expect(shapeOf(app, 'listings.indicators[]', { property: 'cm:a', label: {} })).toBe('by property value');
    expect(otherShapes(app, 'listings.indicators[]', { aspect: 'cm:titled' })).toEqual(['property', 'values']);
    expect(otherShapes(app, 'listings.columns[]', {})).toEqual([]);
    expect(otherShapes(app, 'listings.indicators[]', { property: 'cm:a', values: {}, label: {} })).toEqual(['aspect', 'label', 'icon', 'tone']);
    // Every key of a shape is a setting of the item.
    for (const keys of Object.values(app['listings.indicators[]'].shapes!)) for (const k of keys) expect(app[`listings.indicators[].${k}`], k).toBeDefined();
  });
});
