import { useEffect, useId, useRef, useState } from 'react';
import { Button } from 'react-aria-components';
import { contentUrl } from '../api/content';
import { cancelZip, createZip, getZip, isFinished, zipUrl, type ZipJob } from '../api/downloads';
import { useT } from '../i18n';
import { useNotify } from '../notifications';
import { reasonText } from './batch';
import { ActionDialog, type ActionDialogProps } from './dialogs';
import { writeError } from './errors';

const POLL_MS = 500;

type Phase = { kind: 'preparing'; job: ZipJob | null } | { kind: 'failed'; text: string };

/**
 * Download: one document goes straight to the browser; several items, or a folder, become a zip the
 * repository builds. Its progress shows in a dialog until it is ready, then the zip downloads.
 * Cancel (or Escape) cancels the zip on the server.
 */
export function DownloadDialog(props: ActionDialogProps) {
  return props.nodes.length === 1 && props.nodes[0].isFile ? <DirectDownload {...props} /> : <ZipDialog {...props} />;
}

function DirectDownload({ nodes, onClose, onDone }: ActionDialogProps) {
  // Once, also under StrictMode's second effect run.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    window.location.assign(contentUrl(nodes[0].id));
    onDone?.();
    onClose();
  }, [nodes, onClose, onDone]);
  return null;
}

function ZipDialog({ node, nodes, onClose, onDone }: ActionDialogProps) {
  const t = useT();
  const notify = useNotify();
  const id = useId();
  const [phase, setPhase] = useState<Phase>({ kind: 'preparing', job: null });
  // The zip is asked for once; StrictMode's second effect run polls the same one.
  const job = useRef<Promise<ZipJob> | null>(null);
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
        if (current.status === 'DONE') {
          window.location.assign(zipUrl(current.id));
          latest.current.notify({ kind: 'success', text: t('zipReady') });
          latest.current.onDone?.();
          latest.current.onClose();
        } else {
          setPhase({ kind: 'failed', text: t(current.status === 'MAX_CONTENT_SIZE_EXCEEDED' ? 'zipTooLarge' : 'zipStopped') });
        }
      } catch (error) {
        if (alive) setPhase({ kind: 'failed', text: t('zipFailed', { reason: reasonText(t, writeError(error)) }) });
      }
    })();
    return () => {
      alive = false;
    };
  }, [nodes]);

  const cancel = () => {
    if (phase.kind === 'preparing') {
      // Also when the zip is still being asked for: it is cancelled once it exists.
      void job.current?.then((j) => cancelZip(j.id)).catch(() => {});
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
