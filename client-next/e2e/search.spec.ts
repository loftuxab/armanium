import { expect, test, type Page, type Request } from '@playwright/test';
import { axe, dir, file, login, type MockNode, type MockState, setLanguage } from './helpers';

// Dates are formatted in the viewer's time zone and language; pin both.
test.use({ timezoneId: 'UTC', locale: 'en-US' });

const SEARCH = /\/search\/versions\/1\/search$/;
const recent = new Date(Date.now() - 2 * 86_400_000).toISOString().replace('Z', '+0000');
/** A document in the other site (Zeta Site), a recent one, and hostile names and texts. */
const EXTRA: MockNode[] = [
  file('plan', 'plan.txt', 'lib2', { mime: 'text/plain', size: 10, content: 'The annual plan.', modifiedAt: recent }),
  file('evil', '<img src=x onerror="window.__xss=1">.txt', 'beta-sub', {
    mime: 'text/plain', size: 5, title: '<b>bold</b>', content: '<script>window.__xss=2</script> annual <img src=y onerror="window.__xss=3">',
  }),
  dir('beta-sub', 'Sub <i>folder</i>', 'alpha'),
];
const state = (): MockState => ({ expired: false, extraNodes: EXTRA });
/** "Last week" starts at local (here UTC) midnight 7 days ago, sent as an exact instant. */
const weekAgo = () => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 7)).toISOString();
};

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const hits = (page: Page) => page.getByRole('main').getByRole('grid'); // its name is translated
const hitRows = (page: Page) => hits(page).getByRole('row');
const refine = (page: Page) => page.getByRole('region', { name: 'Refine' });
const details = (page: Page) => page.getByRole('complementary');
const sortBox = (page: Page) => page.getByRole('main').getByRole('combobox', { name: /^Sort/ });
const searchbox = (page: Page) => page.getByRole('banner').getByRole('searchbox');
type Body = { query: { query: string }; filterQueries: { query: string; tags?: string[] }[]; sort: unknown[]; paging: { skipCount: number } };
const searchRequest = (page: Page, test: (body: Body) => boolean = () => true) =>
  page.waitForRequest((r: Request) => SEARCH.test(r.url()) && test(r.postDataJSON() as Body));
const hasFilter = (query: string, tag?: string) => (b: Body) =>
  b.filterQueries.some((f) => f.query === query && (tag === undefined || f.tags?.includes(tag)));

async function searchFor(page: Page, text: string) {
  await searchbox(page).fill(text);
  await searchbox(page).press('Enter');
}

test('searching from the header shows the results with counts and highlighted matches', async ({ page }) => {
  await login(page, state());
  await expect(heading(page)).toHaveText('Demo Site'); // the first page shown keeps focus where it is; the next one moves it
  const request = searchRequest(page);
  await searchFor(page, 'annual');
  await expect(page).toHaveURL(/\/search\?q=annual$/);
  const body = (await request).postDataJSON() as Body;
  expect(body.query.query).toBe('(cm:name:"annual" OR cm:title:"annual" OR cm:description:"annual" OR cm:content:"annual" OR TAG:"annual")');
  expect(body.filterQueries[0].query).toBe('PATH:"/app:company_home/st:sites/*/cm:documentLibrary//*"');

  await expect(heading(page)).toHaveText('5 results for “annual”');
  await expect(heading(page)).toBeFocused(); // a new page: its heading is announced
  await expect(page.getByRole('main').getByRole('status').first()).toContainText('5 results for “annual” in all sites');
  await expect(searchbox(page)).toHaveValue('annual');
  await expect(page.getByRole('radio', { name: /^All/ })).toHaveText('All5');
  await expect(page.getByRole('radio', { name: /^Documents/ })).toHaveText('Documents5');
  await expect(page.getByRole('radio', { name: /^Folders/ })).toHaveText('Folders0');

  const report = hitRows(page).filter({ hasText: 'report.pdf' });
  await expect(report).toContainText('Annual report');
  await expect(report).toContainText('Demo Site');
  await expect(report).toContainText('Modified Mar 5, 2024, 2:07 PM by Ann Author');
  await expect(report).toContainText('v1.2');
  await expect(report).toContainText('2 MB');
  await expect(report).toContainText('Matched in: title, content');
  await expect(report.locator('.hit-snippet mark')).toHaveText(['annual']);
  await expect(hitRows(page).filter({ hasText: 'plan.txt' })).toContainText('Zeta Site');
  await expect(page.getByText('Showing 1–5 of 5')).toBeVisible();
});

