import { describe, expect, it } from 'vitest';
import builtin from './builtinModels.json';
import { DEFAULT_APP_TEXT, DEFAULT_FORMS_TEXT } from './defaults';
import { addDefaults, cleanDraft, draftFields, fillDraft, draftProblems, insertDraft, editProblems, insertPlaces, missing, newItem, noneChoice, placeFor, prefill, reshape, type Draft, type Row } from './inserts';
import { clientWarnings } from './check';
import { locate, nodeAt, parseTree, pathText, setValue, type Path } from './jsonText';
import { mergeModels, type ModelSet } from './models';
import { APP_FILE, FORMS_FILE, type ConfigFile } from './references';
import { BUILT_IN_FIELDS } from '../core/config/config';
import { CATALOGUES, initial } from './settings';

const DICT = mergeModels([{ source: 'built-in', set: builtin as ModelSet }]);
const app = CATALOGUES[APP_FILE];
const forms = CATALOGUES[FORMS_FILE];
const at = (text: string, needle: string, delta = 1): Path => locate(parseTree(text), text.indexOf(needle) + delta).path;
const places = (file: ConfigFile, text: string, needle: string, delta = 1) => insertPlaces(file, text, at(text, needle, delta));

const property = (name: string, definedBy = DICT.properties.get(name)!.cls): Row => {
  const p = DICT.properties.get(name)!;
  return { kind: 'property', name, title: p.title, dataType: p.dataType, definedBy, selected: definedBy };
};
const cls = (name: string): Row => ({ kind: DICT.classes.get(name)!.kind, name, title: DICT.classes.get(name)!.title, definedBy: name, selected: name });
const association: Row = { kind: 'association', name: 'cm:attachments', title: 'Attachments', definedBy: 'cm:attachable', selected: 'cm:attachable' };

