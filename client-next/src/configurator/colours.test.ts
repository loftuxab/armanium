import { describe, expect, it } from 'vitest';
import { colourGroups, colourTokens, toHex } from './colours';

// Vitest serves every stylesheet empty, `?raw` too: the real core styles are read from the disk (Node, no @types/node).
const fs = (globalThis as unknown as { process: { getBuiltinModule(id: 'node:fs'): { readFileSync(path: URL, encoding: 'utf8'): string } } })
  .process.getBuiltinModule('node:fs');
const css = fs.readFileSync(new URL('../core/styles/app.css', import.meta.url), 'utf8');

describe('toHex', () => {
  it('gives lower-case #rrggbb for #rgb and #rrggbb, null for any other value', () => {
    expect(toHex('#1565C0')).toBe('#1565c0');
    expect(toHex(' #FfF ')).toBe('#ffffff');
    for (const v of ['rgb(0, 0, 0)', 'red', 'var(--primary)', '#12345', '#1565c0aa', '', 7, undefined]) expect(toHex(v)).toBeNull();
  });
});

describe('colourTokens', () => {
  it('reads the hex colours of :root in the core styles with their defaults, not --radius, fonts or html:root', () => {
    const tokens = colourTokens(css);
    expect(tokens).toContainEqual({ name: '--primary', default: '#1565c0' });
    expect(tokens).toContainEqual({ name: '--header-text', default: '#ffffff' });
    const names = tokens.map((t) => t.name);
    for (const n of ['--radius', '--font-sans', '--font-mono', 'color-scheme']) expect(names).not.toContain(n);
    expect(colourTokens('html:root { --x: #000; }\n:root { /* a: b */ --y: #ABC; --z: 4px; }')).toEqual([{ name: '--y', default: '#aabbcc' }]);
  });

  it('returns a token defined twice once, with its last definition', () => {
    expect(colourTokens(':root { --a: #111; --b: #222; --a: #333; --b: var(--a); }')).toEqual([{ name: '--a', default: '#333333' }]);
  });

  it('puts the common tokens first, all of them found, and every other one once under more', () => {
    const { all, common, more } = colourGroups(css);
    expect(common.map((t) => t.name)).toEqual(['--header-bg', '--header-text', '--primary', '--primary-text', '--primary-soft', '--bg', '--surface', '--text', '--muted', '--border']);
    expect(more.map((t) => t.name)).toContain('--indicator-danger-bg');
    expect(common.length + more.length).toBe(all.length);
  });
});
