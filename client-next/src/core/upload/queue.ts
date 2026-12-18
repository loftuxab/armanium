import type { WriteError } from '../actions/errors';
import type { AppNode } from '../api/nodes';
import type { UploadMode } from '../api/upload';
import { uploadRefusal, type UploadRefusal, type UploadRules } from './rules';

// The upload queue as a pure state machine; UploadProvider runs the requests and feeds the results back.

/** What the queue needs of a file; a File in the app, a plain object in the tests. */
export type FileLike = { name: string; size: number };

/** `refused`: never sent, by the upload rules of the config (see `refusal`); finished from the start and not retried. */
export type UploadStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled' | 'conflict' | 'skipped' | 'refused';
export type ConflictChoice = 'version' | 'rename' | 'skip';

/** At most this many uploads run at once; the rest wait. */
export const CONCURRENCY = 3;

export interface UploadItem<F extends FileLike = File> {
  id: number;
  /** The files added together (one pick or one drop); completion is announced once per batch. */
  batch: number;
  folderId: string;
  folderName: string;
  file: F;
  /** The name it is uploaded as: the file's own, or the existing document's for a new version. */
  name: string;
  mode: UploadMode;
  status: UploadStatus;
  /** Bytes sent so far. */
  loaded: number;
  /** Why it failed. */
  error?: WriteError;
  /** Why it was refused. */
  refusal?: UploadRefusal;
  /** For a name conflict: the item already in the folder, null when it could not be read. */
  existing?: AppNode | null;
  /** The document as stored (a new name after auto-rename, the version label). */
  result?: AppNode;
  /** Removed from the list by the user (Clear); still counted in its batch's result until the whole batch has left the list. */
  cleared?: true;
}

export interface UploadState<F extends FileLike = File> {
  items: UploadItem<F>[];
  nextId: number;
  nextBatch: number;
}

export type UploadAction<F extends FileLike = File> =
  /** `rules`: files they refuse enter the list as `refused`. */
  | { type: 'add'; folderId: string; folderName: string; files: F[]; rules?: UploadRules }
  | { type: 'start'; id: number }
  | { type: 'progress'; id: number; loaded: number }
  | { type: 'done'; id: number; node: AppNode }
  | { type: 'failed'; id: number; error: WriteError }
  | { type: 'conflict'; id: number; existing: AppNode | null }
  | { type: 'cancel'; id: number }
  | { type: 'retry'; id: number }
  | { type: 'decide'; batch: number; choice: ConflictChoice }
  /** Only an uploaded or skipped file; a failed or cancelled one is retried, or goes with the whole list. */
  | { type: 'remove'; id: number }
  /** Empties the list when nothing runs; files waiting for a conflict choice are given up (as by Cancel). */
  | { type: 'clearAll' };

export const emptyQueue = <F extends FileLike = File>(): UploadState<F> => ({ items: [], nextId: 1, nextBatch: 1 });

export const isActive = (i: UploadItem<FileLike>) => i.status === 'queued' || i.status === 'running';
/** Still to be done: running, waiting, or waiting for a decision on a name conflict. */
const isOpen = (i: UploadItem<FileLike>) => isActive(i) || i.status === 'conflict';
export const isFinished = (i: UploadItem<FileLike>) => !isOpen(i);

/** Cleared items leave for good once nothing of their batch is left in the list. */
const prune = <F extends FileLike>(items: UploadItem<F>[]) =>
  items.filter((i) => !i.cleared || items.some((j) => j.batch === i.batch && !j.cleared));
const removable = (i: UploadItem<FileLike>) => i.status === 'done' || i.status === 'skipped' || i.status === 'refused';

