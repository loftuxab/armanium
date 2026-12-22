import { clientWarnings, parseJson } from './check';
import { appendItem, nodeAt, parseTree, pathText, setValue, type Edit, type Path } from './jsonText';
import type { Dictionary } from './models';
import { APP_FILE, FORMS_FILE, type ConfigFile, type RefKind } from './references';
import { CATALOGUES, children, initial, lookup, otherShapes, type Catalogue, type Setting } from './settings';

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** A warning of the client's parser, with its field as a path; null when the field is not a path (then it is everywhere). */
interface Warning { path: Path | null; field: string; message: string }

/**
 * `listings.columns[2].property` to its path. A key with a dot in it (`theme.--a.b`) reads as nested keys: such a
 * warning then counts at a near place rather than its own, which is accepted.
 */
function fieldPath(field: string): Path | null {
  if (!/^[^.[\]()]+(\.[^.[\]()]+|\[\d+\])*$/.test(field)) return null;
  return [...field.matchAll(/([^.[\]]+)|\[(\d+)\]/g)].map((m) => (m[2] === undefined ? m[1] : Number(m[2])));
}

const warningsOf = (file: ConfigFile, text: string): Warning[] | null => {
  const parsed = parseJson(text);
  return parsed.ok ? clientWarnings(file, parsed.value).map((f) => ({ path: fieldPath(f.path), field: f.path, message: f.message })) : null;
};
const within = (outer: Path, inner: Path) => outer.length <= inner.length && outer.every((s, i) => inner[i] === s);
const show = (w: Warning) => `${w.path ? pathText(w.path) || '(file)' : w.field} ${w.message}`;
/** What of `a` is not in `b`, as a multiset of shown warnings. */
const minus = (a: Warning[], b: Warning[]) => {
  const rest = b.map(show);
  return a.filter((w) => {
    const i = rest.indexOf(show(w));
    if (i >= 0) rest.splice(i, 1);
    return i < 0;
  });
};

/** What a write does: sets (or adds) the value at `path`, or removes it. */
export interface Change { op: 'set' | 'remove'; path: Path }

/**
 * The one guard of every write: why the client would not take `after`, made from `before` by `change`; empty when it
 * would. At the changed place (the path, what is around it and what is in it) a place without warnings must stay so; a
 * place with warnings must lose at least one of them, even if the parser then reports its next problem, so a broken
 * place can be repaired step by step. Every other warning must stay as it was. Removing an item of a list moves the
 * warnings of the items after it up by one first.
 */
export function editProblems(file: ConfigFile, before: string, after: string, change: Change): string[] {
  const now = warningsOf(file, after);
  if (!now) return ['The text would not be valid JSON.'];
  let old = warningsOf(file, before) ?? [];
  const { op, path } = change;
  const last = path[path.length - 1];
  const item = op === 'remove' && typeof last === 'number';
  if (item) {
    const list = path.slice(0, -1);
    old = old.flatMap((w) => {
      if (!w.path || !within(list, w.path) || w.path.length === list.length) return [w];
      const i = w.path[list.length] as number;
      if (i === last) return [];
      return [i > last ? { ...w, path: [...list, i - 1, ...w.path.slice(list.length + 1)] } : w];
    });
  }
  // After an item is removed, its place holds the next item: only what is around it is local then.
  const local = (w: Warning) => !w.path || (within(w.path, path) && !(item && w.path.length === path.length)) || (!item && within(path, w.path));
  const oldLocal = old.filter(local);
  const nowLocal = now.filter(local);
  if (!oldLocal.length && nowLocal.length) return nowLocal.map(show);
  if (oldLocal.length && !minus(oldLocal, nowLocal).length) return oldLocal.map((w) => `Fix this first: ${show(w)}`);
  return minus(now.filter((w) => !local(w)), old.filter((w) => !local(w))).map(show);
}

/**
 * A value made in the setting panel before it goes into the text: a new item of the list `into`, a key at `into`, or an
 * entry of the map `into` under `key`. `pattern` is the catalogue's pattern of the value.
 */
export interface Draft {
  file: ConfigFile;
  mode: 'item' | 'key' | 'entry';
  into: Path;
  pattern: string;
  value: unknown;
  key: string;
}

/** A key that is not set, at its initial value (its default, else empty): the new text when the guard takes it, else null. */
export function addedKey(file: ConfigFile, text: string, path: Path, pattern: string): string | null {
  try {
    const next = setValue(text, path, initial(CATALOGUES[file], pattern)).text;
    return editProblems(file, text, next, { op: 'set', path }).length ? null : next;
  } catch {
    return null;
  }
}

