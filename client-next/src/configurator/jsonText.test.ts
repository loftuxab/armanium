import { describe, expect, it } from 'vitest';
import { appendItem, locate, nodeAt, parseTree, pathText, remove, setValue, type Edit, type Location } from './jsonText';

/** The location at the `|` in `marked`. */
const at = (marked: string): Location => locate(parseTree(marked.replace('|', '')), marked.indexOf('|'));

/** The edit parses to `expected`, and outside its range the text is the old one, byte for byte. */
function expectEdit(old: string, edit: Edit, expected: unknown) {
  expect(JSON.parse(edit.text.replace(/^\uFEFF/, ''))).toEqual(expected);
  const oldEnd = old.length - (edit.text.length - edit.end);
  expect(edit.text.slice(0, edit.start)).toBe(old.slice(0, edit.start));
  expect(edit.text.slice(edit.end)).toBe(old.slice(oldEnd));
}

const DOC = `{
  "appName": "Armanium",
  "listings": {
    "columns": [
      { "property": "cm:author", "views": ["list"] },
      { "property": "cm:title" },
      { "property": "my:x", "label": { "en": "X {\\"q\\"} [y]" } }
    ],
    "exclude": {}
  },
  "theme": {}
}`;

describe('locate', () => {
  it('finds the key, the value, or the container between entries', () => {
    expect(at('{ "ap|pName": "x" }')).toEqual({ path: ['appName'], at: 'key' });
    expect(at('{ |"appName": "x" }')).toEqual({ path: ['appName'], at: 'key' });
    expect(at('{ "appName"|: "x" }')).toEqual({ path: ['appName'], at: 'key' });
    expect(at('{ "appName": |"x" }')).toEqual({ path: ['appName'], at: 'value' });
    expect(at('{ "appName": "x"| }')).toEqual({ path: ['appName'], at: 'value' });
    expect(at('{ "appName":| "x" }')).toEqual({ path: ['appName'], at: 'value' });
    expect(at('{ "a": 1,| "b": 2 }')).toEqual({ path: [], at: 'inside' });
    expect(at('|{ "a": 1 }')).toEqual({ path: [], at: 'inside' });
    expect(at('{ "a": 1 }|')).toEqual({ path: [], at: 'inside' });
    expect(at('')).toEqual({ path: [], at: 'inside' });
  });

  it('follows nested objects and arrays, with indexes', () => {
    const marked = DOC.replace('"cm:title"', '"cm:t|itle"');
    expect(at(marked)).toEqual({ path: ['listings', 'columns', 1, 'property'], at: 'value' });
    expect(at(DOC.replace('"views": ["list"]', '"views": ["li|st"]'))).toEqual({ path: ['listings', 'columns', 0, 'views', 0], at: 'value' });
    expect(at(DOC.replace('"views": ["list"]', '"views": [|"list"]'))).toEqual({ path: ['listings', 'columns', 0, 'views', 0], at: 'value' });
    expect(at(DOC.replace('"views": ["list"]', '"views": |["list"]'))).toEqual({ path: ['listings', 'columns', 0, 'views'], at: 'value' });
    expect(at(DOC.replace('{ "property": "cm:title" }', '{ "property": "cm:title" |}'))).toEqual({ path: ['listings', 'columns', 1], at: 'inside' });
    expect(at(DOC.replace('{ "property": "cm:title" },', '{ "property": "cm:title" },|'))).toEqual({ path: ['listings', 'columns'], at: 'inside' });
    expect(at(DOC.replace('"exclude": {}', '"exclude": {|}'))).toEqual({ path: ['listings', 'exclude'], at: 'inside' });
    expect(at(DOC.replace('"theme": {}', '"theme": {}|'))).toEqual({ path: ['theme'], at: 'value' });
  });

  it('is not misled by braces, brackets, quotes and escapes in strings', () => {
    expect(at(DOC.replace('[y]"', '[y]"|'))).toEqual({ path: ['listings', 'columns', 2, 'label', 'en'], at: 'value' });
    expect(at(DOC.replace('{\\"q\\"}', '{\\"q|\\"}'))).toEqual({ path: ['listings', 'columns', 2, 'label', 'en'], at: 'value' });
    expect(at('{ "a\\"}": { "b|": 1 } }')).toEqual({ path: ['a"}', 'b'], at: 'key' });
  });

  it('works up to the cursor when the text after it is not JSON', () => {
    expect(at('{ "appName": "x", "listings": { "col|umns": [ { "property": ')).toEqual({ path: ['listings', 'columns'], at: 'key' });
    expect(at('{ "listings": { "columns": [ { "property": "cm:a|" }, { oops ] } }')).toEqual({ path: ['listings', 'columns', 0, 'property'], at: 'value' });
    expect(at('{ "listings": { |')).toEqual({ path: ['listings'], at: 'inside' });
    expect(parseTree('{ "a": 1 } x').error).toBe(11);
    expect(parseTree(DOC).error).toBeNull();
  });

  it('skips a byte order mark', () => {
    const text = '\uFEFF{ "appName": "x" }';
    expect(locate(parseTree(text), text.indexOf('app'))).toEqual({ path: ['appName'], at: 'key' });
  });
});

