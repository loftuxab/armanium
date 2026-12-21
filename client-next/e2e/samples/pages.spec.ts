import { expect, test, type Page } from '@playwright/test';
import { axe, mockBackend, signIn } from '../helpers';
import { expectNoOverflow, expectTouchTargets } from '../mobile-helpers';

// Fork pages and nav items (issue 21): src/extension-samples/SharedFoldersPage.tsx (a list reached from a nav item)
// and AuditPage.tsx (a page about one folder, reached from the folder action Audit log), with the two invented
// webscripts they read mocked here.

const FOLDERS = [
  { id: 'alpha', name: 'Alpha', sharedWith: 'Sample partner' },
  { id: 'beta', name: 'Beta', sharedWith: 'Sample agency' },
];
const ENTRIES = [
  { id: 'e1', time: '2026-03-02T09:30:00.000Z', user: 'Ann Author', event: 'Created' },
  { id: 'e2', time: '2026-03-04T14:05:00.000Z', user: 'Carl Creator', event: 'Renamed' },
];

/** Core's mocked backend, the two webscripts (`audit` per folder id, default ENTRIES), then `path`, signed out. */
async function mock(page: Page, path: string, audit: Record<string, object> = {}) {
  await mockBackend(page, { expired: false });
  // The other sample webscripts (the Publish action's) answer 404: that action is then not offered.
  await page.route('**/repository/s/sample/**', (route) => route.fulfill({ status: 404, body: 'not here' }));
  await page.route('**/repository/s/sample/shared-folders', (route) => route.fulfill({ json: { folders: FOLDERS } }));
  await page.route('**/repository/s/sample/audit/*', (route) =>
    route.fulfill({ json: audit[new URL(route.request().url()).pathname.split('/').at(-1)!] ?? { entries: ENTRIES } }),
  );
  await page.goto(path);
}

const heading = (page: Page) => page.getByRole('main').getByRole('heading', { level: 1 });
const navLink = (page: Page) => page.getByRole('link', { name: 'Sample: shared folders', exact: true });

async function shortcut(page: Page) {
  const mac = await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform));
  await page.keyboard.press(mac ? 'Meta+k' : 'Control+k');
}

/** Picks `item` in the ⋯ menu of the row `name`. */
async function rowAction(page: Page, name: string, item: string) {
  await page.getByRole('main').getByRole('button', { name: `More actions for ${name}`, exact: true }).click();
  await page.getByRole('menu').getByRole('menuitem', { name: item, exact: true }).click();
}

test('the list page asks to sign in at its address, lands there, and keeps it on reload', async ({ page }) => {
  await mock(page, '/sample/shared');
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  await signIn(page, 'admin');
  await expect(page).toHaveURL(/\/sample\/shared$/);
  await expect(heading(page)).toHaveText('Shared folders');
  await expect(page).toHaveTitle(/^Shared folders – /);
  const rows = page.getByRole('main').getByRole('row');
  await expect(rows).toHaveText(['FolderShared with', 'AlphaSample partner', 'BetaSample agency']);
  await expect(navLink(page)).toHaveAttribute('aria-current', 'page');
  expect((await axe(page)).violations).toEqual([]);

  await page.reload();
  await expect(heading(page)).toHaveText('Shared folders');
  await expect(rows).toHaveCount(3);
  await page.getByRole('main').getByRole('link', { name: 'Alpha' }).click();
  await expect(page).toHaveURL(/\/browse\/alpha$/);
});

