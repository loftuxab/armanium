import { expect, test, type Page, type Request } from './test';
import { axe, dir, file, login, type MockNode, type MockState, setLanguage } from './helpers';
import { checkView } from './mobile-helpers';

// Categories and tags as search filters: the left panel's Filter section, the search page's chip and Refine tree.
// The mock's search understands both category filters as ACS 26.1 does (ANCESTOR at any depth, cm:categories direct).
test.use({ timezoneId: 'UTC', locale: 'en-US' });

const SEARCH = /\/search\/versions\/1\/search$/;
type Body = { filterQueries: { query: string }[] };
const searchRequest = (page: Page, test: (filters: string[]) => boolean) =>
  page.waitForRequest((r: Request) => SEARCH.test(r.url()) && test((r.postDataJSON() as Body).filterQueries.map((f) => f.query)));

/** In the demo site's library: Regions > AFRICA, Regions > EUROPE > Sweden, Regions > Zone 24 (second page), Languages > English. */
const NODES: MockNode[] = [
  file('in-regions', 'regions.txt', 'lib', { mime: 'text/plain', size: 1, categories: ['cat-regions'] }),
  file('in-africa', 'africa.txt', 'lib', { mime: 'text/plain', size: 1, categories: ['cat-africa'] }),
  file('in-sweden', 'sweden.txt', 'lib', { mime: 'text/plain', size: 1, categories: ['cat-sweden'] }),
  file('in-zone', 'zone.txt', 'lib', { mime: 'text/plain', size: 1, categories: ['cat-zone-24'] }),
  file('in-english', 'english.txt', 'lib', { mime: 'text/plain', size: 1, categories: ['cat-english'] }),
  { ...dir('in-europe', 'Europe cases', 'lib'), categories: ['cat-europe'] },
];
const state = (extra: Partial<MockState> = {}): MockState => ({ expired: false, extraNodes: NODES, ...extra });

const browse = (page: Page) => page.getByRole('navigation', { name: /^(Browse|Bläddra)$/ });
const refine = (page: Page) => page.getByRole('region', { name: /^(Refine|Förfina)$/ });
const heading = (page: Page) => page.getByRole('main').getByRole('heading', { level: 1 });
const results = (page: Page) => page.getByRole('main').getByRole('grid', { name: 'Search results' }).getByRole('row');
const chips = (page: Page) => page.getByRole('list', { name: 'Active filters' }).getByRole('listitem');
const categoriesToggle = (where: ReturnType<typeof browse>) => where.getByRole('button', { name: /^(Categories|Kategorier)$/ });
const tree = (where: ReturnType<typeof browse>) => where.getByRole('tree', { name: /^(Categories|Kategorier)$/ });
const item = (where: ReturnType<typeof browse>, name: string) => tree(where).getByRole('treeitem', { name, exact: true });
const subcategories = (page: Page) => refine(page).getByRole('checkbox', { name: 'Include subcategories' });

/** The category requests, as `<path>?<skipCount>`. */
function categoryRequests(page: Page) {
  const asked: string[] = [];
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.pathname.includes('/versions/1/categories/')) asked.push(`${url.pathname.replace(/.*\/categories\//, '')}${url.searchParams.has('skipCount') ? `@${url.searchParams.get('skipCount')}` : ''}`);
  });
  return asked;
}

test('the left panel tree loads nothing until opened, then one level or page per action; a category opens its search in the site', async ({ page }) => {
  const asked = categoryRequests(page);
  await login(page, state(), '/browse/lib');
  await expect(heading(page)).toHaveText('Demo Site');
  const toggle = categoriesToggle(browse(page));
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(asked).toEqual([]);

  await toggle.click();
  await expect(item(browse(page), 'Regions')).toBeVisible();
  expect(asked).toEqual(['-root-/subcategories@0']);
  await item(browse(page), 'Regions').locator('.tree-chevron').click();
  await expect(item(browse(page), 'AFRICA')).toBeVisible();
  expect(asked).toEqual(['-root-/subcategories@0', 'cat-regions/subcategories@0']);
  await tree(browse(page)).getByRole('treeitem', { name: 'Show more' }).click();
  await expect(item(browse(page), 'Zone 24')).toBeFocused();
  expect(asked).toEqual(['-root-/subcategories@0', 'cat-regions/subcategories@0', 'cat-regions/subcategories@25']);

  // The text typed in the Filter section goes along, as with the quick filters.
  await browse(page).getByRole('searchbox', { name: 'Search in the site' }).fill('africa');
  const request = searchRequest(page, (f) => f.includes('ANCESTOR:"workspace://SpacesStore/cat-africa"'));
  await item(browse(page), 'AFRICA').click();
  await expect(page).toHaveURL(/\/search\?q=africa&site=demo&category=cat-africa$/);
  expect((await request).postDataJSON().filterQueries[0].query).toContain('SITE:"demo"');
  await expect(results(page)).toHaveCount(1);
  await expect(results(page)).toContainText('africa.txt');
});

