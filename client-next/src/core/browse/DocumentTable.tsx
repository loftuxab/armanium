import { useRef, type ComponentProps, type FocusEvent, type MouseEvent, type ReactNode } from 'react';
import { Button, Cell, Checkbox, Column, Row, Table, TableBody, TableHeader, type Key, type Selection } from 'react-aria-components';
import type { AppNode } from '../api/nodes';
import { getConfig, type ListingColumn } from '../config/config';
import { formatDateTime, formatSize } from '../format';
import { useLanguage, useT } from '../i18n';
import { RowActions } from '../actions/ActionMenu';
import { DescriptionTooltip } from './DescriptionTooltip';
import { FileChip, NodeBadges } from './FileChip';
import { FolderIcon, InfoIcon } from './icons';
import { NodeIndicators, PropertyLines } from './Indicator';
import { columnsFor, formatValue, hasIndicators, localText } from './listings';
import { UserLink } from '../people/UserLink';

export interface DocumentListProps {
  docs: AppNode[];
  /** The current document (`?sel=`), shown in the details panel. */
  currentId: string | null;
  onCurrent: (id: string) => void;
  /** The checked documents (the selection bar acts on them). */
  checked: Set<string>;
  onCheck: (ids: Set<string>) => void;
  /** Enter or double-click on a document. */
  onOpen: (id: string) => void;
  /**
   * The mobile layout: a press opens the document, the list is compact, and each item has a details
   * button (calling this) in place of the ⋯ menu.
   */
  onInfo?: (id: string) => void;
}

/** The single selected id of a react-aria Selection. */
export const selectedOf = (keys: Selection): string | null =>
  keys === 'all' ? null : ([...keys][0] as string | undefined) ?? null;

/** Every document id for 'all' (Ctrl/Cmd+A, the header checkbox); otherwise the keys as strings. */
export const checkedOf = (keys: Selection, docs: AppNode[]): Set<string> =>
  new Set(keys === 'all' ? docs.map((d) => d.id) : [...keys].map(String));

/**
 * Checked and current are separate, as in the design: react-aria's selection (checkboxes, Space,
 * Shift+arrows, Ctrl/Cmd+A) is the set of checked items; the current item follows focus (arrows,
 * a click) and is `?sel=`. With nothing checked a click makes a row current; once something is checked,
 * a click on a row checks or unchecks it (react-aria's "toggle" behaviour). Enter and double-click open.
 */
export function useCurrentFollowsFocus({ onCurrent, onOpen, onInfo }: Pick<DocumentListProps, 'onCurrent' | 'onOpen' | 'onInfo'>) {
  const lastKey = useRef('');
  // Only focus the user moved (a key or pointer in the list) makes a row current; focus put back
  // after a dialog, or tabbing in, does not.
  const userMove = useRef(false);
  const moved = (key: string) => {
    lastKey.current = key;
    userMove.current = true;
    setTimeout(() => (userMove.current = false));
  };
  const rowKey = (target: EventTarget) => (target as HTMLElement).closest<HTMLElement>('[role=row][data-key]')?.dataset.key;
  return {
    wrapperProps: {
      onKeyDownCapture: (e: { key: string }) => moved(e.key),
      onPointerDownCapture: () => moved(''),
      onFocus: (e: FocusEvent) => {
        // The row itself or one of its cells; not a button or checkbox inside it.
        const el = e.target as HTMLElement;
        const key = userMove.current && el.matches('[role=row], [role=gridcell], [role=rowheader]') ? rowKey(el) : undefined;
        if (key) onCurrent(key);
      },
      onDoubleClick: (e: MouseEvent) => {
        const key = !(e.target as HTMLElement).closest('button, label, input') && rowKey(e.target);
        if (key) onOpen(key);
      },
    },
    // On a phone there is no details panel beside the list to make an item current for.
    onAction: (key: Key) => (lastKey.current === 'Enter' || onInfo ? onOpen(String(key)) : onCurrent(String(key))),
  };
}

export interface DocumentTableProps extends DocumentListProps {
  /** False where nothing acts on checked documents (search results): no checkboxes. */
  checkable?: boolean;
  /** A Location column after Name (search results, which come from many folders). */
  location?: (doc: AppNode) => ReactNode;
  /** The table's name; default "Documents". */
  label?: string;
  /** Folder hits (advanced search for folders): a folder icon, no version or size. */
  folders?: boolean;
  /** The property columns instead of `listings.columns` (a search form's own). */
  columns?: ListingColumn[];
}

