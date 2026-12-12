import { useState } from 'react';
import { Button } from 'react-aria-components';
import { useRunAction } from '../actions/ActionHost';
import { ActionMenu, MoreIcon, useActions } from '../actions/ActionMenu';
import type { AppNode } from '../api/nodes';
import { DocumentPanel, FavouriteToggle, requestEditDetails } from '../browse/DetailsPanel';
import { DownloadIcon, InfoIcon } from '../browse/icons';
import type { DocumentAction } from '../documentActions';
import { useOpenForDraft, usePropertyGroups } from '../forms/PropertiesTab';
import { useT } from '../i18n';
import { closeAsking, Sheet } from '../shell/Sheet';

/**
 * Mobile: the document page's bar, in place of the bottom navigation (design/MobilDokument.dc.html). Download,
 * Favourite, Details (the right panel's content in a sheet) and More: the panel's other actions, Edit properties
 * and Show in folder.
 */
export function DocumentBar({ node }: { node: AppNode }) {
  const t = useT();
  const run = useRunAction();
  const download = useActions(node, 'panel', false).find((a) => a.id === 'download');
  const [info, setInfo] = useState(false);
  useOpenForDraft(true, [node.id], setInfo);
  const { mayEdit } = usePropertyGroups(node);
  const parentId = node.pathElements.at(-1)?.id;
  // Besides the panel's actions, what the desktop page offers elsewhere: Edit properties (the Properties tab) and Show in folder.
  const more = (offered: DocumentAction[]): DocumentAction[] => [
    ...(mayEdit
      ? [{ id: 'editProperties', label: 'propertiesEdit', isAvailable: () => true, run: () => (requestEditDetails(node.id), setInfo(true)) } as const]
      : []),
    ...offered.filter((a) => a.id !== 'view' && a.id !== 'download'),
    ...(parentId ? [{ id: 'showInFolder', label: 'showInFolder', isAvailable: () => true, href: (n: AppNode) => `/browse/${parentId}?sel=${n.id}` } as const] : []),
  ];
  return (
    <div className="action-bar" role="group" aria-label={t('documentActions')}>
      {download && (
        <Button className="action-bar-btn" onPress={(e) => run(download, node, e.target as HTMLElement)}>
          <DownloadIcon />
          {t('actionDownload')}
        </Button>
      )}
      <FavouriteToggle node={node} text={t('favourite')} className="action-bar-btn" />
      <Button className="action-bar-btn" onPress={() => setInfo(true)}>
        <InfoIcon />
        {t('panelDetails')}
      </Button>
      <ActionMenu node={node} placement="panel" adjust={more} className="action-bar-btn">
        <MoreIcon />
        {t('moreActions')}
      </ActionMenu>
      <Sheet side="bottom" isOpen={info} onClose={() => closeAsking(() => setInfo(false))} title={t('panelDetails')}>
        <DocumentPanel id={node.id} />
      </Sheet>
    </div>
  );
}
