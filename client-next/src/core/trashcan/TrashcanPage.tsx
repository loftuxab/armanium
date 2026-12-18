import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button, Cell, Column, Input, Menu, MenuItem, MenuTrigger, Popover, Row, SearchField, Table, TableBody, TableHeader } from 'react-aria-components';
import { MoreIcon } from '../actions/ActionMenu';
import { useRunAction } from '../actions/ActionHost';
import type { TrashItem } from '../api/trashcan';
import { FileChip } from '../browse/FileChip';
import { FolderIcon } from '../browse/icons';
import { ShowMore } from '../browse/ShowMore';
import { actionLabel, type DocumentAction } from '../documentActions';
import { formatDateTime, formatSize } from '../format';
import { useTrashcan } from '../hooks/queries';
import { useNodeLocation } from '../hooks/useBrowseLocation';
import { useIsMobile } from '../hooks/useIsMobile';
import { useLanguage, useT } from '../i18n';
import { PageHeading, useDocumentTitle } from '../pages/PageHeading';
import { DeleteForeverDialog, RestoreToDialog, useRestoreNow } from './TrashDialogs';
import { filterByName, locationText, uniqueById } from './rules';
import { UserInText, UserLink } from '../people/UserLink';

// Not in the document action registry: they apply to deleted items only.
const RESTORE_TO: DocumentAction = { id: 'restoreTo', label: 'trashRestoreTo', isAvailable: () => true, dialog: RestoreToDialog };
const DELETE_FOREVER: DocumentAction = { id: 'deleteForever', label: 'trashDeleteForever', isAvailable: () => true, dialog: DeleteForeverDialog };

/**
 * The ⋯ menu of a row. Restoring to the original folder is left out when that folder is gone. It runs at once, per row
 * (`useRestoreNow`): while it runs the row's button says it is busy and opens nothing; other rows are not held up.
 */
function RowMenu({ item }: { item: TrashItem }) {
  const t = useT();
  const run = useRunAction();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const { busy, start } = useRestoreNow(item);
  const actions = [RESTORE_TO, DELETE_FOREVER];
  // react-aria's Button passes on aria-disabled but not aria-busy.
  useEffect(() => void (busy ? trigger.current?.setAttribute('aria-busy', 'true') : trigger.current?.removeAttribute('aria-busy')), [busy]);
  return (
    <MenuTrigger isOpen={open && !busy} onOpenChange={(o) => setOpen(o && !busy)}>
      <Button ref={trigger} className="icon-btn row-actions" aria-label={t('moreActionsFor', { name: item.name })} aria-disabled={busy || undefined}>
        <MoreIcon />
      </Button>
      <Popover className="menu-popover" placement="bottom end">
        <Menu className="menu" onAction={(key) => (key === 'restore' ? start(trigger.current) : run(actions.find((a) => a.id === key)!, item, trigger.current))}>
          {item.hasOriginalFolder && <MenuItem id="restore" className="menu-item" textValue={t('trashRestore')}>{t('trashRestore')}</MenuItem>}
          {actions.map((a) => (
            <MenuItem key={a.id} id={a.id} className="menu-item" textValue={actionLabel(a, t, item)}>{actionLabel(a, t, item)}</MenuItem>
          ))}
        </Menu>
      </Popover>
    </MenuTrigger>
  );
}

/** Where the item was deleted from: the folder's path, starting at the site's title inside a site. */
function Where({ item }: { item: TrashItem }) {
  const t = useT();
  const text = locationText(useNodeLocation(item).crumbs);
  return <span className="trash-line">{item.hasOriginalFolder ? text : t('trashNoFolder')}</span>;
}

function TypeIcon({ item }: { item: TrashItem }) {
  const t = useT();
  return item.isFolder ? (
    // Not decoration: it tells a folder from a document.
    <span className="folder-icon" role="img" aria-label={t('folder')}><FolderIcon /></span>
  ) : (
    <FileChip node={item} />
  );
}

/** Width of the table's columns: below this the location, date and size move under the name. */
const WIDE_TABLE = 600;

