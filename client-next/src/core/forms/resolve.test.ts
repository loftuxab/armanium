import { describe, expect, it } from 'vitest';
import type { AssociationDefinition, ClassDefinition, PropertyDefinition } from '../api/model';
import { DEFAULT_FORMS_CONFIG, parseFormsConfig, type FormsConfig } from './formsConfig';
import {
  changedValues, isChanged, refusedField, resolveForm, toApiValue, toDay, toFormValue, toLocalDateTime, validateValue,
  type FormField, type FormModel, type FormNode,
} from './resolve';

// Definitions as ACS 26.1 answers GET /types/{id} and GET /aspects/{id} (see the API facts of M4).
const prop = (id: string, dataType: string, more: Partial<PropertyDefinition> = {}): PropertyDefinition => ({
  id, title: id.split(':')[1], dataType, isMultiValued: false, isMandatory: false, isMandatoryEnforced: false, isProtected: false, ...more,
});
const NAME = prop('cm:name', 'd:text', {
  title: 'Name', isMandatory: true,
  constraints: [{ id: 'cm:filename', type: 'REGEX', parameters: { requiresMatch: false, expression: '(.*[\\"\\*\\\\\\>\\<\\?\\/\\:\\|]+.*)|(.*[\\.]?.*[\\.]+$)|(.*[ ]+$)' } }],
});
const cls = (id: string, title: string, properties: PropertyDefinition[], parentId: string | null = null, associations: AssociationDefinition[] = []): ClassDefinition =>
  ({ id, title, parentId, properties, mandatoryAspects: [], associations });

const CLASSES: Record<string, ClassDefinition> = Object.fromEntries([
  cls('sys:base', 'Base', []),
  cls('cm:cmobject', 'Object', [NAME], 'sys:base'),
  cls('cm:content', 'Content', [NAME], 'cm:cmobject'),
  cls('cm:folder', 'Folder', [NAME], 'cm:cmobject'),
  cls('loftux:document', 'Loftux Document', [NAME, prop('loftux:documentNumber', 'd:text'), prop('loftux:summary', 'd:mltext')], 'cm:content'),
  cls('cm:titled', 'Titled', [prop('cm:title', 'd:mltext', { title: 'Title' }), prop('cm:description', 'd:mltext', { title: 'Description' })]),
  cls('cm:auditable', 'Auditable', [prop('cm:creator', 'd:text', { isProtected: true })]),
  cls('loftux:identification', 'Identification', [
    prop('loftux:refNumber', 'd:text', { title: 'Reference number', isMandatory: true, constraints: [{ id: 'r', type: 'REGEX', description: 'Like ABC-2026-001', parameters: { requiresMatch: true, expression: '^[A-Z]{3}-[0-9]{4}-[0-9]{3}$' } }] }),
    prop('loftux:docStatus', 'd:text', { constraints: [{ id: 's', type: 'LIST', parameters: { allowedValues: ['Draft', 'InReview'], caseSensitive: true, sorted: false } }] }),
    prop('loftux:shortCode', 'd:text', { constraints: [{ id: 'l', type: 'LENGTH', parameters: { maxLength: 8, minLength: 3 } }] }),
    prop('loftux:contactEmail', 'd:text'),
    prop('loftux:keywords', 'd:text', { isMultiValued: true }),
    prop('loftux:systemId', 'd:text', { isProtected: true }),
  ]),
  cls('loftux:measures', 'Measures', [
    prop('loftux:pageCount', 'd:int'),
    prop('loftux:rating', 'd:float', { constraints: [{ id: 'm', type: 'MINMAX', parameters: { minValue: 1.0, maxValue: 5.0 } }] }),
  ]),
  cls('loftux:dates', 'Dates and flags', [
    prop('loftux:effectiveDate', 'd:date'), prop('loftux:approvedAt', 'd:datetime'), prop('loftux:internalOnly', 'd:boolean'),
    prop('loftux:remarks', 'd:mltext'), prop('loftux:link', 'd:noderef'),
  ]),
].map((c) => [c.id, c]));

const chain = (type: string): string[] => {
  const ids: string[] = [];
  for (let id: string | null = type; id; id = CLASSES[id]?.parentId ?? null) ids.push(id);
  return ids;
};
const model = (node: FormNode): FormModel => ({ typeChain: chain(node.nodeType), classes: CLASSES });
const doc = (over: Partial<FormNode> = {}): FormNode => ({
  name: 'a.txt', nodeType: 'loftux:document', aspectNames: ['cm:titled', 'cm:auditable', 'loftux:identification'], properties: {}, ...over,
});
const resolve = (node: FormNode, config: FormsConfig = DEFAULT_FORMS_CONFIG, language: 'en' | 'sv' = 'en') =>
  resolveForm(node, model(node), config, language);
