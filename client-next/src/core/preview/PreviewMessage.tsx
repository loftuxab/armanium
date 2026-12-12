import { useRunAction } from '../actions/ActionHost';
import type { AppNode } from '../api/nodes';
import { downloadAction } from '../documentActions';
import { useT } from '../i18n';

/** Centred message in the preview area, optionally with a Download button for `download`. */
export function PreviewMessage({
  title,
  text,
  role,
  download,
}: {
  title: string;
  text?: string;
  role: 'status' | 'alert';
  download?: AppNode;
}) {
  const t = useT();
  const run = useRunAction();
  return (
    <div className="preview-message" role={role}>
      <p className="preview-message-title">{title}</p>
      {text && <p className="muted">{text}</p>}
      {download && (
        <button type="button" className="btn" onClick={(e) => run(downloadAction, download, e.currentTarget)}>{t('actionDownload')}</button>
      )}
    </div>
  );
}
