import { useEffect } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { isBrowseRoot, isSiteLibrary } from '../api/location';
import { ExtensionBoundary } from '../ExtensionBoundary';
import { forkFolderBanners } from '../panelTabs';
import { useAuth } from '../auth/AuthContext';
import { FolderContents } from '../browse/FolderContents';
import { useBrowseLocation } from '../hooks/useBrowseLocation';
import { useT } from '../i18n';
import { Breadcrumb } from '../nav/Breadcrumb';
import { PageDescription } from '../markdown/Description';
import { EditSiteButton, useMayEditSite } from '../sites/SiteInfo';
import { ManageMembersButton } from '../sites/SiteMembers';
import { setLastSite } from '../storage';
import { PageHeading, useDocumentTitle } from './PageHeading';
import { LoadFailed } from './StateMessage';

export function BrowsePage() {
  const t = useT();
  const { user } = useAuth();
  const { folderId } = useParams();
  const { node, isPending, error, siteId, site, crumbs } = useBrowseLocation(folderId);
  // The documentLibrary, Shared Files and My Files are shown under their own names, not the technical ones (the user id).
  const name = crumbs[crumbs.length - 1]?.name ?? node?.name ?? '';
  useDocumentTitle(!isPending && node?.isFolder ? name : null);
  const library = !!node && isSiteLibrary(node);
  const root = !!node && isBrowseRoot(node);
  const mayEditSite = useMayEditSite(library ? site : null);
  // A site's library shows the site's description; the folder's own title and description belong to the library node.
  const description = library ? site?.description : node?.description;

  useEffect(() => {
    if (user && siteId) setLastSite(user.id, siteId);
  }, [user, siteId]);

  if (isPending) return <p className="loading-indicator" role="status">{t('loading')}</p>;
  if (error || !node) return <LoadFailed error={error} notFoundText={t('notFoundText')} />;
  if (!node.isFolder) return <Navigate to={`/document/${node.id}`} replace />;

  return (
    <>
      <Breadcrumb crumbs={crumbs} />
      <div className="page-heading">
        <PageHeading>{!root && node.title && node.title !== name ? `${name} (${node.title})` : name}</PageHeading>
        {mayEditSite && site && <EditSiteButton site={site} />}
        {/* A repository administrator who is no manager of the site cannot manage its members here. */}
        {mayEditSite && site?.role === 'SiteManager' && <ManageMembersButton site={site} />}
      </div>
      {description && <PageDescription key={node.id} text={description} />}
      {/* The fork's banners, no wrapper: one that renders nothing leaves nothing. Keyed by folder, so none keeps the
          state of the folder before; one that fails renders nothing (React logs the error) and the listing stays.
          `fallback={false}`: nothing; null would mean the boundary's default message. */}
      {forkFolderBanners().map((Banner, i) => (
        <ExtensionBoundary key={`${i}:${node.id}`} resetKey={node.id} fallback={false}>
          <Banner node={node} />
        </ExtensionBoundary>
      ))}
      <FolderContents folderId={node.id} />
    </>
  );
}
