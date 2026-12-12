import { describe, expect, it, vi } from 'vitest';
import { compileSearchForm } from './compile';
import { CORE_SEARCH_FORMS, type SearchFormField, type SearchFormProfile } from './config';
import { getSearchForm, getSearchForms, mergeSearchForms } from './registry';

const field: SearchFormField = { id: 'no', property: 'loftux:caseNumber', op: 'contains', widget: 'text', label: { en: 'Number' } };
const form = (over: Partial<SearchFormProfile> = {}): SearchFormProfile => ({
  id: 'case', title: { en: 'Find cases' }, label: { en: 'Cases' }, kind: 'folders', appliesTo: ['loftux:caseFolder'], fields: [field], ...over,
});

describe('mergeSearchForms', () => {
  it('keeps the core forms first and adds the custom ones in their order', () => {
    const warn = vi.fn();
    const merged = mergeSearchForms(CORE_SEARCH_FORMS, [form(), form({ id: 'other', kind: 'documents' })], warn);
    expect(merged.map((f) => f.id)).toEqual(['content', 'folder', 'case', 'other']);
    expect(warn).not.toHaveBeenCalled();
  });

  it('without custom forms it is the core forms', () => {
    expect(mergeSearchForms(CORE_SEARCH_FORMS, undefined, vi.fn()).map((f) => f.id)).toEqual(['content', 'folder']);
  });

  it('leaves out, with a warning, a form that cannot work', () => {
    const warn = vi.fn();
    const merged = mergeSearchForms(CORE_SEARCH_FORMS, [
      form({ id: 'content' }),
      form(),
      form(),
      form({ id: 'bad id' }),
      form({ id: 'notype', appliesTo: [] }),
      form({ id: 'nofields', fields: [] }),
      form({ id: 'twice', fields: [field, field] }),
      form({ id: 'badfield', fields: [{ ...field, id: 'a b' }] }),
      form({ id: 'nooptions', fields: [{ ...field, op: 'in', widget: 'select' }] }),
    ], warn);
    expect(merged.map((f) => f.id)).toEqual(['content', 'folder', 'case']);
    expect(warn).toHaveBeenCalledTimes(8);
    expect(warn.mock.calls[0][0]).toBe('search forms: ignoring "content" from src/custom (the id is taken)');
  });

  it('a custom form compiles to its own type and fields', () => {
    const status: SearchFormField = {
      id: 'status', property: 'loftux:caseStatus', op: 'in', widget: 'select', label: { en: 'Status' },
      options: [{ value: 'active', label: { en: 'Open or on hold' }, terms: ['Open', 'OnHold'] }],
    };
    expect(compileSearchForm(form({ fields: [field, status] }), { no: '2024', status: 'active' })).toEqual([
      'TYPE:"loftux:caseFolder"',
      'loftux:caseNumber:"*2024*"',
      '(loftux:caseStatus:"Open" OR loftux:caseStatus:"OnHold")',
    ]);
  });
});

describe('getSearchForms', () => {
  it('starts with the core Documents and Folders forms and finds a form by id', () => {
    const forms = getSearchForms();
    expect(forms.slice(0, 2)).toEqual(CORE_SEARCH_FORMS);
    expect(getSearchForms()).toBe(forms);
    expect(getSearchForm('folder')).toBe(CORE_SEARCH_FORMS[1]);
    expect(getSearchForm('nope')).toBeUndefined();
  });
});
