import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { ticketFetch } from '../core/api/client';
import { REPOSITORY } from '../core/api/repository';
import { formatDateTime } from '../core/format';
import { useNode } from '../core/hooks/queries';
import { useLanguage, useT } from '../core/i18n';
import { PageHeading, useDocumentTitle } from '../core/pages/PageHeading';
import { LoadFailed } from '../core/pages/StateMessage';

// A page about one node, `/sample/audit/:nodeId`, reached from the folder action Audit log (index.ts): the node's name
// from core's node query, and what an invented webscript of the sample product logged for it.
interface AuditEntry {
  id: string;
  time: string;
  user: string;
  event: string;
}

export function AuditPage() {
  const t = useT();
  const { language } = useLanguage();
  const { nodeId } = useParams();
  const node = useNode(nodeId);
  const entries = useQuery({
    queryKey: ['sample', 'audit', nodeId],
    // Encoded: the parameter arrives decoded, and "..%2F..%2Fapi" in the address would otherwise ask another path.
    queryFn: async () => ((await (await ticketFetch(`${REPOSITORY}/s/sample/audit/${encodeURIComponent(nodeId!)}`)).json()) as { entries: AuditEntry[] }).entries,
    enabled: !!nodeId,
  });
  const name = node.data?.name;
  useDocumentTitle(name ? t('sampleAuditTitle', { name }) : null);

  if (node.isPending) return <p className="loading-indicator" role="status">{t('loading')}</p>;
  if (!name) return <LoadFailed error={node.error} notFoundText={t('notFoundText')} />;
  return (
    <>
      <PageHeading>{t('sampleAuditTitle', { name })}</PageHeading>
      <p>
        <Link to={`/browse/${encodeURIComponent(nodeId!)}`}>{t('sampleAuditBack', { name })}</Link>
      </p>
      {entries.isPending ? (
        <p className="loading-indicator" role="status">{t('loading')}</p>
      ) : entries.isError ? (
        <p className="state-error" role="alert">{t('loadError')}</p>
      ) : entries.data.length === 0 ? (
        <p className="muted" role="status">{t('sampleAuditEmpty')}</p>
      ) : (
        <div className="table-wrap">
          <table className="doc-table" style={{ minWidth: 0 }}>
            <thead>
              <tr>
                <th scope="col">{t('sampleColWhen')}</th>
                <th scope="col">{t('sampleColWho')}</th>
                <th scope="col">{t('sampleColWhat')}</th>
              </tr>
            </thead>
            <tbody>
              {entries.data.map((e) => (
                <tr key={e.id}>
                  <td>{formatDateTime(e.time, language)}</td>
                  <td>{e.user}</td>
                  <td>{e.event}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
