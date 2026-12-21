import { useQuery } from '@tanstack/react-query';
import { ticketFetch } from '../core/api/client';
import type { AppNode } from '../core/api/nodes';
import { REPOSITORY } from '../core/api/repository';
import { useT } from '../core/i18n';

// A folder banner (index.ts, folderBanners): one line above the listing when an invented webscript of the sample
// product reports the folder as shared with outside users. Nothing while loading, on an error, or for a folder that is
// not shared: a banner that renders nothing takes no space. Core mounts it again for each folder.
interface OutsideUser {
  id: string;
  name: string;
}

export function SampleSharedBanner({ node }: { node: AppNode }) {
  const t = useT();
  const users = useQuery({
    queryKey: ['sample', 'outside-users', node.id],
    // Encoded: an id is put into a repository path (see "Pages" in docs/FORK-GUIDE.md).
    queryFn: async () => ((await (await ticketFetch(`${REPOSITORY}/s/sample/shares/${encodeURIComponent(node.id)}`)).json()) as { users: OutsideUser[] }).users,
  });
  if (!users.data?.length) return null;
  const names = users.data.map((u) => u.name).join(', ');
  return (
    <p className="folder-banner">
      {users.data.length === 1 ? t('sampleSharedBannerOne', { names }) : t('sampleSharedBanner', { count: String(users.data.length), names })}
    </p>
  );
}
