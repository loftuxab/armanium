import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Tab, TabList, TabPanel, Tabs, ToggleButton, type Key } from 'react-aria-components';
import { isNotFoundOrForbidden } from '../api/client';
import type { AppNode } from '../api/nodes';
import { ActionMenu, useActions } from '../actions/ActionMenu';
import { useRunAction } from '../actions/ActionHost';
import { actionLabel, type ActionPlacement } from '../documentActions';
import type { Messages } from '../i18n/en';
import { formatDateTime, formatSize } from '../format';
import { useAddFavourite, useNode, useRemoveFavourite } from '../hooks/queries';
import { useBrowseLocation, useNodeLocation } from '../hooks/useBrowseLocation';
import { useLanguage, useT } from '../i18n';
import { refreshOnFocus } from '../onlineEdit/refreshOnFocus';
import { appHref } from '../routerLocation';
import { FileChip, NodeBadges } from './FileChip';
import { FolderIcon, StarIcon } from './icons';
import { NodeIndicators } from './Indicator';
import { VersionList } from '../versions/VersionList';
import { CommentList, CommentsTabLabel } from '../comments/Comments';
import { isBrowseRoot } from '../api/location';
import { CheckoutLink } from '../checkout/CheckoutLink';
import { PropertiesTab, requestPropertiesEdit } from '../forms/PropertiesTab';
import { Markdown } from '../markdown/Markdown';
import { PermissionsTab } from '../permissions/PermissionsTab';
import { RulesTab } from '../rules/RulesTab';
import { getConfig } from '../config/config';
import { UserInText } from '../people/UserLink';
import { useAuth } from '../auth/AuthContext';
import { ExtensionBoundary } from '../ExtensionBoundary';
import { forkPanelTabs, resolvePanelTabs } from '../panelTabs';

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{children || '–'}</dd>
    </>
  );
}

/** `text`: a visible label, else an icon button; either way the name stays and pressed tells the state. */
export function FavouriteToggle({ node, text, className = 'icon-btn fav-btn' }: { node: AppNode; text?: string; className?: string }) {
  const t = useT();
  const add = useAddFavourite();
  const remove = useRemoveFavourite();
  const isFavourite = node.isFavorite ?? false;
  const toggle = () => {
    if (add.isPending || remove.isPending) return; // not disabled: that would drop keyboard focus
    if (isFavourite) remove.mutate({ nodeId: node.id });
    else add.mutate({ nodeId: node.id, isFolder: node.isFolder });
  };
  return (
    <>
      <ToggleButton
        className={className}
        aria-label={text ? undefined : t('favourite')}
        isSelected={isFavourite}
        onChange={toggle}
      >
        <StarIcon filled={isFavourite} />
        {text}
      </ToggleButton>
      {(add.isError || remove.isError) && <p className="state-error fav-error" role="alert">{t('favouriteError')}</p>}
    </>
  );
}

// The open tab and its node, kept when the panel is mounted again: a language switch drops all data, so the
// panel shows "Loading…" for a moment and would come back on its first tab.
let openTab: { nodeId: string; tab: Key } | null = null;

/** The details shown next for `nodeId` open on the Properties tab, in its form. */
export function requestEditDetails(nodeId: string) {
  openTab = { nodeId, tab: 'details' };
  requestPropertiesEdit(nodeId);
}

/**
 * Props for `Tabs`: the tab open before for this node, else the first. `ids`: the tabs this node has; a tab it does not
 * have (a fork tab not available for it, Comments on a document library) goes back to the first.
 */
function useOpenTab(nodeId: string, ids: string[]) {
  const [tab, setTab] = useState<Key>(() => (openTab?.nodeId === nodeId ? openTab.tab : 'details'));
  if (!ids.includes(String(tab))) setTab('details');
  useEffect(() => {
    openTab = { nodeId, tab };
  }, [nodeId, tab]);
  return { selectedKey: tab, onSelectionChange: setTab };
}

/** The fork's tabs for this node (`panelTabs` in src/custom; a failing `isAvailable` or label is caught). */
function useForkTabs(node: AppNode) {
  const t = useT();
  const { user } = useAuth();
  return resolvePanelTabs(forkPanelTabs(), node, user, t);
}

