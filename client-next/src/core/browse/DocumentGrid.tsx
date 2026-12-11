import { useState } from 'react';
import { Checkbox, GridList, GridListItem, Text } from 'react-aria-components';
import { thumbnailPath } from '../api/content';
import type { AppNode } from '../api/nodes';
import { useThumbnail } from '../hooks/queries';
import { ContentImage } from '../preview/ContentImage';
import { useLanguage, useT } from '../i18n';
import { CheckBox, checkedOf, InfoButton, useCurrentFollowsFocus, type DocumentListProps } from './DocumentTable';
import { RowActions } from '../actions/ActionMenu';
import { DescriptionTooltip } from './DescriptionTooltip';
import { FileChip, NodeBadges } from './FileChip';
import { NodeIndicators, PropertyLines } from './Indicator';

/**
 * The file-type chip until the thumbnail has loaded. When it does not exist, it is asked for (`useThumbnail`)
 * and loaded again once made.
 */
/** Thumbnail for a document card; reused by the search grid. */
export function Thumbnail({ node }: { node: AppNode }) {
  const [image, setImage] = useState<'loading' | 'loaded' | 'missing'>('loading');
  const made = useThumbnail(node.id, image === 'missing');
  const loaded = image === 'loaded';
  return (
    <div className="thumb">
      {!loaded && <FileChip node={node} large />}
      {(image !== 'missing' || made) && (
        <ContentImage
          // Mounted again once made: a failed image is not read again by itself.
          key={String(made)}
          className={loaded ? undefined : 'thumb-loading'}
          path={thumbnailPath(node.id, node.modifiedAt)}
          alt=""
          lazy
          onLoad={() => setImage('loaded')}
          onError={() => setImage('missing')}
        />
      )}
    </div>
  );
}

export function DocumentGrid({ docs, currentId, onCurrent, checked, onCheck, onOpen, onInfo }: DocumentListProps) {
  const t = useT();
  const { language } = useLanguage();
  const { wrapperProps, onAction } = useCurrentFollowsFocus({ onCurrent, onOpen, onInfo });
  return (
    <div {...wrapperProps}>
      <GridList
        aria-label={t('documentsHeading')}
        className="doc-grid"
        layout="grid"
        selectionMode="multiple"
        selectionBehavior="toggle"
        selectedKeys={checked}
        onSelectionChange={(keys) => onCheck(checkedOf(keys, docs))}
        onAction={onAction}
        items={docs}
        // Cards are cached per item object; the language and the current item change them without changing the items.
        dependencies={[language, currentId, !onInfo]}
      >
        {(d) => (
          <GridListItem
              id={d.id}
              textValue={d.name}
              className="doc-card"
              data-current={d.id === currentId || undefined}
              // react-aria drops aria-current from its props; aria-selected means checked.
              render={(props) => (
                <DescriptionTooltip description={d.description}>
                  <div {...props} aria-current={d.id === currentId || undefined} />
                </DescriptionTooltip>
              )}
            >
            <Checkbox slot="selection" className="check card-check"><CheckBox /></Checkbox>
            <Thumbnail node={d} />
            <div className="card-text">
              <span className="doc-name">
                <span className="doc-name-text">{d.name}</span>
              </span>
              {/* Read with the name, as in the list view, where the name cell carries them. */}
              <Text slot="description" className="card-sub">
                {d.title && <span className="doc-sub">{d.title}</span>}
                <PropertyLines node={d} view="grid" />
                <NodeBadges node={d} />
                <NodeIndicators node={d} view="grid" />
              </Text>
            </div>
            {onInfo ? <InfoButton node={d} onInfo={onInfo} /> : <RowActions node={d} />}
          </GridListItem>
        )}
      </GridList>
    </div>
  );
}
