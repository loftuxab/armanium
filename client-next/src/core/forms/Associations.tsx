import { useQueryClient, type InfiniteData, type UseInfiniteQueryResult } from '@tanstack/react-query';
import { Fragment, useEffect, useId, useRef, useState } from 'react';
import { Button, Input, Label, SearchField, Tab, TabList, TabPanel, Tabs } from 'react-aria-components';
import { Link } from 'react-router-dom';
import { DestinationPicker, type DestinationTarget } from '../actions/DestinationDialog';
import { ActionDialog, useRefused } from '../actions/dialogs';
import { refreshNode } from '../actions/mutations';
import { can } from '../actions/permissions';
import { addTarget, findPersonNode, personName, removeTarget, type LinkedNode } from '../api/associations';
import type { ClassDefinition } from '../api/model';
import { locateNode } from '../api/location';
import type { AppNode, Page } from '../api/nodes';
import type { Authority } from '../api/permissions';
import { textQuery } from '../api/search';
import { useAuth } from '../auth/AuthContext';
import { FileChip } from '../browse/FileChip';
import { FolderIcon, UserIcon } from '../browse/icons';
import { ShowMore } from '../browse/ShowMore';
import { CollapsibleGroup, type GroupsState } from '../classification/CollapsibleGroup';
import { queryKeys, useAspectDefinitions, useBrowseRoots, useLinkedNodes, usePickable, usePickSearch } from '../hooks/queries';
import { useDebounced } from '../hooks/useDebounced';
import { useT } from '../i18n';
import { CloseIcon, useNotify } from '../notifications';
import { UserLink } from '../people/UserLink';
import { AuthorityPicker } from '../permissions/AuthorityPicker';
import { HitWhere, openPath } from '../search/common';
import type { FormsConfig } from './formsConfig';
import type { FormAssociation } from './resolve';

const isPerson = (n: AppNode) => n.nodeType === 'cm:person';
const nameOf = (n: AppNode) => (isPerson(n) ? personName(n).name : n.name);

/** A linked node: a person as the user pop-up, anything else as a link that opens it, with its icon. */
function LinkedItem({ node }: { node: AppNode }) {
  if (isPerson(node)) {
    const { id, name } = personName(node);
    return <><span className="assoc-icon" aria-hidden="true"><UserIcon /></span><UserLink id={id} name={name} /></>;
  }
  return (
    <>
      <span className="assoc-icon" aria-hidden="true">{node.isFolder ? <FolderIcon /> : <FileChip node={node} />}</span>
      <Link className="assoc-link" to={openPath(node)}>{node.name}</Link>
    </>
  );
}

/**
 * The rows of a group's associations in the Properties tab: the linked nodes of each, and when the user may change the node
 * and the association is not protected (by the model or the forms config), Remove for each and Add (for a single association only while it has none). A change
 * is written at once.
 */