export function DocumentTable({ docs, currentId, onCurrent, checked, onCheck, onOpen, onInfo, checkable = true, location, label, folders = false, columns: own }: DocumentTableProps) {
  const t = useT();
  const { language } = useLanguage();
  const { wrapperProps, onAction } = useCurrentFollowsFocus({ onCurrent, onOpen, onInfo });
  const wide = !onInfo;
  const { listings } = getConfig();
  // The compact (mobile) table has no room: its columns are lines under the name.
  const columns = wide ? columnsFor(own ?? listings.columns, 'list', docs) : [];
  const indicatorCol = wide && hasIndicators(listings.indicators, 'list', docs);
  const words = { yes: t('formYes'), no: t('formNo') };
  return (
    <div className="table-wrap" {...wrapperProps}>
      <Table
        aria-label={label ?? t('documentsHeading')}
        className={wide ? 'doc-table' : 'doc-table doc-table-compact'}
        selectionMode={checkable ? 'multiple' : 'none'}
        selectionBehavior="toggle"
        selectedKeys={checked}
        onSelectionChange={(keys) => onCheck(checkedOf(keys, docs))}
        onRowAction={onAction}
      >
        <TableHeader>
          {checkable && <Column className="check-col"><Checkbox slot="selection" className="check"><CheckBox /></Checkbox></Column>}
          <Column>{t('colType')}</Column>
          {indicatorCol && <Column className="indicator-col"><span className="visually-hidden">{t('colStatus')}</span></Column>}
          <Column isRowHeader>{t('colName')}</Column>
          {wide && location && <Column>{t('detailLocation')}</Column>}
          {wide && <Column>{t('colModified')}</Column>}
          {wide && !folders && <Column>{t('colVersion')}</Column>}
          {wide && !folders && <Column className="num">{t('colSize')}</Column>}
          {columns.map((c) => <Column key={c.property}>{localText(c.label, language, c.property)}</Column>)}
          <Column className="actions-col"><span className="visually-hidden">{t('colActions')}</span></Column>
        </TableHeader>
        {/* Rows are cached per item object; the language and the current item change them without changing the items. */}
        <TableBody items={docs} dependencies={[language, currentId, wide, indicatorCol, checkable, location, folders, columns.map((c) => c.property).join()]}>
          {(d) => (
            <Row
              id={d.id}
              textValue={d.name}
              className="doc-row"
              data-current={d.id === currentId || undefined}
              // react-aria drops aria-current from its props (the table is not virtualized, so a <tr>); aria-selected means checked.
              render={(props) => (
                <DescriptionTooltip description={d.description}>
                  <tr {...(props as ComponentProps<'tr'>)} aria-current={d.id === currentId || undefined} />
                </DescriptionTooltip>
              )}
            >
              {checkable && <Cell><Checkbox slot="selection" className="check"><CheckBox /></Checkbox></Cell>}
              <Cell>{folders || d.isFolder ? <span className="folder-icon"><FolderIcon /></span> : <FileChip node={d} />}</Cell>
              {indicatorCol && <Cell><NodeIndicators node={d} view="list" /></Cell>}
              <Cell>
                <span className="doc-name">
                  <span className="doc-name-text">{d.name}</span>
                  <NodeBadges node={d} />
                  {!wide && <NodeIndicators node={d} view="list" />}
                </span>
                {d.title && <span className="doc-sub">{d.title}</span>}
                {!wide && <span className="doc-sub">{formatDateTime(d.modifiedAt, language)}{!folders && !d.isFolder && ` · ${formatSize(d.sizeInBytes, language)}`}</span>}
                {!wide && location && <span className="doc-sub">{location(d)}</span>}
                {!wide && <PropertyLines node={d} view="list" />}
              </Cell>
              {wide && location && <Cell><span className="doc-sub doc-location">{location(d)}</span></Cell>}
              {wide && (
                <Cell>
                  <span className="doc-stack">
                    <span>{formatDateTime(d.modifiedAt, language)}</span>
                    <span className="doc-sub"><UserLink id={d.modifiedById} name={d.modifiedBy} /></span>
                  </span>
                </Cell>
              )}
              {wide && !folders && <Cell><span className="mono">{d.isFolder ? '' : d.versionLabel}</span></Cell>}
              {wide && !folders && <Cell className="num">{d.isFolder ? '' : formatSize(d.sizeInBytes, language)}</Cell>}
              {columns.map((c) => <Cell key={c.property}>{formatValue(c, d, language, words)}</Cell>)}
              <Cell>{onInfo ? <InfoButton node={d} onInfo={onInfo} /> : <RowActions node={d} />}</Cell>
            </Row>
          )}
        </TableBody>
      </Table>
    </div>
  );
}

/** Mobile: opens the item's details, in place of its ⋯ menu (the details have all its actions). */
export function InfoButton({ node, onInfo }: { node: AppNode; onInfo: (id: string) => void }) {
  const t = useT();
  return (
    <Button className="icon-btn info-btn" aria-label={t('detailsFor', { name: node.name })} onPress={() => onInfo(node.id)}>
      <InfoIcon />
    </Button>
  );
}

/** The drawn box of a react-aria Checkbox (its input is visually hidden); checked and indeterminate come from data attributes. */
export function CheckBox() {
  return (
    <span className="check-box" aria-hidden="true">
      <svg className="check-mark" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 12.5l4.5 4.5L19 7.5" />
      </svg>
      <svg className="check-dash" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round">
        <path d="M6 12h12" />
      </svg>
    </span>
  );
}
