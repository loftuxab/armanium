// No dependencies: the JSON text is the configurator's single source of truth, so where the cursor is and every edit work
// on the text itself and keep everything they do not change byte for byte.

export type Segment = string | number;
export type Path = Segment[];

export interface JsonNode {
  type: 'object' | 'array' | 'string' | 'number' | 'literal';
  /** Offsets of the value in the text; `end` is exclusive. A container that is not closed ends where the text ends. */
  start: number;
  end: number;
  members?: Member[];
  items?: JsonNode[];
  /** A container whose closing bracket the text has. */
  closed?: boolean;
}

export interface Member {
  key: string;
  keyStart: number;
  keyEnd: number;
  value?: JsonNode;
}

export interface Tree {
  root?: JsonNode;
  /** Where the text stops being JSON; null when all of it is. */
  error: number | null;
}

const WS = new Set([' ', '\t', '\n', '\r']);

/** The tree of the text as far as it is JSON: a syntax error stops the scan but keeps everything before it. */
export function parseTree(text: string): Tree {
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const fail = (): never => { throw i; };
  const ws = () => { while (i < text.length && WS.has(text[i])) i++; };
  const string = (): string => {
    const start = i++;
    while (i < text.length && text[i] !== '"') {
      if (text[i] === '\\') i++;
      else if (text.charCodeAt(i) < 0x20) fail();
      i++;
    }
    if (i >= text.length) fail();
    i++;
    try {
      return JSON.parse(text.slice(start, i)) as string;
    } catch {
      i = start;
      return fail();
    }
  };
  const value = (attach: (node: JsonNode) => void): void => {
    ws();
    const node: JsonNode = { type: 'literal', start: i, end: text.length };
    const c = text[i];
    if (c === '{' || c === '[') {
      const object = c === '{';
      node.type = object ? 'object' : 'array';
      if (object) node.members = [];
      else node.items = [];
      attach(node);
      i++;
      ws();
      if (text[i] === (object ? '}' : ']')) {
        node.end = ++i;
        node.closed = true;
        return;
      }
      for (;;) {
        if (object) {
          ws();
          if (text[i] !== '"') fail();
          const keyStart = i;
          const member: Member = { key: string(), keyStart, keyEnd: i };
          node.members!.push(member);
          ws();
          if (text[i] !== ':') fail();
          i++;
          value((v) => { member.value = v; });
        } else {
          value((v) => node.items!.push(v));
        }
        ws();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === (object ? '}' : ']')) { node.end = ++i; node.closed = true; return; }
        fail();
      }
    }
    if (c === '"') {
      node.type = 'string';
      string();
    } else {
      const m = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(i, i + 400));
      if (!m) fail();
      node.type = /^[tfn]/.test(m![0]) ? 'literal' : 'number';
      i += m![0].length;
    }
    node.end = i;
    attach(node);
  };
  let root: JsonNode | undefined;
  try {
    value((n) => { root = n; });
    ws();
    return { root, error: i < text.length ? i : null };
  } catch (at) {
    return { root, error: at as number };
  }
}

export interface Location {
  path: Path;
  /** In the key or the value at `path`, or between the entries of the object or array at `path`. */
  at: 'key' | 'value' | 'inside';
  /** On a key, or under one, that the same object has again later: the client reads only the last. */
  duplicate?: true;
}

/** Where `offset` is: a position touching a key or a value counts as that key or value. */
export function locate(tree: Tree, offset: number): Location {
  const path: Path = [];
  let duplicate = false;
  const result = (at: Location['at']): Location => (duplicate ? { path, at, duplicate: true } : { path, at });
  if (!tree.root || offset < tree.root.start || offset > tree.root.end) return { path, at: 'inside' };
  let node: JsonNode = tree.root;
  for (;;) {
    const container = node.type === 'object' || node.type === 'array';
    // On the brackets themselves: the container as a value (the root has no key: between its entries).
    if (!container || offset === node.start || (offset === node.end && node.closed)) {
      return result(path.length ? 'value' : 'inside');
    }
    let next: JsonNode;
    if (node.members) {
      const member: Member | undefined = node.members.find((m) => offset >= m.keyStart && offset <= (m.value?.end ?? m.keyEnd));
      if (!member) return result('inside');
      path.push(member.key);
      if (lastMember(node.members, member.key) !== member) duplicate = true;
      if (offset <= member.keyEnd || !member.value || offset < member.value.start) return result(offset <= member.keyEnd ? 'key' : 'value');
      next = member.value;
    } else {
      const index = node.items!.findIndex((v) => offset >= v.start && offset <= v.end);
      if (index < 0) return result('inside');
      path.push(index);
      next = node.items![index];
    }
    node = next;
  }
}