test('facets: selecting values ORs them within a facet, narrows the request and keeps the counts', async ({ page }) => {
  await login(page, state(), '/search?q=annual');
  await expect(heading(page)).toHaveText('5 results for “annual”');
  const site = refine(page).getByRole('group', { name: 'Site' });
  await expect(site.getByRole('checkbox')).toHaveCount(2);
  await expect(site).toContainText('Demo Site');
  await expect(site).toContainText('Zeta Site');
  await expect(site).not.toContainText('demo'); // titles, never the short name
  await expect(site).not.toContainText('_REPOSITORY_');

  let request = searchRequest(page, hasFilter('SITE:"other"', 'facet0'));
  await site.getByRole('checkbox', { name: /Zeta Site/ }).click();
  await request;
  await expect(page).toHaveURL(/f\.site=other/);
  await expect(heading(page)).toHaveText('1 result for “annual”');
  // The facet's own counts ignore its selection, so the other site can still be added.
  await expect(site.getByRole('checkbox', { name: /Demo Site/ })).toBeVisible();
  request = searchRequest(page, hasFilter('SITE:"other" OR SITE:"demo"', 'facet0'));
  await site.getByRole('checkbox', { name: /Demo Site/ }).click();
  await request;
  await expect(heading(page)).toHaveText('5 results for “annual”');
  await expect(page.getByRole('list', { name: 'Active filters' }).getByRole('listitem')).toHaveText(['Site: Zeta Site', 'Site: Demo Site']);

  const fileType = refine(page).getByRole('group', { name: 'File type' });
  request = searchRequest(page, hasFilter('content.mimetype:"application/pdf"', 'facet1'));
  await fileType.getByRole('checkbox', { name: /Adobe PDF Document/ }).click();
  await request;
  await expect(heading(page)).toHaveText('1 result for “annual”');
  await expect(fileType.getByRole('checkbox')).toHaveCount(4);

  // Removing one chip, then clearing the rest.
  await page.getByRole('button', { name: 'Remove filter File type: Adobe PDF Document' }).click();
  await expect(page).not.toHaveURL(/f\.fileType/);
  await expect(fileType.getByRole('checkbox', { name: /Adobe PDF Document/ })).not.toBeChecked();
  await page.getByRole('button', { name: 'Clear all filters' }).click();
  await expect(page).toHaveURL(/\/search\?q=annual$/);
  await expect(heading(page)).toHaveText('5 results for “annual”');
  await expect(page.getByRole('list', { name: 'Active filters' })).toHaveCount(0);
});

test('a facet shows its top values and "Show more" for the rest', async ({ page }) => {
  await page.route('**/app.config.json', (route) =>
    route.fulfill({ json: { searchFacets: [{ type: 'fileType', size: 2 }, { type: 'creator', size: 1 }] } }),
  );
  await login(page, state(), '/search?q=annual');
  const fileType = refine(page).getByRole('group', { name: 'File type' });
  await expect(fileType.getByRole('checkbox')).toHaveCount(2);
  const more = fileType.getByRole('button', { name: 'Show more' });
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await more.click();
  await expect(fileType.getByRole('checkbox')).toHaveCount(4);
  await expect(fileType.getByRole('button', { name: 'Show fewer' })).toHaveAttribute('aria-expanded', 'true');
  await expect(refine(page).getByRole('group', { name: 'Site' })).toHaveCount(0); // not configured
  await expect(refine(page).getByRole('group', { name: 'Creator' }).getByRole('checkbox')).toHaveCount(1);
});

