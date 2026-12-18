import { describe, expect, it } from 'vitest';
import type { AppNode } from '../api/nodes';
import {
  awaitingDecision,
  batchCounts,
  batchItems,
  emptyQueue,
  finishedBatches,
  toStart,
  uploadReducer,
  type FileLike,
  type UploadAction,
  type UploadState,
} from './queue';

const files = (...names: string[]): FileLike[] => names.map((name) => ({ name, size: 100 }));
const node = (id: string, name: string, version = '1.0') => ({ id, name, versionLabel: version, isFile: true }) as AppNode;
const run = (state: UploadState<FileLike>, ...actions: UploadAction<FileLike>[]) => actions.reduce(uploadReducer, state);
const add = (...names: string[]): UploadAction<FileLike> => ({ type: 'add', folderId: 'f', folderName: 'Folder', files: files(...names) });
/** The list as shown: cleared items stay in the state only to count in their batch. */
const status = (s: UploadState<FileLike>) => s.items.filter((i) => !i.cleared).map((i) => `${i.name}:${i.status}`);
/** Starts what may start, as the provider does. */
const pump = (s: UploadState<FileLike>) => run(s, ...toStart(s).map((i) => ({ type: 'start' as const, id: i.id })));

describe('upload queue', () => {
  it('runs at most three at once, the rest wait in order', () => {
    let s = pump(run(emptyQueue<FileLike>(), add('a', 'b', 'c', 'd', 'e')));
    expect(status(s)).toEqual(['a:running', 'b:running', 'c:running', 'd:queued', 'e:queued']);
    expect(toStart(s)).toEqual([]);
    s = pump(run(s, { type: 'done', id: 2, node: node('n2', 'b') }));
    expect(status(s)).toEqual(['a:running', 'b:done', 'c:running', 'd:running', 'e:queued']);
    expect(toStart(s, 1)).toEqual([]);
  });

  it('tracks progress and ignores late events for items no longer running', () => {
    let s = pump(run(emptyQueue<FileLike>(), add('a')));
    s = run(s, { type: 'progress', id: 1, loaded: 40 });
    expect(s.items[0].loaded).toBe(40);
    s = run(s, { type: 'cancel', id: 1 });
    const after = run(s, { type: 'progress', id: 1, loaded: 90 }, { type: 'done', id: 1, node: node('x', 'a') }, { type: 'failed', id: 1, error: 'network' });
    expect(after).toBe(s);
    expect(status(s)).toEqual(['a:cancelled']);
  });

  it('cancels waiting and running uploads, not finished ones', () => {
    let s = pump(run(emptyQueue<FileLike>(), add('a', 'b', 'c', 'd')));
    s = run(s, { type: 'cancel', id: 4 }, { type: 'cancel', id: 1 }, { type: 'done', id: 2, node: node('n', 'b') }, { type: 'cancel', id: 2 });
    expect(status(s)).toEqual(['a:cancelled', 'b:done', 'c:running', 'd:cancelled']);
    expect(toStart(s)).toEqual([]);
  });

  it('retries a failed or cancelled upload in a batch of its own', () => {
    let s = pump(run(emptyQueue<FileLike>(), add('a', 'b')));
    s = run(s, { type: 'failed', id: 1, error: 'quota' }, { type: 'cancel', id: 2 });
    expect(s.items[0].error).toBe('quota');
    const before = s;
    s = run(s, { type: 'retry', id: 1 });
    expect(s.items[0]).toMatchObject({ status: 'queued', batch: 2, error: undefined, loaded: 0 });
    expect(finishedBatches(before, s)).toEqual([]);
    s = run(s, { type: 'retry', id: 2 });
    expect(s.items[1].batch).toBe(3);
    // A done item cannot be retried.
    s = pump(s);
    s = run(s, { type: 'done', id: 1, node: node('n', 'a') });
    expect(run(s, { type: 'retry', id: 1 })).toBe(s);
  });

  it('announces a batch once, when nothing in it is left to do', () => {
    let s = pump(run(emptyQueue<FileLike>(), add('a', 'b'), add('c')));
    const events: number[] = [];
    const step = (a: UploadAction<FileLike>) => {
      const next = pump(run(s, a));
      events.push(...finishedBatches(s, next));
      s = next;
    };
    step({ type: 'progress', id: 1, loaded: 10 });
    step({ type: 'progress', id: 1, loaded: 20 });
    step({ type: 'done', id: 1, node: node('n1', 'a') });
    expect(events).toEqual([]);
    step({ type: 'failed', id: 2, error: 'forbidden' });
    expect(events).toEqual([1]);
    step({ type: 'cancel', id: 3 });
    expect(events).toEqual([1, 2]);
    step({ type: 'clearAll' });
    expect(events).toEqual([1, 2]);
    expect(batchCounts(s.items)).toEqual({ total: 0, done: 0, failed: 0, cancelled: 0, skipped: 0, refused: 0 });
  });

  it('adds files the upload rules refuse as finished and not retried; the rest of the batch uploads', () => {
    const rules = { exclude: ['.exe'], maxSizeMb: 1 };
    const big = { name: 'big.txt', size: 2 * 1024 * 1024 };
    const before = run(emptyQueue<FileLike>(), { type: 'add', folderId: 'f', folderName: 'Folder', files: [...files('a.txt', 'SETUP.EXE'), big], rules });
    let s = pump(before);
    expect(status(s)).toEqual(['a.txt:running', 'SETUP.EXE:refused', 'big.txt:refused']);
    expect(s.items.map((i) => i.refusal)).toEqual([undefined, { reason: 'name' }, { reason: 'size', maxSizeMb: 1 }]);
    expect(toStart(s)).toEqual([]);
    expect(run(s, { type: 'retry', id: 2 }, { type: 'start', id: 3 })).toBe(s);
    const next = run(s, { type: 'done', id: 1, node: node('n1', 'a.txt') });
    expect(finishedBatches(s, next)).toEqual([1]);
    s = next;
    expect(batchCounts(batchItems(s, 1))).toMatchObject({ total: 3, done: 1, refused: 2, failed: 0 });
    s = run(s, { type: 'remove', id: 2 });
    expect(status(s)).toEqual(['a.txt:done', 'big.txt:refused']);
  });

  it('refuses nothing without rules', () => {
    const s = run(emptyQueue<FileLike>(), { type: 'add', folderId: 'f', folderName: 'Folder', files: [{ name: 'a.exe', size: 10 ** 9 }] });
    expect(status(s)).toEqual(['a.exe:queued']);
  });

  it('waits for a choice on name conflicts only after the other uploads of the batch stopped', () => {
    let s = pump(run(emptyQueue<FileLike>(), add('a', 'b', 'c')));
    const step = (a: UploadAction<FileLike>) => {
      const next = pump(run(s, a));
      expect(finishedBatches(s, next)).toEqual([]);
      s = next;
    };
    step({ type: 'conflict', id: 1, existing: node('old-a', 'A') });
    expect(awaitingDecision(s)).toEqual([]);
    step({ type: 'conflict', id: 2, existing: null });
    step({ type: 'done', id: 3, node: node('n3', 'c') });
    expect(awaitingDecision(s)).toEqual([1]);
    expect(s.items[0].existing?.id).toBe('old-a');
  });

  it('applies the choice to every conflict of the batch', () => {
    const conflicts = (choice: 'version' | 'rename' | 'skip') => {
      let s = pump(run(emptyQueue<FileLike>(), add('a', 'b'), add('c')));
      s = run(s, { type: 'conflict', id: 1, existing: node('old-a', 'A') }, { type: 'conflict', id: 2, existing: null }, { type: 'conflict', id: 3, existing: null });
      const before = s;
      s = run(s, { type: 'decide', batch: 1, choice });
      return { before, s };
    };
    const version = conflicts('version').s;
    // A new version is uploaded under the existing document's name (the repository compares names in any case).
    expect(version.items.map((i) => [i.name, i.mode, i.status])).toEqual([['A', 'version', 'queued'], ['b', 'version', 'queued'], ['c', 'create', 'conflict']]);
    const rename = conflicts('rename').s;
    expect(rename.items.map((i) => [i.mode, i.status])).toEqual([['rename', 'queued'], ['rename', 'queued'], ['create', 'conflict']]);
    const skip = conflicts('skip');
    expect(status(skip.s)).toEqual(['a:skipped', 'b:skipped', 'c:conflict']);
    expect(finishedBatches(skip.before, skip.s)).toEqual([1]);
    expect(awaitingDecision(skip.s)).toEqual([2]);
    expect(batchCounts(skip.s.items.filter((i) => i.batch === 1))).toMatchObject({ total: 2, skipped: 2 });
  });

  it('removes only an uploaded or skipped file: never a failed, cancelled, waiting or running one', () => {
    let s = pump(run(emptyQueue<FileLike>(), add('a', 'b', 'c', 'd', 'e')));
    s = run(
      s,
      { type: 'done', id: 1, node: node('n', 'a') },
      { type: 'failed', id: 2, error: 'tooLarge' },
      { type: 'conflict', id: 3, existing: null },
      { type: 'cancel', id: 4 },
      { type: 'remove', id: 2 },
      { type: 'remove', id: 3 },
      { type: 'remove', id: 4 },
      { type: 'remove', id: 5 },
    );
    expect(status(s)).toEqual(['a:done', 'b:failed', 'c:conflict', 'd:cancelled', 'e:queued']);
    s = run(s, { type: 'remove', id: 1 });
    expect(status(s)).toEqual(['b:failed', 'c:conflict', 'd:cancelled', 'e:queued']);
    expect(run(emptyQueue<FileLike>(), { type: 'add', folderId: 'f', folderName: 'F', files: [] }).nextBatch).toBe(1);
  });

  it('counts what a batch did, whatever was removed from the list meanwhile', () => {
    let s = pump(run(emptyQueue<FileLike>(), add('a', 'b')));
    s = run(s, { type: 'done', id: 1, node: node('n1', 'a') }, { type: 'conflict', id: 2, existing: null }, { type: 'remove', id: 1 });
    expect(status(s)).toEqual(['b:conflict']);
    const before = s;
    s = run(s, { type: 'decide', batch: 1, choice: 'skip' });
    expect(finishedBatches(before, s)).toEqual([1]);
    expect(batchCounts(batchItems(s, 1))).toMatchObject({ total: 2, done: 1, skipped: 1 });
    // Gone for good once nothing of the batch is left in the list.
    expect(run(s, { type: 'remove', id: 2 }).items).toEqual([]);
  });

  it('closes the whole list only when nothing runs; a batch closed with a conflict still finishes', () => {
    let s = pump(run(emptyQueue<FileLike>(), add('a', 'b')));
    expect(run(s, { type: 'clearAll' })).toBe(s);
    s = run(s, { type: 'done', id: 1, node: node('n1', 'a') }, { type: 'conflict', id: 2, existing: null });
    const before = s;
    s = run(s, { type: 'clearAll' });
    expect(s.items).toEqual([]);
    expect(finishedBatches(before, s)).toEqual([1]);
  });
});
