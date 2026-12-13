import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Button } from 'react-aria-components';
import { renditionPath } from '../api/content';
import type { AppNode } from '../api/nodes';
import { RowActions } from '../actions/ActionMenu';
import { useRendition } from '../hooks/queries';
import { ContentImage } from '../preview/ContentImage';
import { useT } from '../i18n';
import { latestSearchParams } from '../routerLocation';
import { InfoButton, type DocumentListProps } from './DocumentTable';
import { FileChip, NodeBadges } from './FileChip';
import { NodeIndicators, PropertyLines } from './Indicator';
import { ChevronLeftIcon, ChevronRightIcon } from './icons';

/** What the folder's paging gives the large preview view, which has no "Show more" of its own. */
export interface PreviewPaging {
  /** The folder's document count; the loaded ones are only the pages fetched so far. */
  total?: number;
  hasMore?: boolean;
  loadingMore?: boolean;
  onMore?: () => void;
}

/**
 * One document's `imgpreview`, asked for when missing; the file-type chip when there is none. The button is
 * the same element whatever the document and state, so a focus on it survives every move and every change
 * from preparing to ready or unavailable; it only acts (opens the document) while the image shows.
 */
function Slide({ doc, onOpen }: { doc: AppNode; onOpen: (id: string) => void }) {
  const t = useT();
  const rendition = useRendition(doc.id, 'imgpreview');
  const url = renditionPath(doc.id, 'imgpreview', doc.modifiedAt);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const state = rendition === 'ready' && failedUrl !== url ? 'ready' : rendition === 'pending' ? 'pending' : 'unavailable';
  const note = t(state === 'pending' ? 'previewPreparing' : 'previewUnavailable');
  return (
    <button
      type="button"
      className="preview-open"
      aria-label={state === 'ready' ? t('previewOpen', { name: doc.name }) : undefined}
      aria-disabled={state === 'ready' ? undefined : true}
      onClick={() => state === 'ready' && onOpen(doc.id)}
    >
      {state === 'ready' ? (
        <ContentImage key={url} path={url} alt={doc.name} onError={() => setFailedUrl(url)} />
      ) : (
        <span className="preview-note">
          <span className="visually-hidden">{doc.name}, </span>
          {state === 'unavailable' && <FileChip node={doc} large />}
          {note}
        </span>
      )}
    </button>
  );
}

/**
 * The third view of the documents: one at a time as a large image, with previous and next. The current
 * document is `?sel=` as in the other views; when it is not among the loaded ones the first is shown
 * without making it current. Checking documents is not part of this view.
 */