const shape = (node: FormNode, config?: FormsConfig) => resolve(node, config).map((g) => [g.label, g.fields.map((f) => f.name)]);
const fieldOf = (node: FormNode, name: string, config?: FormsConfig): FormField =>
  resolve(node, config).flatMap((g) => g.fields).find((f) => f.name === name)!;

describe('resolveForm: groups', () => {
  it('applies a group for cm:content to a subtype, then auto groups for the type and non-excluded aspects', () => {
    expect(shape(doc())).toEqual([
      ['General', ['cm:name', 'cm:title', 'cm:description']],
      ['Loftux Document', ['loftux:documentNumber', 'loftux:summary']],
      ['Identification', ['loftux:refNumber', 'loftux:docStatus', 'loftux:shortCode', 'loftux:contactEmail', 'loftux:keywords', 'loftux:systemId']],
    ]);
  });

  it('matches groups by aspect, and a group naming an aspect or type covers it (no auto group)', () => {
    const config: FormsConfig = {
      ...DEFAULT_FORMS_CONFIG,
      groups: [...DEFAULT_FORMS_CONFIG.groups, { id: 'ids', label: { en: 'Ids', sv: 'Id' }, appliesTo: ['loftux:identification'], properties: [{ name: 'loftux:refNumber' }] }],
    };
    expect(shape(doc(), config)).toEqual([
      ['General', ['cm:name', 'cm:title', 'cm:description']],
      ['Ids', ['loftux:refNumber']],
      ['Loftux Document', ['loftux:documentNumber', 'loftux:summary']],
    ]);
    // Not applied to a folder.
    expect(shape(doc({ nodeType: 'cm:folder', aspectNames: [] }), config)).toEqual([['General', ['cm:name', 'cm:title', 'cm:description']]]);
  });

  it('leaves out hidden properties and excluded namespaces; a property shows once', () => {
    const config: FormsConfig = { ...DEFAULT_FORMS_CONFIG, hidden: ['cm:description', 'loftux:systemId'], autoGroups: { excludePrefixes: ['sys', 'cm', 'loftux'] } };
    expect(shape(doc(), config)).toEqual([['General', ['cm:name', 'cm:title']]]);
    const twice: FormsConfig = { ...DEFAULT_FORMS_CONFIG, groups: [...DEFAULT_FORMS_CONFIG.groups, { id: 'again', appliesTo: ['cm:content'], properties: [{ name: 'cm:name' }, { name: 'loftux:documentNumber' }] }] };
    expect(shape(doc({ aspectNames: [] }), twice)).toEqual([
      ['General', ['cm:name', 'cm:title', 'cm:description']],
      ['again', ['loftux:documentNumber']],
      ['Loftux Document', ['loftux:summary']],
    ]);
  });

  it('shows a configured property without a definition read-only, only when the node has a value', () => {
    const config: FormsConfig = { ...DEFAULT_FORMS_CONFIG, groups: [{ id: 'g', appliesTo: ['cm:content'], properties: [{ name: 'x:byCode' }] }] };
    expect(shape(doc({ aspectNames: [] }), config)).toEqual([['Loftux Document', ['loftux:documentNumber', 'loftux:summary']]]);
    const f = fieldOf(doc({ aspectNames: [], properties: { 'x:byCode': 'A1' } }), 'x:byCode', config);
    expect(f).toMatchObject({ readOnly: true, label: 'x:byCode', dataType: '' });
  });

  it('labels: config for the language, else the repository title, else the name', () => {
    const config: FormsConfig = { ...DEFAULT_FORMS_CONFIG, groups: [{ id: 'g', label: { sv: 'Grupp' }, appliesTo: ['cm:content'], properties: [{ name: 'cm:title', label: { sv: 'Rubrik' } }, { name: 'cm:description' }] }] };
    const [sv] = resolve(doc(), config, 'sv');
    expect([sv.label, ...sv.fields.map((f) => f.label)]).toEqual(['Grupp', 'Rubrik', 'Description']);
    const [en] = resolve(doc(), config, 'en');
    expect([en.label, en.fields[0].label]).toEqual(['Grupp', 'Title']);
  });

  it('puts peer associations in the group of their class, after its fields: inherited ones once, hidden and excluded ones not', () => {
    const assoc = (id: string, title: string, targetClass: string, isMany: boolean): AssociationDefinition => ({ id, title, targetClass, isMany, isProtected: false });
    const owner = assoc('acme:owner', 'Owner', 'cm:person', false);
    const classes = {
      ...CLASSES,
      'acme:case': cls('acme:case', 'Case', [NAME], 'cm:content', [owner]),
      'acme:subcase': cls('acme:subcase', 'Subcase', [NAME], 'acme:case', [owner, assoc('acme:extra', 'Extra', 'cm:content', true)]),
      'loftux:related': cls('loftux:related', 'Related items', [], null, [
        assoc('loftux:relatedDocuments', 'Related documents', 'cm:content', true), assoc('loftux:responsible', '', 'cm:person', false),
      ]),
    };
    const node = doc({ nodeType: 'acme:subcase', aspectNames: ['loftux:related'] });
    const form = (config: FormsConfig = DEFAULT_FORMS_CONFIG) =>
      resolveForm(node, { typeChain: ['acme:subcase', 'acme:case', 'cm:content', 'cm:cmobject', 'sys:base'], classes }, config, 'en')
        .map((g) => [g.label, g.fields.length, g.associations.map((a) => a.label)]);
    expect(form()).toEqual([
      ['General', 3, []],
      ['Subcase', 0, ['Extra']],
      ['Case', 0, ['Owner']],
      ['Related items', 0, ['Related documents', 'loftux:responsible']],
    ]);
    expect(form({ ...DEFAULT_FORMS_CONFIG, hidden: ['loftux:relatedDocuments', 'acme:extra'] })).toEqual([
      ['General', 3, []], ['Case', 0, ['Owner']], ['Related items', 0, ['loftux:responsible']],
    ]);
    expect(form({ ...DEFAULT_FORMS_CONFIG, autoGroups: { excludePrefixes: ['sys', 'cm', 'loftux'] } })).toEqual([
      ['General', 3, []], ['Subcase', 0, ['Extra']], ['Case', 0, ['Owner']],
    ]);
    // Read-only by config, in whatever group shows it; one the model protects stays so.
    const locked = (config: FormsConfig) => resolveForm(node, { typeChain: ['acme:subcase', 'acme:case', 'cm:content', 'cm:cmobject', 'sys:base'], classes: { ...classes, 'acme:case': cls('acme:case', 'Case', [NAME], 'cm:content', [{ ...owner, isProtected: true }]) } }, config, 'en')
      .flatMap((g) => g.associations.filter((a) => a.isProtected).map((a) => a.id));
    expect(locked(DEFAULT_FORMS_CONFIG)).toEqual(['acme:owner']);
    expect(locked({ ...DEFAULT_FORMS_CONFIG, readOnlyAssociations: ['loftux:relatedDocuments'] })).toEqual(['acme:owner', 'loftux:relatedDocuments']);
    // A configured group covering the aspect takes its associations.
    const covering = { ...DEFAULT_FORMS_CONFIG, groups: [...DEFAULT_FORMS_CONFIG.groups, { id: 'rel', label: { en: 'Links' }, appliesTo: ['loftux:related'], properties: [] }] };
    expect(form(covering)[1]).toEqual(['Links', 0, ['Related documents', 'loftux:responsible']]);
  });
});

