import type { ComponentType } from 'react';
import { custom } from '../custom';
import type { SessionUser } from './api/auth';
import type { AppNode } from './api/nodes';
import type { ForkPanelTab } from './extensions';
import type { Translate } from './i18n';

type Warn = (message: string) => void;
const consoleWarn: Warn = (message) => console.warn(message);

/** The ids of core's details panel tabs (DetailsPanel.tsx): a fork tab may not take one. */
export const CORE_TAB_IDS = ['details', 'permissions', 'versions', 'comments', 'rules'];

/** The fork tabs that may be used, in their order; each one left out gets one warning naming the id and the reason. */
export function acceptPanelTabs(tabs: ForkPanelTab[], warn: Warn = consoleWarn): ForkPanelTab[] {
  const taken = new Set<string>();
  return tabs.filter((tab) => {
    const why = !tab.id ? 'the id is empty' : CORE_TAB_IDS.includes(tab.id) ? 'the id is a core tab\'s' : taken.has(tab.id) ? 'the id is taken' : null;
    if (why) warn(`panelTabs: ignoring tab "${tab.id}" (${why})`);
    else taken.add(tab.id);
    return !why;
  });
}

const warnedIds = new Set<string>();

/**
 * The accepted fork tabs `node` gets for this user, with their labels. A throwing `isAvailable` hides its tab, a
 * throwing label shows the tab's id: fork code runs while the panel renders. One warning per tab id. No user: none.
 */
export function resolvePanelTabs(
  tabs: ForkPanelTab[],
  node: AppNode,
  user: SessionUser | null,
  t: Translate,
  warn: Warn = consoleWarn,
): { id: string; label: string; component: ComponentType<{ node: AppNode }> }[] {
  const once = (id: string, what: string, error: unknown) => {
    if (warnedIds.has(id)) return;
    warnedIds.add(id);
    warn(`panelTabs: tab "${id}": ${what} (${String(error)})`);
  };
  if (!user) return [];
  return tabs.flatMap((tab) => {
    try {
      if (!tab.isAvailable(node, user)) return [];
    } catch (error) {
      once(tab.id, 'isAvailable failed, the tab is hidden', error);
      return [];
    }
    let label: string;
    try {
      label = typeof tab.label === 'function' ? tab.label(t) : t(tab.label);
    } catch (error) {
      once(tab.id, 'its label failed, the id is shown', error);
      label = tab.id;
    }
    return [{ id: tab.id, label, component: tab.component }];
  });
}

let panelTabs: ForkPanelTab[] | undefined;

// Read on first use, never when the module is evaluated: src/custom may import core modules (an import cycle, issue 18).
/** The details panel tabs src/custom registers that may be used. */
export const forkPanelTabs = () => (panelTabs ??= acceptPanelTabs(custom.panelTabs ?? []));
/** The folder banners src/custom registers. */
export const forkFolderBanners = () => custom.folderBanners ?? [];
