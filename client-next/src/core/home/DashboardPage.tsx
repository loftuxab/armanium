import { useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { RECENT_DAYS, type ActivityKind, type ActivityWho, type AppActivity } from '../api/home';
import type { AppNode } from '../api/nodes';
import { FileChip } from '../browse/FileChip';
import { ShowMore } from '../browse/ShowMore';
import { formatDateTime, formatRelative } from '../format';
import { useActivities, useRecentDocuments, useSite } from '../hooks/queries';
import { useNodeLocation } from '../hooks/useBrowseLocation';
import { useLanguage, useT, type Translate } from '../i18n';
import { FavouritesList } from '../nav/NavPanel';
import { PageHeading, useDocumentTitle } from '../pages/PageHeading';
import { roleLabel } from '../permissions/authorities';
import { locationText } from '../trashcan/rules';

/** One block of the page: a titled section, with an optional control beside the title. */
function HomeCard({ title, text, control, children }: { title: string; text?: string; control?: ReactNode; children: ReactNode }) {
  const id = useId();
  return (
    <section className="home-card" aria-labelledby={id}>
      <div className="home-card-head">
        <h2 id={id}>{title}</h2>
        {control}
      </div>
      {text && <p className="muted home-card-text">{text}</p>}
      <div className="home-card-body">{children}</div>
    </section>
  );
}

const Status = ({ children }: { children: string }) => <p className="muted home-status" role="status">{children}</p>;
const Failed = ({ children }: { children: string }) => <p className="home-status nav-error" role="alert">{children}</p>;

/** A date as "how long ago", with the full date and time for those who hover or read the markup. */
function When({ iso }: { iso: string | null }) {
  const { language } = useLanguage();
  if (!iso) return null;
  return <time dateTime={iso} title={formatDateTime(iso, language)}>{formatRelative(iso, language)}</time>;
}

function RecentItem({ node }: { node: AppNode }) {
  const where = locationText(useNodeLocation(node).crumbs);
  return (
    <li className="home-item">
      <FileChip node={node} />
      <div className="home-item-main">
        <Link to={`/document/${node.id}`} className="home-item-name">{node.name}</Link>
        <p className="muted home-item-meta">
          {where && <span>{where}</span>}
          <When iso={node.modifiedAt} />
        </p>
      </div>
    </li>
  );
}

/** Documents the user created or modified in the last RECENT_DAYS days. */
function RecentDocuments() {
  const t = useT();
  const recent = useRecentDocuments();
  const items = recent.data?.pages.flatMap((p) => p.items) ?? [];
  if (recent.isError) return <Failed>{t('loadError')}</Failed>;
  if (!recent.data) return <Status>{t('loading')}</Status>;
  if (items.length === 0) return <p className="muted home-status">{t('homeNoRecent', { days: String(RECENT_DAYS) })}</p>;
  return (
    <>
      <ul className="home-list">
        {items.map((node) => <RecentItem key={node.id} node={node} />)}
      </ul>
      {(recent.hasNextPage || recent.data.pages.length > 1) && (
        <ShowMore
          shown={items.length}
          total={recent.data.pages[0]?.totalItems ?? items.length}
          hasMore={recent.hasNextPage}
          loading={recent.isFetchingNextPage}
          onMore={() => void recent.fetchNextPage()}
        />
      )}
    </>
  );
}

const SENTENCES: Record<ActivityKind, Parameters<Translate>[0]> = {
  fileAdded: 'activityFileAdded',
  filesAdded: 'activityFilesAdded',
  fileUpdated: 'activityFileUpdated',
  fileDeleted: 'activityFileDeleted',
  filesDeleted: 'activityFilesDeleted',
  fileLiked: 'activityFileLiked',
  folderAdded: 'activityFolderAdded',
  foldersAdded: 'activityFoldersAdded',
  folderDeleted: 'activityFolderDeleted',
  foldersDeleted: 'activityFoldersDeleted',
  folderLiked: 'activityFolderLiked',
  commentCreated: 'activityCommentCreated',
  commentUpdated: 'activityCommentUpdated',
  commentDeleted: 'activityCommentDeleted',
  userJoined: 'activityUserJoined',
  userLeft: 'activityUserLeft',
  userRoleChanged: 'activityUserRoleChanged',
  groupAdded: 'activityGroupAdded',
  groupRemoved: 'activityGroupRemoved',
  groupRoleChanged: 'activityGroupRoleChanged',
  other: 'activityOther',
};

/** What happened, in words: who did what (the item itself is shown on its own line). */
export function activitySentence(a: AppActivity, t: Translate): string {
  return t(SENTENCES[a.kind], {
    name: a.personName,
    member: a.memberName || a.personName,
    role: a.role ? roleLabel(a.role, t) : '',
    count: String(a.count),
  });
}

function SiteName({ siteId }: { siteId: string }) {
  const site = useSite(siteId);
  return <Link to={`/site/${siteId}`}>{site.data?.title ?? siteId}</Link>;
}

function ActivityItem({ activity: a }: { activity: AppActivity }) {
  const t = useT();
  return (
    <li className="home-item home-activity">
      <div className="home-item-main">
        <p className="home-activity-text">{activitySentence(a, t)}</p>
        {a.title && (a.nodeId ? (
          <Link to={`${a.isFolder ? '/browse' : '/document'}/${a.nodeId}`} className="home-item-name">{a.title}</Link>
        ) : (
          <span className="home-item-name">{a.title}</span>
        ))}
        <p className="muted home-item-meta">
          {a.siteId && <SiteName siteId={a.siteId} />}
          <When iso={a.postedAt} />
        </p>
      </div>
    </li>
  );
}

function Activities({ who }: { who: ActivityWho }) {
  const t = useT();
  const activities = useActivities(who);
  const items = activities.data?.pages.flatMap((p) => p.items) ?? [];
  if (activities.isError) return <Failed>{t('loadError')}</Failed>;
  if (!activities.data) return <Status>{t('loading')}</Status>;
  if (items.length === 0) return <p className="muted home-status">{t('homeNoActivities')}</p>;
  return (
    <>
      <ul className="home-list">
        {items.map((a) => <ActivityItem key={a.id} activity={a} />)}
      </ul>
      {activities.hasNextPage && (
        <ShowMore
          shown={items.length}
          total={items.length}
          label={t('homeActivitiesShown', { count: String(items.length) })}
          hasMore={activities.hasNextPage}
          loading={activities.isFetchingNextPage}
          onMore={() => void activities.fetchNextPage()}
        />
      )}
    </>
  );
}

function WhoSelect({ who, onChange }: { who: ActivityWho; onChange: (who: ActivityWho) => void }) {
  const t = useT();
  const id = useId();
  return (
    <div className="home-card-control">
      <label htmlFor={id}>{t('homeActivitiesWho')}</label>
      <select id={id} value={who} onChange={(e) => onChange(e.target.value as ActivityWho)}>
        <option value="all">{t('homeActivitiesAll')}</option>
        <option value="mine">{t('homeActivitiesMine')}</option>
        <option value="others">{t('homeActivitiesOthers')}</option>
      </select>
    </div>
  );
}

/** `/home`: what the user worked on lately, their favourites and what happened in their sites. */
export function DashboardPage() {
  const t = useT();
  const [who, setWho] = useState<ActivityWho>('all');
  useDocumentTitle(t('navHome'));
  return (
    <div className="home-page">
      <PageHeading>{t('navHome')}</PageHeading>
      <div className="home-grid">
        <HomeCard title={t('homeRecent')} text={t('homeRecentText', { days: String(RECENT_DAYS) })}>
          <RecentDocuments />
        </HomeCard>
        <HomeCard title={t('homeActivities')} text={t('homeActivitiesText')} control={<WhoSelect who={who} onChange={setWho} />}>
          <Activities who={who} />
        </HomeCard>
        <HomeCard title={t('navFavourites')}>
          <FavouritesList />
        </HomeCard>
      </div>
    </div>
  );
}