describe('resolveForm: fields', () => {
  const node = doc({ aspectNames: ['cm:titled', 'loftux:identification', 'loftux:measures', 'loftux:dates'] });
  it('picks the input by data type, constraint and widget', () => {
    const inputs = Object.fromEntries(resolve(node).flatMap((g) => g.fields).map((f) => [f.name, `${f.input}${f.multiple ? '[]' : ''}${f.readOnly ? ' ro' : ''}`]));
    expect(inputs).toMatchObject({
      'cm:title': 'text', 'cm:description': 'textarea', 'loftux:docStatus': 'select', 'loftux:keywords': 'text[]', 'loftux:systemId': 'text ro',
      'loftux:pageCount': 'integer', 'loftux:rating': 'number', 'loftux:effectiveDate': 'date', 'loftux:approvedAt': 'datetime',
      'loftux:internalOnly': 'checkbox', 'loftux:remarks': 'text', 'loftux:link': 'text ro',
    });
    expect(fieldOf(node, 'loftux:summary').multilingual).toBe(true);
  });

  it('is read-only by config, by isProtected, or for an unknown data type', () => {
    const config: FormsConfig = { ...DEFAULT_FORMS_CONFIG, groups: [{ id: 'g', appliesTo: ['loftux:identification'], properties: [{ name: 'loftux:contactEmail', readOnly: true }] }] };
    expect(fieldOf(node, 'loftux:contactEmail', config).readOnly).toBe(true);
    expect(fieldOf(node, 'loftux:contactEmail').readOnly).toBe(false);
    expect(fieldOf(node, 'loftux:systemId').readOnly).toBe(true);
    expect(fieldOf(node, 'loftux:link').readOnly).toBe(true);
  });

  it('labels LIST values from config, else the raw value', () => {
    const config: FormsConfig = { ...DEFAULT_FORMS_CONFIG, groups: [{ id: 'g', appliesTo: ['loftux:identification'], properties: [{ name: 'loftux:docStatus', options: { InReview: { en: 'In review', sv: 'Granskas' } } }] }] };
    expect(resolveForm(node, model(node), config, 'sv')[0].fields[0].options).toEqual([{ value: 'Draft', label: 'Draft' }, { value: 'InReview', label: 'Granskas' }]);
  });
});