test('the modified facet: a preset and a custom range', async ({ page }) => {
  await login(page, state(), '/search?q=annual');
  const modified = refine(page).getByRole('group', { name: 'Modified' });
  await expect(modified.getByRole('radio', { name: 'Any time' })).toBeChecked();
  let request = searchRequest(page, hasFilter(`cm:modified:["${weekAgo()}" TO MAX]`, 'modified'));
  await modified.getByRole('radio', { name: 'Last week' }).click();
  await request;
  await expect(page).toHaveURL(/modified=week/);
  await expect(heading(page)).toHaveText('1 result for “annual”');
  await expect(hitRows(page)).toHaveCount(1);
  await expect(hitRows(page)).toContainText('plan.txt');
  await expect(page.getByRole('list', { name: 'Active filters' })).toContainText('Modified: Last week');

  await modified.getByRole('radio', { name: 'Custom range' }).click();
  await expect(page).toHaveURL(/modified=custom/);
  request = searchRequest(page, hasFilter('cm:modified:["2024-02-01T00:00:00.000Z" TO MAX]', 'modified'));
  await modified.getByLabel('From', { exact: true }).fill('2024-02-01');
  await request;
  request = searchRequest(page, hasFilter('cm:modified:["2024-02-01T00:00:00.000Z" TO "2024-03-31T23:59:59.999Z"]', 'modified'));
  await modified.getByLabel('To', { exact: true }).fill('2024-03-31');
  await request;
  await expect(page).toHaveURL(/from=2024-02-01&to=2024-03-31/);
  // minutes.docx (Feb 1) and report.pdf (Mar 5); both days count whole.
  await expect(heading(page)).toHaveText('2 results for “annual”');
  await expect(page.getByRole('list', { name: 'Active filters' })).toContainText('Modified: Feb 1, 2024 – Mar 31, 2024');
});

test('type chips filter and keep the counts of the others', async ({ page }) => {
  await login(page, state(), '/search?q=alpha');
  await expect(heading(page)).toHaveText('3 results for “alpha”');
  await expect(page.getByRole('radio', { name: /^Folders/ })).toHaveText('Folders3');
  const request = searchRequest(page, hasFilter('TYPE:"cm:folder"', 'type'));
  await page.getByRole('radio', { name: /^Folders/ }).click();
  await request;
  await expect(page).toHaveURL(/type=folders/);
  await expect(page.getByRole('radio', { name: /^Folders/ })).toBeChecked();
  await page.getByRole('radio', { name: /^Documents/ }).click();
  await expect(page).toHaveURL(/type=documents/);
  await expect(heading(page)).toHaveText('0 results for “alpha”');
  // Counts come from a separate request without the type filter.
  await expect(page.getByRole('radio', { name: /^Folders/ })).toHaveText('Folders3');
  await expect(page.getByRole('radio', { name: /^All/ })).toHaveText('All3');
});

test('sorting re-requests with the matching sort', async ({ page }) => {
  await login(page, state(), '/search?q=annual');
  await expect(heading(page)).toHaveText('5 results for “annual”');
  const sort = sortBox(page);
  await expect(sort).toHaveValue('relevance');
  let request = searchRequest(page, (b) => JSON.stringify(b.sort) === '[{"type":"FIELD","field":"cm:name","ascending":true}]');
  await sort.selectOption('Name');
  await request;
  await expect(page).toHaveURL(/sort=name/);
  await expect(hitRows(page).locator('.hit-name')).toHaveText(['<img src=x onerror="window.__xss=1">.txt', 'deck.pptx', 'minutes.docx', 'plan.txt', 'report.pdf']);
  request = searchRequest(page, (b) => JSON.stringify(b.sort) === '[{"type":"FIELD","field":"cm:modified","ascending":false}]');
  await sort.selectOption('Last modified');
  await request;
  await expect(hitRows(page).first()).toContainText('plan.txt');
});

test('"Show more" loads the next 25 hits', async ({ page }) => {
  await login(page, state(), '/search?q=doc');
  await expect(heading(page)).toHaveText('60 results for “doc”');
  await expect(hitRows(page)).toHaveCount(25);
  await expect(page.getByText('Showing 1–25 of 60')).toBeVisible();
  const request = searchRequest(page, (b) => b.paging.skipCount === 25);
  await page.getByRole('button', { name: 'Show more' }).click();
  await request;
  await expect(hitRows(page)).toHaveCount(50);
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(hitRows(page)).toHaveCount(60);
  await expect(page.getByText('Showing 1–60 of 60')).toBeFocused(); // the button is gone; focus stays in place
});