export function AssociationRows({ node, associations }: { node: AppNode; associations: FormAssociation[] }) {
  const t = useT();
  const userId = useAuth().user?.id ?? null;
  const targets = useLinkedNodes(node.id, 'targets');
  const write = useAssociationWrite(node);
  const [adding, setAdding] = useState<FormAssociation | null>(null);
  const linked = (a: FormAssociation) => (targets.data ?? []).filter((n) => n.assocType === a.id);
  // The row whose Add opened the dialog: a single association loses its Add with the target, so focus stays in the row.
  const returnTo = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const row = returnTo.current;
    if (adding || !row) return;
    returnTo.current = null;
    const settle = () => {
      const active = document.activeElement;
      if (!active || active === document.body || !active.isConnected) (row.querySelector<HTMLElement>('.assoc-add') ?? row).focus();
    };
    if (!row.querySelector('.assoc-add')) settle();
    // A list read again after the dialog closed can still take Add away.
    const frame = requestAnimationFrame(() => requestAnimationFrame(settle));
    return () => cancelAnimationFrame(frame);
  }, [adding]);
  return (
    <>
      {associations.map((a) => {
        const list = linked(a);
        const mayChange = can(node, 'update', userId) && !a.isProtected;
        return (
          <Fragment key={a.id}>
            <dt>{a.label}</dt>
            <dd tabIndex={-1}>
              {targets.isPending ? (
                <span className="muted">{t('loading')}</span>
              ) : targets.isError ? (
                <span className="state-error">{t('loadError')}</span>
              ) : (
                <>
                  {list.length === 0 ? '–' : (
                    <ul className="assoc-list" aria-label={a.label}>
                      {list.map((n) => (
                        <li key={n.id}>
                          <LinkedItem node={n} />
                          {mayChange && (
                            <button
                              type="button"
                              className="icon-btn assoc-remove"
                              aria-label={t('assocRemove', { name: nameOf(n), label: a.label })}
                              aria-disabled={write.busy || undefined}
                              onClick={(e) => void write.remove(a, n, e.currentTarget.closest('dd'))}
                            >
                              <CloseIcon />
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  {mayChange && (a.isMany || list.length === 0) && (
                    <button type="button" className="btn assoc-add" aria-label={t('assocAddLabel', { label: a.label })} onClick={(e) => { returnTo.current = e.currentTarget.closest('dd'); setAdding(a); }}>
                      {t('assocAdd')}
                    </button>
                  )}
                </>
              )}
            </dd>
          </Fragment>
        );
      })}
      {adding && <AddDialog node={node} association={adding} linked={linked(adding)} write={write} onClose={() => setAdding(null)} />}
    </>
  );
}

/** Adds and removes targets at once; afterwards the node (its aspects can change) and both ends' lists are read again. */
function useAssociationWrite(node: AppNode) {
  const t = useT();
  const qc = useQueryClient();
  const notify = useNotify();
  const refused = useRefused();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  /** One write at a time, and busy until the lists are read again: a second press meanwhile does nothing. */
  const once = async (work: () => Promise<boolean>) => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    try {
      return await work();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const run = async (change: () => Promise<void>, done: string, targetId?: string) => {
    try {
      await change();
      notify({ kind: 'success', text: done });
      return true;
    } catch (error) {
      void refused(error, node);
      return false;
    } finally {
      await Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.associations(node.id) }),
        targetId && qc.invalidateQueries({ queryKey: queryKeys.associations(targetId) }),
        refreshNode(qc, node),
      ]);
    }
  };
  const vars = (a: FormAssociation, target: string) => ({ target, label: a.label, name: node.name });
  return {
    busy,
    add: (a: FormAssociation, targetId: string, target: string) =>
      once(() => run(() => addTarget(node.id, targetId, a.id), t('assocAdded', vars(a, target)), targetId)),
    /** The people API has no node id: the person's node is found by search first. */
    addPerson: (a: FormAssociation, person: Authority) => once(async () => {
      const id = await findPersonNode(person.id).catch(() => null);
      if (id) return run(() => addTarget(node.id, id, a.id), t('assocAdded', vars(a, person.name)), id);
      notify({ kind: 'error', text: t('assocPersonNotFound', { name: person.name }) });
      return false;
    }),
    /** Focus stays in the row (`row`): on Add, else on the row itself (the pressed Remove is gone). */
    remove: (a: FormAssociation, target: LinkedNode, row: HTMLElement | null) => once(async () => {
      const done = await run(() => removeTarget(node.id, target.id, a.id), t('assocRemoved', vars(a, nameOf(target))), target.id);
      const active = document.activeElement;
      if (active && active !== document.body && !row?.contains(active)) return done;
      (row?.querySelector<HTMLElement>('.assoc-add') ?? row)?.focus();
      return done;
    }),
  };
}

type Write = ReturnType<typeof useAssociationWrite>;

/** Add to an association: people are found by searching, other nodes by searching or browsing; a single association closes after one. */
function AddDialog({ node, association: a, linked, write, onClose }: {
  node: AppNode;
  association: FormAssociation;
  linked: AppNode[];
  write: Write;
  onClose: () => void;
}) {
  const t = useT();
  const person = a.targetClass === 'cm:person';
  const added = (ok: boolean) => ok && !a.isMany && onClose();
  return (
    <ActionDialog title={t('assocAddTitle', { label: a.label, name: node.name })} busy={write.busy} onClose={onClose} wide={!person}>
      {person ? (
        <AuthorityPicker
          groups={false}
          isAdded={(p) => linked.some((n) => personName(n).id === p.id)}
          busy={write.busy}
          onPick={(p) => void write.addPerson(a, p).then(added)}
        />
      ) : (
        <NodePicker
          node={node}
          cls={a.targetClass}
          isAdded={(n) => n.id === node.id || linked.some((x) => x.id === n.id)}
          selfId={node.id}
          busy={write.busy}
          onPick={(n) => void write.add(a, n.id, n.name).then(added)}
        />
      )}
      <div className="dialog-buttons">
        <Button className="btn" onPress={onClose} isDisabled={write.busy}>{t(a.isMany ? 'close' : 'cancel')}</Button>
      </div>
    </ActionDialog>
  );
}

interface PickProps {
  isAdded: (n: AppNode) => boolean;
  /** The node being changed: never pickable, and said so. */
  selfId: string;
  busy: boolean;
  onPick: (n: AppNode) => void;
}

/** Nodes of the class `cls`, found by words or by browsing the user's sites and roots (folders stay browsable). */
function NodePicker({ node, cls, ...pick }: PickProps & { node: AppNode; cls: string }) {
  const t = useT();
  const [text, setText] = useState('');
  const term = useDebounced(text.trim(), 300);
  const { roots } = useBrowseRoots();
  const searching = textQuery(term) !== null;
  const found = usePickSearch(term, cls, roots.map((r) => r.id), searching);
  const [folder, setFolder] = useState<DestinationTarget | null>(null);
  const children = usePickable(folder?.node.id ?? null, cls);
  const inId = useId();
  return (
    <Tabs className="tabs">
      <TabList className="tab-list" aria-label={t('assocPickWays')}>
        <Tab id="search" className="tab">{t('assocSearchTab')}</Tab>
        <Tab id="browse" className="tab">{t('assocBrowseTab')}</Tab>
      </TabList>
      <TabPanel id="search" className="tab-panel">
        <SearchField className="field" value={text} onChange={setText} autoFocus>
          <Label>{t('assocSearch')}</Label>
          <Input />
        </SearchField>
        {searching ? <PickList query={found} empty={t('permNoMatch')} {...pick} /> : <p className="muted">{t('assocSearchHint')}</p>}
      </TabPanel>
      <TabPanel id="browse" className="tab-panel">
        <DestinationPicker node={node} problem={() => null} target={folder} onTarget={setFolder} forReading />
        {folder && (
          <section aria-labelledby={inId}>
            <h3 id={inId} className="picker-heading">{t('assocIn', { folder: folder.name })}</h3>
            <PickList query={children} empty={t('assocNothingHere')} {...pick} />
          </section>
        )}
      </TabPanel>
    </Tabs>
  );
}

function PickList({ query, empty, isAdded, selfId, busy, onPick }: PickProps & { query: UseInfiniteQueryResult<InfiniteData<Page<AppNode>>, unknown>; empty: string }) {
  const t = useT();
  const { roots } = useBrowseRoots();
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  if (query.isError) return <p className="state-error" role="alert">{t('loadError')}</p>;
  if (query.isPending) return <p className="muted" role="status">{t('loading')}</p>;
  if (items.length === 0) return <p className="muted" role="status">{empty}</p>;
  return (
    <>
      <ul className="perm-picks">
        {items.map((n) => {
          const added = isAdded(n);
          const where = locateNode(n, '', roots);
          return (
            <li key={n.id}>
              <button type="button" className="perm-pick" aria-disabled={added || busy} onClick={() => !added && !busy && onPick(n)}>
                <span className="perm-icon" aria-hidden="true">{n.isFolder ? <FolderIcon /> : <FileChip node={n} />}</span>
                <span className="perm-name">{n.name}</span>
                <span className="muted perm-detail">
                  <HitWhere hit={{ ...n, siteId: where.siteId, root: where.root ?? null, folderPath: where.crumbs.slice(1, -1).map((c) => c.name), highlights: {} }} />
                </span>
                {added && <span className="muted perm-detail">({t(n.id === selfId ? 'assocThisItem' : 'permAlreadyAdded')})</span>}
              </button>
            </li>
          );
        })}
      </ul>
      <ShowMore
        shown={items.length}
        total={query.data?.pages[0]?.totalItems ?? items.length}
        hasMore={query.hasNextPage}
        loading={query.isFetchingNextPage}
        onMore={() => void query.fetchNextPage()}
      />
    </>
  );
}

/**
 * The nodes that link to this one, by association: its title where the model in hand knows it, else its id. Associations
 * the forms config hides (by id, or by an excluded namespace) are left out; nothing is shown without any.
 */
export function LinkedFrom({ node, classes, config, groups }: {
  node: AppNode;
  classes: Record<string, ClassDefinition>;
  config: FormsConfig;
  groups: GroupsState;
}) {
  const t = useT();
  const sources = useLinkedNodes(node.id, 'sources');
  const shown = (sources.data ?? []).filter((n) => !config.hidden.includes(n.assocType) && !config.autoGroups.excludePrefixes.includes(n.assocType.split(':')[0]));
  // The association is defined by the source's type or aspects, which this node's model rarely has.
  // shortcut: the sources' parent types are not read, upgrade when a type of a parent defines one.
  const sourceAspects = useAspectDefinitions([...new Set(shown.flatMap((n) => n.aspectNames))]);
  const sourceTypes = useAspectDefinitions([...new Set(shown.map((n) => n.nodeType))], 'type');
  if (shown.length === 0) return null;
  const types = [...new Set(shown.map((n) => n.assocType))];
  const known = [...Object.values(classes), ...[...sourceAspects, ...sourceTypes].flatMap((q) => (q.data ? [q.data] : []))];
  const titleOf = (id: string) => known.flatMap((c) => c.associations).find((a) => a.id === id)?.title || id;
  return (
    <CollapsibleGroup id="@linkedFrom" label={t('assocLinkedFrom')} className="prop-group" groups={groups}>
      <dl className="detail-list">
        {types.map((type) => (
          <Fragment key={type}>
            <dt>{titleOf(type)}</dt>
            <dd>
              <ul className="assoc-list" aria-label={titleOf(type)}>
                {shown.filter((n) => n.assocType === type).map((n) => <li key={n.id}><LinkedItem node={n} /></li>)}
              </ul>
            </dd>
          </Fragment>
        ))}
      </dl>
    </CollapsibleGroup>
  );
}