test('the chip names the category with its path, the heading says what is listed, and removing it ends the filter', async ({ page }) => {
  await login(page, state(), '/search?q=&site=demo&category=cat-africa');
  await expect(heading(page)).toHaveText('1 result in the category General / Regions / AFRICA');
  await expect(page).toHaveTitle(/^Category: General \/ Regions \/ AFRICA/);
  await expect(chips(page)).toHaveCount(1);
  await expect(chips(page).getByText('Category: AFRICA', { exact: true })).toHaveAttribute('title', 'General / Regions / AFRICA');
  const remove = page.getByRole('button', { name: 'Remove filter Category: AFRICA' });
  await expect(remove).toHaveAccessibleDescription('General / Regions / AFRICA');
  await remove.click();
  await expect(page).toHaveURL(/\/search\?q=&site=demo$/);
  await expect(chips(page)).toHaveCount(0);
});

test('Include subcategories: on by default (ANCESTOR, any depth), off lists only what is linked to the category itself', async ({ page }) => {
  await login(page, state(), '/search?q=&site=demo&category=cat-regions');
  await expect(heading(page)).toHaveText('5 results in the category General / Regions');
  await expect(subcategories(page)).toBeChecked();
  const only = searchRequest(page, (f) => f.includes('cm:categories:"workspace://SpacesStore/cat-regions"') && !f.some((q) => q.startsWith('ANCESTOR')));
  await subcategories(page).click();
  await expect(subcategories(page)).not.toBeChecked();
  await only;
  await expect(page).toHaveURL(/category=cat-regions&subcats=0$/);
  await expect(results(page)).toHaveCount(1);
  await expect(results(page)).toContainText('regions.txt');
  // Reload and Back give the same state.
  await page.reload();
  await expect(subcategories(page)).not.toBeChecked();
  await expect(results(page)).toHaveCount(1);
  await page.goBack();
  await expect(subcategories(page)).toBeChecked();
  await expect(results(page)).toHaveCount(5);
});

test('a nested category in the URL opens the Refine tree along its path; moving in the tree changes the results', async ({ page }) => {
  const asked = categoryRequests(page);
  await login(page, state(), '/search?q=&site=demo&category=cat-sweden');
  const sweden = item(refine(page), 'Sweden');
  await expect(sweden).toHaveAttribute('aria-current', 'true');
  await expect(item(refine(page), 'Regions')).toHaveAttribute('aria-expanded', 'true');
  await expect(item(refine(page), 'EUROPE')).toHaveAttribute('aria-expanded', 'true');
  await expect(results(page)).toHaveCount(1);
  // One request per level up, and one per open level of the tree.
  expect(asked.filter((a) => !a.includes('/')).sort()).toEqual(['cat-europe', 'cat-regions', 'cat-sweden']);

  await item(refine(page), 'EUROPE').click();
  await expect(page).toHaveURL(/category=cat-europe$/);
  await expect(item(refine(page), 'EUROPE')).toHaveAttribute('aria-current', 'true');
  await expect(results(page)).toHaveCount(2);
  await expect(results(page).filter({ hasText: 'Europe cases' })).toHaveCount(1);
  await expect(results(page).filter({ hasText: 'sweden.txt' })).toHaveCount(1);
  await item(refine(page), 'AFRICA').click();
  await expect(results(page)).toHaveText([/africa\.txt/]);
  await page.goBack();
  await expect(results(page)).toHaveCount(2);
  await expect(item(refine(page), 'EUROPE')).toHaveAttribute('aria-current', 'true');
});