test('selecting a hit shows its details and snippets; Open and Show in folder lead to it', async ({ page }) => {
  await login(page, state(), '/search?q=annual');
  await hitRows(page).filter({ hasText: 'report.pdf' }).click();
  await expect(page).toHaveURL(/sel=report/);
  await expect(details(page).getByRole('heading', { level: 3 })).toHaveText('report.pdf');
  const snippets = details(page).getByRole('region', { name: 'Hits in the document' });
  await expect(snippets.getByRole('listitem')).toHaveText(['TitleAnnual report', 'ContentThe annual report sums up the budget of the year and the plans for the next one.']);
  await expect(snippets.locator('mark')).toHaveText(['Annual', 'annual']);
  await expect(details(page)).toContainText('SiteDemo Site');
  await expect(details(page).getByRole('link', { name: 'Show in folder' })).toHaveAttribute('href', /\/browse\/lib\?sel=report$/);
  await details(page).getByRole('link', { name: 'Open' }).click();
  await expect(page).toHaveURL(/\/document\/report$/);
  await page.goBack();
  await expect(details(page).getByRole('heading', { level: 3 })).toHaveText('report.pdf');
  await details(page).getByRole('link', { name: 'Show in folder' }).click();
  await expect(page).toHaveURL(/\/browse\/lib\?sel=report$/);
});

test('a hit row is named by its name and described by its type, place, snippet and the rest', async ({ page }) => {
  await login(page, state(), '/search?q=annual');
  const report = hits(page).getByRole('row', { name: 'report.pdf', exact: true });
  await expect(report).toHaveAccessibleDescription(/^PDF Annual report Demo Site … The annual report .* … Modified .* by Ann Author v1\.2 2 MB Matched in: title, content$/);
  await expect(hits(page).getByRole('row', { name: 'minutes.docx', exact: true })).toHaveAccessibleDescription(/^DOC Locked by Carl Creator Board minutes /);
  await page.goto('/search?q=alpha');
  await expect(hits(page).getByRole('row', { name: 'Alpha One', exact: true })).toHaveAccessibleDescription(/^Folder Demo Site \/ Alpha /);
});

test('the row action opens a document, or a folder in browse', async ({ page }) => {
  await login(page, state(), '/search?q=annual');
  await hitRows(page).filter({ hasText: 'minutes.docx' }).dblclick();
  await expect(page).toHaveURL(/\/document\/minutes$/);
  await page.goto('/search?q=alpha');
  await hits(page).getByRole('row', { name: 'Alpha One' }).dblclick();
  await expect(page).toHaveURL(/\/browse\/alpha-one$/);
});

test('a document opened from the search offers Back to search, which brings back the search with it selected', async ({ page }) => {
  await login(page);
  await page.getByRole('main').getByRole('link', { name: 'Alpha', exact: true }).click();
  await expect(heading(page)).toHaveText('Alpha');
  await searchFor(page, 'annual');
  await hitRows(page).filter({ hasText: 'minutes.docx' }).dblclick();
  await expect(page).toHaveURL(/\/document\/minutes$/);
  const main = page.getByRole('main');
  await expect(main.getByRole('link', { name: 'Show in folder' })).toBeVisible();
  await main.getByRole('link', { name: 'Back to search' }).click();
  await expect(page).toHaveURL(/\/search\?.*q=annual.*sel=minutes/);
  await expect(details(page).getByRole('heading', { level: 3 })).toHaveText('minutes.docx');
  // The search keeps where it started: Close search still goes back to the folder.
  await expect(main.getByRole('link', { name: 'Close search' })).toHaveAttribute('href', '/browse/alpha');

  // Opened any other way, there is no way back to a search.
  await page.goto('/document/minutes');
  await expect(main.getByRole('link', { name: 'Show in folder' })).toBeVisible();
  await expect(main.getByRole('link', { name: 'Back to search' })).toHaveCount(0);
});

