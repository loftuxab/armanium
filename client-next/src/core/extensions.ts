import type { ComponentType } from 'react';
import type { SessionUser } from './api/auth';
import type { AppNode } from './api/nodes';
import type { DocumentAction } from './documentActions';
import type { MessageKey, Translate } from './i18n';
import type { Messages } from './i18n/en';
import type { Language } from './i18n/languages';
import type { SearchFormProfile } from './searchForms/config';

/**
 * A fork's own text keys, empty in core. A fork adds them by declaration merging from a file of its own:
 * `declare module '../core/extensions' { interface CustomMessages { acmeArchive: string } }`. They are then message keys
 * like core's: `t('acmeArchive')`, an action's `label`. Prefix them, so a later core key never has the same name.
 */
export interface CustomMessages {}

/**
 * A fork's page, inside the shell (header, left panel, login) like core's. `path` is a react-router path relative to
 * the app, parameters allowed (`acme/audit/:nodeId`), optional segments not; its first segment must be a word of the
 * fork's own (an ASCII letter or digit, then letters, digits, `_`, `-`). A path that core uses (or the web server),
 * `*`, one starting with `/` or holding `..`, `.` or `//`, or one matching the same
 * addresses as an earlier fork route (parameter names aside) is left out with a console warning (core/customPages.ts).
 * An error while `component` renders shows a message, not a blank app.
 */
export interface ForkRoute {
  path: string;
  component: ComponentType;
}

/**
 * A link in the left panel (in a section after core's, titled `navTitle`; also in the phone's menu) and a place in the command palette.
 * `to` is an app path starting with one `/` (a fork route or a core one), without any whitespace, control character or `\`;
 * any other item, or a second one with the same `id`, is left out with a console warning. `isAvailable` gets the
 * signed-in user (default: shown); it and a `label` function are guarded: a throw hides the item or shows its id.
 */
export interface ForkNavItem {
  id: string;
  label: MessageKey | ((t: Translate) => string);
  to: string;
  isAvailable?: (user: SessionUser) => boolean;
}

/**
 * A tab of the details panel, after core's, for the documents and folders `isAvailable` accepts (browse and search
 * selections, the document page, the phone's Details sheets). `id` must be unique among fork tabs and not a core tab's
 * (`details`, `permissions`, `versions`, `comments`, `rules`); an empty or taken id is left out with a console warning
 * (core/panelTabs.ts). `isAvailable` runs on every render of the panel: synchronous and cheap, no repository call.
 * It and a `label` function are guarded: a throw hides the tab or shows its id. `component` is mounted only while its
 * tab is selected, once per node (a new node mounts it again); an error while it renders shows a message in the tab.
 */
export interface ForkPanelTab {
  id: string;
  label: MessageKey | ((t: Translate) => string);
  isAvailable: (node: AppNode, user: SessionUser) => boolean;
  component: ComponentType<{ node: AppNode }>;
}

/** Everything a customer fork can register from src/custom/index.ts. */
export interface CustomExtensions {
  /**
   * Per language: overrides of core texts, and the fork's own texts (keys of `CustomMessages`). A text missing in a
   * language shows the English one, else the key.
   */
  messages: Partial<Record<Language, Partial<Messages> & Partial<CustomMessages>>>;
  /**
   * Extra actions on documents and folders, after the core ones. Each says where it is offered
   * (`placements`: Create menu, row ⋯ menu, details panel) and which repository permission it
   * `requires`; `useAvailable` decides by a repository call. See DocumentAction in core/documentActions.ts.
   */
  documentActions?: DocumentAction[];
  /**
   * Extra advanced search forms, offered after the core Documents (`cm:content`) and Folders
   * (`cm:folder`) forms in the "Search for" list; see SearchFormProfile in core/searchForms/config.ts.
   */
  searchForms?: SearchFormProfile[];
  /** Pages of the fork's own: see ForkRoute and "Pages" in docs/FORK-GUIDE.md. */
  routes?: ForkRoute[];
  /** Links to pages (the fork's or core's): see ForkNavItem and "Navigation entries" in docs/FORK-GUIDE.md. */
  navItems?: ForkNavItem[];
  /** The heading of the left panel's section of `navItems`; default core's "More". */
  navTitle?: MessageKey | ((t: Translate) => string);
  /**
   * Shown in order above the listing of the folder browsed (a site's document library and its folders, Shared Files,
   * My Files; not search, favourites or the trashcan), in every view, desktop and phone. Mounted again for each folder.
   * One that renders nothing takes no space; one that throws renders nothing (and logs the error): the listing stays.
   * See "Folder banners" in docs/FORK-GUIDE.md.
   */
  folderBanners?: ComponentType<{ node: AppNode }>[];
  /** Tabs of the details panel after core's: see ForkPanelTab and "Details panel tabs" in docs/FORK-GUIDE.md. */
  panelTabs?: ForkPanelTab[];
}
