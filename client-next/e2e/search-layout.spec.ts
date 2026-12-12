import { expect, test, type Page } from '@playwright/test';
import { axe, login, setLanguage } from './helpers';

test.use({ timezoneId: 'UTC', locale: 'en-US', viewport: { width: 1280, height: 720 } });

const SEARCH = /\/search\/versions\/1\/search$/;
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const closeSearch = (page: Page) => page.getByRole('main').getByRole('link', { name: 'Close search' });
const searchbox = (page: Page) => page.getByRole('banner').getByRole('searchbox');
const refine = (page: Page) => page.getByRole('region', { name: 'Refine' });
const details = (page: Page) => page.getByRole('complementary');
const hitRows = (page: Page) => page.getByRole('main').getByRole('grid').getByRole('row');

async function inDemoSite(page: Page) {
  await login(page);
  await expect(heading(page)).toHaveText('Demo Site');
}

test.describe('Close search', () => {
  test('returns to the folder the search started from, after filters, sort and a selection', async ({ page }) => {
    await inDemoSite(page);
    await page.getByRole('main').getByRole('link', { name: 'Alpha', exact: true }).click();
    await expect(heading(page)).toHaveText('Alpha');
    await searchbox(page).fill('annual');
    await searchbox(page).press('Enter');
    await expect(heading(page)).toHaveText(/results? for “annual”/);
    // Each step waits for the page to show it, not only for the URL (written before the page renders it).
    await refine(page).getByRole('group', { name: 'File type' }).getByRole('checkbox', { name: /Adobe PDF Document/ }).click();
    await expect(page.getByRole('button', { name: /^Remove filter .*Adobe PDF Document/ })).toBeVisible();
    await page.getByRole('main').getByRole('combobox', { name: /^Sort/ }).selectOption('Name');
    await expect(page.getByRole('main').getByRole('combobox', { name: /^Sort/ })).toHaveValue('name');
    await hitRows(page).first().click();
    await expect(hitRows(page).first()).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(/sort=name&f\.fileType=.*&sel=report/);
    // A new search from the results page keeps where the first one started.
    await searchbox(page).fill('report');
    await searchbox(page).press('Enter');
    await expect(page).toHaveURL(/q=report/);

    await expect(closeSearch(page)).toHaveAttribute('href', '/browse/alpha');
    await closeSearch(page).click();
    await expect(page).toHaveURL(/\/browse\/alpha$/);
    await expect(heading(page)).toHaveText('Alpha');
    await expect(heading(page)).toBeFocused(); // the normal rule for a new page
    await expect(searchbox(page)).toHaveValue('');
  });

  test('returns to the site a quick filter was used in', async ({ page }) => {
    await inDemoSite(page);
    await page.getByRole('navigation', { name: 'Browse' }).getByRole('link', { name: 'Checked out' }).click();
    await expect(heading(page)).toHaveText('1 result');
    await page.getByRole('button', { name: 'Remove filter Checked out' }).click();
    await page.goBack();
    await expect(heading(page)).toHaveText('1 result');
    await closeSearch(page).click();
    await expect(page).toHaveURL(/\/browse\/lib$/);
    await expect(heading(page)).toHaveText('Demo Site');
  });

  test('without a known start, goes to the searched site, else to the start page', async ({ page }) => {
    await login(page, undefined, '/search?q=annual&site=demo');
    await expect(heading(page)).toHaveText(/results? for “annual”/);
    await expect(closeSearch(page)).toHaveAttribute('href', '/site/demo');
    await closeSearch(page).click();
    await expect(page).toHaveURL(/\/browse\/lib$/);
    await expect(heading(page)).toHaveText('Demo Site');
    await expect(searchbox(page)).toHaveValue('');

    await page.goto('/search?q=annual');
    await expect(closeSearch(page)).toHaveAttribute('href', '/');
    await closeSearch(page).click();
    await expect(heading(page)).toHaveText('Demo Site'); // the landing site
  });

  test('is there without a query, without results and after an error, first in the page, and translated', async ({ page }) => {
    await login(page, undefined, '/search');
    await expect(heading(page)).toHaveText('Search results');
    await expect(closeSearch(page)).toBeVisible();
    // The first stop after the skip link's target.
    await page.locator('main').focus();
    await page.keyboard.press('Tab');
    await expect(closeSearch(page)).toBeFocused();

    await page.goto('/search?q=zzqx');
    await expect(heading(page)).toHaveText('0 results for “zzqx”');
    await expect(closeSearch(page)).toBeVisible();

    await page.route(SEARCH, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }));
    await page.goto('/search?q=annual');
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(closeSearch(page)).toBeVisible();

    await setLanguage(page, 'Svenska');
    await expect(page.getByRole('main').getByRole('link', { name: 'Stäng sökning' })).toBeVisible();
  });
});