describe('edits', () => {
  const parsed = JSON.parse(DOC);

  it('setValue replaces a value and nothing else', () => {
    const edit = setValue(DOC, ['appName'], 'Archive');
    expectEdit(DOC, edit, { ...parsed, appName: 'Archive' });
    expect(edit.text.slice(edit.start, edit.end)).toBe('"Archive"');
    const views = setValue(DOC, ['listings', 'columns', 0, 'views'], ['list', 'grid']);
    expect(views.text).toContain('"views": ["list", "grid"] }');
    expectEdit(DOC, views, { ...parsed, listings: { ...parsed.listings, columns: [{ property: 'cm:author', views: ['list', 'grid'] }, ...parsed.listings.columns.slice(1)] } });
  });

  it('setValue adds a missing key at the end of its object, in the object\'s layout', () => {
    const edit = setValue(DOC, ['logoText'], 'AR');
    expectEdit(DOC, edit, { ...parsed, logoText: 'AR' });
    expect(edit.text.endsWith('"theme": {},\n  "logoText": "AR"\n}')).toBe(true);
    // A one-line object stays on one line.
    const inline = setValue(DOC, ['listings', 'columns', 1, 'format'], 'date');
    expect(inline.text).toContain('{ "property": "cm:title", "format": "date" }');
    expectEdit(DOC, inline, { ...parsed, listings: { ...parsed.listings, columns: [parsed.listings.columns[0], { property: 'cm:title', format: 'date' }, parsed.listings.columns[2]] } });
  });

  it('turns {} into one entry per line, and adds the objects on the way that are missing', () => {
    const edit = setValue(DOC, ['listings', 'exclude', 'types'], ['cm:thumbnail']);
    expect(edit.text).toContain('"exclude": {\n      "types": ["cm:thumbnail"]\n    }\n');
    expectEdit(DOC, edit, { ...parsed, listings: { ...parsed.listings, exclude: { types: ['cm:thumbnail'] } } });
    const nested = setValue(DOC, ['auth', 'oidc', 'issuer'], 'https://idp');
    expect(nested.text.endsWith('"theme": {},\n  "auth": { "oidc": { "issuer": "https://idp" } }\n}')).toBe(true);
    expectEdit(DOC, nested, { ...parsed, auth: { oidc: { issuer: 'https://idp' } } });
    const empty = setValue('{}', ['a', 'b'], 1);
    expect(empty.text).toBe('{\n  "a": { "b": 1 }\n}');
  });

  it('keeps CRLF, tabs and a byte order mark', () => {
    const crlf = '\uFEFF{\r\n\t"appName": "x",\r\n\t"upload": {}\r\n}';
    const edit = setValue(crlf, ['upload', 'maxSizeMb'], 10);
    expect(edit.text).toBe('\uFEFF{\r\n\t"appName": "x",\r\n\t"upload": {\r\n\t\t"maxSizeMb": 10\r\n\t}\r\n}');
    expectEdit(crlf, edit, { appName: 'x', upload: { maxSizeMb: 10 } });
    const added = setValue(crlf, ['logoText'], 'A');
    expect(added.text).toBe('\uFEFF{\r\n\t"appName": "x",\r\n\t"upload": {},\r\n\t"logoText": "A"\r\n}');
  });

  it('appendItem adds at the end of an array, in its layout; a missing array is added', () => {
    const edit = appendItem(DOC, ['listings', 'columns'], { property: 'cm:creator' });
    expect(edit.text).toContain('"label": { "en": "X {\\"q\\"} [y]" } },\n      { "property": "cm:creator" }\n    ],');
    expectEdit(DOC, edit, { ...parsed, listings: { ...parsed.listings, columns: [...parsed.listings.columns, { property: 'cm:creator' }] } });
    const inline = appendItem(DOC, ['listings', 'columns', 0, 'views'], 'grid');
    expect(inline.text).toContain('["list", "grid"]');
    const empty = appendItem('{ "a": [] }', ['a'], 'x');
    expect(empty.text).toBe('{ "a": ["x"] }');
    const objects = appendItem('{\n  "a": []\n}', ['a'], { b: 1 });
    expect(objects.text).toBe('{\n  "a": [\n    { "b": 1 }\n  ]\n}');
    const missing = appendItem(DOC, ['searchForms'], { id: 'x' });
    expectEdit(DOC, missing, { ...parsed, searchForms: [{ id: 'x' }] });
  });

  it('remove takes the entry with its separator, so the rest stays', () => {
    const first = remove(DOC, ['appName']);
    expect(first.text.startsWith('{\n  "listings": {')).toBe(true);
    expectEdit(DOC, first, { listings: parsed.listings, theme: {} });
    const last = remove(DOC, ['theme']);
    expect(last.text.endsWith('"exclude": {}\n  }\n}')).toBe(true);
    const item = remove(DOC, ['listings', 'columns', 1]);
    expectEdit(DOC, item, { ...parsed, listings: { ...parsed.listings, columns: [parsed.listings.columns[0], parsed.listings.columns[2]] } });
    expect(remove('{ "a": [1] }', ['a', 0]).text).toBe('{ "a": [] }');
    expect(remove('{\n  "a": 1\n}', ['a']).text).toBe('{}');
  });

  it('long values go on several lines at the document\'s indentation', () => {
    const long = { id: 'case', label: { en: 'Case folders', sv: 'Ärendemappar' }, appliesTo: ['acme:caseFolder'], fields: [{ id: 'name', property: 'cm:name' }] };
    const edit = appendItem(DOC, ['listings', 'columns'], long);
    expect(edit.text).toContain('\n      {\n        "id": "case",\n');
    expectEdit(DOC, edit, { ...parsed, listings: { ...parsed.listings, columns: [...parsed.listings.columns, long] } });
  });

  it('refuses to edit text that is not JSON, and paths it cannot reach', () => {
    expect(() => setValue('{ "a": ', ['a'], 1)).toThrow('not valid JSON');
    expect(() => setValue('{ "a": [] }', ['a', 0], 1)).toThrow();
    expect(() => setValue('{ "a": 1 }', ['a', 'b'], 1)).toThrow();
    expect(() => remove('{ "a": 1 }', ['b'])).toThrow();
  });

  it('round trip: any edit, then the node at the path holds the value', () => {
    for (const [path, value] of [[['appName'], 'Ä "quoted" {x}'], [['listings', 'exclude', 'aspects'], []], [['theme', '--x'], '#fff']] as const) {
      const edit = setValue(DOC, [...path], value);
      const node = nodeAt(parseTree(edit.text), [...path])!;
      expect(JSON.parse(edit.text.slice(node.start, node.end))).toEqual(value);
    }
  });
});

