import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ticketFetch } from '../core/api/client';
import { REPOSITORY } from '../core/api/repository';
import { useT } from '../core/i18n';
import { PageHeading, useDocumentTitle } from '../core/pages/PageHeading';

// A page that lists things across the repository, reached from a nav item (index.ts): the folders an invented
// webscript of the sample product reports as shared, each a link to the folder.
interface SharedFolder {
  id: string;
  name: string;
  sharedWith: string;
}

export function SharedFoldersPage() {
  const t = useT();
  useDocumentTitle(t('sampleSharedTitle'));
  const folders = useQuery({
    queryKey: ['sample', 'shared-folders'],
    queryFn: async () => ((await (await ticketFetch(`${REPOSITORY}/s/sample/shared-folders`)).json()) as { folders: SharedFolder[] }).folders,
  });
  return (
    <>
      <PageHeading>{t('sampleSharedTitle')}</PageHeading>
      {folders.isPending ? (
        <p className="loading-indicator" role="status">{t('loading')}</p>
      ) : folders.isError ? (
        <p className="state-error" role="alert">{t('loadError')}</p>
      ) : folders.data.length === 0 ? (
        <p className="muted" role="status">{t('sampleSharedEmpty')}</p>
      ) : (
        <div className="table-wrap">
          <table className="doc-table" style={{ minWidth: 0 }}>
            <thead>
              <tr>
                <th scope="col">{t('sampleColFolder')}</th>
                <th scope="col">{t('sampleColSharedWith')}</th>
              </tr>
            </thead>
            <tbody>
              {folders.data.map((f) => (
                <tr key={f.id}>
                  <td><Link to={`/browse/${encodeURIComponent(f.id)}`}>{f.name}</Link></td>
                  <td>{f.sharedWith}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