/** The fork's tabs and their panels, after core's. A panel is mounted only while selected, again for each node. */
function forkTabs(tabs: ReturnType<typeof useForkTabs>, node: AppNode) {
  return {
    tabs: tabs.map((f) => <Tab key={f.id} id={f.id} className="tab"><span className="tab-label">{f.label}</span></Tab>),
    panels: tabs.map((f) => (
      <TabPanel key={f.id} id={f.id} className="tab-panel">
        <ExtensionBoundary key={node.id} resetKey={node.id}>
          <f.component node={node} />
        </ExtensionBoundary>
      </TabPanel>
    )),
  };
}

/** What stays a button in the panel's quick actions; everything else offered goes into the More menu. */
const QUICK = ['view', 'download', 'downloadZip'];

/** The panel's quick actions (or those at `placement`); none at all when the user may do nothing here. */
function Actions({ node, omit, label, placement = 'panel' }: { node: AppNode; omit?: string; label: keyof Messages; placement?: ActionPlacement }) {
  const t = useT();
  const run = useRunAction();
  const qc = useQueryClient();
  const offered = useActions(node, placement).filter((a) => a.id !== omit);
  // Only the panel is crowded: the Versions tab's actions stay plain buttons.
  const grouped = placement === 'panel';
  const actions = grouped ? offered.filter((a) => QUICK.includes(a.id)) : offered;
  const more = grouped ? offered.filter((a) => !QUICK.includes(a.id)) : [];
  if (offered.length === 0) return null;
  return (
    <ul className="quick-actions" aria-label={t(label)}>
      {actions.map((a) => {
        const text = actionLabel(a, t, node);
        return (
          <li key={a.id}>
            {'href' in a ? (
              a.newTab ? (
                <a className="btn" href={appHref(a.href(node))} target="_blank" rel="noopener noreferrer" onClick={() => refreshOnFocus(qc, node)}>
                  {text}<span className="visually-hidden"> {t('opensInNewTab')}</span>
                </a>
              ) : a.href(node).startsWith('/') ? (
                <Link className="btn" to={a.href(node)}>{text}</Link>
              ) : (
                <a className="btn" href={a.href(node)}>{text}</a>
              )
            ) : (
              <button type="button" className="btn" onClick={(e) => run(a, node, e.currentTarget)}>{text}</button>
            )}
          </li>
        );
      })}
      {more.length > 0 && (
        <li>
          <ActionMenu node={node} placement={placement} adjust={(shown) => shown.filter((a) => !QUICK.includes(a.id) && a.id !== omit)} className="btn">
            {t('moreActions')}
          </ActionMenu>
        </li>
      )}
    </ul>
  );
}

function Dates({ node }: { node: AppNode }) {
  const t = useT();
  const { language } = useLanguage();
  const when = (at: string | null, by: string, id: string) => (
    <UserInText text={(user) => t('dateBy', { date: formatDateTime(at, language), user })} id={id} name={by} />
  );
  return (
    <>
      <Row label={t('detailModified')}>{when(node.modifiedAt, node.modifiedBy, node.modifiedById)}</Row>
      <Row label={t('detailCreated')}>{when(node.createdAt, node.createdBy, node.createdById)}</Row>
    </>
  );
}

interface DetailsProps {
  node: AppNode;
  /** Shown under the heading, before the quick actions (e.g. the search page's Open and Show in folder). */
  lead?: ReactNode;
  /** Shown after the details. */
  children?: ReactNode;
}

