import { describe, expect, it } from 'vitest';
import { parseConfig } from '../config/config';
import { MIMETYPE_OPTIONS } from './config';
import { parseSearchForms } from './parse';

const warnings = () => {
  const list: string[] = [];
  return { list, warn: (field: string, why: string) => list.push(`${field}: ${why}`) };
};

const label = { en: 'Case number' };
const caseForm = {
  id: 'case',
  label: { en: 'Cases' },
  kind: 'folders',
  appliesTo: ['acme:case'],
  fields: [
    { id: 'number', property: 'acme:number', label },
    { id: 'opened', property: 'acme:opened', widget: 'dateRange', label: { en: 'Opened' } },
    { id: 'state', property: 'acme:state', widget: 'select', label: { en: 'State' }, options: [{ value: 'open', label: { en: 'Open' }, terms: ['OPEN', 'REOPENED'] }] },
  ],
  columns: [{ property: 'acme:number', label }],
};

describe('parseSearchForms', () => {
  it('reads a form: the widget decides how a field is searched', () => {
    const { list, warn } = warnings();
    const [form] = parseSearchForms([caseForm], warn);
    expect(list).toEqual([]);
    expect(form).toMatchObject({ id: 'case', kind: 'folders', appliesTo: ['acme:case'], title: { en: 'Cases' } });
    expect(form.fields.map((f) => [f.id, f.widget, f.op])).toEqual([['number', 'text', 'contains'], ['opened', 'dateRange', 'range'], ['state', 'select', 'in']]);
    expect(form.fields[2].options?.[0].terms).toEqual(['OPEN', 'REOPENED']);
    expect(form.columns).toEqual([{ property: 'acme:number', label, views: ['list'] }]);
  });

  it('is empty without the key, and warns when it is not an array', () => {
    const { list, warn } = warnings();
    expect(parseSearchForms(undefined, warn)).toEqual([]);
    expect(list).toEqual([]);
    expect(parseSearchForms({}, warn)).toEqual([]);
    expect(list).toHaveLength(1);
  });

  it('drops a form that cannot work and keeps the others', () => {
    const { list, warn } = warnings();
    const forms = parseSearchForms([
      { ...caseForm, id: 'bad id' },
      { ...caseForm, id: 'no-types', appliesTo: [] },
      { ...caseForm, id: 'half-types', appliesTo: ['acme:case', 'nope'] },
      { ...caseForm, id: 'no-fields', fields: [] },
      { ...caseForm, id: 'kind', kind: 'sites' },
      caseForm,
      { ...caseForm },
    ], warn);
    expect(forms.map((f) => f.id)).toEqual(['case']);
    expect(list).toHaveLength(6);
  });

  it('drops a field that cannot work, a select without options, and a doubled id', () => {
    const { list, warn } = warnings();
    const [form] = parseSearchForms([{
      ...caseForm,
      fields: [
        { id: 'a', property: 'acme:a', label },
        { id: 'a', property: 'acme:b', label },
        { id: 'c', property: 'noprefix', label },
        { id: 'd', property: 'acme:d' },
        { id: 'e', property: 'acme:e', widget: 'select', label },
        { id: 'f', property: 'acme:f', widget: 'slider', label },
      ],
    }], warn);
    expect(form.fields.map((f) => f.id)).toEqual(['a']);
    expect(list).toHaveLength(5);
  });

  it('takes the file formats of the built-in field with "mimetypes"', () => {
    const { warn } = warnings();
    const [form] = parseSearchForms([{
      ...caseForm,
      fields: [{ id: 'type', property: 'cm:content.mimetype', widget: 'select', label, options: 'mimetypes' }],
    }], warn);
    expect(form.fields[0].options).toBe(MIMETYPE_OPTIONS);
  });

  it('drops a bad column or a doubled one, with a warning', () => {
    const { list, warn } = warnings();
    const [form] = parseSearchForms([{ ...caseForm, columns: [{ property: 'x' }, { property: 'acme:a' }, { property: 'acme:a' }] }], warn);
    expect(form.columns?.map((c) => c.property)).toEqual(['acme:a']);
    expect(list).toHaveLength(2);
  });

  it('is part of the app config', () => {
    expect(parseConfig({ searchForms: [caseForm] }).searchForms.map((f) => f.id)).toEqual(['case']);
    expect(parseConfig({}).searchForms).toEqual([]);
  });
});
