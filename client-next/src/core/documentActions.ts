import type { ComponentType } from 'react';
import { custom } from '../custom';
import { DeleteDialog, NewFolderDialog, type ActionDialogProps } from './actions/dialogs';
import { CopyDialog, MoveDialog } from './actions/DestinationDialog';
import { DownloadDialog } from './actions/DownloadDialog';
import { can, type Operation } from './actions/permissions';
import { isBrowseRoot } from './api/location';
import { NewVersionDialog } from './versions/NewVersionDialog';
import { AspectsDialog } from './forms/AspectsDialog';
import { getFormsConfig } from './forms/formsConfig';
import { CancelCheckOutDialog, CheckInDialog, CheckOutDialog, UnlockAction } from './checkout/CheckoutDialogs';
import { mayCancelCheckOut, mayCheckIn, mayCheckOut, mayUnlock } from './checkout/checkoutRules';
import { ConvertDialog } from './onlineEdit/ConvertDialog';
import { DownloadAsDialog } from './onlineEdit/DownloadAsDialog';
import { convertWays, downloadAsFormats, mayEditOnline, newDocumentPath, type ConvertTarget, type CreateType } from './onlineEdit/rules';
import type { AppNode } from './api/nodes';
import type { Messages } from './i18n/en';
import type { MessageKey, Translate } from './i18n';

export type { ActionDialogProps };

/**
 * Where an action is offered. `create`: the toolbar's Create menu, for the folder shown (so it
 * usually requires `create`); `row`: the ⋯ menu of a document row or folder card; `panel`: the
 * quick actions in the details panel; `versions`: above the version history in the Versions tab;
 * `selection`: the selection bar, for all checked items at once (its dialog gets them as `nodes`).
 */
export type ActionPlacement = 'create' | 'row' | 'panel' | 'versions' | 'selection';

/**
 * An action on a document or folder. Give it `href`, `run` or `dialog`.
 * `href` is an app route (starts with `/`) or an absolute URL; with `newTab` it is an app route that opens
 * in a new browser tab (a real link, so pop-up blockers allow it); `dialog` is a component shown in a
 * modal, which calls `onClose` when done.
 */
export type DocumentAction = {
  id: string;
  /** A message key, or a function for text that is not a core message. */
  label: MessageKey | ((t: Translate, node: AppNode) => string);
  /** Default `['panel']`. */
  placements?: ActionPlacement[];
  /** The repository permission it needs on the node, checked by `can` (locks included). */
  requires?: Operation;
  /** Only for users who may add items somewhere (a site role above consumer): copy and move need a destination. */
  needsDestination?: boolean;
  /** Besides `requires` and `needsDestination`; `user` for actions that depend on who it is (lock owner, administrator). */
  isAvailable: (node: AppNode, user: ActionUser) => boolean;
  /**
   * Besides the checks above, for what only a repository call can tell (a product's own permissions, the status of
   * the folder). A React hook: `useActions` calls it for every node it is asked about, every render, so it should
   * read a cached query shared by many nodes (once per session, once per folder), not make a request per node.
   * Offered only when it returns `true`; `false` and `undefined` (not known yet, or the call failed) leave the action
   * out. Never offered in the selection bar: there `selection` in `placements` is ignored, with a console warning.
   */
  useAvailable?: (node: AppNode, user: ActionUser) => boolean | undefined;
} & ({ href: (node: AppNode) => string; newTab?: boolean } | { run: (node: AppNode) => void } | { dialog: ComponentType<ActionDialogProps> });

const isFile = (node: AppNode) => node.isFile;
const always = () => true;

// Create > Document, Spreadsheet, ...: a blank document made by the OnlyOffice plugin, opened in the editor in a new tab.
const createOnline = (type: CreateType, label: keyof Messages): DocumentAction => ({
  id: `create-${type}`, label, placements: ['create'], requires: 'create',
  // The plugin must be there, and edit this format.
  isAvailable: (_, u) => !!u.editableFormats?.has(type),
  href: (folder) => newDocumentPath(folder.id, type),
  newTab: true,
});

