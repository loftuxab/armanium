import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG, parseConfig, type PropertyIndicator } from './config';

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => warn.mockRestore());

describe('parseConfig', () => {
  it('takes a forms config path next to the app and refuses others', () => {
    expect(parseConfig({ formsConfig: 'forms/customer.forms.json' }).formsConfig).toBe('forms/customer.forms.json');
    for (const bad of ['https://evil.example/f.json', '/abs.json', '../up.json', 'forms.txt', 7]) {
      expect(parseConfig({ formsConfig: bad }).formsConfig).toBe('forms.config.json');
    }
    expect(warn).toHaveBeenCalledTimes(5);
  });

  it('has online editing off unless switched on, and refuses anything but a boolean', () => {
    expect(DEFAULT_CONFIG.onlineEdit).toEqual({ enabled: false });
    expect(parseConfig({ onlineEdit: { enabled: true } }).onlineEdit).toEqual({ enabled: true });
    expect(warn).not.toHaveBeenCalled();
    for (const bad of [true, 'yes', null, [], {}, { enabled: 'true' }]) {
      expect(parseConfig({ onlineEdit: bad }).onlineEdit).toEqual({ enabled: false });
    }
    expect(warn).toHaveBeenCalledTimes(6);
  });

  it('lets administrators create sites unless the group is changed, emptied or null', () => {
    expect(DEFAULT_CONFIG.sites).toEqual({ createGroup: 'GROUP_ALFRESCO_ADMINISTRATORS' });
    expect(parseConfig({ sites: { createGroup: 'GROUP_site_creators' } }).sites).toEqual({ createGroup: 'GROUP_site_creators' });
    // The prefix may be left out; spaces around are ignored.
    expect(parseConfig({ sites: { createGroup: ' site_creators ' } }).sites).toEqual({ createGroup: 'GROUP_site_creators' });
    for (const nobody of [null, '', '  ']) expect(parseConfig({ sites: { createGroup: nobody } }).sites).toEqual({ createGroup: null });
    expect(parseConfig({ sites: {} }).sites).toEqual(DEFAULT_CONFIG.sites);
    expect(warn).not.toHaveBeenCalled();
    for (const bad of [true, 'x', null, [], { createGroup: 7 }, { createGroup: ['a'] }]) {
      expect(parseConfig({ sites: bad }).sites).toEqual(DEFAULT_CONFIG.sites);
    }
    expect(warn).toHaveBeenCalledTimes(6);
  });

  it('shows Shared Files and My Files unless switched off, and refuses anything but a boolean', () => {
    expect(DEFAULT_CONFIG.roots).toEqual({ sharedFiles: true, myFiles: true });
    expect(parseConfig({ roots: { myFiles: false } }).roots).toEqual({ sharedFiles: true, myFiles: false });
    expect(parseConfig({ roots: { sharedFiles: false, myFiles: false } }).roots).toEqual({ sharedFiles: false, myFiles: false });
    expect(parseConfig({ roots: {} }).roots).toEqual(DEFAULT_CONFIG.roots);
    expect(warn).not.toHaveBeenCalled();
    for (const bad of [true, 'no', null, []]) expect(parseConfig({ roots: bad }).roots).toEqual(DEFAULT_CONFIG.roots);
    expect(warn).toHaveBeenCalledTimes(4);
    // A bad value falls back for its own field only.
    expect(parseConfig({ roots: { sharedFiles: 'no', myFiles: false } }).roots).toEqual({ sharedFiles: true, myFiles: false });
    expect(warn).toHaveBeenCalledTimes(5);
  });

  it('shows tags and categories unless switched off, and refuses anything but a boolean', () => {
    expect(DEFAULT_CONFIG.classification).toEqual({ tags: true, categories: true });
    expect(parseConfig({ classification: { categories: false } }).classification).toEqual({ tags: true, categories: false });
    expect(parseConfig({ classification: { tags: false, categories: false } }).classification).toEqual({ tags: false, categories: false });
    expect(parseConfig({ classification: {} }).classification).toEqual(DEFAULT_CONFIG.classification);
    expect(warn).not.toHaveBeenCalled();
    for (const bad of [false, 'no', null, []]) expect(parseConfig({ classification: bad }).classification).toEqual(DEFAULT_CONFIG.classification);
    expect(warn).toHaveBeenCalledTimes(4);
    expect(parseConfig({ classification: { tags: 0, categories: false } }).classification).toEqual({ tags: true, categories: false });
    expect(warn).toHaveBeenCalledTimes(5);
  });

  it('shows folder rules unless switched off, and refuses anything but { enabled: boolean }', () => {
    expect(DEFAULT_CONFIG.rules).toEqual({ enabled: true });
    expect(parseConfig({ rules: { enabled: false } }).rules).toEqual({ enabled: false });
    expect(warn).not.toHaveBeenCalled();
    for (const bad of [false, null, [], {}, { enabled: 'no' }]) expect(parseConfig({ rules: bad }).rules).toEqual({ enabled: true });
    expect(warn).toHaveBeenCalledTimes(5);
  });

  it('accepts a valid config unchanged', () => {
    const json = {
      appName: 'Archive',
      logoText: 'AR',
      logoUrl: 'logo.svg',
      languages: ['sv', 'en'],
      defaultLanguage: 'sv',
      theme: { '--header-bg': '#003300', '--primary': '#005500' },
    };
    // searchFacets, formsConfig, onlineEdit, sites, roots, auth, listings, searchForms, classification and rules were added later; leaving them out keeps the defaults.
    expect(parseConfig(json)).toEqual({
      ...json, searchFacets: DEFAULT_CONFIG.searchFacets, formsConfig: 'forms.config.json', onlineEdit: { enabled: false }, sites: DEFAULT_CONFIG.sites,
      roots: DEFAULT_CONFIG.roots, auth: { type: 'basic' }, listings: { columns: [], indicators: [], exclude: { types: [], aspects: [] } }, upload: { exclude: [], maxSizeMb: null }, searchForms: [], classification: { tags: true, categories: true },
      rules: { enabled: true },
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it('uses defaults for missing fields without warning', () => {
    expect(parseConfig({})).toEqual(DEFAULT_CONFIG);
    expect(warn).not.toHaveBeenCalled();
  });

  it('uses defaults and warns when the root is not an object', () => {
    for (const bad of [null, 'text', 42, []]) {
      expect(parseConfig(bad)).toEqual(DEFAULT_CONFIG);
    }
    expect(warn).toHaveBeenCalledTimes(4);
  });

  it('falls back per field for invalid values and warns for each', () => {
    const config = parseConfig({
      appName: 42,
      logoText: '  ',
      logoUrl: 7,
      languages: 'sv',
      defaultLanguage: 'de',
      theme: 'dark',
    });
    expect(config).toEqual(DEFAULT_CONFIG);
    expect(warn).toHaveBeenCalledTimes(6);
  });

  it('keeps valid fields when others are invalid', () => {
    const config = parseConfig({ appName: 'Archive', logoText: null });
    expect(config.appName).toBe('Archive');
    expect(config.logoText).toBe(DEFAULT_CONFIG.logoText);
  });

  it('accepts null logoUrl', () => {
    expect(parseConfig({ logoUrl: null }).logoUrl).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it('drops unsupported and duplicate languages', () => {
    const config = parseConfig({ languages: ['sv', 'de', 'sv'], defaultLanguage: 'sv' });
    expect(config.languages).toEqual(['sv']);
    expect(config.defaultLanguage).toBe('sv');
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('falls back to the default languages when none are valid', () => {
    expect(parseConfig({ languages: [] }).languages).toEqual(DEFAULT_CONFIG.languages);
    expect(parseConfig({ languages: ['de'] }).languages).toEqual(DEFAULT_CONFIG.languages);
  });

  it('requires defaultLanguage to be one of the configured languages', () => {
    const config = parseConfig({ languages: ['sv'], defaultLanguage: 'en' });
    expect(config.defaultLanguage).toBe('sv');
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('picks the first configured language when the built-in default is not configured', () => {
    expect(parseConfig({ languages: ['sv'] }).defaultLanguage).toBe('sv');
  });

  it('rejects theme keys that are not CSS custom properties', () => {
    const config = parseConfig({
      theme: { '--primary': '#111', color: 'red', 'background-image': 'url(x)', '--n': 5 },
    });
    expect(config.theme).toEqual({ '--primary': '#111' });
    expect(warn).toHaveBeenCalledTimes(3);
  });

  describe('searchFacets', () => {
    it('defaults to site, file type, modified, creator and tags', () => {
      expect(DEFAULT_CONFIG.searchFacets.map((f) => [f.id, f.field, f.size])).toEqual([
        ['site', 'SITE', 5],
        ['fileType', 'content.mimetype', 5],
        ['modified', 'cm:modified', 5],
        ['creator', 'creator', 5],
        ['tags', 'TAG', 5],
      ]);
    });

    it('accepts built-in and field facets in the given order, with sizes', () => {
      const config = parseConfig({
        searchFacets: [
          { type: 'creator', size: 3 },
          { type: 'field', field: 'cm:author', label: { en: 'Author', sv: 'Författare' }, size: 10 },
          { type: 'modified' },
        ],
      });
      expect(config.searchFacets).toEqual([
        { id: 'creator', kind: 'creator', field: 'creator', size: 3 },
        { id: 'cm:author', kind: 'field', field: 'cm:author', size: 10, label: { en: 'Author', sv: 'Författare' } },
        { id: 'modified', kind: 'modified', field: 'cm:modified', size: 5 },
      ]);
      expect(warn).not.toHaveBeenCalled();
    });

    it('allows no facets at all', () => {
      expect(parseConfig({ searchFacets: [] }).searchFacets).toEqual([]);
      expect(warn).not.toHaveBeenCalled();
    });

    it('falls back to the defaults when it is not an array', () => {
      expect(parseConfig({ searchFacets: { type: 'site' } }).searchFacets).toEqual(DEFAULT_CONFIG.searchFacets);
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it('drops invalid entries and keeps the valid ones, warning for each', () => {
      const config = parseConfig({
        searchFacets: [
          'site',
          { type: 'colour' },
          { type: 'field', field: 'cm:author OR TEXT', label: { en: 'Author' } },
          { type: 'field', field: 'cm:author' },
          { type: 'field', field: 'cm:author', label: { de: 'Autor' } },
          { type: 'site' },
          { type: 'site' },
          { type: 'creator', size: 0 },
          { type: 'fileType', size: 26 },
        ],
      });
      expect(config.searchFacets.map((f) => [f.id, f.size])).toEqual([['site', 5], ['creator', 5], ['fileType', 5]]);
      expect(warn).toHaveBeenCalledTimes(8);
    });

    it('rejects inherited object names as a facet type', () => {
      expect(parseConfig({ searchFacets: [{ type: 'toString' }, { type: 'constructor' }] }).searchFacets).toEqual([]);
      expect(warn).toHaveBeenCalledTimes(2);
    });

    it('keeps only label texts of supported languages', () => {
      const [facet] = parseConfig({ searchFacets: [{ type: 'field', field: 'my:prop', label: { sv: 'Egen', de: 'Eigen', en: '' } }] }).searchFacets;
      expect(facet.label).toEqual({ sv: 'Egen' });
    });
  });

  describe('auth', () => {
    const issuer = 'https://idp.example.com/realms/acme';

    it('is password login by default and when asked for', () => {
      expect(parseConfig({}).auth).toEqual({ type: 'basic' });
      expect(parseConfig({ auth: { type: 'basic' } }).auth).toEqual({ type: 'basic' });
      expect(warn).not.toHaveBeenCalled();
    });

    it('takes an oidc block with defaults for scope and logout', () => {
      expect(parseConfig({ auth: { type: 'oidc', oidc: { issuer, clientId: ' app ' } } }).auth).toEqual({
        type: 'oidc', oidc: { issuer, clientId: 'app', scope: 'openid profile email', logout: 'local' },
      });
      expect(parseConfig({ auth: { type: 'oidc', oidc: { issuer: 'http://localhost:8180/realms/x', clientId: 'app', scope: 'openid api', logout: 'idp' } } }).auth)
        .toEqual({ type: 'oidc', oidc: { issuer: 'http://localhost:8180/realms/x', clientId: 'app', scope: 'openid api', logout: 'idp' } });
      expect(warn).not.toHaveBeenCalled();
    });

    it('falls back to password login when the oidc block is unusable', () => {
      for (const bad of [
        'oidc', { type: 'saml' }, { type: 'oidc' }, { type: 'oidc', oidc: { clientId: 'app' } },
        { type: 'oidc', oidc: { issuer: 'http://idp.example.com', clientId: 'app' } },
        { type: 'oidc', oidc: { issuer: 'javascript:alert(1)', clientId: 'app' } },
        { type: 'oidc', oidc: { issuer, clientId: ' ' } },
      ]) {
        expect(parseConfig({ auth: bad }).auth).toEqual({ type: 'basic' });
      }
      expect(warn).toHaveBeenCalledTimes(7);
    });

    it('keeps the oidc block but defaults a bad scope or logout', () => {
      const { auth } = parseConfig({ auth: { type: 'oidc', oidc: { issuer, clientId: 'app', scope: 7, logout: 'everywhere' } } });
      expect(auth).toEqual({ type: 'oidc', oidc: { issuer, clientId: 'app', scope: 'openid profile email', logout: 'local' } });
      expect(warn).toHaveBeenCalledTimes(2);
    });
  });

  describe('listings', () => {
    const listings = (raw: unknown) => parseConfig({ listings: raw }).listings;

    it('has no columns and no indicators by default', () => {
      expect(DEFAULT_CONFIG.listings).toEqual({ columns: [], indicators: [], exclude: { types: [], aspects: [] } });
      expect(listings({})).toEqual({ columns: [], indicators: [], exclude: { types: [], aspects: [] } });
      expect(warn).not.toHaveBeenCalled();
    });

    it('takes valid columns and indicators', () => {
      const raw = {
        columns: [
          { property: 'cm:author', label: { en: 'Author', sv: ' Författare ' }, appliesTo: ['cm:content'], views: ['list', 'grid'], format: 'date' },
          { property: 'my:ref' },
        ],
        indicators: [{
          property: 'my:status', appliesTo: ['my:reviewable', 'my:reviewable'], views: ['preview'],
          values: {
            approved: { label: { en: 'Approved', sv: 'Godkänd' }, icon: 'check', tone: 'success' },
            draft: { label: { en: 'Draft' } },
          },
        }],
      };
      expect(listings(raw)).toEqual({
        columns: [
          { property: 'cm:author', label: { en: 'Author', sv: 'Författare' }, appliesTo: ['cm:content'], views: ['list', 'grid'], format: 'date' },
          { property: 'my:ref', views: ['list'] },
        ],
        indicators: [{
          property: 'my:status', appliesTo: ['my:reviewable'], views: ['preview'],
          values: {
            approved: { label: { en: 'Approved', sv: 'Godkänd' }, icon: 'check', tone: 'success' },
            draft: { label: { en: 'Draft' }, tone: 'neutral' },
          },
        }],
        exclude: { types: [], aspects: [] },
      });
      expect(warn).not.toHaveBeenCalled();
    });

    it('refuses a listings value that is not an object, and lists that are not arrays', () => {
      for (const bad of [[], 'x', null]) expect(listings(bad)).toEqual({ columns: [], indicators: [], exclude: { types: [], aspects: [] } });
      expect(listings({ columns: {}, indicators: 'x' })).toEqual({ columns: [], indicators: [], exclude: { types: [], aspects: [] } });
      expect(warn).toHaveBeenCalledTimes(5);
    });

    it('takes exclusions as prefixed type and aspect names, and warns about anything else', () => {
      expect(listings({ exclude: { types: ['my:secret', 'my:secret'], aspects: ['my:hidden'] } }).exclude).toEqual({ types: ['my:secret'], aspects: ['my:hidden'] });
      expect(warn).not.toHaveBeenCalled();
      expect(listings({ exclude: { types: ['my:a', 'nope', 'x:"y'], aspects: 'my:b' } }).exclude).toEqual({ types: ['my:a'], aspects: [] });
      expect(warn).toHaveBeenCalledTimes(2);
      for (const bad of [[], 'my:a', null]) expect(listings({ exclude: bad }).exclude).toEqual({ types: [], aspects: [] });
      expect(warn).toHaveBeenCalledTimes(5);
    });

    it('drops entries without a prefixed property, and repeated properties', () => {
      const { columns } = listings({ columns: [7, {}, { property: 'author' }, { property: 'cm:a b' }, { property: 'cm:author' }, { property: 'cm:author', views: ['grid'] }] });
      expect(columns).toEqual([{ property: 'cm:author', views: ['list'] }]);
      expect(warn).toHaveBeenCalledTimes(5);
    });

    it('drops unknown views, defaulting to the list when none is left', () => {
      const { columns } = listings({ columns: [
        { property: 'my:a', views: ['grid', 'full', 'grid'] }, { property: 'my:b', views: ['thumbnail'] }, { property: 'my:c', views: 'grid' }, { property: 'my:d', views: [] },
      ] });
      expect(columns.map((c) => c.views)).toEqual([['grid'], ['list'], ['list'], ['list']]);
      expect(warn).toHaveBeenCalledTimes(3);
    });

    it('drops bad appliesTo names, and the entry when none is left (never widened to every node)', () => {
      const { columns } = listings({ columns: [
        { property: 'my:a', appliesTo: ['my:doc', 'nope', 3] }, { property: 'my:b', appliesTo: ['nope'] }, { property: 'my:c', appliesTo: 'my:doc' }, { property: 'my:d', appliesTo: [] },
      ] });
      expect(columns).toEqual([{ property: 'my:a', appliesTo: ['my:doc'], views: ['list'] }]);
      expect(warn).toHaveBeenCalledTimes(4);
    });

    it('ignores a bad column label or format and keeps the column', () => {
      const { columns } = listings({ columns: [{ property: 'my:a', label: 'Author', format: 'time' }, { property: 'my:b', label: { de: 'Autor', en: ' ' } }] });
      expect(columns).toEqual([{ property: 'my:a', views: ['list'] }, { property: 'my:b', views: ['list'] }]);
      expect(warn).toHaveBeenCalledTimes(4);
    });

    it('drops indicator values without a label, a bad icon or tone, and indicators with no usable value', () => {
      const { indicators } = listings({ indicators: [
        { property: 'my:a', values: {
          ok: { label: { en: 'OK' }, icon: 'https://evil.example/x.svg', tone: 'red' },
          nolabel: { icon: 'check' },
          text: 'Draft',
        } },
        { property: 'my:b', values: { x: {} } },
        { property: 'my:c', values: ['a'] },
        { property: 'my:d' },
      ] });
      expect(indicators).toEqual([{ property: 'my:a', views: ['list'], values: { ok: { label: { en: 'OK' }, tone: 'neutral' } } }]);
      // icon, tone, nolabel, text; x and its indicator; my:c; my:d.
      expect(warn).toHaveBeenCalledTimes(8);
    });

    it('takes an aspect indicator with its label, icon, tone, appliesTo and views', () => {
      const { indicators } = listings({ indicators: [
        { aspect: 'acme:shared', label: { en: 'Shared externally', sv: 'Delad externt' }, icon: 'flag', tone: 'warning', appliesTo: ['cm:folder'], views: ['list', 'grid'] },
        { aspect: 'cm:versionable', label: { en: 'Versioned' } },
        // The same name as a property indicator's is no duplicate.
        { property: 'cm:versionable', values: { true: { label: { en: 'Yes' } } } },
      ] });
      expect(indicators).toEqual([
        { aspect: 'acme:shared', label: { en: 'Shared externally', sv: 'Delad externt' }, icon: 'flag', tone: 'warning', appliesTo: ['cm:folder'], views: ['list', 'grid'] },
        { aspect: 'cm:versionable', label: { en: 'Versioned' }, tone: 'neutral', views: ['list'] },
        { property: 'cm:versionable', views: ['list'], values: { true: { label: { en: 'Yes' }, tone: 'neutral' } } },
      ]);
      expect(warn).not.toHaveBeenCalled();
    });

    it('takes the view "details" for indicators of both forms; a column drops it as an unknown view', () => {
      const { columns, indicators } = listings({
        columns: [{ property: 'my:a', views: ['list', 'details'] }, { property: 'my:b', views: ['details'] }],
        indicators: [
          { property: 'my:a', views: ['list', 'details'], values: { x: { label: { en: 'X' } } } },
          { aspect: 'my:c', views: ['details'], label: { en: 'C' } },
        ],
      });
      expect(columns.map((c) => c.views)).toEqual([['list'], ['list']]);
      expect(indicators.map((i) => i.views)).toEqual([['list', 'details'], ['details']]);
      expect(warn.mock.calls.map((call: unknown[]) => call[0])).toEqual([
        'app.config.json: ignoring "listings.columns[0].views" (unknown views dropped, known: list, grid, preview)',
        'app.config.json: ignoring "listings.columns[1].views" (unknown views dropped, known: list, grid, preview)',
      ]);
    });

    it('drops an indicator with both property and aspect or neither, a bad aspect name, no label, and a repeated aspect', () => {
      const { indicators } = listings({ indicators: [
        { property: 'my:a', aspect: 'my:b', values: { x: { label: { en: 'X' } } }, label: { en: 'B' } },
        { label: { en: 'Nothing' } },
        { aspect: 'shared', label: { en: 'S' } },
        { aspect: 7, label: { en: 'S' } },
        { aspect: 'my:b' },
        { aspect: 'my:b', label: { en: 'B' }, icon: 'nope', tone: 'red' },
        { aspect: 'my:b', label: { en: 'Again' } },
        { aspect: 'my:c', label: { en: 'C' }, appliesTo: ['nope'] },
      ] });
      expect(indicators).toEqual([{ aspect: 'my:b', label: { en: 'B' }, tone: 'neutral', views: ['list'] }]);
      expect(warn.mock.calls.map((call: unknown[]) => call[0])).toEqual([
        'app.config.json: ignoring "listings.indicators[0]" (needs either "property" with "values", or "aspect" with "label")',
        'app.config.json: ignoring "listings.indicators[1]" (needs either "property" with "values", or "aspect" with "label")',
        'app.config.json: ignoring "listings.indicators[2]" (needs "aspect" as a prefixed name (prefix:name))',
        'app.config.json: ignoring "listings.indicators[3]" (needs "aspect" as a prefixed name (prefix:name))',
        'app.config.json: ignoring "listings.indicators[4]" (needs "label" with a text per language)',
        'app.config.json: ignoring "listings.indicators[5].icon" (expected one of check, cross, clock, warning, info, star, flag, lock, dot)',
        'app.config.json: ignoring "listings.indicators[5].tone" (expected one of neutral, info, success, warning, danger)',
        'app.config.json: ignoring "listings.indicators[6]" (duplicate aspect "my:b")',
        'app.config.json: ignoring "listings.indicators[7].appliesTo" (expected an array of prefixed type or aspect names)',
      ]);
    });

    it('keeps value keys as data, never as the prototype', () => {
      const [{ values }] = listings(JSON.parse('{"indicators":[{"property":"my:a","values":{"__proto__":{"label":{"en":"P"}}}}]}')).indicators as PropertyIndicator[];
      expect(Object.hasOwn(values, '__proto__')).toBe(true);
      expect(Object.getPrototypeOf(values)).toBe(Object.prototype);
    });
  });

  describe('upload', () => {
    const upload = (raw: unknown) => parseConfig({ upload: raw }).upload;

    it('excludes nothing and has no size limit by default', () => {
      expect(DEFAULT_CONFIG.upload).toEqual({ exclude: [], maxSizeMb: null });
      expect(upload({})).toEqual({ exclude: [], maxSizeMb: null });
      expect(upload({ maxSizeMb: null })).toEqual({ exclude: [], maxSizeMb: null });
      expect(warn).not.toHaveBeenCalled();
    });

    it('takes names and a positive size in megabytes', () => {
      expect(upload({ exclude: [' .exe ', 'thumbs.db', '.exe'], maxSizeMb: 0.5 })).toEqual({ exclude: ['.exe', 'thumbs.db'], maxSizeMb: 0.5 });
      expect(warn).not.toHaveBeenCalled();
    });

    it('warns about values it cannot use and keeps the defaults for them', () => {
      for (const bad of [[], 'x', null]) expect(upload(bad)).toEqual({ exclude: [], maxSizeMb: null });
      expect(warn).toHaveBeenCalledTimes(3);
      expect(upload({ exclude: '.exe', maxSizeMb: 0 })).toEqual({ exclude: [], maxSizeMb: null });
      expect(upload({ exclude: ['.ini', 7, ''], maxSizeMb: '10' })).toEqual({ exclude: ['.ini'], maxSizeMb: null });
      expect(upload({ maxSizeMb: -1 }).maxSizeMb).toBeNull();
      expect(upload({ maxSizeMb: Infinity }).maxSizeMb).toBeNull();
      expect(warn).toHaveBeenCalledTimes(9);
    });
  });
});

describe('parseConfig with a collector', () => {
  const bad = {
    appName: 7, theme: { color: 'red' }, listings: { columns: [{ property: 'bad' }], exclude: { types: ['x'] } },
    searchForms: [{ id: 'f', label: { en: 'F' }, appliesTo: ['cm:content'], fields: 'x' }], auth: { type: 'saml' },
  };
  const expected = [
    ['theme.color', 'only CSS custom properties (--name) with string values are accepted'],
    ['appName', 'expected a non-empty string'],
    ['auth', 'expected { "type": "basic" } or { "type": "oidc", "oidc": { ... } }'],
    ['listings.exclude.types', 'expected an array of prefixed names (prefix:name)'],
    ['listings.columns[0]', 'needs "property" as a prefixed name (prefix:name)'],
    ['searchForms[0].fields', 'needs an array of fields'],
  ];

  it('reports every warning to the collector and nothing to the console', () => {
    const collected: string[][] = [];
    const config = parseConfig(bad, (field, why) => collected.push([field, why]));
    expect(collected).toEqual(expected);
    expect(config).toEqual(parseConfig(bad));
    warn.mockClear();
    parseConfig([], (field, why) => collected.push([field, why]));
    expect(collected.at(-1)).toEqual(['(file)', 'expected an object, using defaults']);
    expect(warn).not.toHaveBeenCalled();
  });

  it('writes the same warnings to the console without one', () => {
    parseConfig(bad);
    expect(warn.mock.calls).toEqual(expected.map(([field, why]) => [`app.config.json: ignoring "${field}" (${why})`]));
    warn.mockClear();
    parseConfig('x');
    expect(warn.mock.calls).toEqual([['app.config.json: expected an object, using defaults']]);
  });
});