test.describe('panels stay in view while the list scrolls', () => {
  test('selecting the last hit shows its details beside it', async ({ page }) => {
    await login(page, undefined, '/search?q=doc');
    await expect(hitRows(page)).toHaveCount(25);
    await hitRows(page).last().click();
    await expect(details(page).getByRole('heading', { level: 3 })).toHaveText(/^doc-\d+\.txt$/);
    await expect(hitRows(page).last()).toBeInViewport();
    await expect(details(page).getByRole('heading', { level: 3 })).toBeInViewport();
    await expect(refine(page).getByRole('heading', { name: 'Refine' })).toBeInViewport();
    await expect(page.getByRole('banner')).toBeInViewport();
  });

  test('in browse, the end of a long folder list and the last of many documents keep the panels in view', async ({ page }) => {
    await login(page, undefined, '/browse/big');
    await expect(heading(page)).toHaveText('Big');
    const last = page.getByRole('main').getByRole('region', { name: /^Folders/ }).getByRole('link').last();
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
    await expect(details(page).getByRole('heading', { level: 3 })).toBeInViewport();
    await expect(page.getByRole('navigation', { name: 'Browse' }).getByRole('heading', { name: 'Browse' })).toBeInViewport();
    await expect(page.getByRole('banner')).toBeInViewport();

    await page.goto('/browse/alpha-deep');
    await expect(heading(page)).toHaveText('Alpha Deep');
    const rows = page.getByRole('main').getByRole('row').filter({ hasText: /doc-\d+\.txt/ });
    await expect(rows.first()).toBeVisible();
    await rows.last().click();
    const name = (await rows.last().textContent())!.match(/doc-\d+\.txt/)![0];
    await expect(details(page).getByRole('heading', { level: 3 })).toHaveText(name);
    await expect(rows.last()).toBeInViewport();
    await expect(details(page).getByRole('heading', { level: 3 })).toBeInViewport();
    await expect(page.getByRole('navigation', { name: 'Browse' }).getByRole('heading', { name: 'Browse' })).toBeInViewport();
  });

  test("the Refine panel scrolls on its own to its last facet", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 520 });
    await login(page, undefined, '/search?q=annual');
    const last = refine(page).getByRole('group').last();
    await expect(last).toHaveAccessibleName('Tags');
    await expect(last).not.toBeInViewport({ ratio: 1 });
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
    await expect(heading(page)).toBeInViewport(); // only the panel moved
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    expect(await refine(page).locator('.panel-body').evaluate((b) => b.scrollTop)).toBeGreaterThan(0);
  });

  test('at 200% zoom (640 × 360) the mobile layout applies and everything is reachable', async ({ page }) => {
    // 640px is below the 768px breakpoint: the facets and the details are in sheets, not side panels.
    await page.setViewportSize({ width: 640, height: 360 });
    await login(page, undefined, '/search?q=annual');
    await expect(heading(page)).toHaveText(/results? for “annual”/);
    await expect(refine(page)).toHaveCount(0);
    await page.getByRole('main').getByRole('button', { name: /^Filter/ }).click();
    const tags = page.getByRole('dialog', { name: 'Filter' }).getByRole('group', { name: 'Tags' });
    await tags.scrollIntoViewIfNeeded();
    await expect(tags).toBeInViewport();
    await page.keyboard.press('Escape');
    await hitRows(page).last().getByRole('button', { name: /^Details for / }).click();
    const name = page.getByRole('dialog', { name: 'Details' }).getByRole('heading', { level: 3 });
    await name.scrollIntoViewIfNeeded();
    await expect(name).toBeInViewport();
  });
});

test.describe('the document itself never scrolls', () => {
  const documentScrolls = (page: Page) =>
    page.evaluate(() => document.scrollingElement!.scrollHeight !== document.scrollingElement!.clientHeight);

  async function scrollMainToEnd(page: Page) {
    const main = page.locator('main');
    const box = (await main.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let i = 0; i < 15; i++) await page.mouse.wheel(0, 400);
    await expect.poll(() => main.evaluate((m) => Math.ceil(m.scrollTop + m.clientHeight) >= m.scrollHeight)).toBe(true);
  }

  test('a long result list of folders scrolls inside main', async ({ page }) => {
    await login(page, undefined, '/search?q=child');
    await expect(hitRows(page)).toHaveCount(25);
    // Folder hits carry visually hidden text; it must not stretch the page.
    await expect(hitRows(page).first().locator('.visually-hidden')).toHaveText('Folder');
    expect(await documentScrolls(page)).toBe(false);
    await scrollMainToEnd(page);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await expect(page.getByRole('banner')).toBeInViewport();
    expect(await documentScrolls(page)).toBe(false);
    // The keyboard way to the end of the list too.
    await hitRows(page).first().focus();
    await page.keyboard.press('End');
    await expect(hitRows(page).last()).toBeFocused();
    await expect(hitRows(page).last()).toBeInViewport();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await expect(page.getByRole('banner')).toBeInViewport();
  });

  test('a long folder list in browse scrolls inside main', async ({ page }) => {
    await login(page, undefined, '/browse/big');
    await expect(heading(page)).toHaveText('Big');
    expect(await documentScrolls(page)).toBe(false);
    await scrollMainToEnd(page);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await expect(page.getByRole('banner')).toBeInViewport();
    expect(await documentScrolls(page)).toBe(false);
  });
});

