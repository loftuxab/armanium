import css from '../core/styles/app.css?raw';

export interface ColourToken { name: string; default: string }

/** A hex colour (#rgb or #rrggbb) as `<input type="color">` takes it: lower-case #rrggbb; anything else is null. */
export function toHex(value: unknown): string | null {
  const m = typeof value === 'string' ? /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim()) : null;
  if (!m) return null;
  const digits = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  return `#${digits.toLowerCase()}`;
}

/** The custom properties of the stylesheet's `:root` (not `html:root`) whose value is a hex colour, in their order there. */
export function colourTokens(stylesheet: string): ColourToken[] {
  // Comments first: one of them quotes a `:root { … }` rule.
  const root = /(?<![\w-]):root\s*\{([^}]*)\}/.exec(stylesheet.replace(/\/\*[\s\S]*?\*\//g, ''))?.[1] ?? '';
  // A token defined twice is one token: the last definition wins, as in CSS.
  const values = new Map([...root.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name, toHex(value)]));
  return [...values].flatMap(([name, hex]) => (hex ? [{ name, default: hex }] : []));
}

/** The tokens most themes change, shown first; the others are under "More colours". */
const COMMON = ['--header-bg', '--header-text', '--primary', '--primary-text', '--primary-soft', '--bg', '--surface', '--text', '--muted', '--border'];

/** The colour tokens of a stylesheet: the common ones first, in the order above, then the others in their order there. */
export function colourGroups(stylesheet: string) {
  const all = colourTokens(stylesheet);
  return { all, common: COMMON.flatMap((n) => all.filter((t) => t.name === n)), more: all.filter((t) => !COMMON.includes(t.name)) };
}

export const COLOURS = colourGroups(css);
export const colourToken = (name: string) => COLOURS.all.find((t) => t.name === name);