describe('editProblems: the one guard of every write', () => {
  const set = (path: Path) => ({ op: 'set' as const, path });
  const drop = (path: Path) => ({ op: 'remove' as const, path });
  const doc = (value: unknown) => JSON.stringify(value, null, 2);

  it('refuses what the client warns about after the change and did not before', () => {
    expect(editProblems(APP_FILE, '{}', '{ "appName": "" }', set(['appName']))).toEqual(['appName expected a non-empty string']);
    expect(editProblems(APP_FILE, '{}', '{ "upload": { "maxSizeMb": 0 } }', set(['upload', 'maxSizeMb']))).toEqual(['upload.maxSizeMb expected a positive number of megabytes or null']);
    expect(editProblems(APP_FILE, '{}', '{ "appName": "A" }', set(['appName']))).toEqual([]);
  });

  it('a second bad entry of a list that has a bad one is refused, though the warning reads the same', () => {
    const before = doc({ listings: { exclude: { types: ['bad'] } } });
    const after = doc({ listings: { exclude: { types: ['bad', 'alsobad'] } } });
    expect(editProblems(APP_FILE, before, after, set(['listings', 'exclude', 'types', 1]))).toEqual(
      ['Fix this first: listings.exclude.types expected an array of prefixed names (prefix:name)']);
    // Taking the bad one out repairs it.
    expect(editProblems(APP_FILE, before, doc({ listings: { exclude: { types: [] } } }), drop(['listings', 'exclude', 'types', 0]))).toEqual([]);
  });

  it('removing an item shifts the indexes of the warnings after it: not a new warning', () => {
    const facets = [{ type: 'site' }, { type: 'creator' }, { type: 'field', field: 'cm:author' }];
    const before = doc({ appName: '', searchFacets: facets });
    const after = doc({ appName: '', searchFacets: facets.slice(1) });
    expect(editProblems(APP_FILE, before, after, drop(['searchFacets', 0]))).toEqual([]);
  });

  it('removing what the client needs is refused', () => {
    const facet = doc({ searchFacets: [{ type: 'field', field: 'cm:author', label: { en: 'Author' } }] });
    expect(editProblems(APP_FILE, facet, doc({ searchFacets: [{ type: 'field', label: { en: 'Author' } }] }), drop(['searchFacets', 0, 'field']))).toEqual(
      ['searchFacets[0] a field facet needs a property name in "field"']);
  });

  it('a broken item: its required key repairs it; another key first is refused with the reason', () => {
    const before = doc({ listings: { columns: [{ label: { en: 'X' } }] } });
    expect(editProblems(APP_FILE, before, doc({ listings: { columns: [{ label: { en: 'X' }, property: 'cm:name' }] } }), set(['listings', 'columns', 0, 'property']))).toEqual([]);
    expect(editProblems(APP_FILE, before, doc({ listings: { columns: [{ label: { en: 'Y' } }] } }), set(['listings', 'columns', 0, 'label', 'en']))).toEqual(
      ['Fix this first: listings.columns[0] needs "property" as a prefixed name (prefix:name)']);
  });

  it('a broken place whose problems the parser reports one at a time is repaired step by step', () => {
    // Each step: the edit, and whether it is taken; a taken one becomes the text of the next.
    const walk = (file: ConfigFile, start: string, steps: [Path, unknown, boolean][]) => {
      let text = start;
      for (const [path, value, taken] of steps) {
        const next = setValue(text, path, value).text;
        expect(editProblems(file, text, next, set(path)).length === 0, `${path.join('.')} = ${JSON.stringify(value)}`).toBe(taken);
        if (taken) text = next;
      }
      return text;
    };
    const field = ['searchForms', 0, 'fields', 0];
    const form = doc({ searchForms: [{ id: 'f', label: { en: 'F' }, appliesTo: ['cm:content'], fields: [{ id: 't t', property: 'bad', label: { en: 'T' } }] }] });
    const repaired = walk(APP_FILE, form, [
      [[...field, 'label', 'en'], 'Other', false], // fixes nothing
      [[...field, 'id'], 't', true],
      [[...field, 'id'], 'u', false], // the id is right already: still nothing fixed
      [[...field, 'property'], 'cm:title', true],
    ]);
    expect(clientWarnings(APP_FILE, JSON.parse(repaired))).toEqual([]);

    const group = doc({ groups: [{ id: '', appliesTo: [] }] });
    const fixed = walk(FORMS_FILE, group, [
      [['groups', 0, 'label'], { en: 'G' }, false],
      [['groups', 0, 'id'], 'g', true],
      [['groups', 0, 'appliesTo'], ['cm:content'], true],
      [['groups', 0, 'properties'], [{ name: 'cm:name' }], true],
    ]);
    expect(clientWarnings(FORMS_FILE, JSON.parse(fixed))).toEqual([]);
  });

  it('a warning whose field is not a path is shown with the field as the parser gives it', () => {
    const before = doc({ theme: { '(x)': '#fff' } });
    expect(editProblems(APP_FILE, before, doc({ theme: { '(x)': '#fff' }, appName: 'A' }), set(['appName']))).toEqual(
      ['Fix this first: theme.(x) only CSS custom properties (--name) with string values are accepted']);
  });

  it('a warning somewhere else does not stop a valid change', () => {
    expect(editProblems(APP_FILE, doc({ appName: '' }), doc({ appName: '', upload: { maxSizeMb: 5 } }), set(['upload', 'maxSizeMb']))).toEqual([]);
  });

  it('a duplicate the client refuses is refused: a facet, a group id', () => {
    const facets = JSON.parse(DEFAULT_APP_TEXT).searchFacets;
    const app = JSON.parse(DEFAULT_APP_TEXT);
    expect(editProblems(APP_FILE, DEFAULT_APP_TEXT, doc({ ...app, searchFacets: [...facets, { type: 'site' }] }), set(['searchFacets', facets.length]))).toEqual(
      [`searchFacets[${facets.length}] duplicate facet "site"`]);
    const forms = JSON.parse(DEFAULT_FORMS_TEXT);
    forms.groups = [...forms.groups, { ...forms.groups[0] }];
    expect(editProblems(FORMS_FILE, DEFAULT_FORMS_TEXT, doc(forms), set(['groups', 1]))).toEqual([`groups[1] duplicate group "${forms.groups[0].id}"`]);
  });
});

