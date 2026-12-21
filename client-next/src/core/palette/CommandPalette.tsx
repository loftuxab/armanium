import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Autocomplete, Button, Dialog, Header, Input, ListBox, ListBoxItem, ListBoxSection, ListStateContext, Modal, ModalOverlay, TextField, useFilter } from 'react-aria-components';
import { useLocation, useMatch, useNavigate, useSearchParams } from 'react-router-dom';
import { useRunAction } from '../actions/ActionHost';
import { useActions } from '../actions/ActionMenu';
import { can } from '../actions/permissions';
import type { AppNode } from '../api/nodes';
import { MAX_TEXT } from '../api/search';
import { isSearchTerm, visibleSites } from '../api/sites';
import { useAuth } from '../auth/AuthContext';
import { getConfig } from '../config/config';
import { actionLabel, type ActionPlacement, type DocumentAction } from '../documentActions';
import { confirmLeave } from '../forms/leaveGuard';
import { useNode, useSiteSearch } from '../hooks/queries';
import { useBrowseLocation, useNodeLocation } from '../hooks/useBrowseLocation';
import { useDebounced } from '../hooks/useDebounced';
import { LANGUAGE_NAMES, useLanguage, useT } from '../i18n';
import { useForkNavItems } from '../nav/ForkNav';
import { latestSearchParams } from '../routerLocation';
import { searchOrigin } from '../search/common';
import { parseSearchUrl } from '../search/searchUrl';
import { advancedSearchPath, useSubmitSearch } from '../shell/Header';
import { useUploads } from '../upload/UploadProvider';
import { filterGroups, isPaletteShortcut, type Command, type CommandGroup } from './commands';

const MAC = /Mac|iPhone|iPad/.test(navigator.platform);
/** The shortcut as shown to the user. */
export const PALETTE_SHORTCUT = MAC ? '⌘K' : 'Ctrl K';

const OpenContext = createContext<() => void>(() => {});

/** Opens the command palette. */
export const useOpenPalette = () => useContext(OpenContext);

/** Somewhere to upload to: the folder shown and its name as the page shows it. */
interface UploadTo {
  id: string;
  name: string;
}

/**
 * The command palette: Cmd+K (macOS) or Ctrl+K anywhere, also while typing, unless another modal is open; the same
 * keys close it. The chosen command runs once the palette has closed and given focus back, so a dialog it opens
 * (or the unsaved-changes question) is the only modal.
 */