export function uploadReducer<F extends FileLike>(state: UploadState<F>, action: UploadAction<F>): UploadState<F> {
  const update = (id: number, from: UploadStatus[], change: (i: UploadItem<F>) => Partial<UploadItem<F>>): UploadState<F> => {
    const item = state.items.find((i) => i.id === id);
    // Late events (progress or a result after a cancel) change nothing.
    if (!item || !from.includes(item.status)) return state;
    return { ...state, items: state.items.map((i) => (i === item ? { ...i, ...change(i) } : i)) };
  };
  switch (action.type) {
    case 'add': {
      if (action.files.length === 0) return state;
      const batch = state.nextBatch;
      const added = action.files.map((file, n): UploadItem<F> => {
        const refusal = action.rules && uploadRefusal(file, action.rules);
        return {
          id: state.nextId + n, batch, folderId: action.folderId, folderName: action.folderName, file, name: file.name,
          mode: 'create', status: refusal ? 'refused' : 'queued', loaded: 0, ...(refusal && { refusal }),
        };
      });
      return { items: [...state.items, ...added], nextId: state.nextId + added.length, nextBatch: batch + 1 };
    }
    case 'start':
      return update(action.id, ['queued'], () => ({ status: 'running', loaded: 0 }));
    case 'progress':
      return update(action.id, ['running'], () => ({ loaded: action.loaded }));
    case 'done':
      return update(action.id, ['running'], (i) => ({ status: 'done', loaded: i.file.size, result: action.node }));
    case 'failed':
      return update(action.id, ['running'], () => ({ status: 'failed', error: action.error }));
    case 'conflict':
      return update(action.id, ['running'], () => ({ status: 'conflict', existing: action.existing, loaded: 0 }));
    case 'cancel':
      return update(action.id, ['queued', 'running', 'conflict'], () => ({ status: 'cancelled' }));
    case 'retry': {
      // A batch of its own, so its completion is announced again.
      const next = update(action.id, ['failed', 'cancelled'], () => ({ status: 'queued', batch: state.nextBatch, loaded: 0, error: undefined }));
      return next === state ? state : { ...next, items: prune(next.items), nextBatch: state.nextBatch + 1 };
    }
    case 'decide': {
      const decided = (i: UploadItem<F>): UploadItem<F> => {
        if (i.batch !== action.batch || i.status !== 'conflict') return i;
        if (action.choice === 'skip') return { ...i, status: 'skipped' };
        if (action.choice === 'rename') return { ...i, status: 'queued', mode: 'rename' };
        return { ...i, status: 'queued', mode: 'version', name: i.existing?.name ?? i.name };
      };
      return { ...state, items: state.items.map(decided) };
    }
    case 'remove':
      return { ...state, items: prune(state.items.map((i) => (i.id === action.id && removable(i) ? { ...i, cleared: true } : i))) };
    case 'clearAll':
      return state.items.some(isActive) ? state : { ...state, items: [] };
  }
}

/** The waiting uploads that may start now, oldest first, so no more than `limit` run at once. */
export function toStart<F extends FileLike>(state: UploadState<F>, limit = CONCURRENCY): UploadItem<F>[] {
  const running = state.items.filter((i) => i.status === 'running').length;
  return state.items.filter((i) => i.status === 'queued').slice(0, Math.max(0, limit - running));
}

const batchesWhere = <F extends FileLike>(state: UploadState<F>, test: (items: UploadItem<F>[]) => boolean): number[] => {
  const ids = [...new Set(state.items.map((i) => i.batch))];
  return ids.filter((b) => test(state.items.filter((i) => i.batch === b)));
};

/**
 * Batches that had something left to do before and have nothing now (also when the list was emptied
 * meanwhile): announce them and refresh their folder once.
 */
export function finishedBatches<F extends FileLike>(prev: UploadState<F>, next: UploadState<F>): number[] {
  return batchesWhere(prev, (items) => items.some(isOpen)).filter((b) => batchItems(next, b).every(isFinished));
}

/** Batches with name conflicts and nothing running: waiting for the user's choice. */
export const awaitingDecision = <F extends FileLike>(state: UploadState<F>): number[] =>
  batchesWhere(state, (items) => !items.some(isActive) && items.some((i) => i.status === 'conflict'));

export const batchItems = <F extends FileLike>(state: UploadState<F>, batch: number) =>
  state.items.filter((i) => i.batch === batch);

export function batchCounts(items: UploadItem<FileLike>[]) {
  const count = (s: UploadStatus) => items.filter((i) => i.status === s).length;
  return { total: items.length, done: count('done'), failed: count('failed'), cancelled: count('cancelled'), skipped: count('skipped'), refused: count('refused') };
}
