import { describe, expect, it } from 'vitest';
import { compactFormValues, compileSearchForm, containsQuery, dateRangeQuery, hasFormValues, inQuery } from './compile';
import { DEFAULT_CONTENT_SEARCH_FORM, DEFAULT_FOLDER_SEARCH_FORM } from './config';

describe('containsQuery', () => {
  it('wraps a term in wildcards', () => {
    expect(containsQuery('cm:name', 'report')).toBe('cm:name:"*report*"');
  });

  it('keeps user wildcards and escapes quotes', () => {
    expect(containsQuery('cm:title', 'a"b')).toBe('cm:title:"*a\\"b*"');
    expect(containsQuery('cm:name', 'pre*')).toBe('cm:name:"pre*"');
  });

  it('ignores blank', () => {
    expect(containsQuery('cm:name', '  ')).toBeNull();
  });
});

describe('dateRangeQuery', () => {
  it('builds an inclusive local-day range', () => {
    const q = dateRangeQuery('cm:created', '2024-01-01', '2024-01-02');
    // Local midnight, whatever the zone of the machine running the test.
    const start = new Date(2024, 0, 1).toISOString();
    const end = new Date(new Date(2024, 0, 3).getTime() - 1).toISOString();
    expect(q).toBe(`cm:created:["${start}" TO "${end}"]`);
    expect(q?.endsWith(']')).toBe(true);
  });

  it('allows open ends', () => {
    expect(dateRangeQuery('cm:modified', '2024-06-01', null)).toContain(' TO MAX]');
    expect(dateRangeQuery('cm:modified', null, '2024-06-01')).toMatch(/^cm:modified:\[MIN TO /);
  });

  it('ignores empty range', () => {
    expect(dateRangeQuery('cm:created', null, null)).toBeNull();
  });
});

describe('compileSearchForm', () => {
  it('returns nothing without values', () => {
    expect(compileSearchForm(DEFAULT_CONTENT_SEARCH_FORM, {})).toEqual([]);
    expect(hasFormValues({})).toBe(false);
  });

  it('adds TYPE for appliesTo and field clauses', () => {
    const queries = compileSearchForm(DEFAULT_CONTENT_SEARCH_FORM, {
      name: 'plan',
      title: 'annual',
      created: { from: '2024-01-01', to: null },
    });
    expect(queries[0]).toBe('TYPE:"cm:content"');
    expect(queries).toContain('cm:name:"*plan*"');
    expect(queries).toContain('cm:title:"*annual*"');
    expect(queries.some((q) => q.startsWith('cm:created:['))).toBe(true);
  });

  it('compacts empty values', () => {
    expect(compactFormValues({
      name: '  ',
      title: 'x',
      created: { from: null, to: null },
      modified: { from: '2024-01-01', to: null },
    })).toEqual({ title: 'x', modified: { from: '2024-01-01', to: null } });
  });
});

describe('mimetype field', () => {
  it('matches every mimetype of the chosen format', () => {
    expect(inQuery('cm:content.mimetype', ['application/pdf'])).toBe('cm:content.mimetype:"application/pdf"');
    const queries = compileSearchForm(DEFAULT_CONTENT_SEARCH_FORM, { mimetype: 'word' });
    expect(queries).toEqual([
      'TYPE:"cm:content"',
      '(cm:content.mimetype:"application/msword" OR cm:content.mimetype:"application/vnd.openxmlformats-officedocument.wordprocessingml.document")',
    ]);
  });

  it('ignores a value that is not an option', () => {
    expect(compileSearchForm(DEFAULT_CONTENT_SEARCH_FORM, { mimetype: 'text/plain" OR *' })).toEqual(['TYPE:"cm:content"']);
  });
});

describe('folder form', () => {
  it('restricts to cm:folder and ignores fields it does not have', () => {
    expect(compileSearchForm(DEFAULT_FOLDER_SEARCH_FORM, { name: 'case', mimetype: 'pdf' })).toEqual([
      'TYPE:"cm:folder"',
      'cm:name:"*case*"',
    ]);
  });
});
