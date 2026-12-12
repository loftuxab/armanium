import { GridList, GridListItem, Text } from 'react-aria-components';
import type { SearchHit } from '../api/search';
import { InfoButton, selectedOf } from '../browse/DocumentTable';
import { Thumbnail } from '../browse/DocumentGrid';
import { FolderIcon } from '../browse/icons';
import { NodeBadges } from '../browse/FileChip';
import { useLanguage, useT } from '../i18n';
import { ROOT_LABEL, SiteTitle } from './common';

export interface SearchHitGridProps {
  hits: SearchHit[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onOpen: (hit: SearchHit) => void;
  onInfo?: (id: string) => void;
}

/**
 * Search results as cards: same grid layout as browse, but single-select (details) and no checkboxes.
 * Folders show a folder chip; files use the document thumbnail.
 */
export function SearchHitGrid({ hits, selectedId, onSelect, onOpen, onInfo }: SearchHitGridProps) {
  const t = useT();
  const { language } = useLanguage();
  return (
    <GridList
      aria-label={t('searchResults')}
      className="doc-grid hit-grid"
      layout="grid"
      selectionMode="single"
      selectionBehavior="replace"
      selectedKeys={selectedId ? [selectedId] : []}
      onSelectionChange={(keys) => onSelect(selectedOf(keys))}
      onAction={(key) => {
        const hit = hits.find((h) => h.id === key);
        if (hit) onOpen(hit);
      }}
      items={hits}
      dependencies={[language, selectedId, !onInfo]}
    >
      {(hit) => (
        <GridListItem
          id={hit.id}
          textValue={hit.name}
          className="doc-card hit-card"
          render={(props) => <div {...props} />}
        >
          {hit.isFolder ? (
            <div className="thumb hit-grid-folder">
              <span className="hit-folder"><FolderIcon /><span className="visually-hidden">{t('folder')}</span></span>
            </div>
          ) : (
            <Thumbnail node={hit} />
          )}
          <div className="card-text">
            <span className="doc-name">
              <span className="doc-name-text">{hit.name}</span>
            </span>
            <Text slot="description" className="card-sub">
              {hit.title && <span className="doc-sub">{hit.title}</span>}
              <span className="hit-where">
                {hit.siteId && <SiteTitle siteId={hit.siteId} />}
                {hit.root && t(ROOT_LABEL[hit.root])}
                {hit.folderPath.length > 0 && <span className="muted"> / {hit.folderPath.join(' / ')}</span>}
              </span>
              <NodeBadges node={hit} />
            </Text>
          </div>
          {onInfo && <InfoButton node={hit} onInfo={onInfo} />}
        </GridListItem>
      )}
    </GridList>
  );
}