export function CommandPalette({ children }: { children: ReactNode }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const isOpen = useRef(false);
  isOpen.current = open;
  // Where focus was before: action dialogs return there when they close.
  const from = useRef<HTMLElement | null>(null);
  const pending = useRef<(() => void) | null>(null);
  const { add } = useUploads();
  const upload = useRef<HTMLInputElement>(null);
  const uploadTo = useRef<UploadTo | null>(null);

  const show = useCallback(() => {
    const active = document.activeElement as HTMLElement | null;
    from.current = active && active !== document.body ? active : null;
    setOpen(true);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isPaletteShortcut(e, MAC)) return;
      if (!isOpen.current && document.querySelector('.modal-overlay, .sheet-overlay')) return;
      e.preventDefault();
      if (e.repeat) return; // a held shortcut toggles once
      if (isOpen.current) setOpen(false);
      else show();
    };
    // Capture: react-aria fields stop the propagation of the keys they handle.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [show]);

  useEffect(() => {
    if (open || !pending.current) return;
    const run = pending.current;
    pending.current = null;
    run();
  }, [open]);

  const choose = (run: () => void) => {
    pending.current = run;
    setOpen(false);
  };
  const startUpload = (to: UploadTo) => {
    uploadTo.current = to;
    upload.current?.click();
  };

  return (
    <OpenContext.Provider value={show}>
      {children}
      {/* Outside the modal, so the file picker's answer arrives after the palette has gone. */}
      <input
        ref={upload}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          if (uploadTo.current) add(uploadTo.current.id, uploadTo.current.name, [...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
      <ModalOverlay className="modal-overlay palette-overlay" isOpen={open} onOpenChange={setOpen} isDismissable>
        <Modal className="modal palette">
          <Dialog className="palette-dialog" aria-label={t('paletteTitle')}>
            <PaletteBody from={from.current} onChoose={choose} onUpload={startUpload} />
          </Dialog>
        </Modal>
      </ModalOverlay>
    </OpenContext.Provider>
  );
}

/** The actions offered for the node with this id. */
interface Offered {
  id: string;
  actions: DocumentAction[];
}

/** Reports the actions at `placement` for `node`; beside the list, not around it, so a node arriving never remounts the list. */
function ReportActions({ node, placement, onChange }: { node: AppNode; placement: ActionPlacement; onChange: (offered: Offered) => void }) {
  const actions = useActions(node, placement);
  const ids = actions.map((a) => a.id).join();
  // On what is offered, not on the array: useActions returns a new one each render.
  useEffect(() => onChange({ id: node.id, actions }), [ids, node]);
  return null;
}

/**
 * The current folder (a folder page) and what its details panel shows: the item in `?sel=` (on a folder or the search
 * page) or the document page's document; on a folder page without one (or with one that is gone), the folder itself.
 */
function PaletteBody(props: { from: HTMLElement | null; onChoose: (run: () => void) => void; onUpload: (to: UploadTo) => void }) {
  const folderId = useMatch('/browse/:folderId')?.params.folderId;
  const documentId = useMatch('/document/:id')?.params.id;
  const onSearch = useMatch('/search') !== null;
  const sel = useSearchParams()[0].get('sel');
  const location = useBrowseLocation(folderId);
  // As the page, which shows no folder (and no Create button) until it is no longer pending.
  const folder = location.isPending ? undefined : location.node;
  const selected = useNode(folderId || onSearch ? sel ?? undefined : documentId);
  // As the panel, nothing until the roots are known: a root has no actions.
  const item = useNodeLocation(selected.data).rootsLoading ? undefined : selected.data;
  const folderShown = folderId && (!sel || selected.isError) ? folder : undefined;
  // The document page's panel offers no View, nor is there one for a folder id; the search page's none for a document.
  const current = (documentId && item?.isFolder ? undefined : item) ?? folderShown;
  const name = current && current === folderShown ? location.crumbs.at(-1)?.name ?? current.name : current?.name ?? '';
  const noView = (documentId || onSearch) && !current?.isFolder;
  const t = useT();
  const [text, setText] = useState('');
  // Whether the user moved the active option since typing.
  const [moved, setMoved] = useState(false);
  const [create, setCreate] = useState<Offered>();
  const [panel, setPanel] = useState<Offered>();
  const createActions = create && create.id === folder?.id ? create.actions : [];
  const panelActions = panel && panel.id === current?.id ? panel.actions : [];
  return (
    <Autocomplete inputValue={text} onInputChange={(value) => { setText(value); setMoved(false); }}>
      <TextField className="palette-field" aria-label={t('paletteField')}>
        <Input
          placeholder={t('paletteField')}
          maxLength={MAX_TEXT}
          autoFocus
          onKeyDown={(e) => ['ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp'].includes(e.key) && setMoved(true)}
        />
      </TextField>
      {folder && <ReportActions node={folder} placement="create" onChange={setCreate} />}
      {current && <ReportActions node={current} placement="panel" onChange={setPanel} />}
      <PaletteList {...props} text={text} moved={moved} folder={folder} create={createActions} current={current} name={name} panel={noView ? panelActions.filter((a) => a.id !== 'view') : panelActions} />
    </Autocomplete>
  );
}

function PaletteList({ from, onChoose, onUpload, text, moved, folder, create, current, name, panel }: {
  from: HTMLElement | null;
  onChoose: (run: () => void) => void;
  onUpload: (to: UploadTo) => void;
  text: string;
  moved: boolean;
  folder?: AppNode;
  create: DocumentAction[];
  current?: AppNode;
  /** `current`'s name as its details panel shows it. */
  name: string;
  panel: DocumentAction[];
}) {
  const t = useT();
  const navigate = useNavigate();
  const { language, languages, setLanguage } = useLanguage();
  const { user, logout } = useAuth();
  const runAction = useRunAction();
  const submitSearch = useSubmitSearch();
  const onSearch = useMatch('/search') !== null;
  const { contains } = useFilter({ sensitivity: 'base' });
  const typed = text.trim();

  // After a pause in typing, the first page of the server's matches; none for older text, which Enter could open.
  const debounced = useDebounced(typed, 300);
  const term = isSearchTerm(typed) && debounced === typed ? typed : '';
  const sites = useSiteSearch(term, !!term);
  const found = term ? visibleSites([sites.data?.pages[0]?.items ?? []]) : [];
  const folderName = useNodeLocation(folder).crumbs.at(-1)?.name ?? folder?.name ?? '';

  const roots = getConfig().roots;
  const forkPlaces = useForkNavItems();
  const location = useLocation();
  const go = (id: string, label: string, to: string, navState?: unknown): Command => ({
    id, label, run: () => navigate(to, navState !== undefined ? { state: navState } : undefined),
  });
  const newTab = (a: DocumentAction) => 'newTab' in a && !!a.newTab;
  const action = (where: ActionPlacement, a: DocumentAction, node: AppNode, label: string): Command => ({
    id: `${where}:${a.id}`,
    label,
    content: newTab(a) ? <>{label}<span className="visually-hidden"> {t('opensInNewTab')}</span></> : undefined,
    run: () => runAction(a, node, from),
  });
  // As the search page's scope: on it, the scope searched; elsewhere all sites, as the header field starts with.
  const scope = () => {
    if (!onSearch) return '';
    const s = parseSearchUrl(latestSearchParams(), getConfig().searchFacets);
    return s.siteId ?? (s.root ? `root:${s.root}` : '');
  };

  const groups: CommandGroup[] = [
    {
      id: 'goto',
      title: t('paletteGoTo'),
      commands: [
        ...(roots.sharedFiles ? [go('shared', t('rootSharedFiles'), '/shared')] : []),
        ...(roots.myFiles ? [go('my', t('rootMyFiles'), '/my')] : []),
        go('favourites', t('navFavourites'), '/favourites'),
        go('trashcan', t('navTrashcan'), '/trashcan'),
        go('advanced-search', t('advancedSearchLink'), advancedSearchPath(onSearch, location.search), { ...searchOrigin(location), advanced: true }),
        ...forkPlaces.map((i) => go(`nav:${i.id}`, i.label, i.to)),
      ],
    },
    // An id per text too: found again for longer text, a site with the old id keeps a stale aria-activedescendant that TakeFocus cannot move.
    { id: 'sites', title: t('navSites'), commands: found.map((s) => ({ ...go(`site:${term}:${s.id}`, s.title, `/site/${s.id}`), keep: true })) },
    {
      id: 'actions',
      title: t('paletteActions'),
      commands: [
        // "Create: Document" and so on: out of the Create menu, the bare label says nothing.
        ...(folder ? create.map((a) => action('create', a, folder, `${a.id.startsWith('create-') ? `${t('actionCreate')}: ` : ''}${actionLabel(a, t, folder)}`)) : []),
        ...(folder && can(folder, 'create', user?.id ?? null)
          ? [{ id: 'upload', label: t('actionUpload'), run: () => onUpload({ id: folder.id, name: folderName }) }]
          : []),
        ...(current ? panel.map((a) => action('panel', a, current, t('paletteNodeAction', { action: actionLabel(a, t, current), name }))) : []),
      ],
    },
    {
      id: 'other',
      title: t('paletteOther'),
      commands: [
        ...languages.filter((l) => l !== language).map((l) => ({
          id: `language:${l}`,
          label: `${t('paletteLanguage')} ${LANGUAGE_NAMES[l]}`,
          content: <>{t('paletteLanguage')} <span lang={l}>{LANGUAGE_NAMES[l]}</span></>,
          // Unsaved form values are in the old language's version (mltext): ask, as the header's switch does.
          run: () => void confirmLeave().then((ok) => ok && setLanguage(l)),
        })),
        { id: 'logout', label: t('logout'), run: () => void confirmLeave().then((ok) => (ok ? logout() : undefined)) },
      ],
    },
    // Last: Enter after typing runs the first match, and the search only when nothing else matches.
    {
      id: 'search',
      title: t('searchButton'),
      // A new id per text: react-aria then moves the active option to it at once (with one id it could stay on a site that is gone).
      commands: typed ? [{ id: `search:${typed}`, label: t('paletteSearchFor', { text: typed }), keep: true, run: () => void submitSearch(typed, scope()) }] : [],
    },
  ];
  const shown = filterGroups(groups, text, contains);
  const commands = shown.flatMap((g) => g.commands);
  // Sites found when only the search matched, and the user has not moved: the first becomes the active option.
  const siteFirst = !moved && shown.every((g) => g.id === 'sites' || g.id === 'search') ? shown[0]?.commands[0]?.id : undefined;
  const list = useRef<HTMLDivElement>(null);
  // Blank text: nothing is active and nothing typed, so Enter does nothing, as with an empty field.
  const latest = useRef(commands);
  latest.current = typed ? commands : [];
  useEffect(() => {
    const el = list.current;
    // Without an active option (after deleting text, say) react-aria passes Enter to the list itself and does nothing.
    const onEnter = (e: KeyboardEvent) => {
      if (!el || e.key !== 'Enter' || e.target !== el) return;
      const id = el.querySelector<HTMLElement>('[role=option][data-focused]')?.dataset.command;
      const command = latest.current.find((c) => c.id === id) ?? latest.current[0];
      if (command) onChoose(command.run);
    };
    el?.addEventListener('keydown', onEnter);
    return () => el?.removeEventListener('keydown', onEnter);
  }, [onChoose]);

  return (
    <>
      <ListBox
        ref={list}
        className="palette-list"
        aria-label={t('paletteTitle')}
        onAction={(key) => {
          const command = commands.find((c) => c.id === key);
          if (command) onChoose(command.run);
        }}
        renderEmptyState={() => <p className="palette-empty">{t('paletteNoMatch')}</p>}
      >
        {shown.map((g) => (
          <ListBoxSection key={g.id} id={`group:${g.id}`} className="palette-section">
            <Header className="palette-heading">{g.title}</Header>
            {g.commands.map((c) => (
              <ListBoxItem key={c.id} id={c.id} textValue={c.label} className="palette-item" data-command={c.id}>
                {c.content ?? c.label}
                {c.id === siteFirst && c.id.startsWith('site:') && <TakeFocus id={c.id} />}
              </ListBoxItem>
            ))}
          </ListBoxSection>
        ))}
      </ListBox>
      <p className="visually-hidden" role="status">{commands.length > 0 ? t('paletteCount', { count: String(commands.length) }) : t('paletteNoMatch')}</p>
    </>
  );
}

/** Makes the option `id` the active one when it appears (rendered inside it, where the list's state is). */
function TakeFocus({ id }: { id: string }) {
  const manager = useContext(ListStateContext)?.selectionManager;
  // Once per appearance: later renders must not take the active option back from the user.
  useEffect(() => manager?.setFocusedKey(id), [id]);
  return null;
}

/** The header's way to the palette, showing its shortcut. */
export function PaletteButton() {
  const t = useT();
  const open = useOpenPalette();
  return (
    // The name holds the visible shortcut too (WCAG 2.5.3).
    <Button className="header-icon-btn palette-btn" aria-label={`${t('paletteOpen')} ${PALETTE_SHORTCUT}`} onPress={open}>
      <kbd>{PALETTE_SHORTCUT}</kbd>
    </Button>
  );
}
