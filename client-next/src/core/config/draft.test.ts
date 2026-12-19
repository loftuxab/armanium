import checkDist from '../../../scripts/check-dist.mjs?raw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DRAFT_KEY, draftText } from './draft';

const store = (items: Record<string, string>) => ({ getItem: (k: string) => items[k] ?? null });

describe('draftText', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is null without a window (tests, workers)', () => {
    expect(draftText('app.config.json')).toBeNull();
  });

  it('reads the draft only in a framed page, without a byte order mark', () => {
    vi.stubGlobal('sessionStorage', store({ [`${DRAFT_KEY}app.config.json`]: '\uFEFF{"appName":"Draft"}' }));
    const top = {};
    vi.stubGlobal('window', { self: top, top });
    expect(draftText('app.config.json')).toBeNull();
    vi.stubGlobal('window', { self: {}, top });
    expect(draftText('app.config.json')).toBe('{"appName":"Draft"}');
    expect(draftText('forms.config.json')).toBeNull();
  });

  it('is null when storage access throws in a framed page', () => {
    vi.stubGlobal('sessionStorage', { getItem: () => { throw new Error('blocked'); } });
    vi.stubGlobal('window', { self: {}, top: {} });
    expect(draftText('app.config.json')).toBeNull();
  });

  it('has its storage key among the strings the dist check refuses', () => {
    expect(checkDist).toContain(`'${DRAFT_KEY}'`);
  });
});
