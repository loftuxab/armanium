import { expect, test, type Locator, type Page } from '@playwright/test';
import { login, mockBackend, panelMenuItems, signIn, type MockState, setLanguage } from './helpers';
import { checkView, expectNoOverflow, expectTouchTargets, focusRingContrast } from './mobile-helpers';

// The document page in the mobile layout (below 768px): full-width preview, Back, the bar with Download,
// Favourite, Details and More, the details in a sheet.
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, timezoneId: 'UTC', locale: 'en-US' });

const main = (page: Page) => page.getByRole('main');
const heading = (page: Page) => main(page).getByRole('heading', { level: 1 });
const bar = (page: Page) => page.getByRole('group', { name: /^(Document actions|Dokumentåtgärder)$/ });
const more = (page: Page) => bar(page).getByRole('button', { name: /^(More|Mer)…$/ });
const info = (page: Page) => bar(page).getByRole('button', { name: /^(Details|Detaljer)$/ });
const sheet = (page: Page) => page.getByRole('dialog', { name: /^(Details|Detaljer)$/ });
const menu = (page: Page) => page.getByRole('menu');
const preview = (page: Page) => page.getByRole('region', { name: /^(Preview|Förhandsvisning)$/ });
const menuButton = (page: Page) => page.getByRole('banner').getByRole('button', { name: /^(Menu|Meny)$/ });
const drawer = (page: Page) => page.getByRole('dialog', { name: /^(Menu|Meny)$/ });
const box = async (locator: Locator) => (await locator.boundingBox())!;

async function open(page: Page, path = '/document/report', state?: MockState) {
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
    test(`PDF, More menu, details sheet (each tab), image, no preview (${language})`, async ({ page }) => {
      await open(page);
      if (language === 'sv') await toSwedish(page);
      await expect(page.locator('.textLayer').first()).toContainText('Fixture page 1');
      await checkView(page);

      await more(page).click();
      await expect(menu(page)).toBeVisible();
      await checkView(page);
      await page.keyboard.press('Escape');

      await info(page).click();
      await expect(sheet(page)).toBeVisible();
      for (const tab of await sheet(page).getByRole('tab').all()) {
        await tab.click();
        await expect(tab).toHaveAttribute('aria-selected', 'true');
        await expect(sheet(page).getByRole('tabpanel')).toBeVisible();
        await checkView(page);
      }
      await page.keyboard.press('Escape');
      await expect(sheet(page)).toHaveCount(0);

      await page.goto('/document/photo');
      await expect(preview(page).getByRole('img')).toBeVisible();
      await checkView(page);

      await page.goto('/document/budget');
      await expect(preview(page).getByRole('button', { name: /^(Download|Ladda ner)$/ })).toBeVisible();
      await checkView(page);
    });
  }

  for (const width of [360, 320]) {
    test(`no overflow at ${width}px, also with the root font size doubled`, async ({ page }) => {
      await page.setViewportSize({ width, height: 740 });
      await open(page);
      await expect(page.locator('.textLayer').first()).toContainText('Fixture page 1');
      for (const zoom of ['', '200%']) {
        await page.evaluate((size) => void (document.documentElement.style.fontSize = size), zoom);
        await expectNoOverflow(page);
        await more(page).click();
        await expect(menu(page)).toBeVisible();
        await expectNoOverflow(page);
        await page.keyboard.press('Escape');
        await expect(menu(page)).toHaveCount(0);
        await info(page).click();
        await expect(sheet(page).getByRole('tab', { name: /^Comments \(\d+\)$/ })).toBeVisible();
        await expectNoOverflow(page);
        await expectTouchTargets(page);
        await page.keyboard.press('Escape');
        await expect(sheet(page)).toHaveCount(0);
      }
      await expectTouchTargets(page);
    });
  }
});

test('focus rings stand out (3:1) on the dark page, the light toolbar, the bar and the message card', async ({ page }) => {
  await open(page);
  await expect(page.locator('.textLayer').first()).toContainText('Fixture page 1');
  const controls = {
    back: main(page).getByRole('link', { name: /^Back to / }),
    next: preview(page).getByRole('button', { name: 'Next page' }),
    pageField: preview(page).getByRole('textbox', { name: 'Page' }),
    pages: page.locator('.pdf-container'),
    download: bar(page).getByRole('button', { name: 'Download', exact: true }),
    favourite: bar(page).getByRole('button', { name: 'Favourite' }),
    more: more(page),
  };
  for (const [name, control] of Object.entries(controls)) {
    expect.soft(await focusRingContrast(page, control), name).toBeGreaterThanOrEqual(3);
  }
  await page.goto('/document/budget');
  const card = preview(page).getByRole('button', { name: 'Download', exact: true });
  await expect(card).toBeVisible();
  expect(await focusRingContrast(page, card)).toBeGreaterThanOrEqual(3);
});

