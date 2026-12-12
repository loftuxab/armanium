import { useEffect, useId, useRef, useState } from 'react';
import { Button } from 'react-aria-components';
import { httpStatus } from '../api/client';
import { cancelZip, createZip, downloadPath, fetchFile, getZip, isFinished, saveFile, type FileProgress, type ZipJob } from '../api/downloads';
import { formatSize } from '../format';
import { useLanguage, useT } from '../i18n';
import { useNotify } from '../notifications';
import { reasonText } from './batch';
import { ActionDialog, type ActionDialogProps } from './dialogs';
import { writeError } from './errors';

const POLL_MS = 500;

/** Why a read failed: without an HTTP status the connection was lost (fetch rejects), not refused. */
const readError = (error: unknown) => (httpStatus(error) === undefined ? 'network' : writeError(error));

/** A file read faster than this is saved without a dialog showing at all. */
const SHOW_AFTER_MS = 400;

type Phase =
  | { kind: 'preparing'; job: ZipJob | null }
  | { kind: 'saving'; progress: FileProgress | null }
  | { kind: 'failed'; text: string };

/**
 * Download: one document is read and saved; several items, or a folder, become a zip the repository builds. Its
 * progress shows in a dialog until it is ready, then the zip is read and saved. Cancel (or Escape) stops the read, and
 * cancels the zip on the server while it is being built.
 *
 * Files are read with the session ticket in the Authorization header and handed to the browser from an object URL
 * (`fetchFile`, `saveFile`): an address the browser opened by itself would need the ticket in it, where logs, the
 * download list and a copied link keep it.
 */
export function DownloadDialog(props: ActionDialogProps) {
  const { nodes, onClose, onDone } = props;
  const t = useT();
  if (nodes.length === 1 && nodes[0].isFile) {
    const file = nodes[0];
    return <SaveDialog title={t('downloadTitle', { name: file.name })} path={downloadPath(file.id)} fallbackName={file.name} onClose={onClose} onDone={onDone} />;
  }
  return <ZipDialog {...props} />;
}

/** The progress of a file being read: a bar when its size is known, the bytes read so far either way. */
function ReadProgress({ label, progress }: { label: string; progress: FileProgress | null }) {
  const t = useT();
  const { language } = useLanguage();
  const id = useId();
  const percent = progress?.total ? Math.min(100, Math.round((progress.loaded / progress.total) * 100)) : null;
  const read = progress
    ? progress.total
      ? t('downloadSize', { done: formatSize(progress.loaded, language), total: formatSize(progress.total, language) })
      : t('downloadReceived', { done: formatSize(progress.loaded, language) })
    : undefined;
  return (
    <div className="field">
      <p id={`${id}-label`} role="status">{label}</p>
      <div
        className="upload-bar"
        role="progressbar"
        aria-labelledby={`${id}-label`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent ?? undefined}
        aria-valuetext={read}
      >
        <span style={{ width: `${percent ?? 0}%` }} />
      </div>
      {read && <p className="muted">{read}</p>}
    </div>
  );
}

/**
 * Reads one file and saves it under the name the repository gives (else `fallbackName`). The dialog shows only when
 * the read takes a while or fails, so a small file is simply saved. Closing it stops the read.
 */
export function SaveDialog({ title, path, fallbackName, onClose, onDone }: {
  title: string;
  /** A download address without the session ticket (`downloadPath`, `versionDownloadPath`). */
  path: string;
  fallbackName: string;
  onClose: () => void;
  onDone?: () => void;
}) {
  const t = useT();
  const [progress, setProgress] = useState<FileProgress | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const controller = useRef<AbortController | null>(null);
  // The latest callbacks, so the read started at mount does not use stale ones.
  const latest = useRef({ t, onClose, onDone });
  latest.current = { t, onClose, onDone };

  useEffect(() => {
    // StrictMode's first run is stopped by its cleanup; the second reads again.
    const read = new AbortController();
    controller.current = read;
    const show = setTimeout(() => setShown(true), SHOW_AFTER_MS);
    fetchFile(path, fallbackName, { signal: read.signal, onProgress: setProgress }).then(
      ({ blob, name }) => {
        if (read.signal.aborted) return;
        saveFile(blob, name);
        latest.current.onDone?.();
        latest.current.onClose();
      },
      (error) => {
        if (read.signal.aborted) return;
        const { t } = latest.current;
        setFailed(t('downloadFailed', { reason: reasonText(t, readError(error), false) }));
        setShown(true);
      },
    );
    return () => {
      clearTimeout(show);
      read.abort();
    };
  }, [path, fallbackName]);

  const cancel = () => {
    controller.current?.abort();
    onClose();
  };

  if (!shown) return null;
  return (
    <ActionDialog title={title} busy={false} onClose={cancel}>
      {failed ? <p className="state-error" role="alert">{failed}</p> : <ReadProgress label={t('downloadReading')} progress={progress} />}
      <div className="dialog-buttons">
        <Button className="btn" onPress={cancel} autoFocus>{t(failed ? 'close' : 'cancel')}</Button>
      </div>
    </ActionDialog>
  );
}