test.describe('a selection in the URL is scrolled into view', () => {
  const selectedRow = (page: Page) => page.getByRole('main').locator('[role="row"][aria-selected="true"]');

  test('on a search opened with ?sel=, and again after Back', async ({ page }) => {
    await login(page, undefined, '/search?q=doc&sort=name&sel=many-24');
    await expect(hitRows(page)).toHaveCount(25);
    await expect(selectedRow(page)).toContainText('doc-24.txt');
    await expect(selectedRow(page)).toBeInViewport();
    await expect(details(page).getByRole('heading', { level: 3 })).toHaveText('doc-24.txt');
    expect(await page.evaluate(() => document.activeElement?.getAttribute('role'))).not.toBe('row'); // focus not taken
    await closeSearch(page).click();
    await expect(heading(page)).toHaveText('Demo Site'); // left the search: the landing site
    await page.goBack(); // the landing redirect replaced its own entry
    await expect(page).toHaveURL(/sel=many-24/);
    await expect(selectedRow(page)).toContainText('doc-24.txt');
    await expect(selectedRow(page)).toBeInViewport();
  });

  test('in a folder opened with ?sel=', async ({ page }) => {
    await login(page, undefined, '/browse/alpha-deep?sel=many-49');
    await expect(heading(page)).toHaveText('Alpha Deep');
    // In a folder the current row is marked data-current; aria-selected there means checked.
    const currentRow = page.getByRole('main').locator('[role="row"][data-current]');
    await expect(currentRow).toContainText('doc-49.txt');
    await expect(currentRow).toBeInViewport();
    expect(await page.evaluate(() => document.activeElement?.getAttribute('role'))).not.toBe('row');
  });
});

test('a new page opens at its top, also after a long list was scrolled down', async ({ page }) => {
  await login(page, undefined, '/browse/big');
  await expect(heading(page)).toHaveText('Big');
  const main = page.locator('main');
  const scrollDown = async () => {
    await main.evaluate((m) => (m.scrollTop = m.scrollHeight));
    expect(await main.evaluate((m) => m.scrollTop)).toBeGreaterThan(200);
  };
  // Both pages are long and already loaded once, so neither opens at the top just by being short at first.
  await searchbox(page).fill('doc');
  await searchbox(page).press('Enter');
  await expect(hitRows(page)).toHaveCount(25);
  await closeSearch(page).click();
  await expect(heading(page)).toHaveText('Big');

  await scrollDown();
  await searchbox(page).fill('doc');
  await searchbox(page).press('Enter');
  await expect(hitRows(page)).toHaveCount(25);
  await expect(closeSearch(page)).toBeInViewport();
  expect(await main.evaluate((m) => m.scrollTop)).toBe(0);

  await scrollDown();
  await closeSearch(page).click();
  await expect(heading(page)).toHaveText('Big');
  await expect(page.getByRole('main').getByRole('list').first()).toBeInViewport(); // the breadcrumb, above the h1
  expect(await main.evaluate((m) => m.scrollTop)).toBe(0);
});

test('document view switch: list, grid and large preview; the choice survives a reload', async ({ page }) => {
  await login(page, undefined, '/search?q=annual');
  const view = page.getByRole('group', { name: 'Document view' });
  const list = view.getByRole('button', { name: 'List view' });
  const grid = view.getByRole('button', { name: 'Grid view' });
  const preview = view.getByRole('button', { name: 'Large preview' });
  await expect(list).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('main').locator('.hit-list')).toBeVisible();

  await grid.click();
  await expect(grid).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('main').locator('.hit-grid')).toBeVisible();
  await expect(page.getByRole('main').locator('.hit-list')).toHaveCount(0);

  await page.reload();
  await expect(grid).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('main').locator('.hit-grid')).toBeVisible();

  await preview.click();
  await expect(preview).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('main').locator('.preview-view')).toBeVisible();
  await expect(page.getByRole('main').getByRole('button', { name: 'Previous document' })).toBeVisible();

  await list.click();
  await expect(list).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('main').locator('.hit-list')).toBeVisible();
});

for (const language of ['en', 'sv'] as const) {
  test(`axe finds nothing on a long result list and a long folder list (${language})`, async ({ page }) => {
    await login(page, undefined, '/search?q=doc');
    if (language === 'sv') await setLanguage(page, 'Svenska');
    await hitRows(page).last().click();
    await expect(details(page).getByRole('heading', { level: 3 })).toBeInViewport();
    await expect(page.getByRole('main').getByRole('link', { name: language === 'sv' ? 'Stäng sökning' : 'Close search' })).toBeVisible();
    expect((await axe(page)).violations).toEqual([]);

    await page.goto('/browse/alpha-deep');
    await expect(heading(page)).toHaveText('Alpha Deep');
    await page.getByRole('main').getByRole('row').filter({ hasText: /doc-\d+\.txt/ }).last().click();
    await expect(details(page).getByRole('heading', { level: 3 })).toBeInViewport();
    expect((await axe(page)).violations).toEqual([]);
  });
}