export function DocumentPreviewView({
  docs, currentId, onCurrent, onOpen, onInfo, total = docs.length, hasMore = false, loadingMore = false, onMore,
}: DocumentListProps & PreviewPaging) {
  const t = useT();
  const at = docs.findIndex((d) => d.id === currentId);
  // The document shown through `?sel=` or a move. Without `?sel=` the view keeps showing it; when it has gone
  // (deleted, moved) the one at its place becomes current, so the details panel follows. Arriving without
  // `?sel=`, or with one that is not in the list, shows the first and leaves the URL alone.
  const shown = useRef<{ id: string; index: number } | null>(null);
  const knownAt = shown.current ? docs.findIndex((d) => d.id === shown.current?.id) : -1;
  const index = at >= 0 ? at : knownAt >= 0 ? knownAt : Math.min(shown.current?.index ?? 0, docs.length - 1);
  useEffect(() => {
    if (at >= 0 || knownAt >= 0) shown.current = { id: docs[index].id, index };
    else if (shown.current) {
      shown.current = null;
      onCurrent(docs[index].id);
    }
  });
  const doc = docs[index];
  const atFirst = index === 0;
  const atEnd = index === docs.length - 1 && !hasMore;
  const previous = useRef<HTMLButtonElement>(null);
  const next = useRef<HTMLButtonElement>(null);

  // Where the user has already asked to be: the address is written at once while the render of it can lag,
  // so presses before the re-render still add up.
  const asked = () => {
    const live = docs.findIndex((d) => d.id === latestSearchParams().get('sel'));
    return live >= 0 ? live : index;
  };

  // A button that is about to be disabled hands its focus to the other one: a disabled button drops
  // it out of the view, and with it the arrow keys.
  const go = (to: number) => {
    const focused = document.activeElement;
    if (to === 0 && focused === previous.current) next.current?.focus({ preventScroll: true });
    else if (to === docs.length - 1 && !hasMore && focused === next.current) previous.current?.focus({ preventScroll: true });
    onCurrent(docs[to].id);
  };

  // Next on the last loaded document asks for the next page; the view moves on when it has arrived.
  const [waitingFrom, setWaitingFrom] = useState<number | null>(null);
  // Set at once when the page is asked for: presses in the same task still see the old state.
  const asking = useRef(false);
  // The list when the page was asked for: until another list arrives the request is still on its way
  // (loadingMore may only turn true a render later), so it is not asked for again.
  const askedWith = useRef<typeof docs | null>(null);
  useEffect(() => {
    if (waitingFrom === null) {
      asking.current = false;
      return;
    }
    if (asked() !== waitingFrom) setWaitingFrom(null);
    else if (docs.length > waitingFrom + 1) go(waitingFrom + 1);
    // Search (and any filtered list) may load a page with no new documents: keep asking while
    // more pages exist, otherwise drop the wait so Next is not stuck pending.
    else if (loadingMore || docs === askedWith.current) return;
    else if (hasMore && onMore) {
      asking.current = true;
      askedWith.current = docs;
      onMore();
    } else setWaitingFrom(null);
  }, [waitingFrom, index, docs, hasMore, loadingMore, onCurrent, onMore]);
  const waiting = waitingFrom !== null || loadingMore;

  const goNext = () => {
    if (waiting || asking.current) return;
    const from = asked();
    if (from < docs.length - 1) go(from + 1);
    else if (hasMore && onMore) {
      asking.current = true;
      askedWith.current = docs;
      setWaitingFrom(from);
      onMore();
    }
  };
  const goPrevious = () => {
    const from = asked();
    if (from > 0) go(from - 1);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Not what happens in a menu (a portal: React still bubbles its events here) or a field.
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !e.currentTarget.contains(e.target as Node)) return;
    if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) return;
    if (e.key === 'ArrowLeft') goPrevious();
    else if (e.key === 'ArrowRight' && !atEnd) goNext();
    else return;
    e.preventDefault();
  };

  const position = String(index + 1);
  const count = String(Math.max(total, docs.length));
  return (
    <div role="group" aria-label={t('viewPreview')} className="preview-view" onKeyDown={onKeyDown}>
      <div className="preview-panel">
        <Button ref={previous} className="preview-nav preview-prev" aria-label={t('previewPrevious')} isDisabled={atFirst} onPress={goPrevious}>
          <ChevronLeftIcon />
        </Button>
        <Slide doc={doc} onOpen={onOpen} />
        <Button ref={next} className="preview-nav preview-next" aria-label={t('previewNext')} isDisabled={atEnd} isPending={waiting} onPress={goNext}>
          <ChevronRightIcon />
        </Button>
      </div>
      <div className="preview-caption">
        <div className="card-text">
          <span className="doc-name">
            <span className="doc-name-text">{doc.name}</span>
            <NodeBadges node={doc} />
            <NodeIndicators node={doc} view="preview" />
          </span>
          {doc.title && <span className="doc-sub">{doc.title}</span>}
          <PropertyLines node={doc} view="preview" />
        </div>
        {/* The visible counter is silent; this one is read once per change. */}
        <span className="mono preview-count" aria-hidden="true">{position} / {count}</span>
        <span className="visually-hidden" role="status">{t('previewPosition', { position, total: count })}</span>
        {onInfo ? <InfoButton node={doc} onInfo={onInfo} /> : <RowActions node={doc} />}
      </div>
    </div>
  );
}
