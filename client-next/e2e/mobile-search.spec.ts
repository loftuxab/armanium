import { expect, test, type Locator, type Page } from '@playwright/test';
import { login, type MockState, setLanguage } from './helpers';
import { checkView, expectNoOverflow, expectTouchTargets } from './mobile-helpers';

// The search page in the mobile layout (below 768px): its own field with scope chips, hits as cards,
// the facets in a Filter sheet, a hit's details in a sheet.
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, timezoneId: 'UTC', locale: 'en-US' });

const main = (page: Page) => page.getByRole('main');
const heading = (page: Page) => main(page).getByRole('heading', { level: 1 });
const field = (page: Page) => main(page).getByRole('searchbox');
const scope = (page: Page) => main(page).getByRole('radiogroup', { name: /^(Search scope|Sökomfång)$/ });
const hitRows = (page: Page) => main(page).getByRole('grid').getByRole('row');
const filterButton = (page: Page) => main(page).getByRole('button', { name: /^Filter/ });
const filterSheet = (page: Page) => page.getByRole('dialog', { name: 'Filter' });
const detailsSheet = (page: Page) => page.getByRole('dialog', { name: /^(Details|Detaljer)$/ });
const bottomNav = (page: Page) => page.getByRole('navigation', { name: /^(Main navigation|Huvudnavigering)$/ });
const menuButton = (page: Page) => page.getByRole('banner').getByRole('button', { name: /^(Menu|Meny)$/ });
const drawer = (page: Page) => page.getByRole('dialog', { name: /^(Menu|Meny)$/ });
const box = async (locator: Locator) => (await locator.boundingBox())!;

async function toSwedish(page: Page) {
  await menuButton(page).click();
  await setLanguage(drawer(page), 'Svenska');
  await drawer(page).getByRole('button', { name: 'Stäng' }).click();
  await expect(drawer(page)).toHaveCount(0);
}

test('the advanced search section: closed, open, and with a form search (no overflow, touch targets, axe)', async ({ page }) => {
  await login(page, undefined, '/search');
  const toggle = main(page).getByRole('button', { name: 'Advanced search', exact: true });
  await expect(toggle).toBeVisible();
  await checkView(page);
  await toggle.click();
  await expect(main(page).getByRole('textbox', { name: 'Name' })).toBeVisible();
  await checkView(page);
  await main(page).getByRole('textbox', { name: 'Name' }).fill('report');
  await main(page).locator('.advanced-search-form').getByRole('button', { name: 'Search', exact: true }).click();
  await expect(hitRows(page).filter({ hasText: 'report.pdf' })).toBeVisible();
  // No table on a phone: its hits are the cards.
  await expect(page.getByRole('group', { name: 'Document view' }).getByRole('button', { name: 'Table view' })).toHaveCount(0);
  await checkView(page);
});

test('the advanced search section is closed after Search and for a link to a form search: the hits stay in view', async ({ page }) => {
  await login(page, undefined, '/search');
  const toggle = main(page).getByRole('button', { name: 'Advanced search', exact: true });
  const name = main(page).getByRole('textbox', { name: 'Name' });
  await toggle.click();
  await name.fill('report');
  await main(page).locator('.advanced-search-form').getByRole('button', { name: 'Search', exact: true }).click();
  await expect(hitRows(page).filter({ hasText: 'report.pdf' })).toBeVisible();
  await expect(name).toHaveCount(0);
  await expect(toggle).toBeVisible();
  await expect(heading(page)).toBeFocused();
  await expect(hitRows(page).first()).toBeInViewport({ ratio: 1 });

  await page.goto('/search?q=&type=documents&form=content&sf.name=report');
  await expect(hitRows(page).filter({ hasText: 'report.pdf' })).toBeVisible();
  await expect(name).toHaveCount(0);
  // As many as the chips: the form and its one value.
  await expect(filterButton(page)).toHaveAccessibleName('Filter 2 active');
  await expect(hitRows(page).first()).toBeInViewport({ ratio: 1 });
  // Opened by the user, it shows the search and stays open.
  await toggle.click();
  await expect(name).toHaveValue('report');
  await expect(main(page).getByRole('button', { name: 'Hide Advanced search' })).toBeFocused();
});

test.describe('views: overflow, touch targets and axe', () => {
  for (const language of ['en', 'sv'] as const) {
    test(`results, Filter sheet, details sheet, no results, no search (${language})`, async ({ page }) => {
      await login(page, undefined, '/search?q=annual&site=demo');
      if (language === 'sv') await toSwedish(page);
      await expect(hitRows(page)).toHaveCount(3);
      await checkView(page);

      await filterButton(page).click();
      await expect(filterSheet(page).getByRole('group').first()).toBeVisible();
      await checkView(page);
      await filterSheet(page).getByRole('checkbox', { name: /Adobe PDF Document/ }).click();
      await expect(filterButton(page)).toContainText('1');
      await checkView(page);
      await page.keyboard.press('Escape');

      await hitRows(page).first().getByRole('button', { name: /^(Details for|Detaljer för) report\.pdf$/ }).click();
      await expect(detailsSheet(page).getByRole('heading', { name: 'report.pdf' })).toBeVisible();
      await checkView(page);
      await page.keyboard.press('Escape');

      await page.goto('/search?q=nothingmatches');
      await expect(main(page).getByText(language === 'sv' ? /^Kontrollera stavningen/ : /^Check the spelling/)).toBeVisible();
      await checkView(page);

      await page.goto('/search');
      await expect(field(page)).toBeVisible();
      await checkView(page);
    });
  }

  for (const width of [360, 320]) {
    test(`no overflow at ${width}px, also with the root font size doubled`, async ({ page }) => {
      await page.setViewportSize({ width, height: 740 });
      await login(page, undefined, '/search?q=annual&site=demo');
      await expect(hitRows(page)).toHaveCount(3);
      for (const zoom of ['', '200%']) {
        await page.evaluate((size) => void (document.documentElement.style.fontSize = size), zoom);
        await expectNoOverflow(page);
        await filterButton(page).click();
        await expectNoOverflow(page);
        await page.keyboard.press('Escape');
      }
      await expectTouchTargets(page);
    });
  }
});

