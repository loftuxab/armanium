import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
// pdfjs must load before pdf_viewer.mjs (it sets globalThis.pdfjsLib).
import { openPdf, pdfjsLib, trackRequests } from './pdfjs';
import { EventBus, LinkTarget, PDFLinkService, PDFViewer } from 'pdfjs-dist/legacy/web/pdf_viewer.mjs';
import 'pdfjs-dist/legacy/web/pdf_viewer.css';
import type { AppNode } from '../api/nodes';
import { useLanguage, useT } from '../i18n';
import { PdfL10n } from './pdfL10n';
import { PreviewMessage } from './PreviewMessage';

/** How long a closing viewer waits for pending pdf.js work before it destroys the document anyway. */
const TEARDOWN_WAIT_MS = 3000;

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

/**
 * pdf.js viewer: continuous vertical scroll; pdf.js renders only pages near the viewport, at the
 * device pixel ratio, with a text layer. Load the component lazily: it pulls in pdf.js.
 * Remount it (key) for another URL. `onLoadFailed`: called instead of showing the error when the
 * document cannot be loaded (the caller tries again).
 */
export default function PdfViewer({ url, download, onLoadFailed }: { url: string; download: AppNode; onLoadFailed?: () => void }) {
  const t = useT();
  const { language } = useLanguage();
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<PDFViewer | null>(null);
  // Language switches reach the running viewer through this (see the effect on language).
  const l10nRef = useRef<PdfL10n | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error' | 'password'>('loading');
  const [pages, setPages] = useState(0);
  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [scale, setScale] = useState(1);
  // The live regions stay empty while the document opens (it fits its width then) until the page or zoom changes.
  const [pageSaid, setPageSaid] = useState(false);
  const [zoomSaid, setZoomSaid] = useState(false);
  const loadFailed = useRef(onLoadFailed);
  loadFailed.current = onLoadFailed;

  // A layout effect: torn down before the container leaves the DOM, so pdf.js never works on a
  // detached container (it cannot scroll there, and says so on the console).
  useLayoutEffect(() => {
    const container = containerRef.current!;
    const eventBus = new EventBus();
    const linkService = new PDFLinkService({ eventBus, externalLinkTarget: LinkTarget.BLANK });
    const l10n = new PdfL10n(language, t);
    l10nRef.current = l10n;
    // Links are shown; forms and annotation editing are not.
    const viewer = new PDFViewer({
      container,
      eventBus,
      linkService,
      annotationMode: pdfjsLib.AnnotationMode.ENABLE,
      l10n: l10n as unknown as ConstructorParameters<typeof PDFViewer>[0]['l10n'],
    });
    linkService.setViewer(viewer);
    viewerRef.current = viewer;
    // With its own l10n given, the viewer leaves translating the container to the caller.
    void l10n.translate(container);

    // pdf.js makes each page's text layer a tab stop; the scroll container is the one tab stop.
    // The text stays selectable and readable without it.
    const untab = ({ source }: { source: { textLayer?: { div: HTMLElement } | null } }) =>
      source.textLayer?.div.removeAttribute('tabindex');
    eventBus.on('pagerender', untab);
    eventBus.on('textlayerrendered', untab);

    eventBus.on('pagesinit', () => (viewer.currentScaleValue = 'page-width'));
    eventBus.on('pagechanging', ({ pageNumber }: { pageNumber: number }) => {
      setPage(pageNumber);
      setPageInput(String(pageNumber));
      setPageSaid(true);
    });
    eventBus.on('scalechanging', ({ scale }: { scale: number }) => setScale(scale));
    // pdf.js does not refit by itself when the area changes size (panels, window).
    const resize = new ResizeObserver(() => {
      if (viewer.pdfDocument && viewer.currentScaleValue === 'page-width') viewer.currentScaleValue = 'page-width';
    });
    resize.observe(container);

    let done = false;
    let idle = () => Promise.resolve();
    const { task, close } = openPdf(url);
    task.promise.then(
      (loaded) => {
        if (done) return;
        const tracked = trackRequests(loaded);
        idle = tracked.idle;
        viewer.setDocument(tracked.pdf);
        linkService.setDocument(tracked.pdf);
        setPages(loaded.numPages);
        setState('ready');
      },
      (error: { name?: string }) => {
        if (done) return;
        if (error?.name === 'PasswordException') setState('password');
        else if (loadFailed.current) loadFailed.current();
        else setState('error');
      },
    );

    return () => {
      done = true;
      resize.disconnect();
      // Cancels pending renders and text layers and empties the view.
      viewer.setDocument(null);
      linkService.setDocument(null);
      void l10n.destroy();
      // Destroying the document too early raises errors nobody can catch: while the worker still
      // loads it, its own load chain throws "Worker was terminated" (unhandled, inside the worker);
      // later, every request still pending rejects ("Transport destroyed") where the viewer does
      // not expect it. So destroy it once loading and the viewer's requests have settled. A request
      // that never answers must not keep the worker alive though: after TEARDOWN_WAIT_MS the worker
      // is terminated as it is. A failed load is reported by the handler above.
      const settled = task.promise.then(() => idle(), () => undefined).then(() => false);
      const bound = new Promise<boolean>((resolve) => setTimeout(resolve, TEARDOWN_WAIT_MS, true));
      void Promise.race([settled, bound]).then(close).catch(() => undefined);
      viewerRef.current = null;
      l10nRef.current = null;
    };
  }, [url]);

  useEffect(() => {
    l10nRef.current?.setLanguage(language, t);
  }, [language, t]);

  const goToPage = () => {
    const n = Number(pageInput);
    if (Number.isInteger(n) && n >= 1 && n <= pages && viewerRef.current) viewerRef.current.currentPageNumber = n;
    else setPageInput(String(page));
  };
  const zoom = (change: (viewer: PDFViewer) => void) => () => {
    setZoomSaid(true);
    if (viewerRef.current) change(viewerRef.current);
  };
  const percent = new Intl.NumberFormat(language, { style: 'percent' }).format(scale);
  // aria-disabled, not disabled: a disabled button would drop keyboard focus at the first/last page.
  const pageButton = (label: string, disabled: boolean, go: () => void, icon: ReactNode) => (
    <button type="button" className="pdf-btn" aria-label={label} title={label} aria-disabled={disabled} onClick={() => !disabled && go()}>
      <Icon>{icon}</Icon>
    </button>
  );

  return (
    <div className="pdf-viewer">
      {state === 'ready' && (
        <div className="pdf-toolbar" role="group" aria-label={t('pdfToolbar')}>
          {pageButton(t('pdfPrevPage'), page <= 1, () => viewerRef.current?.previousPage(), <path d="M15 6l-6 6 6 6" />)}
          <label className="pdf-page">
            {t('pdfPage')}
            <input
              className="pdf-page-input"
              inputMode="numeric"
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && goToPage()}
              onBlur={goToPage}
            />
          </label>
          <span>{t('pdfPageOf', { total: String(pages) })}</span>
          {/* The field's value changes silently; this says the page reached by the buttons or by scrolling. */}
          <span className="visually-hidden" role="status">{pageSaid && t('pdfPageLandmark', { page: String(page) })}</span>
          {pageButton(t('pdfNextPage'), page >= pages, () => viewerRef.current?.nextPage(), <path d="M9 6l6 6-6 6" />)}
          <span className="pdf-separator" />
          {pageButton(t('pdfZoomOut'), false, zoom((v) => v.decreaseScale()), <path d="M5 12h14" />)}
          <span className="pdf-zoom">{percent}</span>
          <span className="visually-hidden" role="status">{zoomSaid && percent}</span>
          {pageButton(t('pdfZoomIn'), false, zoom((v) => v.increaseScale()), <path d="M12 5v14M5 12h14" />)}
          {pageButton(
            t('pdfFitWidth'),
            false,
            zoom((v) => (v.currentScaleValue = 'page-width')),
            <path d="M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4" />,
          )}
        </div>
      )}
      <div className="pdf-stage">
        {/* pdf.js requires an absolutely positioned scroll container with the viewer as first child. */}
        <div ref={containerRef} className="pdf-container" tabIndex={0} role="region" aria-label={t('pdfPages')}>
          <div className="pdfViewer" />
        </div>
        {state === 'loading' && <PreviewMessage role="status" title={t('pdfLoading')} />}
        {(state === 'error' || state === 'password') && (
          <PreviewMessage role="alert" title={t(state === 'password' ? 'pdfPassword' : 'pdfError')} download={download} />
        )}
      </div>
    </div>
  );
}