test('the nav item follows the core entries in the left panel, by keyboard, and moves focus to the page heading', async ({ page }) => {
  await mock(page, '/browse/lib');
  await signIn(page, 'admin');
  const link = navLink(page);
  await expect(link).toHaveAttribute('href', '/sample/shared');
  await expect(link).not.toHaveAttribute('aria-current');
  // A section of its own after core's, headed by the fork's navTitle like core's sections (h3 with its toggle).
  const section = page.getByRole('region', { name: 'Sample product' });
  await expect(section.getByRole('heading', { level: 3 })).toHaveText('Sample product');
  await expect(section.getByRole('link')).toHaveText(['Sample: shared folders']);
  const regions = page.getByRole('navigation', { name: 'Browse' }).getByRole('region');
  await expect(regions.last()).toHaveAccessibleName('Sample product');
  // Right after core's last entry in tab order: the section's toggle, then the link.
  await page.getByRole('link', { name: 'Show trashcan' }).focus();
  await page.keyboard.press('Tab');
  await expect(section.getByRole('button', { name: 'Sample product' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(link).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(heading(page)).toHaveText('Shared folders');
  await expect(heading(page)).toBeFocused();
  await expect(link).toHaveAttribute('aria-current', 'page');
});

test('the nav item is a place in the command palette', async ({ page }) => {
  await mock(page, '/browse/lib');
  await signIn(page, 'admin');
  await expect(heading(page)).toBeVisible();
  await shortcut(page);
  const palette = page.getByRole('dialog', { name: 'Commands' });
  await palette.getByRole('textbox').fill('shared folders');
  await expect(palette.getByRole('option', { name: 'Sample: shared folders' })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(palette).toHaveCount(0);
  await expect(page).toHaveURL(/\/sample\/shared$/);
  await expect(heading(page)).toHaveText('Shared folders');
});

test('the folder action Audit log opens the folder\'s page; Back returns to the folder', async ({ page }) => {
  await mock(page, '/browse/lib');
  await signIn(page, 'admin');
  await rowAction(page, 'Alpha', 'Audit log');
  await expect(page).toHaveURL(/\/sample\/audit\/alpha$/);
  await expect(heading(page)).toHaveText('Audit log of “Alpha”');
  await expect(heading(page)).toBeFocused();
  await expect(page.getByRole('main').getByRole('row')).toHaveText([/^WhenWhoWhat$/, /Ann AuthorCreated$/, /Carl CreatorRenamed$/]);
  expect((await axe(page)).violations).toEqual([]);
  await page.goBack();
  await expect(page).toHaveURL(/\/browse\/lib$/);
  await page.goForward();
  await page.getByRole('link', { name: 'Back to “Alpha”' }).click();
  await expect(page).toHaveURL(/\/browse\/alpha$/);
});

test('an unknown address under the fork\'s segment still goes home', async ({ page }) => {
  await mock(page, '/sample/nothing');
  await signIn(page, 'admin');
  await expect(heading(page)).toBeVisible();
  expect(new URL(page.url()).pathname).not.toMatch(/^\/sample\//);
});

test('a fork page that throws shows a message in the shell; the shell works, and another address tries again', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // A webscript answer the sample page does not expect: it fails while rendering, not in its query.
  await mock(page, '/browse/lib', { alpha: { entries: null } });
  await signIn(page, 'admin');
  await rowAction(page, 'Alpha', 'Audit log');
  const message = 'This part could not be shown because of an error.';
  await expect(heading(page)).toHaveText(message);
  await expect(page.getByRole('main').getByRole('alert')).toBeVisible();
  await expect(page).toHaveTitle(new RegExp(`^${message.replace(/\./g, '\\.')} – `));
  expect((await axe(page)).violations).toEqual([]);

  // The shell stays: the command palette opens and its places work.
  await shortcut(page);
  const palette = page.getByRole('dialog', { name: 'Commands' });
  await palette.getByRole('textbox').fill('shared folders');
  await page.keyboard.press('Enter');
  await expect(heading(page)).toHaveText('Shared folders');
  await page.goBack();
  await expect(heading(page)).toHaveText(message);

  // A new address on the same route (react-router's own history, as a link inside the page would go): the same page
  // instance, whose boundary now tries again.
  await page.evaluate(() => {
    history.pushState(history.state, '', '/sample/audit/beta');
    dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
  });
  await expect(heading(page)).toHaveText('Audit log of “Beta”');
  await expect(page.getByRole('main').getByRole('row')).toHaveCount(3);

  // And a left-panel link leaves it.
  await page.goBack();
  await expect(heading(page)).toHaveText(message);
  await navLink(page).click();
  await expect(heading(page)).toHaveText('Shared folders');
  expect(errors).toEqual([]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('the nav item is in the menu; both pages pass axe without sideways scrolling', async ({ page }) => {
    await mock(page, '/browse/lib');
    await signIn(page, 'admin');
    await page.getByRole('banner').getByRole('button', { name: 'Menu' }).click();
    const drawer = page.getByRole('dialog', { name: 'Menu' });
    await expectTouchTargets(page);
    await drawer.getByRole('link', { name: 'Sample: shared folders' }).click();
    await expect(drawer).toHaveCount(0);
    await expect(heading(page)).toHaveText('Shared folders');
    await expect(page.getByRole('main').getByRole('row')).toHaveCount(3);
    await expectNoOverflow(page);
    expect((await axe(page)).violations).toEqual([]);

    await page.goto('/sample/audit/alpha');
    await expect(heading(page)).toHaveText('Audit log of “Alpha”');
    await expect(page.getByRole('main').getByRole('row')).toHaveCount(3);
    await expectNoOverflow(page);
    expect((await axe(page)).violations).toEqual([]);
  });
});
