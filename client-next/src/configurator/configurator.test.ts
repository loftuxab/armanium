import shippedApp from './shipped/app.config.json?raw';
import shippedForms from './shipped/forms.config.json?raw';
import sampleForms from './shipped/forms.config.sample.json?raw';
import indexHtml from '../../index.html?raw';
import { describe, expect, it } from 'vitest';
import builtin from './builtinModels.json';
import { clientWarnings, parseJson } from './check';
import { DEFAULT_APP_TEXT, DEFAULT_FORMS_TEXT } from './defaults';
import { fromApi, lineage, mergeModels, type ModelSet } from './models';
import { APP_FILE, checkReferences, findReferences, FORMS_FILE } from './references';

const json = (text: string) => JSON.parse(text) as unknown;
const BUILT_IN = mergeModels([{ source: 'built-in', set: builtin as ModelSet }]);
const check = (app: unknown, forms: unknown, dict = BUILT_IN) => checkReferences(findReferences(app, forms), dict);

describe('default texts', () => {
  it('parse without a warning from the client or the reference check', () => {
    expect(clientWarnings(APP_FILE, json(DEFAULT_APP_TEXT))).toEqual([]);
    expect(clientWarnings(FORMS_FILE, json(DEFAULT_FORMS_TEXT))).toEqual([]);
    expect(check(json(DEFAULT_APP_TEXT), json(DEFAULT_FORMS_TEXT))).toEqual([]);
  });

  it('hold the shipped files: every key of app.config.json with its value, the forms config as it is', () => {
    expect(json(DEFAULT_APP_TEXT)).toMatchObject(json(shippedApp) as object);
    expect(Object.keys(json(DEFAULT_APP_TEXT) as object)).toEqual(expect.arrayContaining(['listings', 'searchForms', 'auth', 'rules', 'classification']));
    expect(DEFAULT_FORMS_TEXT).toBe(shippedForms.trimEnd() + '\n');
  });
});

describe('parseJson', () => {
  it('gives the syntax error, and skips a byte order mark as the client does', () => {
    expect(parseJson('\uFEFF{"a":1}')).toEqual({ ok: true, value: { a: 1 } });
    const broken = parseJson('{"a":');
    expect(broken.ok).toBe(false);
    expect(!broken.ok && broken.error).toMatch(/JSON/);
  });
});

describe('findReferences', () => {
  it('finds every name in every key that refers to the model, with its path and kind', () => {
    const app = {
      searchFacets: [{ type: 'site' }, { type: 'field', field: 'a:facet' }, { type: 'field', field: 'TAG' }],
      listings: {
        columns: [{ property: 'a:col', appliesTo: ['a:colType'] }],
        indicators: [{ property: 'a:ind', appliesTo: ['a:indAspect'] }, { aspect: 'a:indMarker' }],
        exclude: { types: ['a:exType'], aspects: ['a:exAspect'] },
      },
      searchForms: [{
        appliesTo: ['a:formType'],
        fields: [{ property: 'a:field' }, { property: 'cm:content.mimetype' }],
        columns: [{ property: 'a:formCol', appliesTo: ['a:formColType'] }],
      }],
      sites: { createGroup: 'GROUP_x:y' },
    };
    const forms = {
      groups: [{ appliesTo: ['a:groupType'], properties: [{ name: 'a:groupProp' }] }],
      hidden: ['a:hidden'],
      readOnlyAssociations: ['a:assoc'],
      autoGroups: { excludePrefixes: ['a'] },
      aspects: { addable: ['a:addable'] },
    };
    expect(findReferences(app, forms).map((r) => [r.file, r.path, r.kind, r.name])).toEqual([
      [APP_FILE, 'searchFacets[1].field', 'property', 'a:facet'],
      [APP_FILE, 'listings.columns[0].property', 'property', 'a:col'],
      [APP_FILE, 'listings.columns[0].appliesTo[0]', 'class', 'a:colType'],
      [APP_FILE, 'listings.indicators[0].property', 'property', 'a:ind'],
      [APP_FILE, 'listings.indicators[0].appliesTo[0]', 'class', 'a:indAspect'],
      [APP_FILE, 'listings.indicators[1].aspect', 'aspect', 'a:indMarker'],
      [APP_FILE, 'listings.exclude.types[0]', 'type', 'a:exType'],
      [APP_FILE, 'listings.exclude.aspects[0]', 'aspect', 'a:exAspect'],
      [APP_FILE, 'searchForms[0].appliesTo[0]', 'type', 'a:formType'],
      [APP_FILE, 'searchForms[0].fields[0].property', 'property', 'a:field'],
      [APP_FILE, 'searchForms[0].fields[1].property', 'property', 'cm:content'],
      [APP_FILE, 'searchForms[0].columns[0].property', 'property', 'a:formCol'],
      [APP_FILE, 'searchForms[0].columns[0].appliesTo[0]', 'class', 'a:formColType'],
      [FORMS_FILE, 'groups[0].appliesTo[0]', 'class', 'a:groupType'],
      [FORMS_FILE, 'groups[0].properties[0].name', 'property', 'a:groupProp'],
      [FORMS_FILE, 'hidden[0]', 'member', 'a:hidden'],
      [FORMS_FILE, 'readOnlyAssociations[0]', 'association', 'a:assoc'],
      [FORMS_FILE, 'autoGroups.excludePrefixes[0]', 'prefix', 'a'],
      [FORMS_FILE, 'aspects.addable[0]', 'aspect', 'a:addable'],
    ]);
  });

  it('skips what is not a file of objects', () => {
    expect(findReferences([], 'x')).toEqual([]);
    expect(findReferences({ listings: { columns: 'x' }, searchForms: [7] }, { groups: {}, hidden: [7] })).toEqual([]);
  });
});