/** `omit`: the id of a quick action not to show (e.g. `view` on the document page). */
export function DocumentDetails({ node, omit, lead, children }: DetailsProps & { omit?: string }) {
  const t = useT();
  const { language } = useLanguage();
  // Parent path as text, starting at the site title inside a site.
  const location = useNodeLocation(node).crumbs.slice(0, -1).map((c) => c.name).join(' / ');
  const size = formatSize(node.sizeInBytes, language);
  const summary = [size, node.versionLabel && t('versionShort', { version: node.versionLabel })].filter(Boolean).join(' · ');
  const fork = useForkTabs(node);
  const tabs = useOpenTab(node.id, ['details', 'permissions', 'versions', 'comments', ...fork.map((f) => f.id)]);
  const extra = forkTabs(fork, node);
  return (
    <div className="details">
      <div className="details-head">
        <FileChip node={node} large />
        <div className="details-title">
          <h3>{node.name}</h3>
          <span className="muted">{summary}</span>
          <NodeIndicators node={node} view="details" />
          <NodeBadges node={node} full />
        </div>
        <FavouriteToggle node={node} />
      </div>
      <CheckoutLink node={node} />
      {lead}
      <Actions node={node} omit={omit} label="documentActions" />
      <Tabs className="tabs" {...tabs}>
        <TabList className="tab-list" aria-label={t('documentTabs')}>
          <Tab id="details" className="tab">{t('tabProperties')}</Tab>
          <Tab id="permissions" className="tab">{t('tabPermissions')}</Tab>
          <Tab id="versions" className="tab">{t('tabVersions')}</Tab>
          <Tab id="comments" className="tab"><CommentsTabLabel node={node} /></Tab>
          {extra.tabs}
        </TabList>
        {/* Kept while another tab shows (hidden and inert), so an open form keeps its values and its leave guard. */}
        <TabPanel id="details" className="tab-panel" shouldForceMount>
          <PropertiesTab
            key={node.id}
            node={node}
            facts={
              <dl className="detail-list">
                <Dates node={node} />
                <Row label={t('detailMimeType')}><span className="mono">{node.mimeType}</span></Row>
                <Row label={t('detailSize')}>{size}</Row>
                <Row label={t('detailLocation')}>{location}</Row>
              </dl>
            }
          />
          {children}
        </TabPanel>
        <TabPanel id="permissions" className="tab-panel">
          <PermissionsTab node={node} />
        </TabPanel>
        <TabPanel id="versions" className="tab-panel">
          <Actions node={node} label="versionActions" placement="versions" />
          <VersionList node={node} />
        </TabPanel>
        <TabPanel id="comments" className="tab-panel">
          <CommentList node={node} />
        </TabPanel>
        {extra.panels}
      </Tabs>
    </div>
  );
}

/** A site's document library, Shared Files or My Files: no properties form (their names are not changed from here). */
function FolderInfo({ node, children }: { node: AppNode; children?: ReactNode }) {
  const t = useT();
  return (
    <>
      <dl className="detail-list">
        <Row label={t('detailTitle')}>{node.title}</Row>
        <Row label={t('detailDescription')}>{node.description && <Markdown text={node.description} />}</Row>
        <Dates node={node} />
      </dl>
      {children}
    </>
  );
}

