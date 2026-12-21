import { describe, expect, it } from 'vitest';
import type { AppNode } from '../api/nodes';
import type { ListingColumn, ListingIndicator } from '../config/config';
import { formatDateTime } from '../format';
import { appliesTo, columnsFor, formatValue, hasIndicators, indicatorsFor, propertyLines, propertyValue } from './listings';

const node = (nodeType: string, aspectNames: string[], properties: Record<string, unknown> = {}) =>
  ({ id: nodeType, nodeType, aspectNames, properties }) as AppNode;
const words = { yes: 'Yes', no: 'No' };
const col = (property: string, rest: Partial<ListingColumn> = {}): ListingColumn => ({ property, views: ['list'], ...rest });

const doc = node('cm:content', ['cm:titled', 'my:reviewable'], { 'my:status': 'approved', 'cm:author': 'Ann' });
const folder = node('cm:folder', ['cm:auditable'], { 'my:status': 'approved', 'cm:author': 'Bo' });

describe('appliesTo', () => {
  it('matches the exact type or an aspect; no appliesTo matches every node', () => {
    expect(appliesTo({}, folder)).toBe(true);
    expect(appliesTo({ appliesTo: ['cm:content'] }, doc)).toBe(true);
    expect(appliesTo({ appliesTo: ['my:reviewable'] }, doc)).toBe(true);
    expect(appliesTo({ appliesTo: ['my:reviewable', 'cm:content'] }, folder)).toBe(false);
    // No subtype resolution.
    expect(appliesTo({ appliesTo: ['cm:content'] }, node('my:doc', []))).toBe(false);
  });
});

describe('propertyValue', () => {
  it('reads name and audit properties from the node, the rest from its properties', () => {
    const n = {
      ...node('cm:content', [], { 'cm:title': 'T', 'cm:created': 'never used' }),
      name: 'a.pdf', createdAt: '2024-01-01T00:00:00.000+0000', createdBy: 'Ann Author', modifiedAt: '2024-02-01T00:00:00.000+0000', modifiedBy: 'Bo',
    } as AppNode;
    expect(['cm:name', 'cm:created', 'cm:creator', 'cm:modified', 'cm:modifier', 'cm:title'].map((p) => propertyValue(n, p)))
      .toEqual(['a.pdf', '2024-01-01T00:00:00.000+0000', 'Ann Author', '2024-02-01T00:00:00.000+0000', 'Bo', 'T']);
    expect(formatValue(col('cm:created', { format: 'date' }), n, 'en', words)).toBe('Jan 1, 2024');
    const byCreator: ListingIndicator = { property: 'cm:creator', views: ['list'], values: { 'Ann Author': { label: { en: 'Mine' }, tone: 'info' } } };
    expect(indicatorsFor([byCreator], 'list', n)).toHaveLength(1);
  });
});

describe('columnsFor', () => {
  it('shows a column in its views, only when a loaded node matches', () => {
    const columns = [col('cm:author', { appliesTo: ['my:reviewable'] }), col('my:ref', { views: ['grid'] }), col('my:other', { appliesTo: ['my:none'] })];
    expect(columnsFor(columns, 'list', [doc, folder]).map((c) => c.property)).toEqual(['cm:author']);
    expect(columnsFor(columns, 'list', [folder])).toEqual([]);
    expect(columnsFor(columns, 'grid', [folder]).map((c) => c.property)).toEqual(['my:ref']);
    expect(columnsFor(columns, 'preview', [doc])).toEqual([]);
  });
});

describe('formatValue', () => {
  const value = (v: unknown, rest: Partial<ListingColumn> = {}) => formatValue(col('my:p', rest), node('cm:content', [], { 'my:p': v }), 'en', words);

  it('formats by what the value is', () => {
    // Date and time in the viewer's time zone, whatever it is on this machine.
    expect(value('2011-01-27T13:45:00.000+0000')).toBe(formatDateTime('2011-01-27T13:45:00.000+0000', 'en'));
    expect(value('2011-01-27T13:45:00.000+0000')).toMatch(/2011.*\d:\d{2}/);
    expect(value(true)).toBe('Yes');
    expect(value(false)).toBe('No');
    expect(value(12345.5)).toBe('12,345.5');
    expect(value(['a', 'b', null])).toBe('a, b');
    expect(value({ id: 'ann', displayName: 'Ann Author' })).toBe('Ann Author');
    expect(value('<b>x</b>')).toBe('<b>x</b>');
    expect(value(undefined)).toBe('');
    expect(value(null)).toBe('');
  });

  it('shows the day only with format date, never shifted to the viewer\'s time zone', () => {
    expect(value('2011-01-27T00:00:00.000+0000', { format: 'date' })).toBe('Jan 27, 2011');
    expect(value(['2011-01-27T00:00:00.000+0000', '2012-02-01T00:00:00.000+0000'], { format: 'date' })).toBe('Jan 27, 2011, Feb 1, 2012');
    expect(value('draft', { format: 'date' })).toBe('draft');
  });

  it('is empty for a node the column does not apply to, even with the property', () => {
    expect(formatValue(col('cm:author', { appliesTo: ['my:reviewable'] }), folder, 'en', words)).toBe('');
    expect(formatValue(col('cm:author', { appliesTo: ['my:reviewable'] }), doc, 'en', words)).toBe('Ann');
  });
});

