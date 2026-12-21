import { expect, test, type Page, type Request } from './test';
import { axe, file, login, type MockNode, type MockState, setLanguage } from './helpers';

// The browse Filter section opens the search scoped to the site; quick filters live in the URL.
test.use({ timezoneId: 'UTC', locale: 'en-US' });

const SEARCH = /\/search\/versions\/1\/search$/;
const recent = new Date(Date.now() - 2 * 86_400_000).toISOString().replace('Z', '+0000');
/** A recent document in the demo site, and a recent and a locked one in the other site. */
const EXTRA: MockNode[] = [
  file('fresh', 'fresh.txt', 'alpha', { mime: 'text/plain', size: 10, modifiedAt: recent }),
  file('plan', 'plan.txt', 'lib2', { mime: 'text/plain', size: 10, modifiedAt: recent, creator: 'carl', modifier: 'carl' }),
  file('held', 'held.docx', 'lib2', { mime: 'text/plain', size: 10, locked: true, creator: 'carl', modifier: 'carl' }),
];
const state = (): MockState => ({ expired: false, extraNodes: EXTRA });
const weekAgo = () => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 7)).toISOString();
};

const LIBRARIES = 'PATH:"/app:company_home/st:sites/*/cm:documentLibrary//*"';
const IN_DEMO = `${LIBRARIES} AND SITE:"demo"`;
const EVERYTHING = 'TYPE:"cm:content" OR TYPE:"cm:folder"';
const LOCKED = 'ASPECT:"cm:lockable" OR ASPECT:"cm:checkedOut"';

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const browse = (page: Page) => page.getByRole('navigation', { name: 'Browse' });
const refine = (page: Page) => page.getByRole('region', { name: 'Refine' });
const quick = (page: Page) => refine(page).getByRole('group', { name: 'Quick filters' });
const filterField = (page: Page) => browse(page).getByRole('searchbox', { name: 'Search in the site' });
const hitRows = (page: Page) => page.getByRole('main').getByRole('grid').getByRole('row');
const chips = (page: Page) => page.getByRole('list', { name: 'Active filters' }).getByRole('listitem');
const scope = (page: Page) => page.getByRole('banner').getByLabel('Search scope');
type Body = { query: { query: string }; filterQueries: { query: string; tags?: string[] }[]; highlight?: unknown };
const searchRequest = (page: Page, test: (body: Body) => boolean = () => true) =>
  page.waitForRequest((r: Request) => SEARCH.test(r.url()) && test(r.postDataJSON() as Body));
const filters = (b: Body) => b.filterQueries.map((f) => f.query);

async function inDemoSite(page: Page) {
  await login(page, state());
  await expect(heading(page)).toHaveText('Demo Site');
}

test('the Filter section is there only inside a site', async ({ page }) => {
  await inDemoSite(page);
  await expect(browse(page).getByRole('button', { name: 'Filter' })).toHaveAttribute('aria-expanded', 'true');
  await expect(filterField(page)).toBeVisible();
  await expect(browse(page).getByRole('list', { name: 'Quick filters' }).getByRole('link')).toHaveText(['My documents', 'Modified last week', 'Checked out']);
  // Collapsed, it stays collapsed.
  await browse(page).getByRole('button', { name: 'Filter' }).click();
  await expect(filterField(page)).toHaveCount(0);
  await page.reload();
  await expect(browse(page).getByRole('button', { name: 'Filter' })).toHaveAttribute('aria-expanded', 'false');
  await browse(page).getByRole('button', { name: 'Filter' }).click();
  // Outside any site (Company Home) there is nothing to scope to.
  await page.goto('/browse/ch');
  await expect(heading(page)).toHaveText('Company Home');
  await expect(browse(page).getByRole('button', { name: 'Filter' })).toHaveCount(0);
  await page.goto('/search?q=annual');
  await expect(heading(page)).toHaveText('3 results for “annual”');
  await expect(page.getByRole('button', { name: 'Filter' })).toHaveCount(0);
});

test('typing in the Filter section while a site page opens its library is kept', async ({ page }) => {
  await inDemoSite(page);
  // The library folder loads slowly, so the field is typed in before the folder (and its site) is known.
  await page.route(/\/nodes\/lib(\?|$)/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.fallback();
  });
  await page.goto('/site/demo');
  await filterField(page).fill('annual');
  await expect(page).toHaveURL(/\/browse\/lib$/);
  await expect(heading(page)).toHaveText('Demo Site');
  await expect(filterField(page)).toHaveValue('annual');
});