/** The draft of a key that is not set, for a value the guard does not take as it is. */
export const keyDraft = (file: ConfigFile, path: Path, pattern: string): Draft =>
  ({ file, mode: 'key', into: path, pattern, value: initial(CATALOGUES[file], pattern), key: '' });

/** A setting the client knows that the text does not have; `writable`: its default goes in at once. */
export interface Missing { path: Path; pattern: string; writable: boolean }

/**
 * The settings at fixed paths (none in a list item or a map entry) that the text does not have, in catalogue order: an
 * absent object stands for everything under it. Only those with a default or required. Empty when the text is not a JSON
 * object.
 */
export function missing(file: ConfigFile, text: string): Missing[] {
  const catalogue = CATALOGUES[file];
  const tree = parseTree(text);
  if (tree.error !== null || tree.root?.type !== 'object') return [];
  const found: Missing[] = [];
  const walk = (pattern: string, path: Path) => {
    for (const [key, p] of children(catalogue, pattern)) {
      const at = [...path, key];
      const node = nodeAt(tree, at);
      // Optional without a default (auth.oidc for basic login): the client needs nothing there.
      if (!node && catalogue[p].default === undefined && !catalogue[p].required) continue;
      if (!node) found.push({ path: at, pattern: p, writable: catalogue[p].default !== undefined && addedKey(file, text, at, p) !== null });
      else if (node.type === 'object' && catalogue[p].kind.type === 'object') walk(p, at);
    }
  };
  walk('', []);
  return found;
}

/** Add all with defaults: each writable one in order, checked against the text as the ones before it left it. */
export function addDefaults(file: ConfigFile, text: string): { text: string; added: string[]; left: string[] } {
  let next = text;
  const added: string[] = [];
  for (const m of missing(file, text).filter((m) => m.writable)) {
    const after = addedKey(file, next, m.path, m.pattern);
    if (after === null) continue;
    next = after;
    added.push(pathText(m.path));
  }
  return { text: next, added, left: missing(file, next).map((m) => pathText(m.path)) };
}

/**
 * A new item of the list at `list`: its required keys. A one-of that must be unique gets the first value the guard takes
 * in an item like the catalogue's example (values not used yet tried first), else the first one not used.
 */
export function newItem(file: ConfigFile, text: string, list: Path): unknown {
  const catalogue = CATALOGUES[file];
  const item = `${lookup(catalogue, list)!.pattern}[]`;
  const value = initial(catalogue, item) as Record<string, unknown>;
  const node = nodeAt(parseTree(text), list);
  const siblings = node ? JSON.parse(text.slice(node.start, node.end)) as unknown[] : [];
  for (const [key, pattern] of children(catalogue, item)) {
    const kind = catalogue[pattern].kind;
    if (!catalogue[pattern].unique || kind.type !== 'enum') continue;
    const used = siblings.map((s) => (isObject(s) ? s[key] : undefined));
    const order = [...kind.values.filter((v) => !used.includes(v)), ...kind.values.filter((v) => used.includes(v))];
    const takes = (v: string) => {
      try {
        const edit = appendItem(text, list, { ...(catalogue[item].example as object), [key]: v });
        return !editProblems(file, text, edit.text, { op: 'set', path: [...list, siblings.length] }).length;
      } catch {
        return false;
      }
    };
    value[key] = order.find(takes) ?? order[0];
  }
  return value;
}

/** The settings a draft of an object asks for: required, nearly always set, and those it already has; of its shape only. */
export function draftFields(catalogue: Catalogue, pattern: string, value: unknown): [string, string][] {
  if (catalogue[pattern].kind.type !== 'object') return [];
  const others = otherShapes(catalogue, pattern, value);
  return children(catalogue, pattern).filter(([key, p]) => key !== '*' && !(others.includes(key) && !(isObject(value) && key in value))
    && (catalogue[p].required || catalogue[p].featured || (isObject(value) && key in value)));
}

/** The draft of an object in another of its shapes: what the shapes share is kept, the new shape's settings start empty. */
export function reshape(catalogue: Catalogue, pattern: string, value: unknown, shape: string): unknown {
  const shapes = catalogue[pattern].shapes ?? {};
  if (!Object.hasOwn(shapes, shape)) return value;
  const own = Object.values(shapes).flat();
  const kept = Object.entries(isObject(value) ? value : {}).filter(([k]) => !own.includes(k));
  const needed = shapes[shape].filter((k) => catalogue[`${pattern}.${k}`].required).map((k) => [k, initial(catalogue, `${pattern}.${k}`)]);
  return fillDraft(catalogue, pattern, Object.fromEntries([...kept, ...needed]));
}

