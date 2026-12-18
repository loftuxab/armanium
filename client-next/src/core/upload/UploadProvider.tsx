import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { uploadError } from '../actions/errors';
import { refreshNode } from '../actions/mutations';
import type { AppNode } from '../api/nodes';
import { getChildByName, uploadFile, uploadNewVersion, type UploadRequest } from '../api/upload';
import { getConfig } from '../config/config';
import { queryKeys } from '../hooks/queries';
import {
  batchCounts,
  batchItems,
  emptyQueue,
  finishedBatches,
  isActive,
  toStart,
  uploadReducer,
  type ConflictChoice,
  type UploadState,
} from './queue';

interface Uploads {
  state: UploadState;
  add: (folderId: string, folderName: string, files: File[]) => void;
  cancel: (id: number) => void;
  retry: (id: number) => void;
  remove: (id: number) => void;
  /** Closes the list when nothing runs; files waiting for a conflict choice are given up. */
  clearAll: () => void;
  decide: (batch: number, choice: ConflictChoice) => void;
  /** The batch whose name conflicts are being decided in the dialog, or null. */
  deciding: number | null;
  setDeciding: (batch: number | null) => void;
}

const UploadContext = createContext<Uploads | null>(null);

export function useUploads(): Uploads {
  const ctx = useContext(UploadContext);
  if (!ctx) throw new Error('useUploads must be used inside UploadProvider');
  return ctx;
}

const isAbort = (error: unknown) => (error as { name?: string } | null)?.name === 'AbortError';

/**
 * The upload queue of the session: it lives above the routes, so it keeps running while the user
 * moves around the app. It never moves focus; the upload popup (UploadPanel) reports each batch's
 * result and asks for a decision on name conflicts.
 */
export function UploadProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [state, dispatch] = useReducer(uploadReducer<File>, undefined, emptyQueue<File>);
  const [deciding, setDeciding] = useState<number | null>(null);
  const requests = useRef(new Map<number, UploadRequest>());
  const previous = useRef(state);

  // Start what may start.
  useEffect(() => {
    for (const item of toStart(state)) {
      if (requests.current.has(item.id)) continue;
      const { id } = item;
      dispatch({ type: 'start', id });
      const onProgress = (loaded: number) => dispatch({ type: 'progress', id, loaded });
      // A new version goes through the existing document, which may first have to be made versionable.
      const request = item.mode === 'version' && item.existing
        ? uploadNewVersion(item.existing, item.file, { major: false, comment: '' }, onProgress)
        : uploadFile(item.folderId, item.file, item.name, item.mode, onProgress);
      requests.current.set(id, request);
      // Cancel unregisters the request, so Retry can start a new one at once; this one's results then change nothing.
      const current = () => requests.current.get(id) === request;
      request.done
        .then(
          (node) => current() && dispatch({ type: 'done', id, node }),
          async (error: unknown) => {
            if (isAbort(error) || !current()) return;
            const kind = uploadError(error, item.mode);
            if (kind === 'duplicate' && item.mode === 'create') {
              const existing = await getChildByName(item.folderId, item.name).catch(() => null);
              if (current()) dispatch({ type: 'conflict', id, existing });
            } else {
              dispatch({ type: 'failed', id, error: kind });
            }
          },
        )
        .finally(() => current() && requests.current.delete(id));
    }
  }, [state]);

  // Show the documents of finished batches: one refresh per batch, not per file.
  useEffect(() => {
    const before = previous.current;
    previous.current = state;
    for (const batch of finishedBatches(before, state)) {
      // A batch closed with the whole list: what it had done is in the state before.
      const items = batchItems(state, batch).length > 0 ? batchItems(state, batch) : batchItems(before, batch);
      if (batchCounts(items).done > 0) {
        void qc.invalidateQueries({ queryKey: queryKeys.childLists(items[0].folderId, 'files') });
        void qc.invalidateQueries({ queryKey: queryKeys.search(), refetchType: 'none' });
        for (const i of items) if (i.mode === 'version' && i.result) void qc.invalidateQueries({ queryKey: queryKeys.node(i.result.id) });
      }
      // Folder gone or no longer writable: reload it so the view (Create, Upload) shows the true state.
      // Not cached: nothing shows it.
      const folderNode = qc.getQueryData<AppNode>(queryKeys.node(items[0].folderId));
      if (folderNode && items.some((i) => i.error === 'notFound' || i.error === 'forbidden')) void refreshNode(qc, folderNode);
    }
  }, [state, qc]);

  // Leaving or reloading the page would stop the uploads.
  const running = state.items.some(isActive);
  useEffect(() => {
    if (!running) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [running]);

  useEffect(() => {
    // A file dropped beside the drop zone would otherwise be opened by the browser, leaving the app.
    const keep = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    };
    window.addEventListener('dragover', keep);
    window.addEventListener('drop', keep);
    const open = requests.current;
    return () => {
      window.removeEventListener('dragover', keep);
      window.removeEventListener('drop', keep);
      // Signed out: nothing may keep uploading with the old session.
      open.forEach((r) => r.abort());
    };
  }, []);

  const cancel = useCallback((id: number) => {
    dispatch({ type: 'cancel', id });
    requests.current.get(id)?.abort();
    requests.current.delete(id);
  }, []);

  const value = useMemo<Uploads>(
    () => ({
      state,
      add: (folderId, folderName, files) => dispatch({ type: 'add', folderId, folderName, files, rules: getConfig().upload }),
      cancel,
      retry: (id) => dispatch({ type: 'retry', id }),
      remove: (id) => dispatch({ type: 'remove', id }),
      clearAll: () => dispatch({ type: 'clearAll' }),
      decide: (batch, choice) => dispatch({ type: 'decide', batch, choice }),
      deciding,
      setDeciding,
    }),
    [state, cancel, deciding],
  );
  return <UploadContext.Provider value={value}>{children}</UploadContext.Provider>;
}
