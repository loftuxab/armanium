import { useId } from 'react';
import { Link } from 'react-router-dom';
import { isNotFoundOrForbidden } from '../api/client';
import type { HighlightField } from '../api/search';
import { DocumentDetails, FolderDetails, Row } from '../browse/DetailsPanel';
import { useNode, useSearch } from '../hooks/queries';
import { useNodeLocation } from '../hooks/useBrowseLocation';
import { useT } from '../i18n';
import { Highlight, openPath, ROOT_LABEL, useOpenHit, useSearchState, useSiteTitle } from './common';
import { MATCH_LABEL } from './SearchPage';

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Right panel on the search page: the hit in `?sel=`, with its snippets when it is among the loaded hits. */
export function SearchDetails() {
  const t = useT();
  const { stateFor } = useOpenHit();
  const headingId = useId();
  const { params, selectedId } = useSearchState();
  const results = useSearch(params);
  const selected = useNode(selectedId ?? undefined);
  const hit = results.data?.pages.flatMap((p) => p.items).find((h) => h.id === selectedId);
  const node = selected.data;
  const siteTitle = useSiteTitle(hit?.siteId ?? null);
  // What a node outside the sites is (a root has no actions) is known once the roots are, as in BrowseDetails.
  const rootsLoading = useNodeLocation(node).rootsLoading;

  if (!selectedId) return <p className="muted">{t('panelEmpty')}</p>;
  if (selected.isPending || rootsLoading) return <p className="muted" role="status">{t('loading')}</p>;
  if (!node) {
    return isNotFoundOrForbidden(selected.error) ? (
      <p className="muted" role="status">{t('selectionNotFound')}</p>
    ) : (
      <p className="state-error" role="alert">{t('loadError')}</p>
    );
  }

  const parentId = node.pathElements[node.pathElements.length - 1]?.id;
  const snippets = hit
    ? (Object.keys(MATCH_LABEL) as HighlightField[]).flatMap((f) => (hit.highlights[f] ?? []).map((s) => ({ field: f, snippet: s })))
    : [];
  const lead = (
    <>
      <div className="search-actions">
        <Link className="btn btn-primary" to={openPath(node)} state={stateFor(node.id)}>{t('actionOpen')}</Link>
        {parentId && <Link className="btn" to={`/browse/${parentId}?sel=${node.id}`}>{t('showInFolder')}</Link>}
      </div>
      {snippets.length > 0 && (
        <section className="doc-hits" aria-labelledby={headingId}>
          <h4 id={headingId}>{t('hitsInDocument')}</h4>
          <ul>
            {snippets.map(({ field, snippet }, i) => (
              <li key={i}>
                <span className="doc-hit-field">{capitalise(t(MATCH_LABEL[field]))}</span>
                <span><Highlight snippet={snippet} /></span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
  const where = hit?.siteId ? (
    <dl className="detail-list">
      <Row label={t('detailSite')}>{siteTitle}</Row>
      {/* Documents already show their location above. */}
      {node.isFolder && <Row label={t('detailLocation')}>{hit.folderPath.join(' / ')}</Row>}
    </dl>
  ) : hit?.root && node.isFolder ? (
    // Not a site: the root's name stands where the site's title does, and is part of the location.
    <dl className="detail-list">
      <Row label={t('detailLocation')}>{[t(ROOT_LABEL[hit.root]), ...hit.folderPath].join(' / ')}</Row>
    </dl>
  ) : null;
  return node.isFolder ? (
    <FolderDetails node={node} name={node.name} lead={lead}>{where}</FolderDetails>
  ) : (
    <DocumentDetails node={node} omit="view" lead={lead}>{where}</DocumentDetails>
  );
}