describe('checkReferences', () => {
  it('names the missing name and where it is used', () => {
    expect(check({ listings: { columns: [{ property: 'cm:name' }, { property: 'cm:nope' }] } }, {})).toEqual([
      { file: APP_FILE, path: 'listings.columns[1].property', message: '"cm:nope" is not a property of the loaded models' },
    ]);
  });

  it('cannot verify, so does not warn about, names of a known namespace with no loaded class (the system model)', () => {
    expect(BUILT_IN.namespaces.has('sys')).toBe(true);
    const app = { listings: { exclude: { types: ['sys:base'], aspects: ['sys:hidden', 'sys:temporary'] }, columns: [{ property: 'sys:locale' }, { property: 'sys:node-dbid' }] } };
    expect(check(app, { hidden: ['sys:node-uuid'] })).toEqual([]);
    // Still warned: an unknown prefix, and a missing name in a namespace that has classes.
    expect(check({ listings: { exclude: { aspects: ['zz:hidden', 'cm:hiddenNot'] } } }, {}).map((f) => f.message)).toEqual([
      '"zz:hidden": no model with prefix "zz" is loaded',
      '"cm:hiddenNot" is not an aspect of the loaded models',
    ]);
  });

  it('checks an indicator\'s aspect: an aspect of the loaded models, not a type', () => {
    const indicators = [{ aspect: 'cm:versionable', label: { en: 'V' } }, { aspect: 'cm:nope', label: { en: 'N' } }, { aspect: 'cm:content', label: { en: 'C' } }, { aspect: 'acme:shared', label: { en: 'S' } }];
    expect(check({ listings: { indicators } }, {})).toEqual([
      { file: APP_FILE, path: 'listings.indicators[1].aspect', message: '"cm:nope" is not an aspect of the loaded models' },
      { file: APP_FILE, path: 'listings.indicators[2].aspect', message: '"cm:content" is a type, not an aspect' },
      { file: APP_FILE, path: 'listings.indicators[3].aspect', message: '"acme:shared": no model with prefix "acme" is loaded' },
    ]);
  });

  it('says when no model has the prefix', () => {
    expect(check({}, { aspects: { addable: ['acme:x'] }, autoGroups: { excludePrefixes: ['acme', 'cm'] } })).toEqual([
      { file: FORMS_FILE, path: 'autoGroups.excludePrefixes[0]', message: 'no model with prefix "acme" is loaded' },
      { file: FORMS_FILE, path: 'aspects.addable[0]', message: '"acme:x": no model with prefix "acme" is loaded' },
    ]);
  });

  it('says when a name is of another kind', () => {
    expect(check({ listings: { exclude: { types: ['cm:titled'], aspects: ['cm:content'] } } }, { hidden: ['cm:attachments', 'cm:titled'] }).map((f) => f.message)).toEqual([
      '"cm:titled" is an aspect, not a type',
      '"cm:content" is a type, not an aspect',
      '"cm:titled" is an aspect, not a property or association',
    ]);
    expect(check({}, { readOnlyAssociations: ['cm:references', 'cm:title', 'cm:contains', 'cm:nope'] }).map((f) => f.message)).toEqual([
      '"cm:title" is a property, not a peer association',
      '"cm:contains" is a child association, not a peer association',
      '"cm:nope" is not a peer association of the loaded models',
    ]);
  });

  it('finds the shipped files clean, and in the sample only the names of the test model', () => {
    expect(check(json(shippedApp), json(shippedForms))).toEqual([]);
    const sample = check({}, json(sampleForms));
    expect(sample.length).toBeGreaterThan(0);
    for (const f of sample) expect(f.message).toMatch(/^"loftux:\w+": no model with prefix "loftux" is loaded$/);
  });
});