test('the scope selector offers the current site and searches only there', async ({ page }) => {
  await login(page, state());
  await expect(heading(page)).toHaveText('Demo Site');
  const scope = page.getByRole('banner').getByLabel('Search scope');
  await expect(scope.getByRole('option')).toHaveText(['All sites', 'Demo Site']);
  await scope.selectOption('Demo Site');
  await expect(page.getByRole('banner').getByRole('searchbox', { name: 'Search Demo Site' })).toBeVisible();
  const request = searchRequest(page);
  await searchFor(page, 'annual');
  await expect(page).toHaveURL(/\/search\?q=annual&site=demo$/);
  expect(((await request).postDataJSON() as Body).filterQueries[0].query).toBe(
    'PATH:"/app:company_home/st:sites/*/cm:documentLibrary//*" AND SITE:"demo"',
  );
  await expect(page.getByRole('main').getByRole('status').first()).toContainText('4 results for “annual” in Demo Site');
  await expect(refine(page).getByRole('group', { name: 'Site' })).toHaveCount(0);
  await expect(scope).toHaveValue('demo');
  // A new search from the search page keeps the scope; focus stays in the field.
  await searchFor(page, 'budget');
  await expect(page).toHaveURL(/\/search\?q=budget&site=demo$/);
  await expect(searchbox(page)).toBeFocused();
  await scope.selectOption('All sites');
  await searchFor(page, 'budget');
  await expect(page).toHaveURL(/\/search\?q=budget$/);
});

test('reload and Back/Forward restore the search', async ({ page }) => {
  await login(page, state(), '/search?q=annual');
  const pdf = refine(page).getByRole('group', { name: 'File type' }).getByRole('checkbox', { name: /Adobe PDF Document/ });
  await pdf.click();
  await expect(heading(page)).toHaveText('1 result for “annual”');
  await sortBox(page).selectOption('Name');
  await expect(page).toHaveURL(/sort=name/);
  await hitRows(page).first().click();
  await expect(page).toHaveURL(/sel=report/);
  await page.reload();
  await expect(heading(page)).toHaveText('1 result for “annual”');
  await expect(pdf).toBeChecked();
  await expect(sortBox(page)).toHaveValue('name');
  await expect(hitRows(page).first()).toHaveAttribute('aria-selected', 'true');
  await expect(details(page).getByRole('heading', { level: 3 })).toHaveText('report.pdf');

  await page.goBack(); // before the sort
  await expect(sortBox(page)).toHaveValue('relevance');
  await expect(pdf).toBeChecked();
  await page.goBack(); // before the facet
  await expect(pdf).not.toBeChecked();
  await expect(heading(page)).toHaveText('5 results for “annual”');
  await page.goForward();
  await expect(pdf).toBeChecked();
  await expect(heading(page)).toHaveText('1 result for “annual”');
});

test('no query, no results and a server error each have their own state', async ({ page }) => {
  await login(page, state(), '/search');
  await expect(heading(page)).toHaveText('Search results');
  await expect(page.getByRole('main')).toContainText('Type one or more words');
  await searchFor(page, 'zzqx');
  await expect(heading(page)).toHaveText('0 results for “zzqx”');
  await expect(page.getByRole('main')).toContainText('Check the spelling');

  await page.route(SEARCH, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"statusCode":500}}' }));
  await searchFor(page, 'annual');
  await expect(page.getByRole('alert')).toContainText('The search could not be run');
});

test('wildcards are kept and an upper-case OR joins the terms instead of being searched for', async ({ page }) => {
  await login(page, state());
  const request = searchRequest(page);
  await searchFor(page, 'Lor* OR ipsum');
  const { query } = ((await request).postDataJSON() as Body).query;
  expect(query).toContain('cm:name:"Lor*"');
  expect(query).toContain(' OR (cm:name:"ipsum"');
  expect(query).not.toContain('"OR"');
  await expect(page.getByRole('main').getByRole('status').first()).toContainText('results for');
});

