import { expect, test, type Locator } from '@playwright/test';
import { axe, login, panelAction } from './helpers';

const tree = (page: import('@playwright/test').Page) => page.getByRole('tree', { name: 'Folders' });
const item = (page: import('@playwright/test').Page, name: string) =>
  tree(page).getByRole('treeitem', { name, exact: true });
const chevron = (treeitem: Locator) => treeitem.locator('.tree-chevron');

test('landing on / redirects into the first site document library', async ({ page }) => {
  await login(page);
  await expect(page).toHaveURL(/\/browse\/lib$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Demo Site');
  await expect(page).toHaveTitle(/^Demo Site – /);
  // Site title and description in the header, not the site id.
  const banner = page.getByRole('banner');
  await expect(banner).toContainText('Demo Site');
  await expect(banner).not.toContainText(/\bdemo\b/);
  await expect(banner).toContainText('A sample site');
});

test('a user without sites sees an empty state', async ({ page }) => {
  // Shared Files and My Files off: with one of them on, the start page opens it instead (roots.spec.ts).
  await page.context().route('**/app.config.json', (route) => route.fulfill({ json: { roots: { sharedFiles: false, myFiles: false } } }));
  await login(page, { expired: false, sites: [] });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('No sites');
  await expect(page.getByRole('navigation', { name: 'Browse' })).toContainText('You are not a member of any site.');
});

test('the left panel shows sites, the folder tree and favourites', async ({ page }) => {
  await login(page);
  const nav = page.getByRole('navigation', { name: 'Browse' });
  await expect(nav.getByRole('link', { name: /Demo Site/ })).toHaveAttribute('aria-current', 'true');
  await expect(nav.getByRole('link', { name: /Zeta Site/ })).not.toHaveAttribute('aria-current', /.*/);
  for (const name of ['Alpha', 'Beta', 'Big']) await expect(item(page, name)).toBeVisible();
  // Favourites start collapsed, and the state survives a reload.
  const toggle = nav.getByRole('button', { name: /Favourites/ });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(nav.getByRole('link', { name: 'Beta' })).toHaveAttribute('href', /\/browse\/beta$/);
  await expect(nav.getByRole('link', { name: 'notes.txt' })).toHaveAttribute('href', /\/document\/notes$/);
  await page.reload();
  await expect(nav.getByRole('button', { name: /Favourites/ })).toHaveAttribute('aria-expanded', 'true');
});

test('favourites show an empty state', async ({ page }) => {
  await login(page, { expired: false, favourites: [] });
  const nav = page.getByRole('navigation', { name: 'Browse' });
  await nav.getByRole('button', { name: /Favourites/ }).click();
  await expect(nav).toContainText('No favourites yet.');
});

test('favourites load a page at a time; Show more loads the rest, announces it and keeps focus; removing one updates the list', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (r) => r.url().includes('/people/-me-/favorites') && r.url().includes('target%2Ffile') && requests.push(new URL(r.url()).search));
  await login(page, { expired: false, favourites: Array.from({ length: 30 }, (_, i) => `big-${i}`) });
  const nav = page.getByRole('navigation', { name: 'Browse' });
  const toggle = nav.getByRole('button', { name: /Favourites/ });
  await expect(toggle).toContainText('30');
  await toggle.click();
  const favourites = nav.getByRole('region', { name: /Favourites/ });
  await expect(favourites.getByRole('link')).toHaveCount(25);
  await expect(favourites.getByRole('status')).toHaveText('Showing 25 of 30');
  expect(requests[0]).toContain('skipCount=0&maxItems=25');
  expect((await axe(page)).violations).toEqual([]);

  await favourites.getByRole('button', { name: 'Show more' }).click();
  await expect(favourites.getByRole('link')).toHaveCount(30);
  expect(requests.some((q) => q.includes('skipCount=25'))).toBe(true);
  await expect(favourites.getByRole('button', { name: 'Show more' })).toHaveCount(0);
  await expect(favourites.getByRole('status')).toHaveText('Showing 30 of 30');
  await expect(favourites.getByRole('status')).toBeFocused();

  // The star on an item still updates the list (the loaded pages are fetched again).
  await favourites.getByRole('link', { name: 'Folder Child 00' }).click();
  await page.getByRole('complementary').getByRole('button', { name: 'Favourite', exact: true, pressed: true }).click();
  await expect(favourites.getByRole('link')).toHaveCount(29);
  await expect(favourites.getByRole('status')).toHaveText('Showing 29 of 29');
  await expect(toggle).toContainText('29');
});

