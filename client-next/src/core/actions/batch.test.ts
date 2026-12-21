import { describe, expect, it } from 'vitest';
import type { AppNode } from '../api/nodes';
import type { Dictionary, Translate } from '../i18n';
import { en } from '../i18n/en';
import { batchText, runBatch, summarise } from './batch';

// A fork's own keys are message keys too, so a key may be missing from `en`: it is then shown as is.
const t: Translate = (key, vars) => ((en as Dictionary)[key] ?? key).replace(/\{(\w+)\}/g, (m, name: string) => vars?.[name] ?? m);
const n = (id: string) => ({ id, name: `${id}.txt` }) as AppNode;
const refusal = (status: number, briefSummary = '') => Object.assign(new Error(JSON.stringify({ error: { briefSummary } })), { status });

describe('runBatch', () => {
  it('runs at most `limit` at once, every item, in order, and keeps going after failures', async () => {
    let running = 0;
    let peak = 0;
    const results = await runBatch([1, 2, 3, 4, 5, 6, 7], async (i) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      if (i % 3 === 0) throw new Error(`no ${i}`);
    }, 3);
    expect(peak).toBe(3);
    expect(results.map((r) => r.item)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(results.map((r) => 'error' in r)).toEqual([false, false, true, false, false, true, false]);
  });
  it('an empty batch does nothing', async () => {
    expect(await runBatch([], async () => {})).toEqual([]);
  });
});

describe('summarise and batchText', () => {
  it('all done: one item by name, several by count', () => {
    expect(batchText(t, summarise([{ item: n('a') }]), ['movedOne', 'movedMany'], { folder: 'X' })).toBe('“a.txt” was moved to “X”.');
    expect(batchText(t, summarise([{ item: n('a') }, { item: n('b') }]), ['movedOne', 'movedMany'], { folder: 'X' })).toBe('2 items were moved to “X”.');
  });
  it('partly failed: done, then the failed ones with the reason the repository gave', () => {
    const s = summarise([{ item: n('a') }, { item: n('b'), error: refusal(409, 'Name already exists in target parent: null') }, { item: n('c'), error: refusal(409, 'node (id:c) is locked') }, { item: n('d'), error: refusal(403) }]);
    expect(s.done.map((x) => x.id)).toEqual(['a']);
    expect(s.failed.map((f) => f.reason)).toEqual(['duplicate', 'locked', 'forbidden']);
    expect(batchText(t, s, ['copiedOne', 'copiedMany'], { folder: 'X' })).toBe(
      '“a.txt” was copied to “X”. 3 failed: b.txt (an item with that name already exists there); c.txt (it or something in it is locked); d.txt (not allowed).',
    );
  });
  it('all failed: only the failures', () => {
    const s = summarise([{ item: n('a'), error: refusal(404) }]);
    expect(batchText(t, s, ['deleted', 'deletedMany'])).toBe('1 failed: a.txt (it or the folder no longer exists).');
  });
});