// The order is the row menu's and the details panel's More menu: related actions together.
export const coreDocumentActions: DocumentAction[] = [
  { id: 'newFolder', label: 'actionNewFolder', placements: ['create'], requires: 'create', isAvailable: always, dialog: NewFolderDialog },
  createOnline('docx', 'actionCreateDocument'),
  createOnline('xlsx', 'actionCreateSpreadsheet'),
  createOnline('pptx', 'actionCreatePresentation'),
  createOnline('pdf', 'actionCreatePdfForm'),
  { id: 'view', label: 'actionView', placements: ['row', 'panel'], isAvailable: isFile, href: (n) => `/document/${n.id}` },
  // Read with the ticket in a header and saved from the browser's memory, never an address with the ticket (DownloadDialog).
  { id: 'download', label: 'actionDownload', placements: ['row', 'panel'], isAvailable: isFile, dialog: DownloadDialog },
  { id: 'downloadZip', label: 'actionDownloadZip', placements: ['row', 'panel'], isAvailable: (n) => n.isFolder && !isBrowseRoot(n), dialog: DownloadDialog },
  // One checked document downloads directly, anything else as a zip (not a root: see downloadZip).
  { id: 'downloadSelection', label: 'actionDownload', placements: ['selection'], isAvailable: (n) => !isBrowseRoot(n), dialog: DownloadDialog },
  // Download as, Edit online and Convert format use the OnlyOffice plugin, offered when `onlineEdit.enabled` and the plugin knows the format: see README "Online editing".
  { id: 'downloadAs', label: 'actionDownloadAs', placements: ['row', 'panel'], isAvailable: (n, u) => !!downloadAsFormats(n, u.downloadAsFormats), dialog: DownloadAsDialog },
  { id: 'editOnline', label: 'actionEditOnline', placements: ['row', 'panel'], isAvailable: (n, u) => mayEditOnline(n, u.editableFormats), href: (n) => `/edit/${n.id}`, newTab: true },
  // Check out, check in and the rest: see README "Check out, locks and working copies".
  { id: 'checkOut', label: 'actionCheckOut', placements: ['row', 'panel'], isAvailable: mayCheckOut, dialog: CheckOutDialog },
  { id: 'checkIn', label: 'actionCheckIn', placements: ['row', 'panel', 'versions'], isAvailable: mayCheckIn, dialog: CheckInDialog },
  { id: 'cancelCheckOut', label: 'actionCancelCheckOut', placements: ['row', 'panel'], isAvailable: mayCancelCheckOut, dialog: CancelCheckOutDialog },
  { id: 'unlock', label: 'actionUnlock', placements: ['row', 'panel'], isAvailable: mayUnlock, dialog: UnlockAction },
  { id: 'newVersion', label: 'actionNewVersion', placements: ['row', 'panel', 'versions'], requires: 'update', isAvailable: isFile, dialog: NewVersionDialog },
  { id: 'convert', label: 'actionConvert', placements: ['row', 'panel'], isAvailable: (n, u) => !!convertWays(n, u.convertFormats, u.parentCanCreate), dialog: ConvertDialog },
  { id: 'copy', label: 'actionCopy', placements: ['row', 'panel', 'selection'], needsDestination: true, isAvailable: (n) => !isBrowseRoot(n) && !n.workingCopy, dialog: CopyDialog },
  { id: 'move', label: 'actionMove', placements: ['row', 'panel', 'selection'], requires: 'delete', needsDestination: true, isAvailable: always, dialog: MoveDialog },
  // Offered when the forms config lists aspects users may add (`aspects.addable`).
  { id: 'manageAspects', label: 'actionManageAspects', placements: ['row', 'panel'], requires: 'update', isAvailable: () => getFormsConfig().aspects.addable.length > 0, dialog: AspectsDialog },
  { id: 'delete', label: 'actionDelete', placements: ['row', 'panel', 'selection'], requires: 'delete', isAvailable: always, dialog: DeleteDialog },
];