test('expanding a tree folder requests and shows its children', async ({ page }) => {
  await login(page);
  const alpha = item(page, 'Alpha');
  await expect(alpha).toHaveAttribute('aria-expanded', 'false');
  const request = page.waitForRequest((r) => /\/nodes\/alpha\/children/.test(r.url()));
  await chevron(alpha).click();
  await request;
  await expect(alpha).toHaveAttribute('aria-expanded', 'true');
  await expect(item(page, 'Alpha One')).toHaveAttribute('aria-level', '2');
  // The collapsed folder's children are not shown (and the file notes.txt is not a folder).
  await chevron(alpha).click();
  await expect(item(page, 'Alpha One')).toHaveCount(0);
});

test('"Show more" loads the next page of a long folder', async ({ page }) => {
  await login(page);
  await chevron(item(page, 'Big')).click();
  await expect(tree(page).getByRole('treeitem', { name: /^Child / })).toHaveCount(50);
  await tree(page).getByRole('treeitem', { name: 'Show more' }).click();
  await expect(tree(page).getByRole('treeitem', { name: /^Child / })).toHaveCount(60);
  await expect(tree(page).getByRole('treeitem', { name: 'Show more' })).toHaveCount(0);
});

test('a folder or document that fails to load does not keep the previous title', async ({ page }) => {
  const goInApp = (path: string) => page.evaluate((p) => {
    history.pushState({}, '', p);
    dispatchEvent(new PopStateEvent('popstate'));
  }, path);
  await login(page, undefined, '/browse/alpha');
  await expect(page).toHaveTitle(/^Alpha – /);
  await goInApp('/browse/no-such-folder');
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('Alpha');
  await expect(page).toHaveTitle('Armanium');

  await page.goto('/document/report');
  await expect(page).toHaveTitle(/^report\.pdf – /);
  await goInApp('/document/no-such-document');
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('report.pdf');
  await expect(page).toHaveTitle('Armanium');
});

test('activating a tree folder updates the URL, breadcrumb, heading and focus', async ({ page }) => {
  await login(page);
  await item(page, 'Alpha').click();
  await expect(page).toHaveURL(/\/browse\/alpha$/);
  const h1 = page.getByRole('heading', { level: 1 });
  await expect(h1).toHaveText('Alpha');
  await expect(h1).toBeFocused();
  await expect(page).toHaveTitle(/^Alpha – /);
  const crumbs = page.getByRole('navigation', { name: 'Breadcrumb' });
  await expect(crumbs.getByRole('link', { name: 'Demo Site' })).toHaveAttribute('href', /\/browse\/lib$/);
  await expect(crumbs.locator('[aria-current="page"]')).toHaveText('Alpha');
  await expect(item(page, 'Alpha')).toHaveAttribute('aria-current', 'page');
  // The breadcrumb navigates back.
  await crumbs.getByRole('link', { name: 'Demo Site' }).click();
  await expect(page).toHaveURL(/\/browse\/lib$/);
  await expect(h1).toHaveText('Demo Site');
});

test('a direct load of a nested folder URL expands its ancestors', async ({ page }) => {
  await login(page, undefined, '/browse/alpha-deep');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Alpha Deep');
  await expect(item(page, 'Alpha')).toHaveAttribute('aria-expanded', 'true');
  await expect(item(page, 'Alpha One')).toHaveAttribute('aria-expanded', 'true');
  await expect(item(page, 'Alpha Deep')).toHaveAttribute('aria-current', 'page');
  // Loading the page must not move focus.
  await expect(page.locator('body')).toBeFocused();
  const crumbs = page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('listitem');
  await expect(crumbs).toHaveText(['Demo Site', 'Alpha', 'Alpha One', 'Alpha Deep']);
});

test('an unknown folder shows the not-found state with a way back', async ({ page }) => {
  await login(page, undefined, '/browse/nope');
  await expect(page.getByRole('alert')).toContainText('Not found or no access');
  await page.getByRole('link', { name: 'Back to the start page' }).click();
  await expect(page).toHaveURL(/\/browse\/lib$/);
});