describe('validateValue', () => {
  const node = doc({ aspectNames: ['cm:titled', 'loftux:identification', 'loftux:measures', 'loftux:dates'] });
  const config: FormsConfig = {
    ...DEFAULT_FORMS_CONFIG,
    groups: [{ id: 'c', appliesTo: ['cm:content'], properties: [
      { name: 'cm:name' },
      { name: 'loftux:contactEmail', validator: 'email' },
      { name: 'loftux:documentNumber', pattern: 'D-[0-9]+', patternMessage: { en: 'Like D-12' }, minLength: 3, maxLength: 6 },
      { name: 'loftux:pageCount', min: 1, max: 999 },
      { name: 'cm:description', validator: 'digits' },
      { name: 'loftux:systemId' },
    ] }],
  };
  const check = (name: string, value: string | boolean | string[]) => validateValue(fieldOf(node, name, config), value);

  it('name: as New folder checks it', () => {
    expect(check('cm:name', '')).toEqual({ key: 'nameRequired' });
    expect(check('cm:name', 'a:b')).toEqual({ key: 'nameCharacters' });
    expect(check('cm:name', 'a.')).toEqual({ key: 'nameEnding' });
    expect(check('cm:name', 'ok.txt')).toBeNull();
  });

  it('mandatory, empty optional values and lists', () => {
    expect(check('loftux:refNumber', '  ')).toEqual({ key: 'formRequired' });
    expect(check('loftux:shortCode', '')).toBeNull();
    expect(check('loftux:keywords', ['', ' '])).toBeNull();
  });

  it('REGEX matches the whole value; requiresMatch false refuses a match', () => {
    expect(check('loftux:refNumber', 'abc-1')).toEqual({ key: 'formFormatHint', vars: { hint: 'Like ABC-2026-001' } });
    expect(check('loftux:refNumber', 'XABC-2026-001')).not.toBeNull();
    expect(check('loftux:refNumber', 'ABC-2026-001')).toBeNull();
    const notFolder = { ...fieldOf(node, 'loftux:shortCode'), rules: [{ kind: 'regex' as const, expression: '.*x.*', requiresMatch: false, hint: '' }] };
    expect(validateValue(notFolder, 'abxc')).toEqual({ key: 'formFormat' });
    expect(validateValue(notFolder, 'abc')).toBeNull();
  });

  it('LIST, LENGTH and MINMAX', () => {
    expect(check('loftux:docStatus', 'Bogus')).toEqual({ key: 'formOption' });
    expect(check('loftux:docStatus', 'Draft')).toBeNull();
    expect(check('loftux:shortCode', 'ab')).toEqual({ key: 'formLength', vars: { min: '3', max: '8' } });
    expect(check('loftux:shortCode', 'abcdefghi')).not.toBeNull();
    expect(check('loftux:rating', '9')).toEqual({ key: 'formRange', vars: { min: '1', max: '5' } });
    expect(check('loftux:rating', '4,5')).toBeNull();
  });

  it('numbers by data type, dates', () => {
    expect(check('loftux:pageCount', '12.5')).toEqual({ key: 'formWholeNumber' });
    expect(check('loftux:pageCount', 'abc')).toEqual({ key: 'formWholeNumber' });
    expect(check('loftux:pageCount', '12')).toBeNull();
    expect(check('loftux:rating', 'x')).toEqual({ key: 'formNumber' });
    expect(check('loftux:effectiveDate', '2026-13-45')).toEqual({ key: 'formDate' });
    expect(check('loftux:effectiveDate', '2026-12-24')).toBeNull();
  });

  it('config: pattern with message, min/max, minLength/maxLength, email and digits', () => {
    expect(check('loftux:documentNumber', 'X-1')).toEqual({ text: 'Like D-12' });
    expect(check('loftux:documentNumber', 'D-1234567')).toEqual({ key: 'formLength', vars: { min: '3', max: '6' } });
    expect(check('loftux:documentNumber', 'D-12')).toBeNull();
    expect(check('loftux:pageCount', '0')).toEqual({ key: 'formRange', vars: { min: '1', max: '999' } });
    expect(check('loftux:contactEmail', 'a.b@example')).toEqual({ key: 'formEmail' });
    expect(check('loftux:contactEmail', 'a.b@example.com')).toBeNull();
    expect(check('cm:description', '12a')).toEqual({ key: 'formDigits' });
    expect(check('cm:description', '123')).toBeNull();
  });

  it('one-sided ranges and lengths', () => {
    const base = fieldOf(node, 'loftux:pageCount');
    expect(validateValue({ ...base, rules: [{ kind: 'range', min: 2 }] }, '1')).toEqual({ key: 'formMin', vars: { min: '2' } });
    expect(validateValue({ ...base, rules: [{ kind: 'range', max: 5 }] }, '6')).toEqual({ key: 'formMax', vars: { max: '5' } });
    const text = fieldOf(node, 'loftux:contactEmail');
    expect(validateValue({ ...text, rules: [{ kind: 'length', min: 4 }] }, 'abc')).toEqual({ key: 'formMinLength', vars: { min: '4' } });
    expect(validateValue({ ...text, rules: [{ kind: 'length', max: 2 }] }, 'abc')).toEqual({ key: 'formMaxLength', vars: { max: '2' } });
  });

  it('d:int within 32 bits, d:long within the safe integers; never a decimal', () => {
    const int = fieldOf(node, 'loftux:pageCount');
    const long = { ...int, dataType: 'd:long' };
    expect(validateValue(int, '2147483647')).toBeNull();
    expect(validateValue(int, '-2147483648')).toBeNull();
    expect(validateValue(int, '3000000000')).toEqual({ key: 'formRange', vars: { min: '-2147483648', max: '2147483647' } });
    expect(validateValue(long, '9876543210')).toBeNull();
    expect(validateValue(long, '9007199254740993')).toEqual({ key: 'formRange', vars: { min: '-9007199254740991', max: '9007199254740991' } });
    for (const v of ['12,5', '12.5']) {
      expect(validateValue(int, v)).toEqual({ key: 'formWholeNumber' });
      expect(validateValue(long, v)).toEqual({ key: 'formWholeNumber' });
    }
  });

  it('d:float and d:double: a decimal comma or point; the shown value is accepted back', () => {
    const double = { ...fieldOf(node, 'loftux:rating'), dataType: 'd:double', rules: [] };
    expect(validateValue(double, '1234,5')).toBeNull();
    expect(toApiValue(double, '1234,5')).toBe(1234.5);
    for (const stored of [1234.5, 1e-7, 1e21, -0.5]) {
      const shown = toFormValue(double, stored) as string;
      expect(validateValue(double, shown)).toBeNull();
      expect(toApiValue(double, shown)).toBe(stored);
    }
  });

  it('d:float and d:double: a value beyond a double is refused (it would be sent as null)', () => {
    const double = { ...fieldOf(node, 'loftux:rating'), dataType: 'd:double', rules: [] };
    for (const value of ['1e400', '-1e400', '1,5e999']) expect(validateValue(double, value)).toEqual({ key: 'formNumber' });
    expect(validateValue(double, '1.7e308')).toBeNull();
  });

  it('a config pattern runs with the u flag it was parsed with', () => {
    const parsed = parseFormsConfig({ groups: [{ id: 'c', appliesTo: ['cm:content'], properties: [{ name: 'loftux:shortCode', pattern: String.raw`\p{Lu}{3}` }] }] });
    const f = fieldOf(node, 'loftux:shortCode', parsed);
    expect(validateValue(f, 'ABC')).toBeNull();
    expect(validateValue(f, 'ÅÄÖ')).toBeNull();
    expect(validateValue(f, 'abc')).toEqual({ key: 'formFormat' });
  });

  it('an unchanged value is only checked for being filled in', () => {
    // A stored value the constraints no longer accept.
    expect(validateValue(fieldOf(node, 'loftux:refNumber'), 'legacy', false)).toBeNull();
    expect(validateValue(fieldOf(node, 'loftux:refNumber'), 'legacy')).not.toBeNull();
    expect(validateValue(fieldOf(node, 'loftux:refNumber'), '', false)).toEqual({ key: 'formRequired' });
    expect(validateValue(fieldOf(node, 'loftux:shortCode'), '', false)).toBeNull();
    const stored = doc({ aspectNames: ['loftux:identification'], properties: { 'loftux:refNumber': 'legacy' } });
    const ref = fieldOf(stored, 'loftux:refNumber');
    expect(isChanged(ref, stored, {})).toBe(false);
    expect(isChanged(ref, stored, { 'loftux:refNumber': 'legacy' })).toBe(false);
    expect(isChanged(ref, stored, { 'loftux:refNumber': 'legacy2' })).toBe(true);
  });

  it('never checks read-only fields or booleans', () => {
    expect(check('loftux:systemId', '')).toBeNull();
    expect(check('loftux:internalOnly', false)).toBeNull();
  });
});