describe('new items: a draft only becomes text once the client takes it', () => {
  const draft = (file: ConfigFile, into: Path, pattern: string, value: unknown): Draft => ({ file, mode: 'item', into, pattern, value, key: '' });

  it('a new facet gets the first type not used yet; a duplicate is refused with the parser\'s reason', () => {
    const value = JSON.parse(DEFAULT_APP_TEXT);
    const facets = value.searchFacets;
    expect(newItem(APP_FILE, DEFAULT_APP_TEXT, ['searchFacets'])).toEqual({ type: 'field' });
    expect(newItem(APP_FILE, JSON.stringify({ ...value, searchFacets: facets.slice(1) }), ['searchFacets'])).toEqual({ type: 'site' });
    // Every built-in type used and a field facet too: field may repeat, a built-in one may not.
    const all = [...Object.keys(BUILT_IN_FIELDS).map((type) => ({ type })), { type: 'field', field: 'cm:title', label: { en: 'Title' } }];
    expect(newItem(APP_FILE, JSON.stringify({ searchFacets: all }), ['searchFacets'])).toEqual({ type: 'field' });
    expect(draftProblems(DEFAULT_APP_TEXT, draft(APP_FILE, ['searchFacets'], 'searchFacets[]', { type: 'site' }))).toEqual(['searchFacets[5] duplicate facet "site"']);
    expect(draftProblems(DEFAULT_APP_TEXT, draft(APP_FILE, ['searchFacets'], 'searchFacets[]', { type: 'field', field: 'cm:author', label: { en: 'Author' } }))).toEqual([]);
  });

  it('an empty skeleton is not valid, and says why', () => {
    for (const [file, text, into, pattern, list] of [
      [APP_FILE, DEFAULT_APP_TEXT, ['listings', 'columns'], 'listings.columns[]', 'listings.columns'],
      [APP_FILE, DEFAULT_APP_TEXT, ['searchForms'], 'searchForms[]', 'searchForms'],
      [FORMS_FILE, DEFAULT_FORMS_TEXT, ['groups'], 'groups[]', 'groups'],
      [FORMS_FILE, DEFAULT_FORMS_TEXT, ['groups', 0, 'properties'], 'groups[].properties[]', 'groups[].properties'],
    ] as const) {
      const value = newItem(file, text, [...into]);
      expect(list.length).toBeGreaterThan(0);
      expect(draftProblems(text, draft(file, [...into], pattern, value)).length, pattern).toBeGreaterThan(0);
    }
    expect(draftProblems(DEFAULT_APP_TEXT, draft(APP_FILE, ['listings', 'columns'], 'listings.columns[]', { property: '' }))).toEqual(['listings.columns[0] needs "property" as a prefixed name (prefix:name)']);
  });

  it('a map entry needs a key the client takes', () => {
    const entry = (key: string): Draft => ({ file: APP_FILE, mode: 'entry', into: ['theme'], pattern: 'theme.*', value: '#fff', key });
    expect(draftProblems(DEFAULT_APP_TEXT, entry(''))).toEqual(['A key is needed.']);
    expect(draftProblems(DEFAULT_APP_TEXT, entry('header-bg'))).toEqual(['theme.header-bg only CSS custom properties (--name) with string values are accepted']);
    expect(draftProblems(DEFAULT_APP_TEXT, entry('--header-bg'))).toEqual([]);
    expect(insertDraft(DEFAULT_APP_TEXT, entry('--header-bg')).text).toContain('"theme": {\n    "--header-bg": "#fff"\n  },');
  });

  it('asks for the required settings and the ones nearly always set; empty optional ones and defaults are left out', () => {
    expect(draftFields(app, 'listings.columns[]', { property: 'cm:x', format: 'date' }).map(([k]) => k)).toEqual(['property', 'label', 'views', 'format']);
    expect(draftFields(forms, 'groups[]', {}).map(([k]) => k)).toEqual(['id', 'label', 'appliesTo', 'properties']);
    expect(cleanDraft(app, 'listings.columns[]', { property: 'cm:x', label: {}, views: ['list'] })).toEqual({ property: 'cm:x' });
    expect(cleanDraft(app, 'listings.columns[]', { property: 'cm:x', label: { en: 'X' }, views: ['grid'] })).toEqual({ property: 'cm:x', label: { en: 'X' }, views: ['grid'] });
    expect(fillDraft(app, 'listings.columns[]', { property: 'cm:x' })).toEqual({ property: 'cm:x', label: {}, views: ['list'] });
    expect(cleanDraft(app, 'listings.columns[]', fillDraft(app, 'listings.columns[]', { property: 'cm:x' }))).toEqual({ property: 'cm:x' });
    expect(cleanDraft(app, 'searchForms[]', { id: '', label: {}, appliesTo: [], fields: [] })).toEqual({ id: '', label: {}, appliesTo: [], fields: [] });
  });
});