// JSON.parse keeps the last of two equal keys, and so does the client.
const lastMember = (members: Member[], key: string) => [...members].reverse().find((m) => m.key === key);

/** The node at `path`, or undefined when the text does not have it. */
export function nodeAt(tree: Tree, path: Path): JsonNode | undefined {
  let node = tree.root;
  for (const segment of path) {
    if (!node) return undefined;
    node = typeof segment === 'number' ? node.items?.[segment] : (node.members && lastMember(node.members, segment)?.value);
  }
  return node;
}

/** The value of the node, or undefined when it is not complete JSON. */
export function valueOf(text: string, node: JsonNode | undefined): unknown {
  if (!node) return undefined;
  try {
    return JSON.parse(text.slice(node.start, node.end));
  } catch {
    return undefined;
  }
}

export interface Edit {
  text: string;
  /** The changed part in the new text: before `start` and after `end` it is the old text. */
  start: number;
  end: number;
}

/** The document's own style: its newline (CRLF or LF) and one level of indentation (the first indented line's). */
export function styleOf(text: string): { newline: string; indent: string } {
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const indent = /\n([ \t]+)\S/.exec(text)?.[1];
  return { newline, indent: indent ? (indent[0] === '\t' ? '\t' : indent) : '  ' };
}

const lineIndent = (text: string, offset: number) => /^[ \t]*/.exec(text.slice(text.lastIndexOf('\n', offset - 1) + 1))![0];
const multiLine = (text: string, from: number, to: number) => text.slice(from, to).includes('\n');

/** JSON for `value` at an indentation of `base`: short values on one line, longer objects and arrays one entry per line. */
export function format(value: unknown, base: string, style: { newline: string; indent: string }): string {
  const inline = (v: unknown): string => {
    if (Array.isArray(v)) return v.length ? `[${v.map(inline).join(', ')}]` : '[]';
    if (v && typeof v === 'object') {
      const entries = Object.entries(v);
      return entries.length ? `{ ${entries.map(([k, x]) => `${JSON.stringify(k)}: ${inline(x)}`).join(', ')} }` : '{}';
    }
    return JSON.stringify(v);
  };
  const one = inline(value);
  if (one.length + base.length <= 100 || !value || typeof value !== 'object') return one;
  const inner = base + style.indent;
  const lines = Array.isArray(value)
    ? value.map((v) => inner + format(v, inner, style))
    : Object.entries(value).map(([k, v]) => `${inner}${JSON.stringify(k)}: ${format(v, inner, style)}`);
  const [open, close] = Array.isArray(value) ? ['[', ']'] : ['{', '}'];
  return lines.length ? `${open}${style.newline}${lines.join(',' + style.newline)}${style.newline}${base}${close}` : open + close;
}

const replace = (text: string, from: number, to: number, insert: string): Edit =>
  ({ text: text.slice(0, from) + insert + text.slice(to), start: from, end: from + insert.length });

/** Adds an entry (`entry` is the text of a member or an item) at the end of a container, in its layout. */
function append(text: string, container: JsonNode, entry: (indent: string) => string, style: { newline: string; indent: string }): Edit {
  const entries = container.members ? container.members.map((m) => ({ start: m.keyStart, end: m.value!.end })) : container.items!;
  if (entries.length === 0) {
    // `{}` gets one entry per line; `[]` keeps a single short item on its line.
    const outer = lineIndent(text, container.start);
    const inner = outer + style.indent;
    // Lines already there stay: the entry goes on a new line after the bracket.
    if (multiLine(text, container.start, container.end)) return replace(text, container.start + 1, container.start + 1, style.newline + inner + entry(inner));
    const one = entry(outer);
    if (container.items && !one.includes('\n') && !one.startsWith('{')) return replace(text, container.start + 1, container.end - 1, one);
    return replace(text, container.start + 1, container.end - 1, `${style.newline}${inner}${entry(inner)}${style.newline}${outer}`);
  }
  const first = entries[0];
  const last = entries[entries.length - 1];
  let separator: string;
  if (multiLine(text, container.start, first.start)) separator = style.newline + lineIndent(text, first.start);
  else if (entries.length > 1) separator = text.slice(entries[0].end, entries[1].start).replace(/^\s*,/, '');
  else separator = ' ';
  const indent = multiLine(text, container.start, first.start) ? lineIndent(text, first.start) : lineIndent(text, container.start);
  return replace(text, last.end, last.end, `,${separator}${entry(indent)}`);
}