describe('propertyLines', () => {
  it('gives label and value of each column of the view that has a value; the property name without a label', () => {
    const columns = [col('cm:author', { label: { en: 'Author', sv: 'Författare' }, views: ['list', 'grid'] }), col('my:status', { views: ['grid'] }), col('my:unset', { views: ['grid'] })];
    expect(propertyLines(columns, 'grid', doc, 'sv', words)).toEqual([
      { property: 'cm:author', label: 'Författare', value: 'Ann' },
      { property: 'my:status', label: 'my:status', value: 'approved' },
    ]);
    expect(propertyLines(columns, 'preview', doc, 'en', words)).toEqual([]);
  });
});

describe('indicatorsFor', () => {
  const approved = { label: { en: 'Approved' }, icon: 'check', tone: 'success' } as const;
  const draft = { label: { en: 'Draft' }, tone: 'neutral' } as const;
  const status: ListingIndicator = { property: 'my:status', appliesTo: ['my:reviewable'], views: ['list', 'grid'], values: { approved, draft } };

  it('picks the entry of the value in the views it lists, for matching nodes only', () => {
    expect(indicatorsFor([status], 'list', doc)).toEqual([approved]);
    expect(indicatorsFor([status], 'preview', doc)).toEqual([]);
    expect(indicatorsFor([status], 'list', folder)).toEqual([]);
  });

  it('shows nothing for an unset property or a value without an entry; compares as strings', () => {
    const flag: ListingIndicator = { property: 'my:flag', views: ['list'], values: { true: approved, undefined: draft, toString: draft } };
    expect(indicatorsFor([flag], 'list', node('cm:content', [], { 'my:flag': true }))).toEqual([approved]);
    expect(indicatorsFor([flag], 'list', node('cm:content', []))).toEqual([]);
    expect(indicatorsFor([status], 'list', node('cm:content', ['my:reviewable'], { 'my:status': 'other' }))).toEqual([]);
    // Only own keys: an inherited name is no entry.
    expect(indicatorsFor([status], 'list', node('cm:content', ['my:reviewable'], { 'my:status': 'constructor' }))).toEqual([]);
  });

  it('takes the first value with an entry of a multi-valued property; several indicators in config order', () => {
    const tags: ListingIndicator = { property: 'my:tags', views: ['list'], values: { b: draft, c: approved } };
    const n = node('cm:content', ['my:reviewable'], { 'my:tags': ['a', 'c', 'b'], 'my:status': 'draft' });
    expect(indicatorsFor([tags, status], 'list', n)).toEqual([approved, draft]);
    expect(hasIndicators([status], 'list', [folder, n])).toBe(true);
    expect(hasIndicators([status], 'list', [folder])).toBe(false);
  });

  it('shows an aspect indicator for a node that has the aspect by its exact name, in its views, mixed with property ones in config order', () => {
    const shared: ListingIndicator = { aspect: 'acme:shared', views: ['list', 'grid'], label: { en: 'Shared' }, icon: 'flag', tone: 'warning' };
    const has = node('cm:content', ['my:reviewable', 'acme:shared'], { 'my:status': 'approved' });
    expect(indicatorsFor([shared, status], 'list', has)).toEqual([shared, approved]);
    expect(indicatorsFor([status, shared], 'list', has)).toEqual([approved, shared]);
    expect(indicatorsFor([shared], 'preview', has)).toEqual([]);
    expect(indicatorsFor([shared], 'list', doc)).toEqual([]);
    // No model lookup: neither a sub-aspect nor a property of the same name counts.
    expect(indicatorsFor([shared], 'list', node('cm:content', ['acme:sharedExternally'], { 'acme:shared': true }))).toEqual([]);
    // appliesTo still narrows it.
    expect(indicatorsFor([{ ...shared, appliesTo: ['cm:folder'] }], 'list', has)).toEqual([]);
    expect(hasIndicators([shared], 'grid', [doc, has])).toBe(true);
  });

  it('the details panel shows the indicators that list the view "details", of both forms, in config order', () => {
    const shared: ListingIndicator = { aspect: 'acme:shared', views: ['details'], label: { en: 'Shared' }, tone: 'neutral' };
    const inDetails: ListingIndicator = { ...status, views: ['list', 'details'] };
    const n = node('cm:content', ['my:reviewable', 'acme:shared'], { 'my:status': 'draft' });
    expect(indicatorsFor([inDetails, shared, status], 'details', n)).toEqual([draft, shared]);
    expect(indicatorsFor([shared], 'list', n)).toEqual([]);
    expect(indicatorsFor([inDetails, shared], 'details', folder)).toEqual([]);
  });
});
