import { describe, expect, it } from 'vitest';
import { custom } from '../custom';
import type { MessageKey } from '../core/i18n';
import { en } from '../core/i18n/en';
import { SUPPORTED_LANGUAGES } from '../core/i18n/languages';
import { custom as samples } from '.';
import { messages } from './messages';

describe('the extension samples', () => {
  // Every source outside this folder, by its path from the project root, read as text.
  const all = import.meta.glob(['/src/**/*.ts', '/src/**/*.tsx', '!/src/extension-samples/**'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
  // Static imports and re-exports (`from '…'`), side-effect imports (`import '…'`) and dynamic `import('…')`.
  const specifiers = (code: string) => [...code.matchAll(/\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1] ?? m[2]);

  it('are imported by nothing in src/core, src/custom or src/configurator', () => {
    const sources = Object.entries(all).filter(([path]) => /^\/src\/(core|custom|configurator)\//.test(path));
    expect(sources.length).toBeGreaterThan(100);
    const offending = sources.flatMap(([path, code]) => specifiers(code).filter((s) => /extension-samples/.test(s)).map((s) => `${path}: ${s}`));
    expect(offending).toEqual([]);
  });

  it('take the place of src/custom in the test project samples; in product nothing is registered', () => {
    if (import.meta.env.CUSTOM === 'samples') expect(custom).toBe(samples);
    else expect(custom).toEqual({ messages: {} });
  });
});

describe('the sample texts', () => {
  it('have every key in English, the language the others fall back to', () => {
    const english = { ...en, ...messages.en };
    const missing = SUPPORTED_LANGUAGES.flatMap((language) => Object.keys(messages[language] ?? {}).filter((key) => !(key in english)).map((key) => `${language}: ${key}`));
    expect(missing).toEqual([]);
  });

  it('are message keys beside core\'s; an unknown key is still a type error (checked by tsc in npm run build)', () => {
    const keys: MessageKey[] = ['samplePublishAction', 'samplePublishTitle', 'cancel'];
    // @ts-expect-error a key neither core nor the sample has
    const unknown: MessageKey = 'sampleNoSuchKey';
    expect([...keys, unknown]).toHaveLength(4);
  });
});