test('text from the Filter section searches the site, and the header shows that scope', async ({ page }) => {
  await inDemoSite(page);
  const request = searchRequest(page);
  await filterField(page).fill('annual');
  await filterField(page).press('Enter');
  await expect(page).toHaveURL(/\/search\?q=annual&site=demo$/);
  const body = (await request).postDataJSON() as Body;
  expect(body.filterQueries[0].query).toBe(IN_DEMO);
  await expect(heading(page)).toHaveText('3 results for “annual”');
  await expect(scope(page)).toHaveValue('demo');
  await expect(scope(page).getByRole('option')).toHaveText(['All sites', 'Demo Site']);
  await expect(page.getByRole('banner').getByRole('searchbox')).toHaveValue('annual');
});

for (const [name, param, filter, expectRows] of [
  ['My documents', 'mine=1', 'cm:creator:"admin" OR cm:modifier:"admin"', { has: 'report.pdf', not: 'budget.xlsx' }],
  ['Modified last week', 'modified=week', `cm:modified:["${weekAgo()}" TO MAX]`, { has: 'fresh.txt', not: 'report.pdf' }],
  ['Checked out', 'locked=1', LOCKED, { has: 'minutes.docx', not: 'report.pdf' }],
] as const) {
  test(`the quick filter "${name}" lists the site's matches without words`, async ({ page }) => {
    await inDemoSite(page);
    const request = searchRequest(page);
    await browse(page).getByRole('link', { name }).click();
    await expect(page).toHaveURL(new RegExp(`/search\\?q=&site=demo&${param}$`));
    const body = (await request).postDataJSON() as Body;
    expect(body.query.query).toBe(EVERYTHING);
    expect(body.highlight).toBeUndefined();
    expect(body.filterQueries[0].query).toBe(IN_DEMO);
    expect(filters(body)).toContain(filter);
    await expect(heading(page)).toHaveText(/^\d+ results?$/);
    await expect(page).toHaveTitle(/^Filtered results/);
    await expect(heading(page)).toBeFocused();
    await expect(hitRows(page).filter({ hasText: expectRows.has })).toHaveCount(1);
    await expect(hitRows(page).filter({ hasText: expectRows.not })).toHaveCount(0);
    await expect(chips(page)).toHaveCount(1);
    await expect(page.getByRole('main').getByRole('combobox', { name: /^Sort/ })).toHaveValue('modified');
  });
}

test('words and a quick filter together; the Refine panel toggles quick filters', async ({ page }) => {
  await inDemoSite(page);
  await filterField(page).fill('annual');
  await browse(page).getByRole('link', { name: 'Checked out' }).click();
  await expect(page).toHaveURL(/\/search\?q=annual&site=demo&locked=1$/);
  await expect(heading(page)).toHaveText('1 result for “annual”');
  await expect(quick(page).getByRole('checkbox', { name: 'Checked out' })).toBeChecked();

  const request = searchRequest(page, (b) => filters(b).includes('cm:creator:"admin" OR cm:modifier:"admin"'));
  await quick(page).getByRole('checkbox', { name: 'My documents' }).click();
  await expect(page).toHaveURL(/locked=1/);
  await expect(page).toHaveURL(/mine=1/);
  expect(filters((await request).postDataJSON() as Body)).toContain(LOCKED);
  await expect(chips(page)).toHaveText(['My documents', 'Checked out']);
  await quick(page).getByRole('checkbox', { name: 'Modified last week' }).click();
  await expect(page).toHaveURL(/modified=week/);
  await expect(refine(page).getByRole('group', { name: 'Modified' }).getByRole('radio', { name: 'Last week' })).toBeChecked();
});

test('widening to all sites keeps the filters', async ({ page }) => {
  await inDemoSite(page);
  await browse(page).getByRole('link', { name: 'Checked out' }).click();
  await expect(heading(page)).toHaveText('1 result');
  await expect(refine(page).getByRole('group', { name: 'Site' })).toHaveCount(0);
  await scope(page).selectOption('All sites');
  const request = searchRequest(page);
  await page.getByRole('banner').getByRole('button', { name: 'Search' }).click();
  await expect(page).toHaveURL(/\/search\?q=&locked=1$/);
  const body = (await request).postDataJSON() as Body;
  expect(body.filterQueries[0].query).toBe(LIBRARIES);
  expect(filters(body)).toContain(LOCKED);
  await expect(heading(page)).toHaveText('2 results');
  await expect(hitRows(page).filter({ hasText: 'held.docx' })).toHaveCount(1);
  await expect(chips(page)).toHaveText(['Checked out']);
  await expect(refine(page).getByRole('group', { name: 'Site' })).toBeVisible();
});

