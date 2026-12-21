import { describe, expect, it } from 'vitest';
import type { ForkNavItem, ForkRoute } from './extensions';
import type { SessionUser } from './api/auth';
import type { Translate } from './i18n';
import { acceptNavItems, acceptRoutes, isCurrentNav, resolveNavItems, resolveNavTitle } from './customPages';

const Page = () => null;
const CORE = ['edit/new', 'edit/:id', 'site/:siteId', 'browse/:folderId', 'search', 'trashcan'];

function routes(...paths: string[]) {
  const warnings: string[] = [];
  const accepted = acceptRoutes(paths.map((path): ForkRoute => ({ path, component: Page })), CORE, (m) => warnings.push(m));
  return { paths: accepted.map((r) => r.path), warnings };
}

describe('acceptRoutes', () => {
  it('accepts paths under a segment of the fork, parameters and splats included', () => {
    expect(routes('acme/list', 'acme/audit/:nodeId', 'acme-reports', 'acme/files/*')).toEqual({
      paths: ['acme/list', 'acme/audit/:nodeId', 'acme-reports', 'acme/files/*'],
      warnings: [],
    });
  });

  it.each([
    ['', 'the path is empty'],
    ['  ', 'the path is empty'],
    ['*', '"*" would take every unknown address'],
    ['/acme/list', 'leave out the leading "/"'],
    ['acme/../search', 'the path holds ".."'],
    ['acme//list', 'the path has an empty segment ("//")'],
    ['acme/list//', 'the path has an empty segment ("//")'],
    ['acme/./list', 'the path has a "." segment'],
    ['acme/:id?', 'optional segments ("?") are not supported: write two routes instead'],
    ['acme/list?', 'optional segments ("?") are not supported: write two routes instead'],
    [':id/acme', 'the first segment must start with an ASCII letter or digit, followed by ASCII letters, digits, "_" or "-"'],
    ['_acme/list', 'the first segment must start with an ASCII letter or digit'],
    ['acme.v2/list', 'the first segment must start with an ASCII letter or digit'],
    ['.acme/list', 'the first segment must start with an ASCII letter or digit'],
    ['åtgärd/list', 'the first segment must start with an ASCII letter or digit'],
    ['trashcan', '"trashcan" is a core page'],
    ['browse/:folderId/acme', '"browse" is a core page'],
    ['Search/acme', '"search" is a core page'],
    ['edit', '"edit" is a core page'],
    ['repository/acme', '"repository" is served by the web server'],
    ['assets/acme', '"assets" is served by the web server'],
  ])('refuses "%s" with one warning naming it and the reason', (path, reason) => {
    const { paths, warnings } = routes(path, 'acme/list');
    expect(paths).toEqual(['acme/list']);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(`"${path}"`);
    expect(warnings[0]).toContain(reason);
  });

  it('refuses a second route with the same path (case and a trailing slash ignored), keeping the first', () => {
    const first: ForkRoute = { path: 'acme/list', component: Page };
    const warnings: string[] = [];
    const accepted = acceptRoutes([first, { path: 'Acme/List/', component: Page }, { path: 'acme/list', component: Page }], CORE, (m) => warnings.push(m));
    expect(accepted).toEqual([first]);
    expect(warnings).toEqual([
      'routes: ignoring fork route "Acme/List/" (it matches the same addresses as the earlier fork route "acme/list")',
      'routes: ignoring fork route "acme/list" (it matches the same addresses as the earlier fork route "acme/list")',
    ]);
  });

  it('treats parameter names as equal: the second of the same shape is refused, naming the first', () => {
    const { paths, warnings } = routes('acme/:id', 'acme/:other', 'acme/:id/log', 'acme/:x/log', 'acme/list');
    expect(paths).toEqual(['acme/:id', 'acme/:id/log', 'acme/list']);
    expect(warnings).toEqual([
      'routes: ignoring fork route "acme/:other" (it matches the same addresses as the earlier fork route "acme/:id")',
      'routes: ignoring fork route "acme/:x/log" (it matches the same addresses as the earlier fork route "acme/:id/log")',
    ]);
  });
});