/** An optional choice without a default: its input offers "(none)", which leaves the key out. */
export const noneChoice = (s: Setting): boolean => s.kind.type === 'enum' && !s.required && s.default === undefined;

/**
 * A draft shows the settings it asks for at their default or empty, so its inputs show what the client would use; an
 * optional choice without a default starts at "(none)".
 */
export function fillDraft(catalogue: Catalogue, pattern: string, value: unknown): unknown {
  if (catalogue[pattern].kind.type !== 'object' || !isObject(value)) return value;
  const fields = draftFields(catalogue, pattern, value).filter(([, p]) => !noneChoice(catalogue[p]));
  return { ...Object.fromEntries(fields.map(([k, p]) => [k, initial(catalogue, p)])), ...value };
}

const empty = (v: unknown) => v === undefined || v === '' || (Array.isArray(v) && !v.length) || (isObject(v) && !Object.keys(v).length);

/** The draft as it goes into the text: optional keys left empty or at their default are left out. */
export function cleanDraft(catalogue: Catalogue, pattern: string, value: unknown): unknown {
  if (catalogue[pattern].kind.type !== 'object' || !isObject(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([key, v]) => {
    const s = catalogue[`${pattern}.${key}`];
    return !s || s.required || !(empty(v) || JSON.stringify(v) === JSON.stringify(s.default));
  }));
}

export function insertDraft(text: string, draft: Draft): Edit {
  const value = cleanDraft(CATALOGUES[draft.file], draft.pattern, draft.value);
  if (draft.mode === 'item') return appendItem(text, draft.into, value);
  return setValue(text, draft.mode === 'entry' ? [...draft.into, draft.key] : draft.into, value);
}

/** Where the inserted value is in the new text. */
export function insertedPath(text: string, draft: Draft): Path {
  if (draft.mode === 'entry') return [...draft.into, draft.key];
  if (draft.mode === 'key') return draft.into;
  return [...draft.into, (nodeAt(parseTree(text), draft.into)?.items?.length ?? 1) - 1];
}

/** Why the draft cannot go in yet: the client's warnings it would cause. Empty: Insert. */
export function draftProblems(text: string, draft: Draft): string[] {
  const tree = parseTree(text);
  if (tree.error !== null) return ['The text is not valid JSON: fix the syntax error first.'];
  if (draft.mode === 'entry') {
    if (!draft.key.trim()) return ['A key is needed.'];
    if (nodeAt(tree, [...draft.into, draft.key])) return [`"${draft.key}" is there already.`];
  }
  try {
    return editProblems(draft.file, text, insertDraft(text, draft).text, { op: 'set', path: insertedPath(insertDraft(text, draft).text, draft) });
  } catch (error) {
    return [(error as Error).message];
  }
}

/** A name from the model browser: a class, or a property or association of the class `selected`, defined by `definedBy`. */
export interface Row {
  kind: 'type' | 'aspect' | 'property' | 'association';
  name: string;
  title: string;
  dataType?: string;
  definedBy: string;
  selected: string;
}

/**
 * Where a name can go at the cursor: `set` the model-name setting at `path`, `append` to the list of names at `path`,
 * open a draft of a new `item` of the list of objects at `path` (the name goes into its key `carrier`), or a draft of a
 * new `group` of the forms config.
 */
export interface Place {
  file: ConfigFile;
  mode: 'set' | 'append' | 'item' | 'group';
  path: Path;
  pattern: string;
  expect: RefKind;
  carrier?: string;
  /** The insert button's text: it names the target. */
  label: string;
}

const ITEM_LABELS: Record<string, string> = {
  'listings.columns': 'Add as column',
  'listings.indicators': 'Add as indicator',
  searchFacets: 'Add as facet',
  'searchForms[].fields': 'Add as search field',
  'searchForms[].columns': 'Add as result column',
  'groups[].properties': 'Add to this group',
};

/** The key of an item of the list of objects that holds a model name, if it has one. */
function carrierOf(catalogue: Catalogue, list: string): string | undefined {
  return children(catalogue, `${list}[]`).find(([, p]) => catalogue[p].kind.type === 'model')?.[0];
}

/**
 * The places for names at `at`, nearest first: the setting there and each one around it. Inside an item, the list of
 * names of that item counts when it has only one (a group's properties; a search form has two, so neither).
 */