describe('models', () => {
  const set = (name: string, title: string): ModelSet => ({
    namespaces: { a: 'urn:a' },
    classes: [{ name, kind: 'type', title, parent: 'cm:content', properties: [{ name: `${name}Prop`, title: '', dataType: 'd:text', multiple: false }], associations: [] }],
  });

  it('merges sources; a later source replaces the same class of an earlier one', () => {
    const dict = mergeModels([
      { source: 'built-in', set: builtin as ModelSet },
      { source: 'repository', set: set('a:doc', 'From the repository') },
      { source: 'a.xml', set: set('a:doc', 'From the file') },
    ]);
    expect(dict.classes.get('a:doc')).toMatchObject({ title: 'From the file', source: 'a.xml', uri: 'urn:a' });
    expect(dict.properties.get('a:docProp')).toMatchObject({ cls: 'a:doc', source: 'a.xml' });
    expect(dict.properties.get('cm:name')).toMatchObject({ cls: 'cm:cmobject', source: 'built-in' });
    expect(dict.namespaces.get('a')).toBe('urn:a');
    expect(lineage(dict, 'a:doc').map((c) => c.name)).toEqual(['a:doc', 'cm:content', 'cm:cmobject']);
  });

  it('keeps of the API lists only what each class defines itself', () => {
    const model = { namespaceUri: 'urn:a', namespacePrefix: 'a' };
    const result = fromApi([
      { id: 'a:base', title: 'Base', model, properties: [{ id: 'a:one', dataType: 'd:text' }] },
      { id: 'a:sub', parentId: 'a:base', model, properties: [{ id: 'a:one', dataType: 'd:text' }, { id: 'a:two', title: 'Two', dataType: 'd:int', isMultiValued: true }],
        associations: [{ id: 'a:kids', isChild: true, target: { cls: 'cm:content' } }] },
    ], []);
    expect(result).toEqual({ namespaces: { a: 'urn:a' }, classes: [
      { name: 'a:base', kind: 'type', title: 'Base', parent: null, properties: [{ name: 'a:one', title: '', dataType: 'd:text', multiple: false }], associations: [] },
      { name: 'a:sub', kind: 'type', title: '', parent: 'a:base', properties: [{ name: 'a:two', title: 'Two', dataType: 'd:int', multiple: true }],
        associations: [{ name: 'a:kids', title: '', target: 'cm:content', child: true }] },
    ] });
  });

  it('the built-in snapshot has the stock classes and only built-in namespaces', () => {
    expect(BUILT_IN.classes.get('cm:content')?.kind).toBe('type');
    expect(BUILT_IN.classes.get('cm:titled')?.kind).toBe('aspect');
    expect(BUILT_IN.properties.get('cm:name')?.cls).toBe('cm:cmobject');
    for (const uri of BUILT_IN.namespaces.values()) expect(uri).toMatch(/^http:\/\/www\.alfresco\.org\/model\//);
    // Optional modules are left out, even under the alfresco.org URI.
    expect(BUILT_IN.namespaces.has('od')).toBe(false);
    expect([...BUILT_IN.classes.keys(), ...BUILT_IN.properties.keys(), ...BUILT_IN.associations.keys()].filter((n) => n.startsWith('od:'))).toEqual([]);
    for (const name of BUILT_IN.classes.keys()) expect(BUILT_IN.namespaces.has(name.split(':')[0])).toBe(true);
  });
});

describe('the client never imports the configurator', () => {
  // Every source of the client by its path from the project root, read as text. Tests are not part of the client: they
  // may read src/configurator/shipped/.
  const all = import.meta.glob(['/src/**/*.ts', '/src/**/*.tsx', '!/src/configurator/**', '!/src/**/*.test.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
  // The client's entry is the module script index.html loads.
  const entry = indexHtml.match(/<script type="module" src="([^"]+)"/)![1];
  const sources = Object.entries(all).filter(([path]) => path === entry || /^\/src\/(core|custom)\//.test(path));
  // Static imports and re-exports (`from '…'`), side-effect imports (`import '…'`) and dynamic `import('…')`.
  const specifiers = (code: string) => [...code.matchAll(/\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1] ?? m[2]);

  it('finds the entry and the core sources, and reads their import specifiers', () => {
    expect(entry).toBe('/src/main.tsx');
    expect(sources.some(([path]) => path === entry)).toBe(true);
    expect(sources.length).toBeGreaterThan(100);
    expect(specifiers("import a from './a';\nexport { b } from \"../b\";\nimport './c.css';\nconst d = import('./d');")).toEqual(['./a', '../b', './c.css', './d']);
  });

  it('has no import from the configurator in the entry, src/core or src/custom', () => {
    const offending = sources.flatMap(([path, code]) => specifiers(code).filter((s) => /configurator/i.test(s)).map((s) => `${path}: ${s}`));
    expect(offending).toEqual([]);
  });
});