describe('values', () => {
  const node = doc({ aspectNames: ['cm:titled', 'loftux:identification', 'loftux:measures', 'loftux:dates'] });
  const f = (name: string) => fieldOf(node, name);

  it('d:date is the stored day, never shifted by the time zone, and is sent as YYYY-MM-DD', () => {
    expect(toDay('2026-12-24T00:00:00.000+0000')).toBe('2026-12-24');
    expect(toFormValue(f('loftux:effectiveDate'), '2026-12-24T00:00:00.000+0000')).toBe('2026-12-24');
    expect(toApiValue(f('loftux:effectiveDate'), '2026-12-24')).toBe('2026-12-24');
    expect(toApiValue(f('loftux:effectiveDate'), '')).toBeNull();
  });

  it('d:datetime: local time in the form, an ISO instant to the repository', () => {
    const local = toLocalDateTime('2026-12-03T10:15:30.000+0000');
    expect(local).toMatch(/^2026-12-03T\d\d:\d\d$/);
    expect(new Date(toApiValue(f('loftux:approvedAt'), local) as string).toISOString()).toBe('2026-12-03T10:15:00.000Z');
  });

  it('numbers, booleans and lists', () => {
    expect(toApiValue(f('loftux:pageCount'), '12')).toBe(12);
    expect(toApiValue(f('loftux:rating'), '4,5')).toBe(4.5);
    expect(toFormValue(f('loftux:internalOnly'), true)).toBe(true);
    expect(toApiValue(f('loftux:internalOnly'), false)).toBe(false);
    expect(toFormValue(f('loftux:keywords'), 'single')).toEqual(['single']);
    expect(toApiValue(f('loftux:keywords'), ['a', ' ', 'b'])).toEqual(['a', 'b']);
    expect(toApiValue(f('loftux:keywords'), [''])).toBeNull();
  });
});