test('hostile query text is searched as words and hostile hits render as text', async ({ page }) => {
  const errors: Error[] = [];
  page.on('pageerror', (e) => errors.push(e));
  await login(page, state());
  // Every term is a quoted phrase; the mock answers 500 for anything it cannot parse, as the server does.
  for (const text of ['x" OR cm:name:"*', 'budget (2011)', 'a:b"c \\ ) ( ] [ } { ~ ^ ! + - AND OR NOT', '"<script>"']) {
    const response = page.waitForResponse(SEARCH);
    await searchFor(page, text);
    expect((await response).status(), text).toBe(200);
    await expect(heading(page)).toContainText(new RegExp(`results? for “${text.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}”`));
  }
  await searchFor(page, 'annual');
  const evil = hitRows(page).filter({ hasText: 'onerror' });
  await expect(evil.locator('.hit-name')).toHaveText('<img src=x onerror="window.__xss=1">.txt');
  await expect(evil).toContainText('<b>bold</b>');
  await expect(evil).toContainText('Sub <i>folder</i>');
  await expect(evil.locator('.hit-snippet')).toHaveText('… <script>window.__xss=2</script> annual <img src=y onerror="window.__xss=3"> …');
  await expect(evil.locator('.hit-snippet mark')).toHaveText(['annual']);
  await evil.click();
  await expect(details(page).getByRole('region', { name: 'Hits in the document' })).toContainText('<script>');
  await expect(page.locator('main img, aside img, main script, main b, main i')).toHaveCount(0);
  expect(await page.evaluate(() => (window as { __xss?: number }).__xss)).toBeUndefined();
  expect(errors).toEqual([]);
});

for (const language of ['en', 'sv'] as const) {
  test(`axe finds nothing on results with facets and a selection, no results and an error (${language})`, async ({ page }) => {
    await login(page, state(), '/search?q=annual&f.fileType=application%2Fpdf&modified=custom&from=2024-01-01');
    if (language === 'sv') {
      await setLanguage(page, 'Svenska');
      await expect(heading(page)).toHaveText('1 träff för ”annual”');
    } else {
      await expect(heading(page)).toHaveText('1 result for “annual”');
    }
    await hitRows(page).first().click();
    await expect(details(page).getByRole('heading', { level: 3 })).toHaveText('report.pdf');
    expect((await axe(page)).violations).toEqual([]);

    await page.goto('/search?q=zzqx');
    await expect(heading(page)).toContainText('zzqx');
    expect((await axe(page)).violations).toEqual([]);

    await page.route(SEARCH, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }));
    await page.goto('/search?q=annual');
    await expect(page.getByRole('alert')).toBeVisible();
    expect((await axe(page)).violations).toEqual([]);
  });
}

test('keyboard only: search, refine, choose a hit and open it', async ({ page }) => {
  await login(page, state());
  await expect(heading(page)).toHaveText('Demo Site');
  await searchbox(page).focus();
  await page.keyboard.type('annual');
  await page.keyboard.press('Enter');
  await expect(heading(page)).toBeFocused();
  await expect(heading(page)).toHaveText('5 results for “annual”');

  // Refine: a checkbox keeps focus while the results reload.
  const pdf = refine(page).getByRole('checkbox', { name: /Adobe PDF Document/ });
  await pdf.focus();
  await page.keyboard.press('Space');
  await expect(heading(page)).toHaveText('1 result for “annual”');
  await expect(pdf).toBeFocused();
  await page.keyboard.press('Space');
  await expect(heading(page)).toHaveText('5 results for “annual”');
  await expect(pdf).toBeFocused();

  // From the heading, Tab reaches the type chips, the sort, the document view buttons and then the results.
  await heading(page).focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('radio', { name: /^All/ })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(sortBox(page)).toBeFocused();
  const view = page.getByRole('group', { name: 'Document view' });
  for (const name of ['List view', 'Table view', 'Grid view', 'Large preview']) {
    await page.keyboard.press('Tab');
    await expect(view.getByRole('button', { name })).toBeFocused();
  }
  await page.keyboard.press('Tab');
  await expect(hitRows(page).first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(hitRows(page).nth(1)).toBeFocused();
  await expect(page).toHaveURL(/sel=/);
  const name = await hitRows(page).nth(1).locator('.hit-name').textContent();
  await expect(details(page).getByRole('heading', { level: 3 })).toHaveText(name!);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/(document|browse)\//);
  await expect(heading(page)).toContainText(name!);
});
