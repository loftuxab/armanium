import { describe, expect, it, vi } from 'vitest';
import { translateIn, type Dictionary, type MessageKey } from '.';
import type { Language } from './languages';

// Core keys stand in for a fork's own: what matters is which dictionary has the text.
const dicts: Record<Language, Dictionary> = {
  en: { cancel: 'Cancel', loading: 'Loading {name}…' },
  sv: { cancel: 'Avbryt' },
  'pt-BR': {},
};

describe('translateIn', () => {
  it('takes the text of the language in use, with its placeholders filled in', () => {
    expect(translateIn(dicts, 'sv', 'cancel')).toBe('Avbryt');
    expect(translateIn(dicts, 'en', 'loading', { name: 'a.txt' })).toBe('Loading a.txt…');
  });

  it('falls back to the English text, then to the key, and warns once for each language and key', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(translateIn(dicts, 'sv', 'loading', { name: 'a.txt' })).toBe('Loading a.txt…');
    expect(translateIn(dicts, 'sv', 'loading', { name: 'b.txt' })).toBe('Loading b.txt…');
    expect(translateIn(dicts, 'pt-BR', 'close')).toBe('close');
    expect(warn.mock.calls.map((c) => c[0])).toEqual([
      'Text "loading" is missing in sv: the English text is shown.',
      'Text "close" is missing in pt-BR: the key is shown.',
    ]);
    warn.mockRestore();
  });

  it('takes only own string texts: an Object.prototype name or a value that is no string falls back', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const odd = { en: { cancel: 'Cancel' }, sv: { cancel: 42 }, 'pt-BR': {} } as unknown as Record<Language, Dictionary>;
    expect(translateIn(odd, 'sv', 'cancel')).toBe('Cancel');
    expect(translateIn({ ...odd, sv: { cancel: '' } }, 'sv', 'cancel')).toBe(''); // empty is present: no fallback
    for (const key of ['toString', 'constructor', '__proto__']) expect(translateIn(odd, 'pt-BR', key as MessageKey)).toBe(key);
    warn.mockRestore();
  });
});