/** A folder: its details and (not for a site's document library, Shared Files or My Files) its comments. */
export function FolderDetails({ node, name, lead, children }: DetailsProps & { name: string }) {
  const t = useT();
  const rules = getConfig().rules.enabled;
  const isRoot = isBrowseRoot(node);
  const fork = useForkTabs(node);
  const core = isRoot ? ['details', ...(rules ? ['rules'] : [])] : ['details', 'permissions', ...(rules ? ['rules'] : []), 'comments'];
  const tabs = useOpenTab(node.id, [...core, ...fork.map((f) => f.id)]);
  const extra = forkTabs(fork, node);
  // Shared Files and My Files have a label of their own (the folder's name is the user id, for the second).
  const { root, crumbs } = useNodeLocation(node);
  const heading = root ? crumbs.at(-1)?.name ?? name : name;
  return (
    <div className="details">
      <div className="details-head">
        <span className="folder-icon" aria-hidden="true"><FolderIcon /></span>
        <div className="details-title">
          <h3>{heading}</h3>
          <span className="muted">{t('folder')}</span>
          <NodeIndicators node={node} view="details" />
        </div>
        {/* Not for a site's document library (the site itself is pinned instead), nor for Shared Files and My Files. */}
        {!isBrowseRoot(node) && <FavouriteToggle node={node} />}
      </div>
      {lead}
      <Actions node={node} label="folderActions" />
      {isRoot && !rules && fork.length === 0 ? (
        <FolderInfo node={node}>{children}</FolderInfo>
      ) : isRoot ? (
        // Roots have no properties form, permissions or comments here, but a document library is where rules are set most.
        // Its own key: going to a folder must not reuse these tabs (react-aria refuses a tab whose id changes).
        <Tabs key="root" className="tabs" {...tabs}>
          <TabList className="tab-list" aria-label={t('folderTabs')}>
            <Tab id="details" className="tab">{t('tabProperties')}</Tab>
            {rules && <Tab id="rules" className="tab">{t('tabRules')}</Tab>}
            {extra.tabs}
          </TabList>
          <TabPanel id="details" className="tab-panel" shouldForceMount>
            <FolderInfo node={node}>{children}</FolderInfo>
          </TabPanel>
          {rules && (
            <TabPanel id="rules" className="tab-panel">
              <RulesTab node={node} />
            </TabPanel>
          )}
          {extra.panels}
        </Tabs>
      ) : (
        <Tabs className="tabs" {...tabs}>
          <TabList className="tab-list" aria-label={t('folderTabs')}>
            <Tab id="details" className="tab">{t('tabProperties')}</Tab>
            <Tab id="permissions" className="tab">{t('tabPermissions')}</Tab>
            {rules && <Tab id="rules" className="tab">{t('tabRules')}</Tab>}
            <Tab id="comments" className="tab"><CommentsTabLabel node={node} /></Tab>
            {extra.tabs}
          </TabList>
          <TabPanel id="details" className="tab-panel" shouldForceMount>
            <PropertiesTab key={node.id} node={node} facts={<dl className="detail-list"><Dates node={node} /></dl>} />
            {children}
          </TabPanel>
          <TabPanel id="permissions" className="tab-panel">
            <PermissionsTab node={node} />
          </TabPanel>
          {rules && (
            <TabPanel id="rules" className="tab-panel">
              <RulesTab node={node} />
            </TabPanel>
          )}
          <TabPanel id="comments" className="tab-panel">
            <CommentList node={node} />
          </TabPanel>
          {extra.panels}
        </Tabs>
      )}
    </div>
  );
}

/** Right panel while browsing: the document in `?sel=`, else the current folder. */
export function BrowseDetails({ folderId }: { folderId: string }) {
  const t = useT();
  const sel = useSearchParams()[0].get('sel');
  const folder = useBrowseLocation(folderId);
  const selected = useNode(sel ?? undefined);
  // What a selected folder is (a root has no actions) is known once the roots are, unless it is in a site.
  const rootsLoading = useNodeLocation(selected.data).rootsLoading;

  let notice: ReactNode = null;
  if (sel) {
    if (selected.isPending || rootsLoading) return <p className="muted" role="status">{t('loading')}</p>;
    if (selected.data) {
      const node = selected.data;
      return node.isFolder ? <FolderDetails node={node} name={node.name} /> : <DocumentDetails node={node} />;
    }
    notice = isNotFoundOrForbidden(selected.error) ? (
      <p className="muted" role="status">{t('selectionNotFound')}</p>
    ) : (
      <p className="state-error" role="alert">{t('loadError')}</p>
    );
  }
  if (!folder.node || folder.isPending) return notice;
  return (
    <>
      {notice}
      <FolderDetails node={folder.node} name={folder.crumbs[folder.crumbs.length - 1]?.name ?? folder.node.name} />
    </>
  );
}

/** Right panel on the document page. */
export function DocumentPanel({ id }: { id: string }) {
  const t = useT();
  const { data, isPending, error } = useNode(id);
  if (isPending) return <p className="muted" role="status">{t('loading')}</p>;
  if (isNotFoundOrForbidden(error)) return <p className="muted" role="status">{t('selectionNotFound')}</p>;
  if (!data || data.isFolder) return <p className="muted">{t('panelEmpty')}</p>;
  return <DocumentDetails node={data} omit="view" />;
}