describe('duplicate keys', () => {
  // JSON.parse, and so the client, keeps the last of two equal keys.
  const text = '{ "a": 1, "b": 0, "a": 2 }';
  it('paths address the last one, as the client reads it', () => {
    expect(JSON.parse(text.slice(nodeAt(parseTree(text), ['a'])!.start, nodeAt(parseTree(text), ['a'])!.end))).toBe(2);
    expect(setValue(text, ['a'], 3).text).toBe('{ "a": 1, "b": 0, "a": 3 }');
    // Every occurrence goes: else the earlier one, ignored until then, would be read again.
    expect(remove(text, ['a']).text).toBe('{ "b": 0 }');
  });
  it('the cursor on an earlier one says it is a duplicate the client ignores', () => {
    expect(at('{ "|a": 1, "b": 0, "a": 2 }')).toEqual({ path: ['a'], at: 'key', duplicate: true });
    expect(at('{ "a": 1, "b": 0, "|a": 2 }')).toEqual({ path: ['a'], at: 'key' });
    expect(at('{ "x": { "a": 1, "a": 2 }, "y": { "|a": 1 } }')).toEqual({ path: ['y', 'a'], at: 'key' });
  });
});

it('an empty container that spans lines keeps its whitespace; only the entry is added', () => {
  expect(appendItem('{\n  "a": [\n  ]\n}', ['a'], 'x').text).toBe('{\n  "a": [\n    "x"\n  ]\n}');
  expect(appendItem('{\n  "a": [\n\n  ]\n}', ['a'], { b: 1 }).text).toBe('{\n  "a": [\n    { "b": 1 }\n\n  ]\n}');
  expect(setValue('{\n  "a": {\n  }\n}', ['a', 'b'], 1).text).toBe('{\n  "a": {\n    "b": 1\n  }\n}');
  expect(setValue('{\r\n\t"a": {\r\n\t}\r\n}', ['a', 'b'], 1).text).toBe('{\r\n\t"a": {\r\n\t\t"b": 1\r\n\t}\r\n}');
});

it('pathText writes paths as the client\'s warnings do', () => {
  expect(pathText(['listings', 'columns', 2, 'property'])).toBe('listings.columns[2].property');
  expect(pathText([])).toBe('');
});

describe('removing a key the object has more than once', () => {
  it('removes every occurrence, so the ignored earlier one does not come back', () => {
    expect(remove('{"a":1,"b":2,"a":3}', ['a']).text).toBe('{"b":2}');
    expect(remove('{\n  "x": { "a": 1, "a": 2 },\n  "y": 3\n}', ['x', 'a']).text).toBe('{\n  "x": {},\n  "y": 3\n}');
    const edit = remove('{"a":1,"b":2,"a":3,"c":4}', ['a']);
    expect(edit.text).toBe('{"b":2,"c":4}');
    expect(edit.text.slice(0, edit.start)).toBe('{"a":1,"b":2,"a":3,"c":4}'.slice(0, edit.start));
    expect(edit.text.slice(edit.end)).toBe('{"a":1,"b":2,"a":3,"c":4}'.slice(-(edit.text.length - edit.end) || Infinity));
  });
});