test('the preview takes the full width and the height between the name and the bar; the bar replaces the bottom navigation', async ({ page }) => {
  await open(page);
  // No side panels, no bottom navigation: the bar is at the bottom of the screen.
  await expect(page.getByRole('complementary')).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toHaveCount(0);
  await expect(bar(page).getByRole('link')).toHaveCount(0);
  await expect(bar(page).getByRole('button')).toHaveText(['Download', 'Favourite', 'Details', 'More…']);
  const barBox = await box(bar(page));
  expect(barBox.y + barBox.height).toBeCloseTo(844, 0);

  const previewBox = await box(preview(page));
  const head = await box(heading(page));
  expect(previewBox.x).toBe(0);
  expect(previewBox.width).toBe(390);
  expect(previewBox.y).toBeGreaterThanOrEqual(head.y + head.height);
  expect(previewBox.y + previewBox.height).toBeCloseTo(barBox.y, 0);
  // A dark backdrop.
  expect(await main(page).evaluate((m) => getComputedStyle(m).backgroundColor)).toBe('rgb(30, 35, 42)');

  // The pager of a multi-page PDF.
  await expect(preview(page).getByText('of 3')).toBeVisible();
  await preview(page).getByRole('button', { name: 'Next page' }).click();
  await expect(preview(page).getByRole('textbox', { name: 'Page' })).toHaveValue('2');

  // Download saves the content.
  const download = page.waitForEvent('download');
  await bar(page).getByRole('button', { name: 'Download', exact: true }).click();
  expect((await download).suggestedFilename()).toBe('report.pdf');
});

test('header: Back to the folder and the name, cut off with the whole name for assistive technology', async ({ page }) => {
  const long = 'A very long document name that does not fit on one line of a phone screen at all.pdf';
  await open(page, '/document/long', {
    expired: false,
    extraNodes: [{ id: 'long', name: long, parentId: 'alpha', isFolder: false, mime: 'application/pdf', size: 10, version: '1.0' }],
  });
  await expect(heading(page)).toHaveText(long);
  const h = heading(page);
  expect(await h.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  expect((await box(h)).height).toBeLessThan(30);
  await expect(main(page).getByRole('navigation', { name: 'Breadcrumb' })).toHaveCount(0);
  await expect(main(page).getByRole('link', { name: 'Show in folder' })).toHaveCount(0);

  const back = main(page).getByRole('link', { name: 'Back to Alpha' });
  await back.click();
  await expect(page).toHaveURL(/\/browse\/alpha\?sel=long$/);
  await expect(heading(page)).toHaveText('Alpha');
  // The bottom navigation is back, with Browse current.
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(nav.getByRole('link', { name: 'Browse' })).toHaveAttribute('aria-current', 'page');
  await expect(nav.locator('[aria-current]')).toHaveCount(1);
});

for (const user of ['admin', 'rita']) {
  test(`More offers what the desktop page offers for the document and the user, and no more (${user})`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockBackend(page);
    await page.goto('/document/report');
    await signIn(page, user);
    const panel = page.getByRole('complementary');
    const quick = panel.getByRole('list', { name: 'Document actions' });
    await expect(quick.getByRole('button', { name: 'Download', exact: true })).toBeVisible();
    await expect(panel.getByText('Annual report')).toBeVisible();
    // The panel keeps Download as a link; the rest is in its More menu.
    const desktop = (await panelMenuItems(page)) ?? [];
    if (await panel.getByRole('button', { name: 'Edit properties' }).count()) desktop.unshift('Edit properties');
    if (await main(page).getByRole('link', { name: 'Show in folder' }).count()) desktop.push('Show in folder');
    expect(desktop).toEqual(
      user === 'admin' ? ['Edit properties', 'Check out', 'Upload new version', 'Copy to…', 'Move to…', 'Delete', 'Show in folder'] : ['Copy to…', 'Show in folder'],
    );

    await page.setViewportSize({ width: 390, height: 844 });
    await more(page).click();
    await expect(menu(page).getByRole('menuitem').last()).toHaveText('Show in folder');
    expect(await menu(page).getByRole('menuitem').allTextContents()).toEqual(desktop);
    await page.keyboard.press('Escape');
    await expect(menu(page)).toHaveCount(0);
    await expect(more(page)).toBeFocused();
  });
}