describe('acceptNavItems', () => {
  const item = (id: string, to: string): ForkNavItem => ({ id, to, label: 'cancel' });
  const accept = (...items: ForkNavItem[]) => {
    const warnings: string[] = [];
    return { ids: acceptNavItems(items, (m) => warnings.push(m)).map((i) => `${i.id} ${i.to}`), warnings };
  };

  const ACCEPTED = ['/acme/list', '/trashcan', '/search?q=x', '/', '/acme/list#top', '/acme/a%20b'];

  it('accepts app paths: a fork page, a core page, with a query', () => {
    const items = ACCEPTED.map((to, i) => item(`i${i}`, to));
    expect(accept(...items)).toEqual({ ids: items.map((i) => `${i.id} ${i.to}`), warnings: [] });
  });

  it('accepts only paths the browser keeps on this site', () => {
    for (const to of ACCEPTED) expect(new URL(to, 'http://app.test').origin).toBe('http://app.test');
  });

  it.each(['https://example.com', '//example.com', 'acme/list', '', 'javascript:alert(1)'])('refuses "to" %j, not an app path, with one warning', (to) => {
    const { ids, warnings } = accept(item('bad', to), item('ok', '/acme'));
    expect(ids).toEqual(['ok /acme']);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('"bad"');
    expect(warnings[0]).toContain('must be an app path starting with one "/"');
  });

  it.each(['/\t/evil.example', '/\n/evil.example', '/\r/evil.example', '/ /evil.example', '/\\evil.example', '/acme\\list', '/acme/\u0000', '/acme/\u007f', '/acme/\u0085', '/acme/\u009f', '/\u00a0/evil.example', '/acme/\u2003', '/acme/\u3000', '/\ufeff/evil.example', '/\u2028/evil.example', '/\u2029/evil.example'])(
    'refuses "to" %j, which holds whitespace (ASCII or Unicode), a control character or a backslash, with one warning',
    (to) => {
      const { ids, warnings } = accept(item('bad', to), item('ok', '/acme'));
      expect(ids).toEqual(['ok /acme']);
      expect(warnings).toEqual([`navItems: ignoring nav item "bad" ("to" ${JSON.stringify(to)} holds whitespace, a control character or "\\")`]);
    },
  );

  it('refuses an empty id and a second item with the same id, keeping the first', () => {
    const { ids, warnings } = accept(item('list', '/a'), item('list', '/b'), item('', '/c'));
    expect(ids).toEqual(['list /a']);
    expect(warnings).toEqual(['navItems: ignoring nav item "list" (the id is taken)', 'navItems: ignoring nav item "" (the id is empty)']);
  });
});

describe('resolveNavItems', () => {
  const t = ((key: string) => `[${key}]`) as Translate;
  const user: SessionUser = { id: 'ann', displayName: 'Ann', email: '', isAdmin: false };
  const resolve = (items: ForkNavItem[], who: SessionUser | null = user) => {
    const warnings: string[] = [];
    return { items: resolveNavItems(items, who, t, (m) => warnings.push(m)), warnings };
  };

  it('gives the labels, a key translated or a function called, and leaves out items the user does not get', () => {
    expect(
      resolve([
        { id: 'r-key', label: 'cancel', to: '/a' },
        { id: 'r-fn', label: (tr) => `${tr('cancel')}!`, to: '/b' },
        { id: 'r-admin', label: 'cancel', to: '/c', isAvailable: (u) => u.isAdmin },
        { id: 'r-ann', label: 'cancel', to: '/d', isAvailable: (u) => u.id === 'ann' },
      ]),
    ).toEqual({
      items: [
        { id: 'r-key', label: '[cancel]', to: '/a' },
        { id: 'r-fn', label: '[cancel]!', to: '/b' },
        { id: 'r-ann', label: '[cancel]', to: '/d' },
      ],
      warnings: [],
    });
  });

  it('hides an item with isAvailable while no user is known', () => {
    expect(resolve([{ id: 'r-nouser', label: 'cancel', to: '/a', isAvailable: () => true }], null).items).toEqual([]);
  });

  it('hides an item whose isAvailable throws, shows the id for a label that throws, one warning per item id', () => {
    const items: ForkNavItem[] = [
      { id: 'g-avail', label: 'cancel', to: '/a', isAvailable: () => { throw new Error('boom'); } },
      { id: 'g-label', label: () => { throw new Error('bang'); }, to: '/b' },
      { id: 'g-ok', label: 'cancel', to: '/c' },
    ];
    const first = resolve(items);
    expect(first.items).toEqual([{ id: 'g-label', label: 'g-label', to: '/b' }, { id: 'g-ok', label: '[cancel]', to: '/c' }]);
    expect(first.warnings).toEqual([
      'navItems: nav item "g-avail": isAvailable failed, the item is hidden (Error: boom)',
      'navItems: nav item "g-label": its label failed, the id is shown (Error: bang)',
    ]);
    // Every render calls it again: no more warnings.
    expect(resolve(items)).toEqual({ items: first.items, warnings: [] });
  });
});

describe('isCurrentNav', () => {
  it.each([
    ['/sample/shared', '/sample/shared', true],
    ['/sample/shared/', '/sample/shared', true],
    ['/sample/shared', '/sample/shared/', true],
    ['/sample/shared/123', '/sample/shared', true],
    ['/Sample/Shared', '/sample/shared', true],
    ['/sample/shared', '/sample/shared?x=1#top', true],
    ['/sample/sharedx', '/sample/shared', false],
    ['/sample', '/sample/shared', false],
    ['/', '/', true],
    ['/browse/lib', '/', false],
  ])('%s with an item to %s: %s', (pathname, to, current) => {
    expect(isCurrentNav(pathname, to)).toBe(current);
  });
});

describe('resolveNavTitle', () => {
  const t = ((key: string) => `[${key}]`) as Translate;

  it('is core\'s "More" by default, else the fork\'s key or function; a function that throws gives "More", warned once', () => {
    const warnings: string[] = [];
    const warn = (m: string) => warnings.push(m);
    expect(resolveNavTitle(undefined, t, warn)).toBe('[navMore]');
    expect(resolveNavTitle('cancel', t, warn)).toBe('[cancel]');
    expect(resolveNavTitle((tr) => `${tr('cancel')}!`, t, warn)).toBe('[cancel]!');
    const failing = () => { throw new Error('boom'); };
    expect(resolveNavTitle(failing, t, warn)).toBe('[navMore]');
    expect(resolveNavTitle(failing, t, warn)).toBe('[navMore]');
    expect(warnings).toEqual(['navTitle: failed, "More" is shown (Error: boom)']);
  });
});