export function insertPlaces(file: ConfigFile, text: string, at: Path): Place[] {
  const catalogue = CATALOGUES[file];
  const places: Place[] = [];
  const add = (place: Omit<Place, 'file'>) => {
    if (!places.some((p) => p.mode === place.mode && pathText(p.path) === pathText(place.path) && p.carrier === place.carrier)) places.push({ file, ...place });
  };
  // One place per key that holds a model name: an indicator takes a property or an aspect.
  const item = (path: Path, pattern: string) => {
    for (const [carrier, p] of children(catalogue, `${pattern}[]`)) {
      const kind = catalogue[p].kind;
      if (kind.type === 'model') add({ mode: 'item', path, pattern, expect: kind.expect, carrier, label: ITEM_LABELS[pattern] ?? 'Add as item' });
    }
  };
  if (parseTree(text).error !== null) return [];
  for (let n = at.length; n >= 0; n--) {
    const found = lookup(catalogue, at.slice(0, n));
    if (!found) continue;
    const { pattern, path } = found;
    const kind = catalogue[pattern].kind;
    const last = path[path.length - 1];
    if (kind.type === 'model') add({ mode: 'set', path, pattern, expect: kind.expect, label: 'Use here' });
    else if (kind.type === 'models') add({ mode: 'append', path, pattern, expect: kind.expect, label: `Add to ${String(last)}` });
    else if (kind.type === 'objects') {
      item(path, pattern);
      if (file === FORMS_FILE && pattern === 'groups') add({ mode: 'group', path, pattern, expect: 'class', label: 'Add as group' });
    } else if (pattern.endsWith('[]')) {
      const lists = children(catalogue, pattern).filter(([, p]) => catalogue[p].kind.type === 'objects' && carrierOf(catalogue, p));
      if (lists.length === 1) item([...path, lists[0][0]], lists[0][1]);
    }
  }
  return places;
}

export function accepts(expect: RefKind, row: Row): boolean {
  switch (expect) {
    case 'type': case 'aspect': return row.kind === expect;
    case 'class': case 'prefix': return row.kind === 'type' || row.kind === 'aspect';
    case 'property': case 'association': return row.kind === expect;
    case 'member': return row.kind === 'property' || row.kind === 'association';
  }
}

/** The nearest place that takes this kind of name. */
export const placeFor = (places: Place[], row: Row): Place | undefined => places.find((p) => accepts(p.expect, row));

const localName = (name: string) => name.slice(name.indexOf(':') + 1);
// Ids go into URLs: letters, digits, _ and -, starting with a letter or digit.
const idOf = (name: string) => localName(name).replace(/[^\w-]/g, '').replace(/^[_-]+/, '') || 'item';
const DATE = /^d:date(time)?$/;

/**
 * The value a name puts in at a place, with what the model knows: titles become English labels (the language the model
 * titles are in) where the client shows the raw name without a label, else the local name.
 */
export function prefill(place: Place, row: Row, dict: Dictionary): unknown {
  if (place.mode === 'set' || place.mode === 'append') return place.expect === 'prefix' ? row.name.split(':')[0] : row.name;
  if (place.mode === 'group') {
    return {
      id: idOf(row.name),
      ...(row.title ? { label: { en: row.title } } : {}),
      appliesTo: [row.name],
      properties: (dict.classes.get(row.name)?.properties ?? []).map((p) => ({ name: p.name })),
    };
  }
  const catalogue = CATALOGUES[place.file];
  const value: Record<string, unknown> = {};
  if (place.pattern === 'searchFacets') value.type = 'field';
  if (catalogue[`${place.pattern}[].id`]?.required) value.id = idOf(row.name);
  value[place.carrier!] = row.name;
  // The settings of the item's shape, as the name made it (an indicator by property or by aspect).
  const others = otherShapes(catalogue, `${place.pattern}[]`, value);
  const has = (key: string) => !others.includes(key) && catalogue[`${place.pattern}[].${key}`];
  // The forms config needs no label: without one the client shows the repository's title in the user's language.
  // A facet's or a search field's label is required; a column's heading reads better as the local name than the prefixed one.
  if (has('label') && place.file === APP_FILE) value.label = { en: row.title || localName(row.name) };
  // Names in appliesTo are exact: the aspect that defines the property, else the type chosen in the browser.
  if (has('appliesTo') && row.kind === 'property') value.appliesTo = [dict.classes.get(row.definedBy)?.kind === 'aspect' ? row.definedBy : row.selected];
  const date = DATE.test(row.dataType ?? '');
  if (has('format') && date) value.format = 'date';
  if (has('widget') && date) value.widget = 'dateRange';
  if (has('values') && row.dataType === 'd:boolean') value.values = { true: { label: { en: row.title || localName(row.name) }, icon: 'check' } };
  return value;
}
