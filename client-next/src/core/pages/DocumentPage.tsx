import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { FileChip, NodeBadges } from '../browse/FileChip';
import { BackIcon } from '../browse/icons';
import { useIsMobile } from '../hooks/useIsMobile';
import { CheckoutLink } from '../checkout/CheckoutLink';
import { useBrowseLocation } from '../hooks/useBrowseLocation';
import { useT } from '../i18n';
import { Breadcrumb } from '../nav/Breadcrumb';
import { Preview } from '../preview/Preview';
import { readOpenedFromSearch } from '../search/common';
import { PageHeading, useDocumentTitle } from './PageHeading';
import { LoadFailed } from './StateMessage';

/** `/document/:id`: breadcrumb, name and preview; the details are in the right panel, on a phone in the bar's sheet (Shell). */
export function DocumentPage() {
  const t = useT();
  const { id } = useParams();
  const { node, isPending, error, crumbs } = useBrowseLocation(id);
  const mobile = useIsMobile();
  // Opened from a search: offer the way back to it (with the hit selected and its own Close search).
  const fromSearch = readOpenedFromSearch(useLocation().state);
  useDocumentTitle(node && !node.isFolder ? node.name : null);

  if (isPending) return <p className="loading-indicator" role="status">{t('loading')}</p>;
  if (error || !node) return <LoadFailed error={error} notFoundText={t('documentNotFoundText')} />;
  if (node.isFolder) return <Navigate to={`/browse/${node.id}`} replace />;
  const parentId = node.pathElements[node.pathElements.length - 1]?.id;
  const inFolder = `/browse/${parentId}?sel=${node.id}`;

  // On a phone Back (to the search it came from, else the folder) replaces the breadcrumb, and Show in folder is
  // in the bar's More menu (DocumentBar).
  return (
    <div className="document-page">
      {!mobile && <Breadcrumb crumbs={crumbs} />}
      <div className="document-head">
        {mobile && fromSearch && (
          <Link className="icon-btn back-btn" to={fromSearch.fromSearch} state={fromSearch.searchState} aria-label={t('backToSearch')}>
            <BackIcon />
          </Link>
        )}
        {mobile && !fromSearch && parentId && (
          <Link className="icon-btn back-btn" to={inFolder} aria-label={t('backToFolder', { folder: crumbs.at(-2)?.name ?? node.pathElements.at(-1)!.name })}>
            <BackIcon />
          </Link>
        )}
        <FileChip node={node} />
        <PageHeading>{node.name}</PageHeading>
        <NodeBadges node={node} full />
        {!mobile && fromSearch && (
          <Link className="btn" to={fromSearch.fromSearch} state={fromSearch.searchState}>{t('backToSearch')}</Link>
        )}
        {!mobile && parentId && <Link className="btn" to={inFolder}>{t('showInFolder')}</Link>}
      </div>
      <CheckoutLink node={node} />
      <section className="preview" aria-label={t('preview')}>
        <Preview node={node} />
      </section>
    </div>
  );
}
