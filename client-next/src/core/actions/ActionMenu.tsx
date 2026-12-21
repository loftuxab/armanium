import { useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Menu, MenuItem, MenuTrigger, Popover } from 'react-aria-components';
import type { AppNode } from '../api/nodes';
import { useAuth } from '../auth/AuthContext';
import { actionLabel, actionsWithHook, getDocumentActions, type ActionPlacement, type ActionUser, type DocumentAction } from '../documentActions';
import { useConvertFormats, useDownloadAsFormats, useEditableFormats, useLinkedNode, useMayFile, useParentCanCreate } from '../hooks/queries';
import { useT } from '../i18n';
import { refreshOnFocus } from '../onlineEdit/refreshOnFocus';
import { appHref } from '../routerLocation';
import { useRunAction } from './ActionHost';

/**
 * The actions for `node` at `placement` for the signed-in user. The other half of a check-out (read only
 * for a checked-out original or a working copy) is requested while `withLinked`; until it is read the
 * actions that depend on it are left out. An action's `useAvailable` hook is called here, for every action that has one.
 */
export function useActions(node: AppNode, placement: ActionPlacement, withLinked = true) {
  const user = useAuth().user;
  const mayFile = useMayFile();
  const linked = useLinkedNode(node, withLinked);
  const editableFormats = useEditableFormats();
  const convertFormats = useConvertFormats();
  const downloadAsFormats = useDownloadAsFormats();
  const parentCanCreate = useParentCanCreate(node);
  const u: ActionUser = { id: user?.id ?? null, isAdmin: user?.isAdmin, mayFile, linked: linked.data, editableFormats, convertFormats, downloadAsFormats, parentCanCreate };
  // Every hook, every render, whatever the placement: the registry never changes, so the hooks are called in a stable order.
  const available = new Set<string>();
  for (const a of actionsWithHook()) if (a.useAvailable!(node, u) === true) available.add(a.id);
  const actions = getDocumentActions(node, placement, u, available);
  return Object.assign(actions, { loading: linked.isLoading });
}

const isExternal = (href: string) => !href.startsWith('/');

/** The props of a menu item that is a real link, for the browser to handle: a download or other address, or a route in a new tab. */
function linkProps(a: DocumentAction, node: AppNode) {
  if (!('href' in a)) return {};
  const href = a.href(node);
  if (a.newTab) return { href: appHref(href), target: '_blank', rel: 'noopener noreferrer' };
  return isExternal(href) ? { href } : {};
}

/**
 * A menu button with the actions at `placement`; nothing at all when none is offered, so no
 * control is shown that could only fail.
 */
export function ActionMenu({ node, placement, label, className, children, adjust = (offered) => offered }: {
  node: AppNode;
  placement: ActionPlacement;
  /** Accessible name of the button, when its content is only an icon. */
  label?: string;
  className: string;
  children: ReactNode;
  /** The offered actions as the menu lists them (e.g. without those beside it, with page-specific ones). */
  adjust?: (offered: DocumentAction[]) => DocumentAction[];
}) {
  const t = useT();
  const run = useRunAction();
  const qc = useQueryClient();
  const trigger = useRef<HTMLButtonElement>(null);
  // A list has a menu per row: the other half of a check-out is read once the menu opens.
  const [open, setOpen] = useState(false);
  const offered = useActions(node, placement, open);
  const actions = adjust(offered);
  if (actions.length === 0) return null;
  return (
    <MenuTrigger onOpenChange={setOpen}>
      <Button ref={trigger} className={className} aria-label={label}>{children}</Button>
      <Popover className="menu-popover" placement="bottom end">
        <Menu
          className="menu"
          onAction={(key) => {
            const action = actions.find((a) => a.id === key);
            if (!action) return;
            if (!('href' in linkProps(action, node))) run(action, node, trigger.current);
            else if ('newTab' in action && action.newTab) refreshOnFocus(qc, node);
          }}
        >
          {actions.map((a) => (
            // Downloads and new-tab routes are real links, so the browser handles them.
            <MenuItem key={a.id} id={a.id} className="menu-item" textValue={actionLabel(a, t, node)} {...linkProps(a, node)}>
              {actionLabel(a, t, node)}
              {'newTab' in a && a.newTab && <span className="visually-hidden"> {t('opensInNewTab')}</span>}
            </MenuItem>
          ))}
          {offered.loading && <MenuItem id="loading" className="menu-item muted" isDisabled>{t('loading')}</MenuItem>}
        </Menu>
      </Popover>
    </MenuTrigger>
  );
}

export function MoreIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="5" cy="12" r="1.8" />
      <circle cx="12" cy="12" r="1.8" />
      <circle cx="19" cy="12" r="1.8" />
    </svg>
  );
}

/** The ⋯ menu of a document row or folder card. */
export function RowActions({ node }: { node: AppNode }) {
  const t = useT();
  return (
    <ActionMenu node={node} placement="row" label={t('moreActionsFor', { name: node.name })} className="icon-btn row-actions">
      <MoreIcon />
    </ActionMenu>
  );
}