test('an unknown category id shows a neutral chip that can be removed; an id that is no node id is dropped', async ({ page }) => {
  await login(page, state(), '/search?q=&site=demo&category=gone-1');
  await expect(chips(page).getByText('Category: unknown category', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Remove filter Category: unknown category' }).click();
  await expect(chips(page)).toHaveCount(0);
  await page.goto('/search?q=report&site=demo&category=x%22%20OR%20y');
  await expect(heading(page)).toHaveText(/for “report”/);
  await expect(chips(page)).toHaveCount(0);
});

test('the Tag field opens the search for the typed or suggested tag in the site', async ({ page }) => {
  await login(page, state(), '/browse/lib');
  const field = browse(page).getByRole('textbox', { name: 'Tag' });
  await field.fill('fin');
  await browse(page).getByRole('list', { name: 'Suggested tags' }).getByRole('button', { name: 'finance' }).click();
  await expect(page).toHaveURL(/\/search\?q=&site=demo&tag=finance$/);
  await expect(chips(page)).toHaveText(['Tag: finance']);
  await page.goBack();
  await browse(page).getByRole('textbox', { name: 'Tag' }).fill('q1 plan');
  await browse(page).getByRole('textbox', { name: 'Tag' }).press('Enter');
  await expect(page).toHaveURL(/\/search\?q=&site=demo&tag=q1\+plan$/);
});

test('a category chip in the right panel opens that category’s search', async ({ page }) => {
  await login(page, state(), '/browse/lib?sel=in-sweden');
  await page.getByRole('complementary').getByRole('link', { name: 'Sweden', exact: true }).click();
  await expect(page).toHaveURL(/\/search\?q=&site=demo&category=cat-sweden$/);
  await expect(results(page)).toHaveText([/sweden\.txt/]);
});

for (const [name, config] of [
  ['classification.categories off', { categories: false }],
  ['classification.tags off', { tags: false }],
] as const) {
  test(`${name}: that part is not offered`, async ({ page }) => {
    await page.context().route('**/app.config.json', (route) => route.fulfill({ json: { classification: config } }));
    await login(page, state(), '/browse/lib');
    await expect(heading(page)).toHaveText('Demo Site');
    const tagField = browse(page).getByRole('textbox', { name: 'Tag' });
    if ('tags' in config) await expect(tagField).toHaveCount(0);
    else await expect(tagField).toBeVisible();
    await expect(categoriesToggle(browse(page))).toHaveCount('categories' in config ? 0 : 1);
  });
}

test('with both switched off, tag and category in a URL are ignored: no filter, no chip, no request', async ({ page }) => {
  await page.context().route('**/app.config.json', (route) => route.fulfill({ json: { classification: { tags: false, categories: false } } }));
  const asked: string[] = [];
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname;
    if (/\/versions\/1\/(categories|tags)/.test(path)) asked.push(path);
  });
  const filters: string[][] = [];
  page.on('request', (r) => {
    if (SEARCH.test(r.url())) filters.push((r.postDataJSON() as Body).filterQueries.map((f) => f.query));
  });
  await login(page, state(), '/search?q=report&site=demo&tag=finance&category=cat-africa');
  await expect(heading(page)).toHaveText(/for “report”/);
  await expect(chips(page)).toHaveCount(0);
  await expect(categoriesToggle(refine(page))).toHaveCount(0);
  expect(filters.length).toBeGreaterThan(0);
  expect(filters.flat().filter((q) => /^(TAG|ANCESTOR|cm:categories):/.test(q))).toEqual([]);
  expect(asked).toEqual([]);
});

test('no category endpoints (404): the Categories heading stays, focused, with a line saying so, in the left panel and Refine', async ({ page }) => {
  await login(page, state({ noCategories: true }), '/browse/lib');
  const toggle = categoriesToggle(browse(page));
  await toggle.click();
  await expect(browse(page).getByText('Categories are not available in this repository.')).toBeVisible();
  await expect(toggle).toBeFocused();
  await expect(browse(page).getByRole('textbox', { name: 'Tag' })).toBeVisible();

  // A bookmarked category on such a repository: the search still runs (it needs no category endpoint), the chip says unknown.
  const asked: string[] = [];
  page.on('request', (r) => r.url().includes('/versions/1/categories/cat-africa') && asked.push(r.url()));
  await page.goto('/search?q=&site=demo&category=cat-africa');
  await expect(results(page)).toHaveText([/africa\.txt/]);
  await expect(page.getByRole('button', { name: 'Remove filter Category: unknown category' })).toBeVisible();
  await expect(refine(page).getByText('Categories are not available in this repository.')).toBeVisible();
  await page.waitForTimeout(500);
  const count = asked.length;
  expect(count).toBeLessThanOrEqual(2);
  await categoriesToggle(refine(page)).click();
  await categoriesToggle(refine(page)).click();
  await expect(categoriesToggle(refine(page))).toBeFocused();
  await expect(refine(page).getByText('Categories are not available in this repository.')).toBeVisible();
  expect(asked).toHaveLength(count);
});