/** Whether the element is wide enough for the full table; it follows the column, not the window (side panels take room). */
function useRoomy(el: HTMLElement | null): boolean {
  const [width, setWidth] = useState<number>(Infinity);
  useLayoutEffect(() => {
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, [el]);
  return width >= WIDE_TABLE;
}

/**
 * The user's deleted items, a page at a time. The repository has no filter for this list, so the filter field works on
 * the items loaded so far, and says so while more are left.
 */
export function TrashcanPage() {
  const t = useT();
  const { language } = useLanguage();
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const roomy = useRoomy(box);
  const wide = !useIsMobile() && roomy;
  useDocumentTitle(t('navTrashcan'));
  const trash = useTrashcan();
  const [filter, setFilter] = useState('');
  // The pages can overlap when something entered the trash meanwhile (an offset on a newest-first list).
  const loaded = uniqueById(trash.data?.pages.flatMap((p) => p.items) ?? []);
  const items = filterByName(loaded, filter);
  // Never less than what is shown: items can leave the trashcan between two pages.
  const total = Math.max(trash.data?.pages.at(-1)?.totalItems ?? 0, loaded.length);

  return (
    <div className="trash-page" ref={setBox}>
      <PageHeading>{t('navTrashcan')}</PageHeading>
      <p className="muted trash-intro">{t('navTrashcanText')}</p>
      {trash.isPending ? (
        <p className="loading-indicator" role="status">{t('loading')}</p>
      ) : !trash.data ? (
        <p className="state-error" role="alert">{t('loadError')}</p>
      ) : loaded.length === 0 ? (
        <p className="muted" role="status">{t('trashEmpty')}</p>
      ) : (
        <>
          {trash.isError && <p className="state-error" role="alert">{t('loadError')}</p>}
          <SearchField className="nav-filter trash-filter" aria-label={t('trashFilter')} value={filter} onChange={setFilter}>
            <Input placeholder={t('trashFilter')} />
            <Button className="nav-filter-clear" aria-label={t('siteFilterClear')}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </Button>
          </SearchField>
          <p className="visually-hidden filter-status" role="status">
            {filter.trim() ? t('filterMatches', { count: String(items.length), total: String(loaded.length) }) : ''}
          </p>
          {items.length === 0 ? (
            <p className="muted">{t('trashNoMatch')}</p>
          ) : (
            <div className="table-wrap">
              <Table aria-label={t('trashTable')} className={wide ? 'doc-table trash-table' : 'doc-table trash-table trash-compact'}>
                <TableHeader>
                  <Column>{t('colType')}</Column>
                  <Column isRowHeader>{t('colName')}</Column>
                  {wide && <Column>{t('colLocation')}</Column>}
                  {wide && <Column>{t('colDeleted')}</Column>}
                  {wide && <Column className="num">{t('colSize')}</Column>}
                  <Column className="actions-col"><span className="visually-hidden">{t('colActions')}</span></Column>
                </TableHeader>
                <TableBody items={items} dependencies={[language, wide]}>
                  {(item) => (
                    <Row id={item.id} textValue={item.name} className="doc-row">
                      <Cell><TypeIcon item={item} /></Cell>
                      <Cell>
                        <span className="doc-name"><span className="doc-name-text">{item.name}</span></span>
                        {!wide && (
                          <>
                            <Where item={item} />
                            <span className="trash-line">
                              <UserInText
                                text={(user) => [formatDateTime(item.archivedAt, language), item.archivedBy && user, item.isFile && formatSize(item.sizeInBytes, language)].filter(Boolean).join(' · ')}
                                id={item.archivedById}
                                name={item.archivedBy}
                              />
                            </span>
                          </>
                        )}
                      </Cell>
                      {wide && <Cell><Where item={item} /></Cell>}
                      {wide && (
                        <Cell>
                          <span className="doc-stack">
                            <span>{formatDateTime(item.archivedAt, language)}</span>
                            <span className="doc-sub"><UserLink id={item.archivedById} name={item.archivedBy} /></span>
                          </span>
                        </Cell>
                      )}
                      {wide && <Cell className="num">{item.isFile && formatSize(item.sizeInBytes, language)}</Cell>}
                      <Cell><RowMenu item={item} /></Cell>
                    </Row>
                  )}
                </TableBody>
              </Table>
            </div>
          )}
          {(trash.hasNextPage || trash.data.pages.length > 1) && (
            <ShowMore
              shown={loaded.length}
              total={total}
              hasMore={trash.hasNextPage}
              loading={trash.isFetchingNextPage}
              onMore={() => void trash.fetchNextPage()}
              label={filter.trim() && trash.hasNextPage ? t('trashFilterNote', { loaded: String(loaded.length), total: String(total) }) : undefined}
            />
          )}
        </>
      )}
    </div>
  );
}
