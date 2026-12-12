import { useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { contentPath, contentUrl, renditionPath, renditionUrl } from '../api/content';
import type { AppNode } from '../api/nodes';
import { queryKeys, useRendition } from '../hooks/queries';
import { useT } from '../i18n';
import { POLL_DELAYS, previewPlan } from './previewPlan';
import { ContentImage } from './ContentImage';
import { PreviewMessage } from './PreviewMessage';

// pdf.js is large; it loads only when a PDF is shown.
const PdfViewer = lazy(() => import('./PdfViewer'));

/**
 * A rendition that fails to load is tried again this often, each time after the next of POLL_DELAYS
 * and a fresh status check (which asks for it again when it is missing): after a new version the
 * repository re-creates it, and for a moment its content may be missing (checked on ACS 26.1: the
 * status goes NOT_CREATED right after the upload).
 */
const RENDITION_RETRIES = 4;

/** The document's preview, chosen by `previewPlan`. */
export function Preview({ node }: { node: AppNode }) {
  const t = useT();
  const qc = useQueryClient();
  const plan = previewPlan(node);
  const rendition = useRendition(node.id, plan.rendition);
  const [failed, setFailed] = useState<{ stamp: string | null; count: number; waiting: boolean }>({ stamp: null, count: 0, waiting: false });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const downloadUrl = contentUrl(node.id, true);
  // A new version changes modifiedAt, so the new content is loaded, not the cached one; a retry gets
  // its own URL too, so nothing the browser kept from the failed attempt is reused.
  const mine = failed.stamp === node.modifiedAt ? failed : { stamp: node.modifiedAt, count: 0, waiting: false };
  const stamp = mine.count ? `${node.modifiedAt}~${mine.count}` : node.modifiedAt;
  const url = plan.rendition ? renditionUrl(node.id, plan.rendition, stamp) : contentUrl(node.id, false, stamp);

  // Undefined once the content itself failed, or the retries are used up: then the failure shows.
  const retry =
    plan.rendition && mine.count < RENDITION_RETRIES
      ? () => {
          const at = node.modifiedAt;
          setFailed({ stamp: at, count: mine.count, waiting: true });
          timer.current = setTimeout(() => {
            void qc.resetQueries({ queryKey: queryKeys.rendition(node.id, plan.rendition!) });
            setFailed({ stamp: at, count: mine.count + 1, waiting: false });
          }, POLL_DELAYS[mine.count]);
        }
      : undefined;
  const [imageFailed, setImageFailed] = useState<string | null>(null);

  // The same element type in the same place: the live region updates in place (preparing → result).
  if (rendition !== 'ready' || mine.waiting || imageFailed === url) {
    return rendition === 'pending' || mine.waiting ? (
      <PreviewMessage role="status" title={t('previewPreparing')} />
    ) : (
      <PreviewMessage role="status" title={t('previewUnavailable')} text={t('previewUnavailableText')} downloadUrl={downloadUrl} />
    );
  }
  if (plan.viewer === 'image') {
    const path = plan.rendition ? renditionPath(node.id, plan.rendition, stamp) : contentPath(node.id, stamp);
    return (
      <div className="preview-image">
        <ContentImage key={path} path={path} alt={node.title || node.name} onError={() => (retry ? retry() : setImageFailed(url))} />
      </div>
    );
  }
  return (
    <Suspense fallback={<PreviewMessage role="status" title={t('pdfLoading')} />}>
      <PdfViewer key={url} url={url} downloadUrl={downloadUrl} onLoadFailed={retry} />
    </Suspense>
  );
}