test('a category arriving while the search page is open opens the Refine tree along its path; closed by hand, it stays closed', async ({ page }) => {
  await login(page, state(), '/search?q=africa&site=demo&sel=in-africa');
  const toggle = categoriesToggle(refine(page));
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await page.getByRole('complementary').getByRole('link', { name: 'AFRICA', exact: true }).click();
  await expect(page).toHaveURL(/\/search\?q=&site=demo&category=cat-africa$/);
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(item(refine(page), 'AFRICA')).toHaveAttribute('aria-current', 'true');
  await toggle.click();
  await page.getByRole('radiogroup', { name: 'Type of hit' }).getByRole('radio', { name: /^Documents/ }).click();
  await expect(page).toHaveURL(/type=documents/);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
});

test('a category beyond the first page of its branch is shown and marked, and listed once after Show more', async ({ page }) => {
  await login(page, state(), '/search?q=&site=demo&category=cat-zone-24');
  const zone = item(refine(page), 'Zone 24');
  await expect(zone).toHaveAttribute('aria-current', 'true');
  await expect(item(refine(page), 'Zone 25')).toHaveCount(0);
  await tree(refine(page)).getByRole('treeitem', { name: 'Show more' }).click();
  await expect(item(refine(page), 'Zone 25')).toBeVisible();
  await expect(zone).toHaveCount(1);
  await expect(zone).toHaveAttribute('aria-posinset', '26');
});

test('Swedish texts', async ({ page }) => {
  await login(page, state(), '/search?q=&site=demo&category=cat-africa');
  await setLanguage(page, 'Svenska');
  await expect(heading(page)).toHaveText('1 träff i kategorin General / Regions / AFRICA');
  await expect(page.getByRole('main').getByText('Kategori: AFRICA', { exact: true })).toBeVisible();
  await expect(refine(page).getByRole('checkbox', { name: 'Inkludera underkategorier' })).toBeChecked();
  await page.goto('/browse/lib');
  await expect(browse(page).getByRole('textbox', { name: 'Tagg' })).toBeVisible();
  await expect(browse(page).getByRole('button', { name: 'Hitta taggade' })).toBeVisible();
  await expect(categoriesToggle(browse(page))).toHaveText('Kategorier');
});

test('axe: the search page with the Refine tree open, and the browse page with the left tree open', async ({ page }) => {
  await login(page, state(), '/search?q=&site=demo&category=cat-sweden');
  await expect(item(refine(page), 'Sweden')).toBeVisible();
  expect((await axe(page)).violations).toEqual([]);
  await page.goto('/browse/lib');
  await categoriesToggle(browse(page)).click();
  await item(browse(page), 'Regions').locator('.tree-chevron').click();
  await expect(item(browse(page), 'AFRICA')).toBeVisible();
  expect((await axe(page)).violations).toEqual([]);
});

test.describe('mobile', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('the drawer’s Filter section and the search’s Filter sheet have the categories', async ({ page }) => {
    await login(page, state(), '/browse/lib');
    await page.getByRole('banner').getByRole('button', { name: 'Menu' }).click();
    const drawer = page.getByRole('dialog', { name: 'Menu' });
    await categoriesToggle(drawer).click();
    await expect(item(drawer, 'Regions')).toBeVisible();
    await checkView(page);
    await item(drawer, 'Regions').locator('.tree-chevron').click();
    await item(drawer, 'AFRICA').click();
    await expect(page).toHaveURL(/category=cat-africa$/);

    await page.getByRole('button', { name: /^Filter/ }).click();
    const sheet = page.getByRole('dialog', { name: 'Filter' });
    await expect(item(sheet, 'AFRICA')).toHaveAttribute('aria-current', 'true');
    await expect(sheet.getByRole('checkbox', { name: 'Include subcategories' })).toBeChecked();
    await checkView(page);
  });
});