describe('where a name from the models goes', () => {
  it('a single model name: Use here, for the kind it expects only', () => {
    const text = '{ "listings": { "columns": [{ "property": "cm:title" }], "exclude": { "types": ["cm:thumbnail"] } } }';
    const [place] = places(APP_FILE, text, 'cm:title');
    expect(place).toMatchObject({ mode: 'set', path: ['listings', 'columns', 0, 'property'], label: 'Use here' });
    expect(placeFor(places(APP_FILE, text, 'cm:title'), property('cm:author'))).toEqual(place);
    expect(placeFor(places(APP_FILE, text, 'cm:title'), cls('cm:content'))).toBeUndefined();
  });

  it('a list of names: appended; types, aspects, members and prefixes each where they belong', () => {
    const appText = '{ "listings": { "columns": [{ "property": "cm:title", "appliesTo": ["cm:content"] }], "exclude": { "types": [], "aspects": [] } } }';
    expect(placeFor(places(APP_FILE, appText, '"types"'), cls('cm:content'))).toMatchObject({ mode: 'append', label: 'Add to types', path: ['listings', 'exclude', 'types'] });
    expect(placeFor(places(APP_FILE, appText, '"types"'), cls('cm:titled'))).toBeUndefined();
    expect(placeFor(places(APP_FILE, appText, '"types"'), property('cm:author'))).toBeUndefined();
    expect(placeFor(places(APP_FILE, appText, '"aspects"'), cls('cm:titled'))).toMatchObject({ mode: 'append', label: 'Add to aspects' });
    expect(placeFor(places(APP_FILE, appText, '"appliesTo"'), cls('cm:titled'))).toMatchObject({ mode: 'append', label: 'Add to appliesTo' });
    const formsText = '{ "hidden": [], "readOnlyAssociations": [], "aspects": { "addable": [] }, "autoGroups": { "excludePrefixes": [] } }';
    expect(placeFor(places(FORMS_FILE, formsText, '"hidden"'), property('cm:author'))).toMatchObject({ label: 'Add to hidden' });
    expect(placeFor(places(FORMS_FILE, formsText, '"hidden"'), association)).toMatchObject({ label: 'Add to hidden' });
    expect(placeFor(places(FORMS_FILE, formsText, '"hidden"'), cls('cm:titled'))).toBeUndefined();
    expect(placeFor(places(FORMS_FILE, formsText, '"readOnlyAssociations"'), association)).toMatchObject({ label: 'Add to readOnlyAssociations' });
    expect(placeFor(places(FORMS_FILE, formsText, '"readOnlyAssociations"'), property('cm:author'))).toBeUndefined();
    expect(placeFor(places(FORMS_FILE, formsText, '"addable"'), cls('cm:titled'))).toMatchObject({ label: 'Add to addable' });
    expect(placeFor(places(FORMS_FILE, formsText, '"addable"'), cls('cm:content'))).toBeUndefined();
    expect(placeFor(places(FORMS_FILE, formsText, '"excludePrefixes"'), cls('cm:titled'))).toMatchObject({ label: 'Add to excludePrefixes', expect: 'prefix' });
    expect(prefill(placeFor(places(FORMS_FILE, formsText, '"excludePrefixes"'), cls('cm:titled'))!, cls('cm:titled'), DICT)).toBe('cm');
  });

  it('a list of objects with a name: a draft of a new item, also from inside an item', () => {
    const text = JSON.stringify({ searchFacets: [{ type: 'site' }], listings: { columns: [{ property: 'cm:title', label: { en: 'T' } }], indicators: [] }, searchForms: [{ id: 'f', fields: [], columns: [] }] }, null, 2);
    expect(placeFor(places(APP_FILE, text, '"columns"'), property('cm:author'))).toMatchObject({ mode: 'item', path: ['listings', 'columns'], carrier: 'property', label: 'Add as column' });
    expect(placeFor(places(APP_FILE, text, '"T"'), property('cm:author'))).toMatchObject({ mode: 'item', path: ['listings', 'columns'] });
    expect(placeFor(places(APP_FILE, text, '"indicators"'), property('cm:author'))).toMatchObject({ label: 'Add as indicator', carrier: 'property' });
    // An aspect makes an indicator by aspect; a type makes none.
    expect(placeFor(places(APP_FILE, text, '"indicators"'), cls('cm:titled'))).toMatchObject({ mode: 'item', path: ['listings', 'indicators'], label: 'Add as indicator', carrier: 'aspect', expect: 'aspect' });
    expect(placeFor(places(APP_FILE, text, '"indicators"'), cls('cm:content'))).toBeUndefined();
    expect(placeFor(places(APP_FILE, text, '"searchFacets"'), property('cm:author'))).toMatchObject({ label: 'Add as facet', carrier: 'field' });
    expect(placeFor(places(APP_FILE, text, '"fields"'), property('cm:author'))).toMatchObject({ label: 'Add as search field', path: ['searchForms', 0, 'fields'] });
    expect(placeFor(places(APP_FILE, text, '"columns": []'), property('cm:author'))).toMatchObject({ label: 'Add as result column', path: ['searchForms', 0, 'columns'] });
    // A form has two lists of names: on its id it is not clear which.
    expect(placeFor(places(APP_FILE, text, '"id"'), property('cm:author'))).toBeUndefined();
    expect(placeFor(places(APP_FILE, text, '"columns"'), cls('cm:content'))).toBeUndefined();
    expect(placeFor(places(APP_FILE, text, '"columns"'), association)).toBeUndefined();
  });

  it('forms: a class in groups makes a group; a property inside a group goes to its properties', () => {
    expect(placeFor(places(FORMS_FILE, DEFAULT_FORMS_TEXT, '"groups"'), cls('cm:dublincore'))).toMatchObject({ mode: 'group', path: ['groups'], label: 'Add as group' });
    expect(placeFor(places(FORMS_FILE, DEFAULT_FORMS_TEXT, '"groups"'), property('cm:author'))).toBeUndefined();
    expect(placeFor(places(FORMS_FILE, DEFAULT_FORMS_TEXT, '"properties"'), property('cm:author'))).toMatchObject({ mode: 'item', path: ['groups', 0, 'properties'], label: 'Add to this group' });
    // On the group's id: a property goes to this group, a class makes a new group.
    expect(placeFor(places(FORMS_FILE, DEFAULT_FORMS_TEXT, '"general"'), property('cm:author'))).toMatchObject({ path: ['groups', 0, 'properties'] });
    expect(placeFor(places(FORMS_FILE, DEFAULT_FORMS_TEXT, '"general"'), cls('cm:dublincore'))).toMatchObject({ mode: 'group' });
    // In appliesTo a class is appended there.
    expect(placeFor(places(FORMS_FILE, DEFAULT_FORMS_TEXT, '"cm:folder"'), cls('cm:dublincore'))).toMatchObject({ mode: 'append', path: ['groups', 0, 'appliesTo'] });
    expect(places(FORMS_FILE, DEFAULT_FORMS_TEXT, '{', 0)).toEqual([]);
  });

  it('every place of the catalogue that takes a model name is offered', () => {
    const offered = new Set<string>();
    const walk = (file: ConfigFile) => {
      for (const [pattern, s] of Object.entries(CATALOGUES[file])) {
        if (s.kind.type === 'model' || s.kind.type === 'models') offered.add(`${file} ${pattern}`);
      }
    };
    walk(APP_FILE);
    walk(FORMS_FILE);
    const covered = new Set<string>();
    const appText = JSON.stringify({
      searchFacets: [{ type: 'field', field: 'cm:a', label: { en: 'A' } }],
      listings: { columns: [{ property: 'cm:a', appliesTo: ['cm:b'] }], indicators: [{ property: 'cm:a', appliesTo: ['cm:b'] }, { aspect: 'cm:m' }], exclude: { types: ['cm:c'], aspects: ['cm:d'] } },
      searchForms: [{ appliesTo: ['cm:e'], fields: [{ property: 'cm:f' }], columns: [{ property: 'cm:g', appliesTo: ['cm:h'] }] }],
    });
    const formsText = JSON.stringify({ groups: [{ appliesTo: ['cm:i'], properties: [{ name: 'cm:j' }] }], hidden: ['cm:k'], readOnlyAssociations: ['cm:n'], autoGroups: { excludePrefixes: ['x'] }, aspects: { addable: ['cm:l'] } });
    for (const [file, text] of [[APP_FILE, appText], [FORMS_FILE, formsText]] as const) {
      const tree = parseTree(text);
      for (let i = 0; i < text.length; i++) {
        for (const p of insertPlaces(file, text, locate(tree, i).path)) if (p.mode === 'set' || p.mode === 'append') covered.add(`${file} ${p.pattern}`);
      }
    }
    expect([...offered].filter((o) => !covered.has(o))).toEqual([]);
  });
});