test('search page from the bottom navigation: its own field, scope chips, Search current', async ({ page }) => {
  await login(page, undefined, '/browse/lib');
  await bottomNav(page).getByRole('link', { name: 'Search' }).click();
  await expect(page).toHaveURL(/\/search$/);
  await expect(bottomNav(page).getByRole('link', { name: 'Search' })).toHaveAttribute('aria-current', 'page');
  await expect(bottomNav(page).locator('[aria-current]')).toHaveCount(1);
  // No side panels; the header's field stays in the drawer.
  await expect(page.getByRole('complementary')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Refine' })).toHaveCount(0);
  await expect(page.getByRole('banner').getByRole('search')).toHaveCount(0);

  await expect(scope(page).getByRole('radio')).toHaveText(['All sites']);
  await field(page).fill('annual');
  await field(page).press('Enter');
  await expect(page).toHaveURL(/\/search\?q=annual$/);
  await expect(heading(page)).toHaveText('3 results for “annual”');
  await expect(field(page)).toHaveValue('annual');
});

test('scope chips: the site searched and All sites, as the desktop scope control offers; a tap searches', async ({ page }) => {
  await login(page, undefined, '/search?q=annual&site=demo');
  await expect(heading(page)).toHaveText('3 results for “annual”');
  await expect(scope(page).getByRole('radio')).toHaveText(['All sites', 'Demo Site']);
  await expect(scope(page).getByRole('radio', { name: 'Demo Site' })).toBeChecked();
  await expect(field(page)).toHaveAccessibleName('Search Demo Site');
  await scope(page).getByRole('radio', { name: 'All sites' }).click();
  await expect(page).toHaveURL(/\/search\?q=annual$/);
  await expect(field(page)).toHaveAccessibleName('Search all sites');
  await expect(scope(page).getByRole('radio')).toHaveText(['All sites']);
});

test('hits are cards of at least 60px; a tap opens the document; Show more pages', async ({ page }) => {
  await login(page, undefined, '/search?q=doc');
  await expect(hitRows(page)).toHaveCount(25);
  const first = hitRows(page).first();
  expect((await box(first)).height).toBeGreaterThanOrEqual(60);
  await expect(first.locator('.chip')).toBeVisible();
  await main(page).getByRole('button', { name: 'Show more' }).click();
  await expect(hitRows(page)).toHaveCount(50);

  await page.goto('/search?q=annual');
  const report = hitRows(page).filter({ hasText: 'report.pdf' });
  await expect(report.locator('.hit-snippet mark')).toHaveText(['annual']);
  await expect(report).toContainText('Demo Site');
  await expect(report).toContainText('Modified Mar 5, 2024');
  await report.locator('.hit-name').tap();
  await expect(page).toHaveURL(/\/document\/report$/);
  await expect(heading(page)).toHaveText('report.pdf');
});

test('Filter: a sheet with the facets and quick filters, the count of filters in use, Clear and Show results', async ({ page }) => {
  await login(page, undefined, '/search?q=annual');
  await expect(heading(page)).toHaveText('3 results for “annual”');
  await expect(filterButton(page)).toHaveAccessibleName('Filter');
  await filterButton(page).click();
  const sheet = filterSheet(page);
  await expect(sheet.getByRole('group', { name: 'Quick filters' })).toBeVisible();
  await sheet.getByRole('checkbox', { name: /Adobe PDF Document/ }).click();
  await expect(sheet.getByRole('button', { name: 'Show results (1)' })).toBeVisible();
  await sheet.getByRole('checkbox', { name: 'Checked out' }).click();
  await expect(page).toHaveURL(/locked=1/);
  await sheet.getByRole('checkbox', { name: 'Checked out' }).click();
  await sheet.getByRole('button', { name: 'Show results (1)' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(filterButton(page)).toBeFocused();
  await expect(heading(page)).toHaveText('1 result for “annual”');
  await expect(filterButton(page)).toHaveAccessibleName('Filter 1 active');

  await filterButton(page).click();
  await sheet.getByRole('button', { name: 'Clear all filters' }).click();
  await expect(sheet.getByRole('button', { name: 'Show results (3)' })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Clear all filters' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(filterButton(page)).toHaveAccessibleName('Filter');
});

test('a hit\'s details open in a sheet, as in browse', async ({ page }) => {
  await login(page, undefined, '/search?q=annual');
  const info = hitRows(page).filter({ hasText: 'report.pdf' }).getByRole('button', { name: 'Details for report.pdf' });
  await info.click();
  const sheet = detailsSheet(page);
  await expect(sheet.getByRole('heading', { name: 'report.pdf' })).toBeVisible();
  await expect(sheet.getByRole('link', { name: 'Open' })).toBeVisible();
  await expect(sheet.getByRole('region', { name: 'Hits in the document' })).toBeVisible();
  await expect(page).toHaveURL(/sel=report/);
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toHaveCount(0);
  // Back in the list on the hit's row (the list's own focus rule); its Details button is two Rights away, after the user's name.
  await expect(hitRows(page).filter({ hasText: 'report.pdf' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(hitRows(page).filter({ hasText: 'report.pdf' }).getByRole('button', { name: 'Ann Author' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(info).toBeFocused();
});