test('chips remove quick filters; reload and Back restore them; nothing left is no search', async ({ page }) => {
  await login(page, state(), '/search?q=&site=demo&sort=modified&mine=1&locked=1');
  await expect(heading(page)).toHaveText('1 result');
  await expect(chips(page)).toHaveText(['My documents', 'Checked out']);
  await page.getByRole('button', { name: 'Remove filter Checked out' }).click();
  await expect(page).not.toHaveURL(/locked/);
  await expect(chips(page)).toHaveText(['My documents']);
  await expect(quick(page).getByRole('checkbox', { name: 'Checked out' })).not.toBeChecked();
  await page.reload();
  await expect(quick(page).getByRole('checkbox', { name: 'My documents' })).toBeChecked();
  await expect(chips(page)).toHaveText(['My documents']);
  await page.goBack();
  await expect(page).toHaveURL(/locked=1/);
  await expect(chips(page)).toHaveText(['My documents', 'Checked out']);
  await page.getByRole('button', { name: 'Clear all filters' }).click();
  await expect(heading(page)).toHaveText('Search results');
  await expect(page.getByRole('main')).toContainText('Type one or more words');
  await expect(refine(page)).toContainText('Search to see ways to narrow the results.');
});

test('tags are a facet; it is left out when no hit has tags', async ({ page }) => {
  await login(page, state(), '/search?q=annual');
  const tags = refine(page).getByRole('group', { name: 'Tags' });
  await expect(tags.getByRole('checkbox')).toHaveCount(2);
  const request = searchRequest(page, (b) => b.filterQueries.some((f) => f.query === 'TAG:"review"' && f.tags?.includes('facet4')));
  await tags.getByRole('checkbox', { name: /review/ }).click();
  await request;
  await expect(heading(page)).toHaveText('1 result for “annual”');
  await expect(chips(page)).toHaveText(['Tags: review']);
  await page.goto('/search?q=deck');
  await expect(heading(page)).toHaveText('1 result for “deck”');
  await expect(refine(page).getByRole('group', { name: 'Tags' })).toHaveCount(0);
});

for (const language of ['en', 'sv'] as const) {
  test(`axe finds nothing on browse with the Filter section and on filtered results (${language})`, async ({ page }) => {
    await inDemoSite(page);
    if (language === 'sv') {
      await setLanguage(page, 'Svenska');
      await expect(browse(page)).toHaveCount(0);
      await expect(page.getByRole('navigation', { name: 'Bläddra' }).getByRole('searchbox', { name: 'Sök i samarbetsytan' })).toBeVisible();
      await expect(page.getByRole('navigation', { name: 'Bläddra' }).getByRole('link')).toContainText(['Mina dokument', 'Ändrade senaste veckan', 'Utcheckade']);
    } else {
      await expect(filterField(page)).toBeVisible();
    }
    expect((await axe(page)).violations).toEqual([]);

    await page.goto('/search?q=&site=demo&sort=modified&mine=1&locked=1&modified=week');
    await expect(heading(page)).toHaveText(language === 'sv' ? '0 träffar' : '0 results');
    await page.goto('/search?q=&site=demo&sort=modified&mine=1&locked=1');
    await expect(heading(page)).toHaveText(language === 'sv' ? '1 träff' : '1 result');
    await expect(page.getByRole('button', { name: language === 'sv' ? 'Rensa alla filter' : 'Clear all filters' })).toBeVisible();
    await expect(page.getByRole('region', { name: language === 'sv' ? 'Förfina' : 'Refine' }).getByRole('group', { name: language === 'sv' ? 'Snabbval' : 'Quick filters' })).toBeVisible();
    expect((await axe(page)).violations).toEqual([]);
  });
}

test('keyboard only: a quick filter from browse, then off again in Refine', async ({ page }) => {
  await inDemoSite(page);
  await filterField(page).focus();
  await page.keyboard.press('Tab');
  await expect(browse(page).getByRole('button', { name: 'Search' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(browse(page).getByRole('link', { name: 'My documents' })).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(browse(page).getByRole('link', { name: 'Checked out' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/locked=1/);
  await expect(heading(page)).toBeFocused();
  await expect(heading(page)).toHaveText('1 result');

  const checkedOut = quick(page).getByRole('checkbox', { name: 'Checked out' });
  await checkedOut.focus();
  await page.keyboard.press('Space');
  await expect(page).not.toHaveURL(/locked=1/);
  await expect(page.getByRole('main')).toContainText('Type one or more words');

  // Back to the filtered results, and from there the chip's remove button.
  await page.goBack();
  await expect(heading(page)).toHaveText('1 result');
  await page.getByRole('button', { name: 'Remove filter Checked out' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toContainText('Type one or more words');
});
