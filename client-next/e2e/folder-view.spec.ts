import { expect, test, type Page } from './test';
import { axe, dir, login, type MockState } from './helpers';
import { expectNoOverflow } from './mobile-helpers';

// The two views of the Folders section: compact cards (default) and a table.
test.use({ timezoneId: 'UTC', locale: 'en-US' });

const LONG = 'A'.repeat(120);
const state = (): MockState => ({ expired: false, extraNodes: [dir('long', LONG, 'lib')] });

const main = (page: Page) => page.getByRole('main');
const folderSwitch = (page: Page) => page.getByRole('group', { name: 'Folder view' });
const listButton = (page: Page) => folderSwitch(page).getByRole('button', { name: 'Folder list' });
const compactButton = (page: Page) => folderSwitch(page).getByRole('button', { name: 'Compact folders' });
const table = (page: Page) => main(page).getByRole('table', { name: 'Folders' });
const cards = (page: Page) => main(page).locator('ul.folder-grid');
// The page itself does not scroll sideways (the document table scrolls inside its own wrapper when it is narrower than 640px).
const expectNoPageScroll = async (page: Page) =>
  expect(await page.evaluate(() => [document.documentElement, document.querySelector('#main')!].map((el) => el.scrollWidth - el.clientWidth))).toEqual([0, 0]);
const bar = (page: Page) => page.getByRole('group', { name: 'Actions for the checked items' });

test('switch to the list and back; the choice survives a reload', async ({ page }) => {
  await login(page, state());
  await expect(cards(page)).toBeVisible();
  await expect(table(page)).toHaveCount(0);
  await expect(compactButton(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(listButton(page)).toHaveAttribute('aria-pressed', 'false');
  // The document switch is a group of its own, still on its list view.
  await expect(page.getByRole('group', { name: 'Document view' }).getByRole('button', { name: 'List view' })).toHaveAttribute('aria-pressed', 'true');

  await listButton(page).click();
  await expect(table(page)).toBeVisible();
  await expect(cards(page)).toHaveCount(0);
  await expect(listButton(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(table(page).getByRole('columnheader')).toHaveText(['Select', 'Type', 'Name', 'Modified', 'Actions']);
  await expect(table(page).locator('tbody tr')).toHaveCount(4);
  await expect(table(page).getByRole('link')).toHaveText([LONG, 'Alpha', 'Beta', 'Big']);

  await page.reload();
  await expect(table(page)).toBeVisible();
  await expect(listButton(page)).toHaveAttribute('aria-pressed', 'true');

  await compactButton(page).click();
  await expect(cards(page)).toBeVisible();
  await expect(table(page)).toHaveCount(0);
  await page.reload();
  await expect(cards(page)).toBeVisible();
});

test('a folder link in the list opens the folder; the current folder is marked', async ({ page }) => {
  await login(page, state(), '/browse/lib?sel=beta');
  await listButton(page).click();
  const row = table(page).getByRole('row', { name: /Beta/ });
  await expect(row).toHaveAttribute('data-current', 'true');
  await expect(row.getByRole('link')).toHaveAttribute('aria-current', 'true');
  await table(page).getByRole('link', { name: 'Alpha', exact: true }).click();
  await expect(page).toHaveURL(/\/browse\/alpha$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Alpha');
});

test('checking a folder in the list shows the selection bar', async ({ page }) => {
  await login(page, state());
  await listButton(page).click();
  await expect(bar(page)).toHaveCount(0);
  await table(page).locator('label.check').filter({ has: page.getByRole('checkbox', { name: 'Select Beta' }) }).click();
  await expect(bar(page)).toContainText('1 selected');
  await expect(table(page).getByRole('row', { name: /Beta/ })).toHaveAttribute('data-selected', 'true');
  await expect(page).toHaveURL(/\/browse\/lib$/);
  await bar(page).getByRole('button', { name: 'Clear selection' }).click();
  await expect(bar(page)).toHaveCount(0);
  await expect(table(page).getByRole('row', { name: /Beta/ })).not.toHaveAttribute('data-selected', /.*/);
});

test('Clear selection in the list puts focus on a folder link, not on the page', async ({ page }) => {
  // Big has folders only: no document row to take focus.
  await login(page, state(), '/browse/big');
  await listButton(page).click();
  await table(page).locator('label.check').filter({ has: page.getByRole('checkbox', { name: 'Select Child 01' }) }).click();
  await bar(page).getByRole('button', { name: 'Clear selection' }).click();
  await expect(bar(page)).toHaveCount(0);
  await expect(table(page).getByRole('link', { name: 'Child 00', exact: true })).toBeFocused();
});

test('deleting a folder from its row menu puts focus on the next folder link', async ({ page }) => {
  await login(page, state());
  await listButton(page).click();
  await table(page).getByRole('button', { name: 'More actions for Alpha', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(table(page).getByRole('link')).toHaveText([LONG, 'Beta', 'Big']);
  await expect(table(page).getByRole('link', { name: 'Beta', exact: true })).toBeFocused();
});

test('the list pages with Show more', async ({ page }) => {
  await login(page, state(), '/browse/big');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Big');
  await listButton(page).click();
  await expect(table(page).locator('tbody tr')).toHaveCount(50);
  await main(page).getByRole('button', { name: 'Show more' }).click();
  await expect(table(page).locator('tbody tr')).toHaveCount(60);
});

test('axe: the list view', async ({ page }) => {
  await login(page, state());
  await listButton(page).click();
  await expect(table(page)).toBeVisible();
  expect((await axe(page)).violations).toEqual([]);
});

test('a very long folder name is cut inside its card, the menu and checkbox stay in place', async ({ page }) => {
  await login(page, state());
  const card = main(page).locator('ul.folder-grid > li').filter({ has: page.getByRole('link', { name: LONG }) });
  await expect(card).toBeVisible();
  const [li, name, menu, check] = await Promise.all([
    card.boundingBox(),
    card.locator('.doc-name-text').boundingBox(),
    card.getByRole('button', { name: /^More actions for/ }).boundingBox(),
    card.locator('label.check').boundingBox(),
  ]);
  expect(name!.x + name!.width).toBeLessThanOrEqual(li!.x + li!.width);
  expect(menu!.x + menu!.width).toBeLessThanOrEqual(li!.x + li!.width);
  expect(name!.x + name!.width).toBeLessThanOrEqual(menu!.x);
  expect(check!.x).toBeGreaterThanOrEqual(li!.x);
  expect(check!.x + check!.width).toBeLessThanOrEqual(name!.x);
  await expectNoPageScroll(page);
});

test('a very long folder name does not widen the page in the list', async ({ page }) => {
  await login(page, state());
  await listButton(page).click();
  await expect(table(page).getByRole('link', { name: LONG })).toBeVisible();
  await expectNoPageScroll(page);
  // Cut with an ellipsis in its cell: the folder table does not scroll either.
  const link = await table(page).getByRole('link', { name: LONG }).boundingBox();
  const wrap = await table(page).locator('xpath=..').boundingBox();
  expect(link!.x + link!.width).toBeLessThanOrEqual(wrap!.x + wrap!.width);
  expect(await table(page).locator('xpath=..').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('there is no folder switch and the folders are cards, whatever was chosen', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('armanium.browse.folderView', 'list'));
    await login(page, state());
    await expect(cards(page)).toBeVisible();
    await expect(folderSwitch(page)).toHaveCount(0);
    await expect(main(page).getByRole('table', { name: 'Folders' })).toHaveCount(0);
    await expectNoOverflow(page);
    // The stored choice is real: on a wide screen the same page shows the list.
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(table(page)).toBeVisible();
  });
});
