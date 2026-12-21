import { custom } from '../custom';
import type { SessionUser } from './api/auth';
import type { CustomExtensions, ForkNavItem, ForkRoute } from './extensions';
import type { Translate } from './i18n';

type Warn = (message: string) => void;
const consoleWarn: Warn = (message) => console.warn(message);

// Served by the web server and the dev proxy, not by the app: a page there would not survive a reload.
const SERVED = ['repository', 'assets'];
const WORD = /^[a-z0-9][\w-]*$/i;
const first = (path: string) => path.split('/')[0].toLowerCase();
// What react-router matches: case and a trailing slash ignored, and any parameter name the same (`:id`, `:other`).
const shape = (path: string) =>
  path.toLowerCase().replace(/\/+$/, '').split('/').map((s) => (s.startsWith(':') ? ':' : s)).join('/');

function routeProblem(path: string, core: Set<string>, taken: Map<string, string>): string | null {
  if (!path.trim()) return 'the path is empty';
  if (path === '*') return '"*" would take every unknown address';
  if (path.startsWith('/')) return 'the path is relative to the app: leave out the leading "/"';
  if (path.includes('..')) return 'the path holds ".."';
  const segments = path.replace(/\/$/, '').split('/');
  if (segments.includes('')) return 'the path has an empty segment ("//")';
  if (segments.includes('.')) return 'the path has a "." segment';
  if (segments.some((s) => s.endsWith('?'))) return 'optional segments ("?") are not supported: write two routes instead';
  if (!WORD.test(segments[0])) return 'the first segment must start with an ASCII letter or digit, followed by ASCII letters, digits, "_" or "-"';
  if (core.has(first(path))) return `"${first(path)}" is a core page`;
  if (SERVED.includes(first(path))) return `"${first(path)}" is served by the web server`;
  const earlier = taken.get(shape(path));
  if (earlier !== undefined) return `it matches the same addresses as the earlier fork route "${earlier}"`;
  return null;
}

/**
 * The fork routes that may be used, in their order. `corePaths` are core's route paths (App.tsx): a fork path may not
 * share their first segment. Each one left out gets one warning naming the path and the reason.
 */
export function acceptRoutes(routes: ForkRoute[], corePaths: string[], warn: Warn = consoleWarn): ForkRoute[] {
  const core = new Set(corePaths.map(first));
  const taken = new Map<string, string>();
  return routes.filter((r) => {
    const why = routeProblem(r.path, core, taken);
    if (why) warn(`routes: ignoring fork route "${r.path}" (${why})`);
    else taken.set(shape(r.path), r.path);
    return !why;
  });
}

/** The nav items that may be used, in their order; each one left out gets one warning naming the id and the reason. */
export function acceptNavItems(items: ForkNavItem[], warn: Warn = consoleWarn): ForkNavItem[] {
  const taken = new Set<string>();
  return items.filter((item) => {
    const why = !item.id
      ? 'the id is empty'
      : taken.has(item.id)
        ? 'the id is taken'
        : // A browser drops tabs and line breaks from a URL and reads "\" as "/": "/\t/host" would be "//host", another site.
          /[\s\x00-\x1f\x7f-\x9f\ufeff\u2028\u2029\\]/.test(item.to)
          ? `"to" ${JSON.stringify(item.to)} holds whitespace, a control character or "\\"`
          : !/^\/(?!\/)/.test(item.to)
            ? `"to" ${JSON.stringify(item.to)} must be an app path starting with one "/"`
            : null;
    if (why) warn(`navItems: ignoring nav item "${item.id}" (${why})`);
    else taken.add(item.id);
    return !why;
  });
}

const warnedIds = new Set<string>();

/**
 * The accepted nav items this user gets, with their labels. A throwing `isAvailable` hides its item, a throwing label
 * shows the item's id: fork code runs while the left panel and the palette render, outside any error boundary.
 * One warning per item id.
 */
export function resolveNavItems(items: ForkNavItem[], user: SessionUser | null, t: Translate, warn: Warn = consoleWarn): { id: string; label: string; to: string }[] {
  const once = (id: string, what: string, error: unknown) => {
    if (warnedIds.has(id)) return;
    warnedIds.add(id);
    warn(`navItems: nav item "${id}": ${what} (${String(error)})`);
  };
  return items.flatMap((i) => {
    try {
      if (i.isAvailable && !(user && i.isAvailable(user))) return [];
    } catch (error) {
      once(i.id, 'isAvailable failed, the item is hidden', error);
      return [];
    }
    let label: string;
    try {
      label = typeof i.label === 'function' ? i.label(t) : t(i.label);
    } catch (error) {
      once(i.id, 'its label failed, the id is shown', error);
      label = i.id;
    }
    return [{ id: i.id, label, to: i.to }];
  });
}

let titleWarned = false;

/** The heading of the fork's nav items: `navTitle` (guarded as a label), else core's "More". */
export function resolveNavTitle(title: CustomExtensions['navTitle'], t: Translate, warn: Warn = consoleWarn): string {
  try {
    return title === undefined ? t('navMore') : typeof title === 'function' ? title(t) : t(title);
  } catch (error) {
    if (!titleWarned) warn(`navTitle: failed, "More" is shown (${String(error)})`);
    titleWarned = true;
    return t('navMore');
  }
}

/** Whether a nav item to `to` marks the page at `pathname`: the same path, or one below it (by whole segments). */
export function isCurrentNav(pathname: string, to: string): boolean {
  const norm = (p: string) => p.toLowerCase().replace(/\/+$/, '');
  const path = norm(to.split(/[?#]/)[0]);
  const here = norm(pathname);
  return here === path || (path !== '' && here.startsWith(`${path}/`));
}

let routes: ForkRoute[] | undefined;
let navItems: ForkNavItem[] | undefined;

// Read on first use, never when the module is evaluated: src/custom may import core modules (an import cycle, issue 18).
/** The routes src/custom registers that may be used. */
export const forkRoutes = (corePaths: string[]) => (routes ??= acceptRoutes(custom.routes ?? [], corePaths));
/** The nav items src/custom registers that may be used. */
export const forkNavItems = () => (navItems ??= acceptNavItems(custom.navItems ?? []));
/** The heading src/custom gives its nav items, if any. */
export const forkNavTitle = () => custom.navTitle;