test('choosing a site goes to its library and / returns there next time', async ({ page }) => {
  await login(page);
  await page.getByRole('navigation', { name: 'Browse' }).getByRole('link', { name: /Zeta Site/ }).click();
  await expect(page).toHaveURL(/\/browse\/lib2$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Zeta Site');
  await page.goto('/');
  await expect(page).toHaveURL(/\/browse\/lib2$/);
});

// M2: the search route's left panel refines the search instead (e2e/search.spec.ts).
test('the search route shows the Refine panel instead of the navigation', async ({ page }) => {
  await login(page, undefined, '/search');
  // Filters, not links: a region, not a navigation landmark.
  await expect(page.getByRole('region', { name: 'Refine' })).toBeVisible();
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await expect(tree(page)).toHaveCount(0);
});

test('tree keyboard navigation: arrows, expand/collapse, Home/End and Enter', async ({ page }) => {
  await login(page);
  const alpha = item(page, 'Alpha');
  await expect(alpha).toBeVisible();
  // Exactly one item is in the tab order.
  await expect(tree(page).locator('[role=treeitem][tabindex="0"]')).toHaveCount(1);
  await alpha.focus();
  await page.keyboard.press('ArrowDown');
  await expect(item(page, 'Beta')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(alpha).toBeFocused();
  await page.keyboard.press('ArrowRight'); // expand
  await expect(alpha).toHaveAttribute('aria-expanded', 'true');
  await expect(alpha).toBeFocused();
  await expect(item(page, 'Alpha One')).toBeVisible(); // children load lazily; wait before moving in
  await page.keyboard.press('ArrowRight'); // into the first child
  await expect(item(page, 'Alpha One')).toBeFocused();
  await page.keyboard.press('ArrowLeft'); // to the parent
  await expect(alpha).toBeFocused();
  await page.keyboard.press('ArrowLeft'); // collapse
  await expect(alpha).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('End');
  await expect(item(page, 'Big')).toBeFocused();
  await page.keyboard.press('Home');
  await expect(alpha).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/browse\/alpha$/);
});

test('a tree folder found to have no subfolders is no longer collapsible, and says so', async ({ page }) => {
  await login(page, undefined, '/browse/alpha-deep');
  const deep = item(page, 'Alpha Deep');
  await expect(deep).toHaveAttribute('aria-expanded', 'false');
  await deep.focus();
  await page.keyboard.press('ArrowRight');
  await expect(tree(page).getByRole('status')).toHaveText('No subfolders');
  await expect(deep).not.toHaveAttribute('aria-expanded');
  await expect(deep).toBeFocused();
});

test('ArrowLeft on an opened folder without subfolders first hides its "No subfolders" row, then goes to the parent', async ({ page }) => {
  await login(page, undefined, '/browse/alpha-deep');
  const deep = item(page, 'Alpha Deep');
  await deep.focus();
  await page.keyboard.press('ArrowRight');
  await expect(tree(page).getByRole('status')).toHaveText('No subfolders');
  await page.keyboard.press('ArrowLeft');
  await expect(tree(page).getByText('No subfolders')).toHaveCount(0);
  await expect(deep).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(item(page, 'Alpha One')).toBeFocused();
});

test('the browse view with the tree expanded has no axe violations', async ({ page }) => {
  await login(page, undefined, '/browse/alpha-deep');
  await expect(item(page, 'Alpha Deep')).toBeVisible();
  await page.getByRole('navigation', { name: 'Browse' }).getByRole('button', { name: /Favourites/ }).click();
  await expect(page.getByRole('link', { name: 'notes.txt' })).toBeVisible();
  expect((await axe(page)).violations).toEqual([]);
});

test('the not-found state has no axe violations', async ({ page }) => {
  await login(page, undefined, '/browse/nope');
  await expect(page.getByRole('alert')).toBeVisible();
  expect((await axe(page)).violations).toEqual([]);
});

test('"Show more" by keyboard keeps focus in the tree, then moves it to the first new folder', async ({ page }) => {
  await login(page);
  await chevron(item(page, 'Big')).click();
  await expect(tree(page).getByRole('treeitem', { name: /^Child / })).toHaveCount(50);
  // Hold the second page until the loading state has been checked.
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/nodes\/big\/children\?.*skipCount=50/, async (route) => {
    await held;
    await route.fallback();
  });
  const more = tree(page).getByRole('treeitem', { name: 'Show more' });
  await item(page, 'Alpha').focus();
  await page.keyboard.press('End');
  await expect(more).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(tree(page).getByRole('treeitem', { name: 'Loading…' })).toBeFocused();
  release();
  await expect(item(page, 'Child 50')).toBeFocused();
  await expect(tree(page).locator('[role=treeitem][tabindex="0"]')).toHaveCount(1);
  await expect(item(page, 'Child 50')).toHaveAttribute('tabindex', '0');
});