function requireValid(tree: Tree) {
  if (tree.error !== null || !tree.root) throw new Error('the text is not valid JSON');
}

/**
 * Sets the value at `path`: replaces it where the text has it, else adds the key at the end of its object, adding the
 * objects on the way that are missing. An array index must exist (see `appendItem`).
 */
export function setValue(text: string, path: Path, value: unknown): Edit {
  const tree = parseTree(text);
  requireValid(tree);
  const style = styleOf(text);
  const node = nodeAt(tree, path);
  if (node) return replace(text, node.start, node.end, format(value, lineIndent(text, node.start), style));
  // The longest part of the path the text has; the rest becomes nested objects in one new member.
  let depth = path.length - 1;
  while (depth > 0 && !nodeAt(tree, path.slice(0, depth))) depth--;
  const parent = nodeAt(tree, path.slice(0, depth))!;
  const key = path[depth];
  if (parent.type !== 'object' || typeof key !== 'string') throw new Error(`no ${typeof key === 'number' ? 'item' : 'object'} at ${pathText(path.slice(0, depth + 1))}`);
  if (path.slice(depth + 1).some((s) => typeof s === 'number')) throw new Error(`no array at ${pathText(path)}`);
  const nested = path.slice(depth + 1).reduceRight<unknown>((v, k) => ({ [k]: v }), value);
  return append(text, parent, (indent) => `${JSON.stringify(key)}: ${format(nested, indent, style)}`, style);
}

/** Adds `value` as the last item of the array at `path`; a missing array is added with it. */
export function appendItem(text: string, path: Path, value: unknown): Edit {
  const tree = parseTree(text);
  requireValid(tree);
  const node = nodeAt(tree, path);
  if (!node) return setValue(text, path, [value]);
  if (node.type !== 'array') throw new Error(`${pathText(path)} is not an array`);
  const style = styleOf(text);
  return append(text, node, (indent) => format(value, indent, style), style);
}

/** Removes the member or item at `path` with its separator, so the rest stays as it was. */
/** Removes the value at `path`; a key its object has more than once goes everywhere, else an ignored one comes back. */
export function remove(text: string, path: Path): Edit {
  let edit = removeOne(text, path);
  while (typeof path[path.length - 1] === 'string' && nodeAt(parseTree(edit.text), path)) {
    const next = removeOne(edit.text, path);
    const tail = Math.min(edit.text.length - edit.end, next.text.length - next.end);
    edit = { text: next.text, start: Math.min(edit.start, next.start), end: next.text.length - tail };
  }
  return edit;
}

function removeOne(text: string, path: Path): Edit {
  const tree = parseTree(text);
  requireValid(tree);
  const parent = nodeAt(tree, path.slice(0, -1));
  const last = path[path.length - 1];
  const entries = parent?.members
    ? parent.members.map((m) => ({ start: m.keyStart, end: m.value!.end, key: m.key as Segment }))
    : (parent?.items ?? []).map((v, i) => ({ start: v.start, end: v.end, key: i as Segment }));
  const index = entries.map((e) => e.key).lastIndexOf(last);
  if (!parent || index < 0) throw new Error(`nothing at ${pathText(path)}`);
  if (entries.length === 1) return replace(text, parent.start + 1, parent.end - 1, '');
  if (index > 0) return replace(text, entries[index - 1].end, entries[index].end, '');
  return replace(text, entries[0].start, entries[1].start, '');
}

/** `listings.columns[2].property`; the root is the empty string. */
export function pathText(path: Path): string {
  return path.map((s, i) => (typeof s === 'number' ? `[${s}]` : i ? `.${s}` : s)).join('');
}
