import sampleFile from '../../configurator/shipped/forms.config.sample.json?raw';
import standardFile from '../../configurator/shipped/forms.config.json?raw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_FORMS_CONFIG, parseFormsConfig } from './formsConfig';

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => warn.mockRestore());

describe('parseFormsConfig', () => {
  it('uses the built-in defaults for a missing or broken file', () => {
    expect(parseFormsConfig({})).toEqual(DEFAULT_FORMS_CONFIG);
    expect(warn).not.toHaveBeenCalled();
    expect(parseFormsConfig([])).toEqual(DEFAULT_FORMS_CONFIG);
    expect(parseFormsConfig(null)).toEqual(DEFAULT_FORMS_CONFIG);
  });

  it('keeps every valid key', () => {
    const json = {
      groups: [{
        id: 'ids', label: { en: 'Ids', sv: 'Id' }, appliesTo: ['loftux:identification'],
        properties: [{
          name: 'loftux:refNumber', label: { sv: 'Ref' }, readOnly: true, widget: 'textarea', options: { A: { en: 'Aa' } },
          pattern: '^[A-Z]+$', patternMessage: { en: 'Capitals' }, min: 0, max: 9.5, minLength: 1, maxLength: 10, validator: 'email',
        }],
      }],
      hidden: ['cm:author'],
      readOnlyAssociations: ['loftux:reviewers'],
      autoGroups: { excludePrefixes: ['sys'] },
      aspects: { addable: ['loftux:dates'] },
    };
    expect(parseFormsConfig(json)).toEqual(json);
    expect(warn).not.toHaveBeenCalled();
  });

  it('drops bad entries with a warning and keeps the rest', () => {
    const config = parseFormsConfig({
      groups: [
        { id: 'a', appliesTo: ['cm:content'], properties: [{ name: 'bad name' }, { name: 'cm:title', widget: 'wysiwyg', pattern: '(', min: 'x', validator: 'luhn', readOnly: 'yes' }] },
        { id: 'a', appliesTo: ['cm:content'], properties: [] },
        { id: 'b', appliesTo: [], properties: [] },
        { appliesTo: ['cm:content'], properties: [] },
        { id: 'c', appliesTo: ['cm:folder'] },
      ],
      hidden: ['cm:x', 3],
      readOnlyAssociations: 'loftux:reviewers',
      autoGroups: { excludePrefixes: 'cm' },
      aspects: 'none',
    });
    expect(config.groups).toEqual([{ id: 'a', appliesTo: ['cm:content'], properties: [{ name: 'cm:title' }] }]);
    expect(config.hidden).toEqual(['cm:x']);
    expect(config.readOnlyAssociations).toEqual([]);
    expect(config.autoGroups).toEqual(DEFAULT_FORMS_CONFIG.autoGroups);
    expect(config.aspects).toEqual({ addable: [] });
    expect(warn.mock.calls.length).toBeGreaterThanOrEqual(12);
  });
});

describe('the shipped files', () => {
  const files: Record<string, string> = { 'forms.config.sample.json': sampleFile, 'forms.config.json': standardFile };
  const read = (name: string) => JSON.parse(files[name]);

  it('the sample parses without a warning or a dropped entry, and uses every key', () => {
    const raw = read('forms.config.sample.json');
    const parsed = parseFormsConfig(raw);
    expect(warn).not.toHaveBeenCalled();
    expect(parsed).toEqual(raw);
    const keys = new Set(parsed.groups.flatMap((g) => g.properties.flatMap((p) => Object.keys(p))));
    for (const key of ['label', 'readOnly', 'widget', 'options', 'pattern', 'patternMessage', 'min', 'max', 'minLength', 'maxLength', 'validator']) {
      expect(keys).toContain(key);
    }
    expect(parsed.hidden.length).toBeGreaterThan(0);
    expect(parsed.readOnlyAssociations.length).toBeGreaterThan(0);
    expect(parsed.aspects.addable).toEqual(expect.arrayContaining(['cm:dublincore', 'loftux:identification', 'loftux:measures', 'loftux:dates', 'loftux:retention', 'loftux:classified']));
  });

  it('the sample holds everything of the standard file', () => {
    const standard = parseFormsConfig(read('forms.config.json'));
    const sample = parseFormsConfig(read('forms.config.sample.json'));
    expect(sample.groups).toEqual(expect.arrayContaining(standard.groups));
    expect(sample.hidden).toEqual(expect.arrayContaining(standard.hidden));
    expect(sample.autoGroups).toEqual(standard.autoGroups);
    expect(standard.aspects.addable).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('parseFormsConfig with a collector', () => {
  const bad = { groups: [{ id: 'a', appliesTo: ['cm:content'], properties: [{ name: 'x' }] }], hidden: 'x', aspects: [] };
  const expected = [
    ['aspects', 'expected an object'],
    ['groups[0].properties[0]', 'a property needs "name" as a prefixed name (prefix:name)'],
    ['hidden', 'expected an array of prefixed names'],
  ];

  it('reports every warning to the collector and nothing to the console', () => {
    const collected: string[][] = [];
    expect(parseFormsConfig(bad, (field, why) => collected.push([field, why]))).toEqual(parseFormsConfig(bad));
    expect(collected).toEqual(expected);
    warn.mockClear();
    parseFormsConfig(null, (field, why) => collected.push([field, why]));
    expect(collected.at(-1)).toEqual(['(file)', 'expected an object, using defaults']);
    expect(warn).not.toHaveBeenCalled();
  });

  it('writes the same warnings to the console without one', () => {
    parseFormsConfig(bad);
    expect(warn.mock.calls).toEqual(expected.map(([field, why]) => [`forms config: ignoring "${field}" (${why})`]));
  });
});