test('exactly one tree item is tabbable after loads, collapses and folder changes', async ({ page }) => {
  await login(page);
  const tabStops = tree(page).locator('[role=treeitem][tabindex="0"]');
  await expect(item(page, 'Alpha')).toBeVisible();
  await expect(tabStops).toHaveCount(1);
  // Expand Big, move into it, then collapse it with the mouse: the focused child disappears.
  await chevron(item(page, 'Big')).click();
  await item(page, 'Child 03').focus();
  await expect(item(page, 'Child 03')).toHaveAttribute('tabindex', '0');
  await tree(page).getByRole('treeitem', { name: 'Show more' }).click();
  await expect(tree(page).getByRole('treeitem', { name: /^Child / })).toHaveCount(60);
  await expect(tabStops).toHaveCount(1);
  await chevron(item(page, 'Big')).click();
  await expect(item(page, 'Child 03')).toHaveCount(0);
  await expect(tabStops).toHaveCount(1);
  // The current folder changes through the main area.
  await page.getByRole('main').getByRole('link', { name: 'Alpha' }).click();
  await expect(item(page, 'Alpha')).toHaveAttribute('aria-current', 'page');
  await expect(tabStops).toHaveCount(1);
  await page.getByRole('main').getByRole('link', { name: 'Alpha One' }).click();
  await expect(item(page, 'Alpha One')).toHaveAttribute('aria-current', 'page');
  await expect(tabStops).toHaveCount(1);
  await page.reload();
  await expect(item(page, 'Alpha One')).toBeVisible();
  await expect(tabStops).toHaveCount(1);
});

test('browser Back and Forward between folders and a document focus the h1', async ({ page }) => {
  await login(page);
  const h1 = page.getByRole('main').getByRole('heading', { level: 1 });
  await page.getByRole('main').getByRole('link', { name: 'Alpha' }).click();
  await expect(h1).toHaveText('Alpha');
  await expect(h1).toBeFocused();
  await page.goBack();
  await expect(h1).toHaveText('Demo Site');
  await expect(h1).toBeFocused();
  await page.getByRole('row', { name: /report\.pdf/ }).dblclick();
  await expect(h1).toHaveText('report.pdf');
  await expect(h1).toBeFocused();
  await page.getByRole('main').getByRole('link', { name: 'Show in folder' }).click();
  await expect(h1).toHaveText('Demo Site');
  await expect(h1).toBeFocused();
  await page.goBack();
  await expect(h1).toHaveText('report.pdf');
  await expect(h1).toBeFocused();
  await page.goBack();
  await expect(h1).toHaveText('Demo Site');
  await expect(h1).toBeFocused();
  await page.goForward();
  await expect(h1).toHaveText('report.pdf');
  await expect(h1).toBeFocused();
});

test('deleting a favourite on a page not loaded yet: the count drops without a request; unknown ones load again', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (r) => r.url().includes('/people/-me-/favorites') && r.method() === 'GET' && requests.push(new URL(r.url()).search));
  await login(page, { expired: false, favourites: Array.from({ length: 30 }, (_, i) => `many-${i}`) }, '/browse/alpha-deep?sel=many-27');
  const nav = page.getByRole('navigation', { name: 'Browse' });
  const toggle = nav.getByRole('button', { name: /Favourites/ });
  await expect(toggle).toContainText('30');
  const panel = page.getByRole('complementary');
  // The document's own isFavorite says it is one; it is not in the first page of 25.
  await expect(panel.getByRole('button', { name: 'Favourite', exact: true, pressed: true })).toBeVisible();
  const before = requests.length;
  await panelAction(page, 'Delete');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(toggle).toContainText('29');
  await page.waitForTimeout(500);
  expect(requests.length).toBe(before);

  // From a list row it is not known whether it was one: the favourites load again.
  await page.getByRole('row', { name: /doc-28\.txt/ }).getByRole('button', { name: 'More actions for doc-28.txt' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(toggle).toContainText('28');
});

test('a tab the next folder does not have (Comments, then the document library) gives way to Properties', async ({ page }) => {
  await login(page, { expired: false }, '/browse/lib');
  const panel = page.getByRole('complementary', { name: 'Details' });
  await expect(panel.getByRole('tab')).toHaveText(['Properties', 'Rules']);
  await item(page, 'Alpha').click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Alpha');
  await panel.getByRole('tab', { name: /^Comments/ }).click();
  await expect(panel.getByRole('tabpanel', { name: /^Comments/ })).toBeVisible();
  // The library is loaded already: the same panel, whose open tab it has no Comments for.
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Demo Site');
  await expect(panel.getByRole('tab')).toHaveText(['Properties', 'Rules']);
  await expect(panel.getByRole('tab', { name: 'Properties' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByRole('tabpanel', { name: 'Properties' })).toBeVisible();
});