describe('changedValues', () => {
  const node = doc({
    aspectNames: ['cm:titled', 'loftux:identification', 'loftux:measures'],
    properties: { 'cm:title': 'T', 'loftux:pageCount': 12, 'loftux:keywords': ['a'], 'loftux:systemId': 'S1' },
  });
  const fields = resolve(node).flatMap((g) => g.fields);

  it('sends only changed, editable values; the name as name; null clears', () => {
    expect(changedValues(fields, node, {})).toBeNull();
    expect(changedValues(fields, node, { 'cm:title': 'T', 'loftux:pageCount': '12', 'loftux:keywords': ['a', ''] })).toBeNull();
    expect(changedValues(fields, node, { 'cm:name': 'b.txt', 'cm:title': '', 'loftux:pageCount': '13', 'loftux:systemId': 'hacked', 'loftux:keywords': ['a', 'b'] })).toEqual({
      name: 'b.txt',
      properties: { 'cm:title': null, 'loftux:pageCount': 13, 'loftux:keywords': ['a', 'b'] },
    });
  });
});

describe('refusedField', () => {
  const fields = resolve(doc()).flatMap((g) => g.fields);
  it('finds the property a 422 summary names, by its local name', () => {
    const summary = '11030057 Found 1 integrity violations:\nInvalid property value: \n   Property: {http://www.loftux.se/model/content/1.0}refNumber\n   Constraint: ...';
    expect(refusedField(fields, summary)?.label).toBe('Reference number');
    expect(refusedField(fields, 'For input string: "abc"')).toBeNull();
  });
});