function ZipDialog({ node, nodes, onClose, onDone }: ActionDialogProps) {
  const t = useT();
  const notify = useNotify();
  const id = useId();
  const [phase, setPhase] = useState<Phase>({ kind: 'preparing', job: null });
  // The zip is asked for once; StrictMode's second effect run polls the same one.
  const job = useRef<Promise<ZipJob> | null>(null);
  // Stops reading the finished zip.
  const reading = useRef<AbortController | null>(null);
  // The latest callbacks, so the polling started at mount does not use stale ones.
  const latest = useRef({ t, notify, onClose, onDone });
  latest.current = { t, notify, onClose, onDone };

  useEffect(() => {
    let alive = true;
    job.current ??= createZip(nodes.map((n) => n.id));
    void (async () => {
      const { t } = latest.current;
      try {
        let current = await job.current!;
        while (alive && !isFinished(current)) {
          setPhase({ kind: 'preparing', job: current });
          await new Promise((resolve) => setTimeout(resolve, POLL_MS));
          if (!alive) return;
          current = await getZip(current.id);
        }
        if (!alive) return;
        if (current.status !== 'DONE') {
          setPhase({ kind: 'failed', text: t(current.status === 'MAX_CONTENT_SIZE_EXCEEDED' ? 'zipTooLarge' : 'zipStopped') });
          return;
        }
        setPhase({ kind: 'saving', progress: null });
        const read = new AbortController();
        reading.current = read;
        let file: { blob: Blob; name: string };
        try {
          file = await fetchFile(downloadPath(current.id), 'archive.zip', {
            signal: read.signal,
            onProgress: (progress) => alive && setPhase({ kind: 'saving', progress }),
          });
        } catch (error) {
          if (alive && !read.signal.aborted) setPhase({ kind: 'failed', text: t('downloadFailed', { reason: reasonText(t, readError(error), false) }) });
          return;
        }
        if (!alive || read.signal.aborted) return;
        saveFile(file.blob, file.name);
        latest.current.notify({ kind: 'success', text: t('zipReady') });
        latest.current.onDone?.();
        latest.current.onClose();
      } catch (error) {
        if (alive) setPhase({ kind: 'failed', text: t('zipFailed', { reason: reasonText(t, writeError(error)) }) });
      }
    })();
    return () => {
      alive = false;
      reading.current?.abort();
    };
  }, [nodes]);

  const cancel = () => {
    if (phase.kind === 'preparing') {
      // Also when the zip is still being asked for: it is cancelled once it exists.
      void job.current?.then((j) => cancelZip(j.id)).catch(() => {});
      notify({ kind: 'success', text: t('zipCancelled') });
    } else if (phase.kind === 'saving') {
      reading.current?.abort();
      notify({ kind: 'success', text: t('zipCancelled') });
    }
    onClose();
  };

  const current = phase.kind === 'preparing' ? phase.job : null;
  const percent = current && current.totalBytes > 0 ? Math.min(100, Math.round((current.bytesAdded / current.totalBytes) * 100)) : null;
  const files = current && current.totalFiles > 0 ? t('zipFiles', { done: String(current.filesAdded), total: String(current.totalFiles) }) : undefined;
  const title = nodes.length > 1 ? t('zipTitleMany', { count: String(nodes.length) }) : t('zipTitleOne', { name: node.name });

  return (
    <ActionDialog title={title} busy={false} onClose={cancel}>
      {phase.kind === 'failed' ? (
        <p className="state-error" role="alert">{phase.text}</p>
      ) : phase.kind === 'saving' ? (
        <ReadProgress label={t('downloadReading')} progress={phase.progress} />
      ) : (
        <div className="field">
          <p id={`${id}-label`} role="status">{t('zipPreparing')}</p>
          <div
            className="upload-bar"
            role="progressbar"
            aria-labelledby={`${id}-label`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent ?? undefined}
            aria-valuetext={files}
          >
            <span style={{ width: `${percent ?? 0}%` }} />
          </div>
          {files && <p className="muted">{files}</p>}
        </div>
      )}
      <div className="dialog-buttons">
        <Button className="btn" onPress={cancel} autoFocus>{t(phase.kind === 'failed' ? 'close' : 'cancel')}</Button>
      </div>
    </ActionDialog>
  );
}