describe('prefill: what the model knows', () => {
  const place = (file: ConfigFile, text: string, needle: string, row: Row) => placeFor(places(file, text, needle), row)!;
  const appText = JSON.stringify({ searchFacets: [], listings: { columns: [], indicators: [] }, searchForms: [{ id: 'f', fields: [] }] }, null, 2);

  it('a column: name, English label from the title, appliesTo from an aspect that defines it, date format', () => {
    const author = property('cm:author');
    expect(prefill(place(APP_FILE, appText, '"columns"', author), author, DICT)).toEqual({ property: 'cm:author', label: { en: 'Author' }, appliesTo: ['cm:author'] });
    const created = property('cm:created');
    expect(prefill(place(APP_FILE, appText, '"columns"', created), created, DICT)).toEqual({ property: 'cm:created', label: { en: 'Created Date' }, appliesTo: ['cm:auditable'], format: 'date' });
    // Defined by a type: names are exact, so the type chosen in the browser, not the parent that defines it.
    const name = { ...property('cm:name'), selected: 'cm:content' };
    expect(prefill(place(APP_FILE, appText, '"columns"', name), name, DICT)).toEqual({ property: 'cm:name', label: { en: 'Name' }, appliesTo: ['cm:content'] });
  });

  it('without a title the label is the local name; a search field gets a date range for a date', () => {
    const untitled: Row = { kind: 'property', name: 'my:caseNo', title: '', dataType: 'd:text', definedBy: 'my:case', selected: 'my:case' };
    expect(prefill(place(APP_FILE, appText, '"searchFacets"', untitled), untitled, DICT)).toEqual({ type: 'field', field: 'my:caseNo', label: { en: 'caseNo' } });
    expect(prefill(place(APP_FILE, appText, '"columns"', untitled), untitled, DICT)).toEqual({ property: 'my:caseNo', label: { en: 'caseNo' }, appliesTo: ['my:case'] });
    const created = property('cm:created');
    expect(prefill(place(APP_FILE, appText, '"fields"', created), created, DICT)).toEqual({ id: 'created', property: 'cm:created', label: { en: 'Created Date' }, widget: 'dateRange' });
  });

  it('an indicator of a boolean gets an entry for true; other indicators are left for the values', () => {
    const versionable: Row = { kind: 'property', name: 'cm:autoVersion', title: 'Auto Version', dataType: 'd:boolean', definedBy: 'cm:versionable', selected: 'cm:versionable' };
    expect(prefill(place(APP_FILE, appText, '"indicators"', versionable), versionable, DICT)).toMatchObject({ property: 'cm:autoVersion', values: { true: { label: { en: 'Auto Version' }, icon: 'check' } } });
  });

  it('an indicator by aspect: the aspect and an English label from its title, nothing of the property form; the guard takes it', () => {
    const versionable = cls('cm:versionable');
    const value = prefill(place(APP_FILE, appText, '"indicators"', versionable), versionable, DICT) as { label: object };
    expect(value).toEqual({ aspect: 'cm:versionable', label: { en: DICT.classes.get('cm:versionable')!.title } });
    const draft: Draft = { file: APP_FILE, mode: 'item', into: ['listings', 'indicators'], pattern: 'listings.indicators[]', value: fillDraft(CATALOGUES[APP_FILE], 'listings.indicators[]', value), key: '' };
    expect(draftFields(CATALOGUES[APP_FILE], draft.pattern, draft.value).map(([k]) => k)).toEqual(['views', 'aspect', 'label', 'icon', 'tone']);
    expect(draftProblems(appText, draft)).toEqual([]);
    // No icon until one is chosen (a text chip); tone at its default is left out.
    expect(draft.value).toEqual({ aspect: 'cm:versionable', label: value.label, views: ['list'], tone: 'neutral' });
    expect(JSON.parse(insertDraft(appText, draft).text).listings.indicators).toEqual([{ aspect: 'cm:versionable', label: value.label }]);
    // Without a title: the local name.
    const untitled: Row = { kind: 'aspect', name: 'acme:shared', title: '', definedBy: 'acme:shared', selected: 'acme:shared' };
    expect(prefill(place(APP_FILE, appText, '"indicators"', untitled), untitled, DICT)).toEqual({ aspect: 'acme:shared', label: { en: 'shared' } });
  });

  it('a new indicator starts by property value and switches to by aspect and back, keeping what both forms share', () => {
    const app = CATALOGUES[APP_FILE];
    const start = fillDraft(app, 'listings.indicators[]', newItem(APP_FILE, appText, ['listings', 'indicators']));
    expect(start).toEqual({ property: '', values: {}, views: ['list'] });
    const byAspect = reshape(app, 'listings.indicators[]', { ...(start as object), views: ['grid'] }, 'by aspect');
    expect(byAspect).toEqual({ views: ['grid'], aspect: '', label: {}, tone: 'neutral' });
    // An unknown form changes nothing.
    expect(reshape(app, 'listings.indicators[]', byAspect, 'by colour')).toBe(byAspect);
    expect(reshape(app, 'listings.indicators[]', byAspect, 'toString')).toBe(byAspect);
    expect(reshape(app, 'listings.indicators[]', byAspect, 'by property value')).toEqual({ views: ['grid'], property: '', values: {} });
    const draft: Draft = { file: APP_FILE, mode: 'item', into: ['listings', 'indicators'], pattern: 'listings.indicators[]', value: byAspect, key: '' };
    expect(draftProblems(appText, draft).length).toBeGreaterThan(0);
    expect(draftProblems(appText, { ...draft, value: { ...(byAspect as object), aspect: 'cm:titled', label: { en: 'Titled' } } })).toEqual([]);
  });

  it('an optional choice without a default starts at "(none)" in a draft: an indicator value\'s icon, a column\'s format', () => {
    expect(fillDraft(app, 'listings.indicators[].values.*', initial(app, 'listings.indicators[].values.*'))).toEqual({ label: {}, tone: 'neutral' });
    expect(noneChoice(app['listings.indicators[].icon'])).toBe(true);
    expect(noneChoice(app['listings.columns[].format'])).toBe(true);
    expect(noneChoice(app['listings.indicators[].tone'])).toBe(false);
    expect(noneChoice(app['auth.type'])).toBe(false);
  });

  it('a group from an aspect: id, label, appliesTo and the properties the aspect defines itself', () => {
    const dublin = cls('cm:dublincore');
    const value = prefill(place(FORMS_FILE, DEFAULT_FORMS_TEXT, '"groups"', dublin), dublin, DICT) as { id: string; label: object; appliesTo: string[]; properties: { name: string }[] };
    expect(value).toMatchObject({ id: 'dublincore', label: { en: DICT.classes.get('cm:dublincore')!.title }, appliesTo: ['cm:dublincore'] });
    expect(value.properties).toEqual(DICT.classes.get('cm:dublincore')!.properties.map((p) => ({ name: p.name })));
    expect(value.properties.length).toBeGreaterThan(3);
    const draft: Draft = { file: FORMS_FILE, mode: 'item', into: ['groups'], pattern: 'groups[]', value, key: '' };
    expect(draftProblems(DEFAULT_FORMS_TEXT, draft)).toEqual([]);
  });

  it('a property for a group is its name only: the client shows the repository\'s title', () => {
    const author = property('cm:author');
    expect(prefill(place(FORMS_FILE, DEFAULT_FORMS_TEXT, '"properties"', author), author, DICT)).toEqual({ name: 'cm:author' });
  });
});

