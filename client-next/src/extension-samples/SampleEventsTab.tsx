import { useQuery } from '@tanstack/react-query';
import { Fragment } from 'react';
import { ticketFetch } from '../core/api/client';
import type { AppNode } from '../core/api/nodes';
import { REPOSITORY } from '../core/api/repository';
import { formatDateTime } from '../core/format';
import { useLanguage, useT } from '../core/i18n';

// A details panel tab (index.ts, panelTabs): the last events an invented webscript of the sample product logged for
// the selected node. Core mounts it only while its tab is selected, so the request is made only then.
interface SampleEvent {
  id: string;
  time: string;
  user: string;
  event: string;
}

export function SampleEventsTab({ node }: { node: AppNode }) {
  const t = useT();
  const { language } = useLanguage();
  const events = useQuery({
    queryKey: ['sample', 'events', node.id],
    queryFn: async () => ((await (await ticketFetch(`${REPOSITORY}/s/sample/nodes/${encodeURIComponent(node.id)}/events`)).json()) as { events: SampleEvent[] }).events,
  });
  if (events.isPending) return <p className="muted" role="status">{t('loading')}</p>;
  if (events.isError) return <p className="state-error" role="alert">{t('loadError')}</p>;
  if (events.data.length === 0) return <p className="muted" role="status">{t('sampleEventsEmpty')}</p>;
  return (
    <dl className="detail-list">
      {events.data.map((e) => (
        <Fragment key={e.id}>
          <dt>{formatDateTime(e.time, language)}</dt>
          <dd>{t('sampleEventBy', { event: e.event, user: e.user })}</dd>
        </Fragment>
      ))}
    </dl>
  );
}
