import { expect, test, type Locator, type Page } from '@playwright/test';
import { dir, login, mockBackend, signIn, type MockState, setLanguage } from './helpers';
import { checkView, expectNoOverflow, expectTouchTargets } from './mobile-helpers';

// The mobile layout (below 768px): drawer, bottom navigation, details and upload sheets, Favourites page.
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, timezoneId: 'UTC', locale: 'en-US' });

const banner = (page: Page) => page.getByRole('banner');
const menuButton = (page: Page) => banner(page).getByRole('button', { name: /^(Menu|Meny)$/ });
const drawer = (page: Page) => page.getByRole('dialog', { name: /^(Menu|Meny)$/ });
const bottomNav = (page: Page) => page.getByRole('navigation', { name: /^(Main navigation|Huvudnavigering)$/ });
const sheet = (page: Page) => page.getByRole('dialog', { name: /^(Details|Detaljer)$/ });
const uploadSheet = (page: Page) => page.getByRole('dialog', { name: /^(Upload|Ladda upp)$/ });
const fab = (page: Page) => page.getByRole('button', { name: /^(Upload|Ladda upp)$/ });
const main = (page: Page) => page.getByRole('main');
const heading = (page: Page) => main(page).getByRole('heading', { level: 1 });
const infoButton = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^(Details for|Detaljer för) ${name.replace('.', '\\.')}$`) });
const box = async (locator: Locator) => (await locator.boundingBox())!;

async function open(page: Page, path = '/browse/lib', state: MockState = { expired: false }) {
  await login(page, state, path);
  await expect(heading(page)).toBeVisible();
}

async function toSwedish(page: Page) {
  await menuButton(page).click();
  await setLanguage(drawer(page), 'Svenska');
  await drawer(page).getByRole('button', { name: 'Stäng' }).click();
  await expect(drawer(page)).toHaveCount(0);
}

test.describe('views: overflow, touch targets and axe', () => {
  for (const language of ['en', 'sv'] as const) {
    test(`login (${language})`, async ({ page }) => {
      if (language === 'sv') await page.addInitScript(() => localStorage.setItem('armanium.language', 'sv'));
      await mockBackend(page);
      await page.goto('/');
      await expect(page.getByRole('button', { name: /^(Sign in|Logga in)$/ })).toBeVisible();
      await checkView(page);
    });

    test(`browse list and grid, drawer, details sheet (each tab), upload sheet, favourites (${language})`, async ({ page }) => {
      await open(page);
      if (language === 'sv') await toSwedish(page);
      await page.getByRole('button', { name: /^(List view|Listvy)$/ }).click();
      await expect(page.locator('table.doc-table')).toBeVisible();
      await checkView(page);

      await page.getByRole('button', { name: /^(Grid view|Rutnät)$/ }).click();
      await expect(page.locator('.doc-grid')).toBeVisible();
      await checkView(page);

      await menuButton(page).click();
      await expect(drawer(page)).toBeVisible();
      await checkView(page);
      await page.keyboard.press('Escape');

      await infoButton(page, 'report.pdf').click();
      await expect(sheet(page)).toBeVisible();
      for (const tab of await sheet(page).getByRole('tab').all()) {
        await tab.click();
        await expect(tab).toHaveAttribute('aria-selected', 'true');
        await expect(sheet(page).getByRole('tabpanel')).toBeVisible();
        await checkView(page);
      }
      await page.keyboard.press('Escape');
      await expect(sheet(page)).toHaveCount(0);

      await fab(page).click();
      await expect(uploadSheet(page)).toBeVisible();
      await checkView(page);
      await page.keyboard.press('Escape');

      await bottomNav(page).getByRole('link', { name: /^(Favourites|Favoriter)$/ }).click();
      await expect(heading(page)).toHaveText(/^(Favourites|Favoriter)$/);
      await expect(main(page).getByRole('link', { name: 'notes.txt' })).toBeVisible();
      await checkView(page);
    });
  }

  for (const width of [360, 320]) {
    test(`no overflow at ${width}px, also with the root font size doubled`, async ({ page }) => {
      await page.setViewportSize({ width, height: 740 });
      await mockBackend(page);
      await page.goto('/');
      await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
      await expectNoOverflow(page);
      await signIn(page, 'admin');
      await expect(heading(page)).toHaveText('Demo Site');
      for (const zoom of ['', '200%']) {
        await page.evaluate((size) => void (document.documentElement.style.fontSize = size), zoom);
        await page.getByRole('button', { name: 'List view' }).click();
        await expectNoOverflow(page);
        await page.getByRole('button', { name: 'Grid view' }).click();
        await expectNoOverflow(page);
        await menuButton(page).click();
        await expectNoOverflow(page);
        await page.keyboard.press('Escape');
        await infoButton(page, 'report.pdf').click();
        await expectNoOverflow(page);
        await page.keyboard.press('Escape');
        await bottomNav(page).getByRole('link', { name: 'Favourites' }).click();
        await expectNoOverflow(page);
        await bottomNav(page).getByRole('link', { name: 'Browse' }).click();
        await expect(heading(page)).toHaveText('Demo Site');
      }
      await expectTouchTargets(page);
    });
  }
});

test('header: hamburger and the place as title; search, language and Log out are in the drawer', async ({ page }) => {
  await open(page);
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(banner(page)).toContainText('Demo Site');
  await expect(banner(page).getByRole('search')).toHaveCount(0);
  await expect(banner(page).getByRole('combobox', { name: 'Language' })).toHaveCount(0);
  await expect(banner(page).getByRole('button', { name: 'Log out' })).toHaveCount(0);
  // The side panels are not shown beside the list.
  await expect(page.getByRole('complementary')).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Browse' })).toHaveCount(0);

  await menuButton(page).click();
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'true');
  await expect(drawer(page).getByRole('searchbox', { name: 'Search all sites' })).toBeVisible();
  await expect(drawer(page).getByRole('combobox', { name: 'Language' })).toBeVisible();
  await expect(drawer(page).getByRole('button', { name: 'Log out' })).toBeVisible();
  await expect(drawer(page).getByRole('region', { name: 'Sites' })).toBeVisible();
  await expect(drawer(page).getByRole('tree', { name: 'Folders' })).toBeVisible();

  // The search from the drawer.
  await drawer(page).getByRole('searchbox', { name: 'Search all sites' }).fill('budget');
  await drawer(page).getByRole('button', { name: 'Search', exact: true }).first().click();
  await expect(page).toHaveURL(/\/search\?q=budget/);
  await expect(drawer(page)).toHaveCount(0);
});

test('drawer: traps focus, closes on Escape, the close button and the scrim, with focus back on the hamburger', async ({ page }) => {
  await open(page);
  await menuButton(page).click();
  await expect(drawer(page)).toBeVisible();
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    expect(await drawer(page).evaluate((d) => d.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(drawer(page)).toHaveCount(0);
  await expect(menuButton(page)).toBeFocused();
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');

  await menuButton(page).click();
  await drawer(page).getByRole('button', { name: 'Close' }).click();
  await expect(drawer(page)).toHaveCount(0);
  await expect(menuButton(page)).toBeFocused();

  await menuButton(page).click();
  await expect(drawer(page)).toBeVisible();
  await expect(page.locator('[data-entering]')).toHaveCount(0);
  const right = await box(drawer(page));
  await page.mouse.click(right.x + right.width + 20, 400);
  await expect(drawer(page)).toHaveCount(0);
  await expect(menuButton(page)).toBeFocused();
});

test('drawer: navigating to a folder, a site or a favourite closes it', async ({ page }) => {
  await open(page);
  await menuButton(page).click();
  await drawer(page).getByRole('treeitem', { name: 'Alpha' }).click();
  await expect(page).toHaveURL(/\/browse\/alpha$/);
  await expect(drawer(page)).toHaveCount(0);
  await expect(heading(page)).toHaveText('Alpha');
  await expect(heading(page)).toBeFocused();

  await menuButton(page).click();
  await drawer(page).getByRole('link', { name: 'Zeta Site' }).click();
  await expect(drawer(page)).toHaveCount(0);
  await expect(heading(page)).toHaveText('Zeta Site');

  // Pinning a site or filtering does not navigate: the drawer stays.
  await menuButton(page).click();
  await drawer(page).getByRole('searchbox', { name: 'Filter sites' }).fill('Demo');
  await expect(drawer(page).getByRole('link', { name: 'Demo Site' })).toBeVisible();
  await expect(drawer(page)).toBeVisible();
});

test('bottom navigation: four destinations, the current one marked, content never behind it', async ({ page }) => {
  await open(page, '/browse/alpha');
  const links = bottomNav(page).getByRole('link');
  await expect(links).toHaveText(['Home', 'Browse', 'Search', 'Favourites']);
  await expect(bottomNav(page).getByRole('link', { name: 'Browse' })).toHaveAttribute('aria-current', 'page');
  await expect(bottomNav(page).locator('[aria-current]')).toHaveCount(1);

  // The end of the main area is above the bottom navigation.
  const nav = await box(bottomNav(page));
  const mainBox = await box(main(page));
  expect(mainBox.y + mainBox.height).toBeLessThanOrEqual(nav.y + 0.5);
  expect(nav.y + nav.height).toBeCloseTo(844, 0);

  await bottomNav(page).getByRole('link', { name: 'Favourites' }).click();
  await expect(page).toHaveURL(/\/favourites$/);
  await expect(bottomNav(page).getByRole('link', { name: 'Favourites' })).toHaveAttribute('aria-current', 'page');
  await expect(bottomNav(page).getByRole('link', { name: 'Browse' })).not.toHaveAttribute('aria-current');

  await bottomNav(page).getByRole('link', { name: 'Search' }).click();
  await expect(page).toHaveURL(/\/search$/);
  await expect(bottomNav(page).getByRole('link', { name: 'Search' })).toHaveAttribute('aria-current', 'page');

  // Browse goes back to the folder browsed last.
  await bottomNav(page).getByRole('link', { name: 'Browse' }).click();
  await expect(page).toHaveURL(/\/browse\/alpha$/);
  await expect(heading(page)).toHaveText('Alpha');
});

test('browse: compact rows, two-column grid, toolbar, breadcrumb, description and Show more', async ({ page }) => {
  await open(page, '/browse/alpha-one');
  // Parent and current only.
  const crumbs = page.getByRole('navigation', { name: 'Breadcrumb' });
  await expect(crumbs.getByRole('link', { name: 'Alpha', exact: true })).toBeVisible();
  await expect(crumbs.getByRole('link', { name: 'Demo Site' })).toBeHidden();
  await crumbs.getByRole('link', { name: 'Alpha', exact: true }).click();
  await expect(heading(page)).toHaveText('Alpha');

  await page.goto('/browse/lib');
  await expect(main(page).getByText('A sample site')).toBeVisible();
  await page.getByRole('button', { name: 'List view' }).click();
  const row = page.getByRole('row', { name: /report\.pdf/ });
  expect((await box(row)).height).toBeGreaterThanOrEqual(60);
  await expect(row).toContainText('Mar 5, 2024');
  await expect(row).toContainText('· 2 MB');
  await expect(row.getByRole('button', { name: 'Details for report.pdf' })).toBeVisible();
  await expect(page.locator('table.doc-table').getByRole('columnheader')).toHaveCount(4);
  for (const name of ['Alpha', 'Beta', 'Big']) {
    expect((await box(main(page).getByRole('link', { name, exact: true }))).height).toBeGreaterThanOrEqual(60);
  }

  await page.getByRole('combobox', { name: 'Sort by' }).selectOption({ label: 'Name, Z–A' });
  await expect(page.locator('table.doc-table').getByRole('rowheader').first()).toContainText('report.pdf');

  await page.getByRole('button', { name: 'Grid view' }).click();
  const cards = page.locator('.doc-card');
  const [a, b, c] = [await box(cards.nth(0)), await box(cards.nth(1)), await box(cards.nth(2))];
  expect(a.y).toBe(b.y);
  expect(b.x).toBeGreaterThan(a.x + a.width);
  expect(c.y).toBeGreaterThan(a.y);
  expect(c.x).toBe(a.x);

  // Tapping a document opens it, tapping a folder opens the folder.
  await cards.filter({ hasText: 'report.pdf' }).click();
  await expect(page).toHaveURL(/\/document\/report$/);
  await page.goto('/browse/lib');
  await main(page).getByRole('link', { name: 'Big', exact: true }).click();
  await expect(heading(page)).toHaveText('Big');
  await main(page).getByRole('button', { name: 'Show more' }).click();
  await expect(main(page).getByText('Showing 60 of 60')).toBeVisible();
});

test('details sheet: same content as the panel, an action dialog that fits, a properties edit, focus back', async ({ page }) => {
  await open(page);
  const info = infoButton(page, 'report.pdf');
  await info.click();
  await expect(sheet(page).getByRole('heading', { name: 'report.pdf' })).toBeVisible();
  await expect(sheet(page).getByRole('tab')).toHaveText(['Properties', 'Permissions', 'Versions', /^Comments/]);
  await expect(sheet(page).getByRole('list', { name: 'Document actions' }).getByRole('button', { name: 'Download', exact: true })).toBeVisible();
  const sheetBox = await box(sheet(page));
  expect(sheetBox.height).toBeGreaterThan(844 * 0.8);

  // An action's dialog fits the screen; Cancel returns to the sheet.
  const sheetMore = sheet(page).getByRole('button', { name: 'More…', exact: true });
  await sheetMore.click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Delete “report.pdf”?' });
  await expect(confirm).toBeVisible();
  const dialogBox = await box(confirm);
  expect(dialogBox.x).toBeGreaterThanOrEqual(0);
  expect(dialogBox.x + dialogBox.width).toBeLessThanOrEqual(390);
  expect(dialogBox.y + dialogBox.height).toBeLessThanOrEqual(844);
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(sheetMore).toBeFocused();

  // Edit and save the properties.
  await sheet(page).getByRole('button', { name: 'Edit properties' }).click();
  await sheet(page).getByRole('textbox', { name: /^Title/ }).fill('Final report');
  await sheet(page).getByRole('form').locator('button[type="submit"]').click();
  await expect(page.getByRole('region', { name: 'Notifications' })).toContainText('The properties of “report.pdf” were saved.');
  await expect(sheet(page).getByRole('definition').filter({ hasText: 'Final report' })).toBeVisible();

  await sheet(page).getByRole('button', { name: 'Close' }).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(info).toBeFocused();

  // The folder's own details.
  await page.getByRole('button', { name: 'Details for Demo Site' }).click();
  await expect(sheet(page).getByRole('heading', { name: 'Demo Site' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toHaveCount(0);
});

test('details sheet: closing with unsaved properties asks first', async ({ page }) => {
  await open(page);
  await infoButton(page, 'report.pdf').click();
  await sheet(page).getByRole('button', { name: 'Edit properties' }).click();
  await sheet(page).getByRole('textbox', { name: /^Title/ }).fill('Unsaved');
  const question = page.getByRole('alertdialog');

  await sheet(page).getByRole('button', { name: 'Close' }).click();
  await expect(question).toContainText('have not been saved');
  await question.getByRole('button', { name: 'Keep editing' }).click();
  // Focus is back in the sheet, so Escape reaches it.
  await expect(sheet(page).getByRole('button', { name: 'Close' })).toBeFocused();
  await expect(sheet(page).getByRole('textbox', { name: /^Title/ })).toHaveValue('Unsaved');

  await page.keyboard.press('Escape');
  await expect(question).toBeVisible();
  await question.getByRole('button', { name: 'Keep editing' }).click();
  await expect(sheet(page)).toBeVisible();

  await sheet(page).getByRole('button', { name: 'Close' }).click();
  await question.getByRole('button', { name: 'Discard changes' }).click();
  await expect(sheet(page)).toHaveCount(0);
});

test('details sheet with unsaved properties: after a scrim tap or Back and "Keep editing", focus is in the sheet and Escape asks again', async ({ page }) => {
  await open(page);
  // In-app steps first, so Back stays in the app.
  await bottomNav(page).getByRole('link', { name: 'Favourites' }).click();
  await bottomNav(page).getByRole('link', { name: 'Browse' }).click();
  await expect(heading(page)).toHaveText('Demo Site');
  await infoButton(page, 'report.pdf').click();
  await sheet(page).getByRole('button', { name: 'Edit properties' }).click();
  await sheet(page).getByRole('textbox', { name: /^Title/ }).fill('Unsaved');
  const question = page.getByRole('alertdialog');
  const focusInSheet = () => page.evaluate(() => !!document.activeElement?.closest('[role=dialog][aria-labelledby]')?.textContent?.includes('report.pdf'));

  for (const leave of ['scrim', 'back'] as const) {
    if (leave === 'scrim') await page.mouse.click(195, 30); // above the sheet
    else await page.goBack();
    await expect(question).toContainText('have not been saved');
    await question.getByRole('button', { name: 'Keep editing' }).click();
    await expect(question).toHaveCount(0);
    await expect.poll(focusInSheet, leave).toBe(true);
    await expect(sheet(page).getByRole('textbox', { name: /^Title/ })).toHaveValue('Unsaved');
    await page.keyboard.press('Escape');
    await expect(question, leave).toBeVisible();
    await question.getByRole('button', { name: 'Keep editing' }).click();
  }
  await sheet(page).getByRole('button', { name: 'Close' }).click();
  await question.getByRole('button', { name: 'Discard changes' }).click();
  await expect(sheet(page)).toHaveCount(0);
});

for (const path of ['/browse/lib?sel=report', '/search?q=annual&sel=report']) {
  test(`unsaved properties survive crossing the breakpoint both ways (${path.split('?')[0]})`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await login(page, { expired: false }, path);
    const panel = page.getByRole('complementary');
    await panel.getByRole('button', { name: 'Edit properties' }).click();
    await panel.getByRole('textbox', { name: /^Title/ }).fill('Carried over');

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(sheet(page).getByRole('textbox', { name: /^Title/ })).toHaveValue('Carried over');
    const question = page.getByRole('alertdialog');
    await page.keyboard.press('Escape');
    await expect(question).toContainText('have not been saved');
    await question.getByRole('button', { name: 'Keep editing' }).click();

    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(panel.getByRole('textbox', { name: /^Title/ })).toHaveValue('Carried over');
    await panel.getByRole('button', { name: 'Cancel' }).click();
    await expect(panel.getByRole('button', { name: 'Edit properties' })).toBeVisible();
    // Cancelled: the next layout switch brings no form back.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(sheet(page)).toHaveCount(0);
  });
}

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const detailsPanel = (page: Page) => page.getByRole('complementary', { name: 'Details' });
const puts = (state: MockState) => state.writes!.filter((w) => w.method === 'PUT');
/** An in-app navigation as React Router makes it (the leave guard holds it while it asks). */
const pushInApp = (page: Page, to: string) => page.evaluate((url) => history.pushState(history.state, '', url), to);

/** Holds report.pdf's property PUTs until the returned function is called. */
async function holdPut(page: Page) {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/nodes/report?*', async (route) => {
    if (route.request().method() === 'PUT') await held;
    await route.fallback();
  });
  return release;
}

// The details of report.pdf in either layout, and the way to open them there.
async function reportDetails(page: Page, mobile: boolean, path: '/browse' | '/search' | '/document' = '/browse') {
  if (!mobile) return detailsPanel(page);
  if (path === '/document') await page.getByRole('group', { name: 'Document actions' }).getByRole('button', { name: 'Details' }).click();
  else await infoButton(page, 'report.pdf').click();
  return sheet(page);
}

for (const size of [DESKTOP, PHONE]) {
  test(`a session that ends with unsaved properties leaves nothing to the next user (${size.width}px)`, async ({ page }) => {
    const mobile = size.width < 768;
    await page.setViewportSize(size);
    const state: MockState = { expired: false };
    await login(page, state, '/browse/lib?sel=report');
    let details = await reportDetails(page, mobile);
    await details.getByRole('button', { name: 'Edit properties' }).click();
    await details.getByRole('textbox', { name: /^Title/ }).fill('Typed by admin');
    // The session ends (any call answers 401): the login form, with no question held and at the start.
    state.expired = true;
    await details.getByRole('tab', { name: 'Versions' }).click();
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
    await expect(page).toHaveURL('/');
    await expect(page.getByRole('alertdialog')).toHaveCount(0);

    state.expired = false;
    await signIn(page, 'cora');
    await expect(page).toHaveURL(/\/browse\/lib$/);
    await expect(sheet(page)).toHaveCount(0);
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    if (!mobile) await page.getByRole('row', { name: /report\.pdf/ }).click();
    details = await reportDetails(page, mobile);
    await expect(details.getByRole('button', { name: 'Edit properties' })).toBeVisible();
    await expect(details.getByRole('textbox', { name: /^Title/ })).toHaveCount(0);
    await expect(details).not.toContainText('Typed by admin');
    // No guard left from the old session: leaving asks nothing.
    if (mobile) await details.getByRole('button', { name: 'Close' }).click();
    await main(page).getByRole('link', { name: /^Alpha/ }).click();
    await expect(page).toHaveURL(/\/browse\/alpha$/);
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    expect(puts(state)).toEqual([]);
  });
}

test('Log out with unsaved properties, Discard: signing in again brings no draft back, in either layout', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  const state: MockState = { expired: false };
  await login(page, state, '/browse/lib?sel=report');
  const panel = detailsPanel(page);
  await panel.getByRole('button', { name: 'Edit properties' }).click();
  await panel.getByRole('textbox', { name: /^Title/ }).fill('Discarded');
  await page.getByRole('button', { name: 'Log out' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard changes' }).click();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  await expect(page).toHaveURL('/');
  await signIn(page, 'admin');
  await page.getByRole('row', { name: /report\.pdf/ }).click();
  await expect(panel.getByRole('button', { name: 'Edit properties' })).toBeVisible();
  await expect(panel.getByRole('textbox', { name: /^Title/ })).toHaveCount(0);
  await page.setViewportSize(PHONE);
  await expect(heading(page)).toBeVisible();
  await expect(sheet(page)).toHaveCount(0);
  expect(puts(state)).toEqual([]);
});

for (const path of ['/browse/lib?sel=report', '/search?q=annual&sel=report', '/document/report'] as const) {
  test(`a hidden details panel opens for unsaved properties carried over from the phone layout (${path.split('?')[0]})`, async ({ page }) => {
    const state: MockState = { expired: false };
    await page.setViewportSize(DESKTOP);
    await login(page, state, path);
    await page.getByRole('button', { name: 'Hide Details' }).click();
    await expect(page.getByRole('button', { name: 'Show Details' })).toBeVisible();

    await page.setViewportSize(PHONE);
    const inSheet = await reportDetails(page, true, `/${path.split(/[/?]/)[1]}` as '/browse');
    await inSheet.getByRole('button', { name: 'Edit properties' }).click();
    await inSheet.getByRole('textbox', { name: /^Title/ }).fill('Carried over');

    await page.setViewportSize(DESKTOP);
    await expect(detailsPanel(page).getByRole('textbox', { name: /^Title/ })).toHaveValue('Carried over');
    // The guard asks; Keep editing keeps the values, Discard goes.
    const question = page.getByRole('alertdialog');
    await pushInApp(page, '/favourites');
    await expect(question).toContainText('have not been saved');
    await question.getByRole('button', { name: 'Keep editing' }).click();
    await expect(detailsPanel(page).getByRole('textbox', { name: /^Title/ })).toHaveValue('Carried over');
    await pushInApp(page, '/favourites');
    await question.getByRole('button', { name: 'Discard changes' }).click();
    await expect(page).toHaveURL(/\/favourites$/);
    expect(puts(state)).toEqual([]);
  });
}

for (const start of ['desktop', 'phone'] as const) {
  const [here, there] = start === 'desktop' ? [DESKTOP, PHONE] : [PHONE, DESKTOP];
  for (const end of ['Cancel', 'Discard', 'Save'] as const) {
    test(`a quick switch there and back, then ${end}: the next switch brings no form back (from ${start})`, async ({ page }) => {
      const state: MockState = { expired: false };
      await page.setViewportSize(here);
      await login(page, state, '/browse/lib?sel=report');
      const details = () => (page.viewportSize()!.width < 768 ? sheet(page) : detailsPanel(page));
      await reportDetails(page, start === 'phone');
      await details().getByRole('button', { name: 'Edit properties' }).click();
      await details().getByRole('textbox', { name: /^Title/ }).fill('Typed');
      await page.setViewportSize(there);
      await page.setViewportSize(here);
      await expect(details().getByRole('textbox', { name: /^Title/ })).toHaveValue('Typed');

      const question = page.getByRole('alertdialog');
      if (end === 'Cancel') await details().getByRole('button', { name: 'Cancel' }).click();
      if (end === 'Save') await details().getByRole('button', { name: 'Save' }).click();
      if (end === 'Discard') {
        await (start === 'desktop' ? page.getByRole('button', { name: 'Hide Details' }) : details().getByRole('button', { name: 'Close' })).click();
        await question.getByRole('button', { name: 'Discard changes' }).click();
      }
      if (end === 'Discard' && start === 'phone') await expect(sheet(page)).toHaveCount(0);
      else if (end !== 'Discard') await expect(details().getByRole('button', { name: 'Edit properties' })).toBeVisible();
      expect(puts(state)).toHaveLength(end === 'Save' ? 1 : 0);
      // The saved notice would lift the upload button over the last row on a phone.
      if (end === 'Save' && start === 'desktop') {
        await page.getByRole('region', { name: 'Notifications' }).getByRole('button', { name: 'Dismiss' }).click();
      }

      await page.setViewportSize(there);
      await expect(heading(page)).toBeVisible();
      await page.waitForTimeout(300);
      if (start === 'desktop') await expect(sheet(page)).toHaveCount(0);
      else {
        await expect(detailsPanel(page).getByRole('button', { name: 'Edit properties' })).toBeVisible();
        await expect(detailsPanel(page).getByRole('textbox', { name: /^Title/ })).toHaveCount(0);
      }
      await expect(question).toHaveCount(0);
      // Opened again, the details are read-only, with no typed value left (the saved one after Save).
      const again = await reportDetails(page, start === 'desktop');
      await expect(again.getByRole('button', { name: 'Edit properties' })).toBeVisible();
      await expect(again.getByRole('textbox', { name: /^Title/ })).toHaveCount(0);
      if (end !== 'Save') await expect(again).not.toContainText('Typed');
      expect(puts(state)).toHaveLength(end === 'Save' ? 1 : 0);
    });
  }

  // Save drops the carried values when it starts: the layout switching while it runs shows the item read-only.
  for (const back of [false, true]) {
    for (const answer of [200, 500]) {
      const how = `${back ? 'there and back' : 'once'}, the save answered ${answer}`;
      test(`the layout switching while saving shows the item read-only, then the outcome as a notice (${how}, from ${start})`, async ({ page }) => {
        const state: MockState = { expired: false, propertyAnswers: answer === 500 ? [{ status: 500 }] : [] };
        await page.setViewportSize(here);
        await login(page, state, '/browse/lib?sel=report');
        const details = () => (page.viewportSize()!.width < 768 ? sheet(page) : detailsPanel(page));
        await reportDetails(page, start === 'phone');
        await details().getByRole('button', { name: 'Edit properties' }).click();
        await details().getByRole('textbox', { name: /^Title/ }).fill('Typed title');
        const release = await holdPut(page);
        const sent = page.waitForRequest((r) => r.method() === 'PUT');
        await details().getByRole('button', { name: 'Save' }).click();
        await sent;

        await page.setViewportSize(there);
        if (back) {
          // The other layout shown first (its details mounted), then back.
          await expect(there === PHONE ? bottomNav(page) : detailsPanel(page)).toBeVisible();
          await page.setViewportSize(here);
        }
        const mobile = (back ? here : there) === PHONE;
        // No sheet opens by itself: there are no unsaved values to show.
        await page.waitForTimeout(300);
        if (mobile) await expect(sheet(page)).toHaveCount(0);
        const shown = await reportDetails(page, mobile);
        await expect(shown.getByRole('button', { name: 'Edit properties' })).toBeVisible();
        await expect(shown.getByRole('textbox', { name: /^Title/ })).toHaveCount(0);

        release();
        const notices = page.getByRole('region', { name: 'Notifications' });
        if (answer === 200) {
          await expect(notices).toContainText('The properties of “report.pdf” were saved.');
          await expect(shown).toContainText('Typed title');
        } else {
          await expect(notices).toContainText('The change to “report.pdf” could not be saved.');
          await expect(shown).toContainText('Annual report');
          await expect(shown).not.toContainText('Typed title');
        }
        await expect(shown.getByRole('textbox', { name: /^Title/ })).toHaveCount(0);
        expect(puts(state)).toHaveLength(1);

        // A further switch brings no form back, and leaving asks nothing.
        await page.setViewportSize(mobile ? DESKTOP : PHONE);
        await page.waitForTimeout(300);
        if (!mobile) await expect(sheet(page)).toHaveCount(0);
        else await expect(detailsPanel(page).getByRole('textbox', { name: /^Title/ })).toHaveCount(0);
        await pushInApp(page, '/favourites');
        await expect(page).toHaveURL(/\/favourites$/);
        await expect(page.getByRole('alertdialog')).toHaveCount(0);
        expect(puts(state)).toHaveLength(1);
      });
    }
  }

  test(`a save landing after its form is gone leaves a form opened since in the new layout as it is (from ${start})`, async ({ page }) => {
    const state: MockState = { expired: false };
    await page.setViewportSize(here);
    await login(page, state, '/browse/lib?sel=report');
    const details = () => (page.viewportSize()!.width < 768 ? sheet(page) : detailsPanel(page));
    await reportDetails(page, start === 'phone');
    await details().getByRole('button', { name: 'Edit properties' }).click();
    await details().getByRole('textbox', { name: /^Title/ }).fill('Typed title');
    const release = await holdPut(page);
    const sent = page.waitForRequest((r) => r.method() === 'PUT');
    await details().getByRole('button', { name: 'Save' }).click();
    await sent;

    await page.setViewportSize(there);
    const shown = await reportDetails(page, there === PHONE);
    await shown.getByRole('button', { name: 'Edit properties' }).click();
    await shown.getByRole('textbox', { name: /^Title/ }).fill('Other title');
    release();
    await expect(page.getByRole('region', { name: 'Notifications' })).toContainText('The properties of “report.pdf” were saved.');
    await expect(shown.getByRole('textbox', { name: /^Title/ })).toHaveValue('Other title');
    // Its guard still asks.
    const question = page.getByRole('alertdialog');
    await pushInApp(page, '/favourites');
    await expect(question).toContainText('have not been saved');
    await question.getByRole('button', { name: 'Keep editing' }).click();

    // Its values still carried over a switch.
    await page.setViewportSize(here);
    await expect(details().getByRole('textbox', { name: /^Title/ })).toHaveValue('Other title');
    await pushInApp(page, '/favourites');
    await expect(question).toContainText('have not been saved');
    await question.getByRole('button', { name: 'Discard changes' }).click();
    await expect(page).toHaveURL(/\/favourites$/);
    expect(puts(state)).toHaveLength(1);
  });

  test(`a save that fails keeps the form; a layout switch then carries its values (from ${start})`, async ({ page }) => {
    const state: MockState = { expired: false, propertyAnswers: [{ status: 500 }] };
    await page.setViewportSize(here);
    await login(page, state, '/browse/lib?sel=report');
    const details = () => (page.viewportSize()!.width < 768 ? sheet(page) : detailsPanel(page));
    await reportDetails(page, start === 'phone');
    await details().getByRole('button', { name: 'Edit properties' }).click();
    await details().getByRole('textbox', { name: /^Title/ }).fill('Typed title');
    await details().getByRole('button', { name: 'Save' }).click();
    await expect(details().getByRole('alert')).toContainText('may or may not have been saved');
    await expect(details().getByRole('textbox', { name: /^Title/ })).toHaveValue('Typed title');

    await page.setViewportSize(there);
    await expect(details().getByRole('textbox', { name: /^Title/ })).toHaveValue('Typed title');
    const question = page.getByRole('alertdialog');
    await pushInApp(page, '/favourites');
    await expect(question).toContainText('have not been saved');
    await question.getByRole('button', { name: 'Discard changes' }).click();
    await expect(page).toHaveURL(/\/favourites$/);
    await expect(question).toHaveCount(0);
    expect(puts(state)).toHaveLength(1);
  });

  test(`unsaved properties carried over a layout switch show on the Properties tab, also when another tab was open (from ${start})`, async ({ page }) => {
    await page.setViewportSize(here);
    await login(page, { expired: false }, '/browse/lib?sel=report');
    const details = () => (page.viewportSize()!.width < 768 ? sheet(page) : detailsPanel(page));
    await reportDetails(page, start === 'phone');
    await details().getByRole('button', { name: 'Edit properties' }).click();
    await details().getByRole('textbox', { name: /^Title/ }).fill('Typed');
    await details().getByRole('tab', { name: 'Versions' }).click();
    await expect(details().getByRole('tab', { name: 'Versions' })).toHaveAttribute('aria-selected', 'true');

    await page.setViewportSize(there);
    await expect(details().getByRole('tab', { name: 'Properties' })).toHaveAttribute('aria-selected', 'true');
    await expect(details().getByRole('textbox', { name: /^Title/ })).toHaveValue('Typed');
  });
}

test('the layout switching while the unsaved-changes question is open counts as Keep editing', async ({ page }) => {
  const state: MockState = { expired: false };
  await page.setViewportSize(DESKTOP);
  await login(page, state, '/browse/lib?sel=report');
  const panel = detailsPanel(page);
  await panel.getByRole('button', { name: 'Edit properties' }).click();
  await panel.getByRole('textbox', { name: /^Title/ }).fill('Kept');
  const question = page.getByRole('alertdialog');
  await pushInApp(page, '/favourites');
  await expect(question).toBeVisible();

  await page.setViewportSize(PHONE);
  // No question left, the navigation not made, the form with its values in the sheet.
  await expect(sheet(page).getByRole('textbox', { name: /^Title/ })).toHaveValue('Kept');
  await expect(question).toHaveCount(0);
  await expect(page).toHaveURL(/\/browse\/lib\?sel=report$/);
  await page.waitForTimeout(300);
  await expect(page).toHaveURL(/\/browse\/lib\?sel=report$/);
  // The guard is active: closing asks; Discard closes the sheet.
  await sheet(page).getByRole('button', { name: 'Close' }).click();
  await expect(question).toContainText('have not been saved');
  await question.getByRole('button', { name: 'Keep editing' }).click();
  await expect(sheet(page).getByRole('textbox', { name: /^Title/ })).toHaveValue('Kept');
  await sheet(page).getByRole('button', { name: 'Close' }).click();
  await question.getByRole('button', { name: 'Discard changes' }).click();
  await expect(sheet(page)).toHaveCount(0);
  // Discarded: nothing comes back on the next switch.
  await page.setViewportSize(DESKTOP);
  await expect(panel.getByRole('button', { name: 'Edit properties' })).toBeVisible();
  expect(puts(state)).toEqual([]);
});

test('selection: checkboxes and the selection bar, clear of the bottom navigation', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'List view' }).click();
  await page.getByRole('row', { name: /report\.pdf/ }).locator('label.check').click();
  await main(page).locator('.folder-grid > li').filter({ hasText: 'Beta' }).locator('label.check').click();
  const bar = page.getByRole('group', { name: 'Actions for the checked items' });
  await expect(bar).toContainText('2 selected');
  const barBox = await box(bar);
  const nav = await box(bottomNav(page));
  expect(barBox.y + barBox.height).toBeLessThanOrEqual(nav.y);
  await expect(bar.getByRole('button', { name: 'Download' })).toBeVisible();
  await expectTouchTargets(page);
  await bar.getByRole('button', { name: 'Clear selection' }).click();
  await expect(bar).toHaveCount(0);
});

test('upload: no FAB where the user may not create', async ({ page }) => {
  await mockBackend(page);
  await page.goto('/browse/lib');
  await signIn(page, 'rita');
  await expect(heading(page)).toHaveText('Demo Site');
  await expect(fab(page)).toHaveCount(0);
});

test('upload: the sheet names the folder and has four entries; Choose file goes through the upload queue, shown above the FAB', async ({ page }) => {
  const state: MockState = { expired: false };
  await open(page, '/browse/alpha', state);
  const fabButton = fab(page);
  await fabButton.click();
  await expect(uploadSheet(page)).toContainText('To Alpha');
  await expect(uploadSheet(page).getByRole('list').getByRole('button')).toHaveText(['Take photo', 'Photos and videos', 'Choose file', 'New folder']);
  const inputs = uploadSheet(page).locator('input[type=file]');
  await expect(inputs.nth(0)).toHaveAttribute('accept', 'image/*');
  await expect(inputs.nth(0)).toHaveAttribute('capture', 'environment');
  await expect(inputs.nth(1)).toHaveAttribute('accept', 'image/*,video/*');
  await expect(inputs.nth(1)).toHaveAttribute('multiple', '');
  await expect(inputs.nth(2)).not.toHaveAttribute('accept');
  await expect(inputs.nth(2)).toHaveAttribute('multiple', '');

  const chooser = page.waitForEvent('filechooser');
  await uploadSheet(page).getByRole('button', { name: 'Choose file' }).click();
  await (await chooser).setFiles([{ name: 'phone.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') }]);
  await expect(uploadSheet(page)).toHaveCount(0);
  const uploads = page.getByRole('region', { name: 'Uploads' });
  await expect(uploads.getByText('Uploaded', { exact: true })).toBeVisible();
  await expect(page.locator('table.doc-table, .doc-grid').getByText('phone.txt')).toBeVisible();
  expect(state.writes!.some((w) => w.path.includes('/nodes/alpha/children') && w.body?.includes('phone.txt'))).toBe(true);
  const up = await box(uploads);
  const f = await box(fabButton);
  expect(up.y + up.height).toBeLessThanOrEqual(f.y);

  // New folder opens the existing dialog; focus comes back to the FAB.
  await fabButton.click();
  await uploadSheet(page).getByRole('button', { name: 'New folder' }).click();
  const dialog = page.getByRole('dialog', { name: 'New folder' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(fabButton).toBeFocused();
});

test('favourites page: the paged favourites list', async ({ page }) => {
  const favourites = Array.from({ length: 30 }, (_, i) => `many-${i}`);
  await open(page, '/favourites', { expired: false, favourites });
  await expect(heading(page)).toHaveText('Favourites');
  await expect(main(page).getByRole('link')).toHaveCount(25);
  await expect(main(page).getByText('Showing 25 of 30')).toBeVisible();
  await main(page).getByRole('button', { name: 'Show more' }).click();
  await expect(main(page).getByRole('link')).toHaveCount(30);
  await main(page).getByRole('link', { name: 'doc-00.txt' }).click();
  await expect(page).toHaveURL(/\/document\/many-0$/);
});

test('tooltips: one opened on keyboard focus or hover is gone at once when a sheet opens', async ({ page }) => {
  await open(page, '/browse/lib', { expired: false, extraNodes: [{ ...dir('plans', 'Plans', 'lib'), description: 'About the plans.' }] });
  const tooltip = page.getByRole('tooltip');
  await page.getByRole('button', { name: 'List view' }).click();
  await page.getByRole('row', { name: /photo\.png/ }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(tooltip).toHaveText(/Draft for review/);
  // With one shown, the next opens on hover at once.
  await main(page).getByRole('link', { name: 'Plans' }).hover();
  await expect(tooltip.filter({ hasText: 'About the plans.' })).toBeVisible();
  await fab(page).click();
  await expect(uploadSheet(page)).toBeVisible();
  expect(await tooltip.count()).toBe(0);
  await page.keyboard.press('Escape');

  // A menu too.
  await page.getByRole('row', { name: /photo\.png/ }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(tooltip).toHaveText(/Draft for review/);
  await main(page).getByRole('link', { name: 'Plans' }).hover();
  await expect(tooltip.filter({ hasText: 'About the plans.' })).toBeVisible();
  await main(page).getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('menu')).toBeVisible();
  expect(await tooltip.count()).toBe(0);
});

test('the drawer\'s site filter is a 44px field with its clear button inside', async ({ page }) => {
  await open(page);
  await menuButton(page).click();
  const input = drawer(page).getByRole('searchbox', { name: 'Filter sites' });
  await input.fill('Demo');
  // Measured once the drawer has slid in.
  await expect(page.locator('[data-entering]')).toHaveCount(0);
  const field = (await input.boundingBox())!;
  const clear = (await drawer(page).getByRole('button', { name: 'Clear filter' }).boundingBox())!;
  expect(field.height).toBe(44);
  expect(field.width).toBeGreaterThan(250);
  expect(clear.y).toBeGreaterThanOrEqual(field.y);
  expect(clear.x + clear.width).toBeLessThanOrEqual(field.x + field.width + 0.5);
});