test('More: an action dialog fits the screen and focus comes back; Show in folder; Edit properties opens the form', async ({ page }) => {
  await open(page);
  await more(page).click();
  await menu(page).getByRole('menuitem', { name: 'Delete' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Delete “report.pdf”?' });
  await expect(confirm).toBeVisible();
  const d = await box(confirm);
  expect(d.x).toBeGreaterThanOrEqual(0);
  expect(d.x + d.width).toBeLessThanOrEqual(390);
  expect(d.y + d.height).toBeLessThanOrEqual(844);
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(more(page)).toBeFocused();

  await more(page).click();
  await menu(page).getByRole('menuitem', { name: 'Edit properties' }).click();
  await expect(sheet(page)).toBeVisible();
  await expect(sheet(page).getByRole('tab', { name: 'Properties' })).toHaveAttribute('aria-selected', 'true');
  const title = sheet(page).getByRole('textbox', { name: /^Title/ });
  await expect(title).toHaveValue('Annual report');
  await title.fill('Final report');
  await sheet(page).getByRole('form').locator('button[type="submit"]').click();
  await expect(page.getByRole('region', { name: 'Notifications' })).toContainText('The properties of “report.pdf” were saved.');
  await expect(sheet(page).getByRole('definition').filter({ hasText: 'Final report' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toHaveCount(0);

  await more(page).click();
  await menu(page).getByRole('menuitem', { name: 'Show in folder' }).click();
  await expect(page).toHaveURL(/\/browse\/lib\?sel=report$/);
});

test('Favourite toggles the document as a favourite', async ({ page }) => {
  const state: MockState = { expired: false };
  await open(page, '/document/report', state);
  const favourite = bar(page).getByRole('button', { name: 'Favourite' });
  await expect(favourite).toHaveAttribute('aria-pressed', 'false');
  await favourite.click();
  await expect(favourite).toHaveAttribute('aria-pressed', 'true');
  expect(state.favourites).toContain('report');
  await favourite.click();
  await expect(favourite).toHaveAttribute('aria-pressed', 'false');
  expect(state.favourites).not.toContain('report');
});

test('details sheet: the panel content; closing with unsaved properties asks; the page behind is out of reach', async ({ page }) => {
  await open(page);
  await info(page).click();
  await expect(sheet(page).getByRole('heading', { name: 'report.pdf' })).toBeVisible();
  await expect(sheet(page).getByRole('tab')).toHaveText(['Properties', 'Permissions', 'Versions', /^Comments/]);
  await sheet(page).getByRole('button', { name: 'Edit properties' }).click();
  await sheet(page).getByRole('textbox', { name: /^Title/ }).fill('Unsaved');
  // Back, the menu (drawer) and the bar are behind the modal sheet: only closing it leads there, and that asks.
  for (const behind of [main(page).getByRole('link', { name: /^Back to/ }), menuButton(page), more(page)]) {
    expect(await behind.evaluate((el) => !!el.closest('[inert], [aria-hidden=true]'))).toBe(true);
  }
  const question = page.getByRole('alertdialog');
  await page.keyboard.press('Escape');
  await expect(question).toContainText('have not been saved');
  await question.getByRole('button', { name: 'Keep editing' }).click();
  await expect(sheet(page).getByRole('textbox', { name: /^Title/ })).toHaveValue('Unsaved');
  await sheet(page).getByRole('button', { name: 'Close' }).click();
  await question.getByRole('button', { name: 'Discard changes' }).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(info(page)).toBeFocused();
});

test('unsaved properties survive crossing the breakpoint both ways: the form stays open with the values, the guard still asks', async ({ page }) => {
  const puts: string[] = [];
  page.on('request', (r) => r.method() === 'PUT' && puts.push(r.url()));
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  const panel = page.getByRole('complementary');
  await panel.getByRole('button', { name: 'Edit properties' }).click();
  await panel.getByRole('textbox', { name: /^Title/ }).fill('Carried over');

  await page.setViewportSize({ width: 700, height: 844 });
  await expect(sheet(page).getByRole('textbox', { name: /^Title/ })).toHaveValue('Carried over');
  const question = page.getByRole('alertdialog');
  await page.keyboard.press('Escape');
  await expect(question).toContainText('have not been saved');
  await question.getByRole('button', { name: 'Keep editing' }).click();
  await sheet(page).getByRole('textbox', { name: /^Title/ }).fill('Carried back');

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(sheet(page)).toHaveCount(0);
  await expect(panel.getByRole('textbox', { name: /^Title/ })).toHaveValue('Carried back');
  await main(page).getByRole('link', { name: 'Show in folder' }).click();
  await expect(question).toContainText('have not been saved');
  await question.getByRole('button', { name: 'Discard changes' }).click();
  await expect(page).toHaveURL(/\/browse\//);
  expect(puts).toEqual([]);
});

test('details sheet: the open tab is kept across a language switch', async ({ page }) => {
  await open(page);
  await info(page).click();
  await sheet(page).getByRole('tab', { name: 'Versions' }).click();
  await page.keyboard.press('Escape');
  await toSwedish(page);
  await expect(bar(page)).toBeVisible();
  await info(page).click();
  await expect(sheet(page).getByRole('tab', { name: 'Versioner' })).toHaveAttribute('aria-selected', 'true');
});

test('a document that is not found keeps the bottom navigation', async ({ page }) => {
  await login(page, undefined, '/document/gone');
  await expect(page.getByRole('alert')).toContainText('Not found or no access');
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
  await expect(bar(page)).toHaveCount(0);
});