describe('missing: the settings the client knows that the text does not have', () => {
  const paths = (file: ConfigFile, text: string) => missing(file, text).map((m) => pathText(m.path));
  const FIXED = (file: ConfigFile) => Object.keys(CATALOGUES[file]).filter((p) => p && !/\[\]|\*/.test(p));
  const has = (text: string, pattern: string) => nodeAt(parseTree(text), pattern.split('.')) !== undefined;

  it('an absent object is listed alone, not what is under it', () => {
    const found = paths(APP_FILE, '{ "appName": "Old" }');
    expect(found).toContain('upload');
    expect(found).toContain('roots');
    expect(found.filter((p) => p.startsWith('upload.') || p.startsWith('roots.'))).toEqual([]);
    expect(found).not.toContain('appName');
    // Catalogue order.
    expect(found.slice(0, 3)).toEqual(['logoText', 'logoUrl', 'languages']);
  });

  it('a present object lists its absent settings, through present objects', () => {
    expect(paths(APP_FILE, '{ "upload": { "exclude": [] }, "listings": { "exclude": { "types": [] } } }').filter((p) => /^(upload|listings)/.test(p)))
      .toEqual(['listings.columns', 'listings.indicators', 'listings.exclude.aspects', 'upload.maxSizeMb']);
  });

  it('never lists settings of list items or map entries', () => {
    const app = { theme: {}, searchFacets: [{}], listings: { columns: [{}], indicators: [{ values: { a: {} } }] }, searchForms: [{ fields: [{}] }] };
    const all = [...missing(APP_FILE, JSON.stringify(app)), ...missing(FORMS_FILE, JSON.stringify({ groups: [{ properties: [{ options: {} }] }] }))];
    expect(all.length).toBeGreaterThan(0);
    expect(all.filter((m) => /\[\]|\*/.test(m.pattern) || m.path.some((s) => typeof s === 'number'))).toEqual([]);
  });

  it('a required setting without a default needs your input; one with a default the client takes is writable', () => {
    const found = missing(APP_FILE, '{ "auth": { "type": "oidc", "oidc": { "scope": "openid" } }, "upload": {} }');
    expect(found.filter((m) => pathText(m.path).startsWith('auth.')).map((m) => [pathText(m.path), m.writable]))
      .toEqual([['auth.oidc.issuer', false], ['auth.oidc.clientId', false], ['auth.oidc.logout', false]]);
    expect(found.find((m) => pathText(m.path) === 'upload.maxSizeMb')?.writable).toBe(true);
  });

  it('an optional setting without a default is not listed: auth.oidc for basic login', () => {
    expect(paths(APP_FILE, '{ "auth": { "type": "basic" } }').filter((p) => p.startsWith('auth'))).toEqual([]);
    expect(paths(APP_FILE, '{}')).toContain('auth');
  });

  it('nothing for the default documents (Start from defaults)', () => {
    expect(missing(APP_FILE, DEFAULT_APP_TEXT)).toEqual([]);
    expect(missing(FORMS_FILE, DEFAULT_FORMS_TEXT)).toEqual([]);
  });

  it('nothing for an empty text, invalid JSON or a root that is not an object', () => {
    for (const text of ['', '   ', '{ "appName": ', '[]', '"x"', 'null']) expect(missing(APP_FILE, text)).toEqual([]);
  });

  it('every writable entry adds no warning, alone and all together; then every setting with a default is there', () => {
    for (const [file, defaults] of [[APP_FILE, DEFAULT_APP_TEXT], [FORMS_FILE, DEFAULT_FORMS_TEXT]] as const) {
      for (const text of ['{}', defaults]) {
        for (const m of missing(file, text).filter((m) => m.writable)) {
          expect(clientWarnings(file, JSON.parse(setValue(text, m.path, CATALOGUES[file][m.pattern].default).text)), `${file} ${pathText(m.path)}`).toEqual([]);
        }
      }
      const all = addDefaults(file, '{}');
      expect(clientWarnings(file, JSON.parse(all.text))).toEqual([]);
      expect(all.added.length).toBeGreaterThan(0);
      expect(missing(file, all.text).filter((m) => m.writable || CATALOGUES[file][m.pattern].default !== undefined)).toEqual([]);
      // Every fixed setting with a default is there, unless it is under an object that has none and is not there.
      const under = (p: string) => p.split('.').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('.'));
      for (const p of FIXED(file).filter((p) => CATALOGUES[file][p].default !== undefined && under(p).every((q) => has(all.text, q)))) {
        expect(has(all.text, p), `${file} ${p}`).toBe(true);
      }
      expect(all.left).toEqual(missing(file, all.text).map((m) => pathText(m.path)));
    }
  });

  it('add all keeps the text that was there byte for byte and names what it added and what is left', () => {
    const text = '{\r\n\t"appName":"Old" ,\r\n\t"auth": { "type": "basic" }\r\n}';
    const all = addDefaults(APP_FILE, text);
    expect(all.text.startsWith('{\r\n\t"appName":"Old" ,\r\n\t"auth": { "type": "basic" }')).toBe(true);
    expect(all.added).toEqual(paths(APP_FILE, text));
    expect(all.left).toEqual([]);
  });
});