/** What decides an action besides the node: who the user is and whether they may add items anywhere. */
export interface ActionUser {
  id: string | null;
  /** A repository administrator: may unlock and cancel others' check-outs. */
  isAdmin?: boolean;
  /** The other half of the node's check-out, when read (it decides Cancel check-out on an original). */
  linked?: AppNode | null;
  /** The user has a site role above consumer, so copy and move have somewhere to go. */
  mayFile?: boolean;
  /** The extensions the OnlyOffice plugin edits (`useEditableFormats`); null or left out: no Edit online. */
  editableFormats?: ReadonlySet<string> | null;
  /** What the plugin converts, by extension (`useConvertFormats`); null or left out: no Convert format. */
  convertFormats?: ReadonlyMap<string, ConvertTarget> | null;
  /** What the plugin writes documents to, by extension (`useDownloadAsFormats`); null or left out: no Download as. */
  downloadAsFormats?: ReadonlyMap<string, readonly string[]> | null;
  /** Whether the user may add documents to the folder the node is in; undefined when that is not known. */
  parentCanCreate?: boolean;
}

const allActions = () => [...coreDocumentActions, ...(custom.documentActions ?? [])];

/** The actions with a `useAvailable` hook, in registry order; the registry never changes, so neither does this list. */
export const actionsWithHook = () => allActions().filter((a) => a.useAvailable);

const allowed = (a: DocumentAction, node: AppNode, user: ActionUser) =>
  (!a.requires || can(node, a.requires, user.id)) && (!a.needsDestination || !!user.mayFile) && a.isAvailable(node, user);

const offeredAt = (a: DocumentAction, placement: ActionPlacement) => (a.placements ?? ['panel']).includes(placement);

/**
 * The actions offered for `node` at `placement` to the user: core ones first, then the customer's. An action with a
 * `useAvailable` hook only when its id is in `available` (the ids whose hook said `true`), so without it never.
 */
export const getDocumentActions = (
  node: AppNode,
  placement: ActionPlacement = 'panel',
  user: string | null | ActionUser = null,
  available: ReadonlySet<string> = new Set(),
  actions: DocumentAction[] = allActions(),
): DocumentAction[] => {
  const u = typeof user === 'object' && user !== null ? user : { id: user };
  return actions.filter((a) => offeredAt(a, placement) && allowed(a, node, u) && (!a.useAvailable || available.has(a.id)));
};

const warned = new Set<string>();

export interface SelectionActions {
  /** Allowed for every checked item, in registry order. */
  offered: DocumentAction[];
  /** Selection-bar actions left out, with how many of the checked items prevent each. */
  unavailable: { action: DocumentAction; blocked: number }[];
}

/** The selection bar's actions for the checked `nodes`: an action is offered only when every one of them allows it. */
export function getSelectionActions(nodes: AppNode[], user: ActionUser, actions: DocumentAction[] = allActions()): SelectionActions {
  const result: SelectionActions = { offered: [], unavailable: [] };
  if (nodes.length === 0) return result;
  for (const a of actions.filter((x) => offeredAt(x, 'selection'))) {
    // A hook cannot be called for each checked item.
    if (a.useAvailable) {
      if (!warned.has(a.id)) console.warn(`Document action "${a.id}": an action with useAvailable is not offered in the selection bar.`);
      warned.add(a.id);
      continue;
    }
    const blocked = nodes.filter((n) => !allowed(a, n, user)).length;
    if (blocked === 0) result.offered.push(a);
    // Nobody could ever do it (no destination at all): nothing to explain per item.
    else if (!(a.needsDestination && !user.mayFile)) result.unavailable.push({ action: a, blocked });
  }
  return result;
}

export const actionLabel = (a: DocumentAction, t: Translate, node: AppNode) => (typeof a.label === 'function' ? a.label(t, node) : t(a.label));

/** Download one document: also offered where no action list is (a preview that cannot be shown). */
export const downloadAction = coreDocumentActions.find((a) => a.id === 'download')!;
