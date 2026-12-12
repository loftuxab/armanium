import { expect, test, type Page, type Request } from '@playwright/test';
import { axe, login, setLanguage } from './helpers';

test.use({ timezoneId: 'UTC', locale: 'en-US', viewport: { width: 1280, height: 720 } });

const SEARCH = /\/search\/versions\/1\/search$/;
type Body = { query: { query: string }; filterQueries: { query: string; tags?: string[] }[] };

const heading = (page: Page) => page.getByRole('main').getByRole('heading', { level: 1 });
const closeSearch = (page: Page) => page.getByRole('main').getByRole('link', { name: 'Close search' });
const nameField = (page: Page) => page.getByRole('main').getByRole('textbox', { name: 'Name' });
const searchButton = (page: Page) => page.getByRole('main').getByRole('button', { name: 'Search', exact: true });
const resultsList = (page: Page) => page.getByRole('main').getByRole('grid', { name: 'Search results' }).and(page.locator('table'));
const resultsSummary = (page: Page) => page.locator('.advanced-search-results .search-summary');
const collapseForm = (page: Page) => page.getByRole('main').getByRole('button', { name: 'Hide Advanced search' });
const expandForm = (page: Page) => page.getByRole('main').getByRole('button', { name: 'Show Advanced search' });

const searchRequest = (page: Page, test: (body: Body) => boolean = () => true) =>
  page.waitForRequest((r: Request) => SEARCH.test(r.url()) && test(r.postDataJSON() as Body));

async function openAdvanced(page: Page) {
  await login(page);
  await page.evaluate(() => localStorage.setItem('armanium.advancedSearch.formOpen', '1'));
  await page.goto('/search/advanced');
  await expect(heading(page)).toHaveText('Advanced search');
  await expect(nameField(page)).toBeVisible();
}

test('advanced search: form submits AFTS filters and shows hits on the same page', async ({ page }) => {
  await openAdvanced(page);
  const request = searchRequest(page, (b) =>
    b.filterQueries.some((f) => f.query === 'cm:name:"*report*"')
    && b.filterQueries.some((f) => f.query === 'TYPE:"cm:content"'));
  await nameField(page).fill('report');
  await searchButton(page).click();
  await expect(page).toHaveURL(/\/search\/advanced\?.*form=content.*sf\.name=report/);
  const body = (await request).postDataJSON() as Body;
  expect(body.filterQueries.some((f) => f.query === 'TYPE:"cm:content"')).toBe(true);
  expect(body.filterQueries.some((f) => f.query === 'cm:name:"*report*"')).toBe(true);
  // Only documents are asked for: the form's type, once, also in the query.
  expect(body.query.query).toBe('TYPE:"cm:content"');
  expect(body.filterQueries.filter((f) => f.query.startsWith('TYPE:')).map((f) => f.query)).toEqual(['TYPE:"cm:content"']);

  await expect(resultsList(page).getByRole('rowheader').filter({ hasText: 'report.pdf' })).toBeVisible();
  await expect(resultsSummary(page)).toContainText(/result/);
  await expect(nameField(page)).toHaveValue('report');
});

test('advanced search: file type adds a mimetype filter and shows in the rail', async ({ page }) => {
  await openAdvanced(page);
  const fileType = page.getByRole('main').getByRole('combobox', { name: 'File type' });
  const request = searchRequest(page, (b) =>
    b.filterQueries.some((f) => f.query === 'cm:content.mimetype:"application/pdf"'));
  await fileType.selectOption({ label: 'PDF' });
  await searchButton(page).click();
  await expect(page).toHaveURL(/sf\.mimetype=pdf/);
  await request;
  await collapseForm(page).click();
  await expect(page.getByRole('main').getByText('Documents · File type: PDF')).toBeVisible();
  await expandForm(page).click();
  await expect(fileType).toHaveValue('pdf');
});

test('advanced search: hits show in the folder documents table, with their location', async ({ page }) => {
  await openAdvanced(page);
  await nameField(page).fill('report');
  await searchButton(page).click();
  const table = resultsList(page);
  await expect(table.getByRole('columnheader')).toContainText(['Type', 'Name', 'Location', 'Modified', 'Version', 'Size']);
  await expect(table.getByRole('checkbox')).toHaveCount(0);
  const row = table.getByRole('row').filter({ hasText: 'report.pdf' });
  await row.dblclick();
  await expect(page).toHaveURL(/\/document\//);
  await page.getByRole('main').getByRole('link', { name: 'Back to search' }).click();
  await expect(page).toHaveURL(/\/search\/advanced\?.*sf\.name=report.*sel=/);
  await expect(resultsList(page).getByRole('rowheader').filter({ hasText: 'report.pdf' })).toBeVisible();
});

test('advanced search: Folders switches to the folder form, keeps shared values and searches cm:folder', async ({ page }) => {
  await openAdvanced(page);
  const kind = page.getByRole('main').getByRole('combobox', { name: 'Search for' });
  const fileType = page.getByRole('main').getByRole('combobox', { name: 'File type' });
  await expect(kind).toHaveValue('content');
  // The core forms come first; a fork's forms from src/custom follow them.
  await expect(kind.getByRole('option').nth(0)).toHaveText('Documents');
  await expect(kind.getByRole('option').nth(1)).toHaveText('Folders');
  await expect(fileType).toBeVisible();
  await nameField(page).fill('alpha');

  await kind.selectOption({ label: 'Folders' });
  await expect(kind).toHaveValue('folder');
  await expect(fileType).toHaveCount(0);
  await expect(page.getByRole('main').getByRole('textbox', { name: 'Created' })).toHaveCount(0);
  await expect(nameField(page)).toHaveValue('alpha');

  const request = searchRequest(page, (b) => b.filterQueries.some((f) => f.query === 'TYPE:"cm:folder"' && !f.tags));
  await searchButton(page).click();
  await expect(page).toHaveURL(/form=folder.*sf\.name=alpha/);
  const body = (await request).postDataJSON() as Body;
  // Only folders are asked for: no documents in the query or the filters.
  expect(body.query.query).toBe('TYPE:"cm:folder"');
  expect(body.filterQueries.filter((f) => f.query.startsWith('TYPE:')).map((f) => f.query)).toEqual(['TYPE:"cm:folder"']);
  const table = resultsList(page);
  await expect(table.getByRole('columnheader')).toContainText(['Type', 'Name', 'Location', 'Modified']);
  await expect(table.getByRole('columnheader', { name: 'Size' })).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Document view' }).getByRole('button', { name: 'Large preview' })).toHaveCount(0);
  await table.getByRole('row').filter({ hasText: 'Alpha' }).first().dblclick();
  await expect(page).toHaveURL(/\/browse\//);
});

test('advanced search: switching kind with results shown searches again with the shared values', async ({ page }) => {
  await login(page);
  await page.evaluate(() => localStorage.setItem('armanium.advancedSearch.formOpen', '1'));
  await page.goto('/search/advanced?form=content&sf.name=report&sf.mimetype=pdf&type=documents');
  await expect(resultsList(page).getByRole('rowheader').filter({ hasText: 'report.pdf' })).toBeVisible();
  await page.getByRole('main').getByRole('combobox', { name: 'Search for' }).selectOption({ label: 'Folders' });
  await expect(page).toHaveURL(/form=folder/);
  await expect(page).not.toHaveURL(/mimetype/);
  await expect(nameField(page)).toHaveValue('report');
  await page.goBack();
  await expect(page).toHaveURL(/form=content.*sf\.mimetype=pdf/);
  await expect(page.getByRole('main').getByRole('combobox', { name: 'File type' })).toHaveValue('pdf');
});

test('advanced search: document view switch on results', async ({ page }) => {
  await openAdvanced(page);
  await nameField(page).fill('report');
  await searchButton(page).click();
  await expect(resultsList(page)).toBeVisible();
  const view = page.getByRole('group', { name: 'Document view' });
  await view.getByRole('button', { name: 'Grid view' }).click();
  await expect(page.getByRole('main').locator('.hit-grid')).toBeVisible();
  await expect(resultsList(page)).toHaveCount(0);
  await view.getByRole('button', { name: 'Large preview' }).click();
  await expect(page.getByRole('main').locator('.preview-view')).toBeVisible();
  await view.getByRole('button', { name: 'List view' }).click();
  await expect(resultsList(page)).toBeVisible();
});

test('advanced search: collapse keeps criteria in the rail; expand restores the form', async ({ page }) => {
  await openAdvanced(page);
  await nameField(page).fill('report');
  await searchButton(page).click();
  await expect(resultsList(page).getByRole('rowheader').filter({ hasText: 'report.pdf' })).toBeVisible();

  await collapseForm(page).click();
  await expect(expandForm(page)).toBeVisible();
  await expect(page.getByRole('main').getByText('Documents · Name: report')).toBeVisible();
  await expect(nameField(page)).toHaveCount(0);
  await expect(resultsList(page).getByRole('rowheader').filter({ hasText: 'report.pdf' })).toBeVisible();

  await expandForm(page).click();
  await expect(nameField(page)).toHaveValue('report');
  await expect(collapseForm(page)).toBeVisible();
});

test('advanced search: Close search returns to where the user started', async ({ page }) => {
  await login(page);
  await page.getByRole('main').getByRole('link', { name: 'Alpha', exact: true }).click();
  await expect(heading(page)).toHaveText('Alpha');
  const mac = process.platform === 'darwin';
  await page.keyboard.press(mac ? 'Meta+k' : 'Control+k');
  const palette = page.getByRole('dialog', { name: 'Commands' });
  await expect(palette).toBeVisible();
  await palette.getByRole('textbox').fill('Advanced search');
  await palette.getByRole('option', { name: 'Advanced search', exact: true }).click();
  await expect(heading(page)).toHaveText('Advanced search');
  await expect(closeSearch(page)).toHaveAttribute('href', '/browse/alpha');
  await closeSearch(page).click();
  await expect(page).toHaveURL(/\/browse\/alpha$/);
  await expect(heading(page)).toHaveText('Alpha');
});

test('advanced search: the header search control opens it, and Close search returns', async ({ page }) => {
  await login(page);
  await page.getByRole('main').getByRole('link', { name: 'Alpha', exact: true }).click();
  await expect(heading(page)).toHaveText('Alpha');
  const entry = page.getByRole('search').getByRole('link', { name: 'Advanced search' });
  await expect(entry).not.toHaveAttribute('aria-current', 'page');
  await entry.click();
  await expect(heading(page)).toHaveText('Advanced search');
  await expect(entry).toHaveAttribute('aria-current', 'page');
  await expect(closeSearch(page)).toHaveAttribute('href', '/browse/alpha');
});

test('advanced search: Clear drops the URL filters and the results', async ({ page }) => {
  await login(page);
  await page.evaluate(() => localStorage.setItem('armanium.advancedSearch.formOpen', '1'));
  await page.goto('/search/advanced?form=content&sf.name=report&type=documents');
  await expect(heading(page)).toHaveText('Advanced search');
  await expect(nameField(page)).toHaveValue('report');
  await expect(resultsList(page).getByRole('rowheader').filter({ hasText: 'report.pdf' })).toBeVisible();
  await page.getByRole('main').getByRole('button', { name: 'Clear' }).click();
  await expect(page).toHaveURL(/\/search\/advanced\/?$/);
  await expect(nameField(page)).toHaveValue('');
  await expect(resultsList(page)).toHaveCount(0);
});

for (const language of ['en', 'sv'] as const) {
  test(`axe finds nothing on the advanced search form and results (${language})`, async ({ page }) => {
    await login(page);
    if (language === 'sv') await setLanguage(page, 'Svenska');
    await page.evaluate(() => localStorage.setItem('armanium.advancedSearch.formOpen', '1'));
    await page.goto('/search/advanced');
    const title = language === 'sv' ? 'Avancerad sökning' : 'Advanced search';
    await expect(heading(page)).toHaveText(title);
    expect((await axe(page)).violations).toEqual([]);

    const name = language === 'sv' ? 'Namn' : 'Name';
    const search = language === 'sv' ? 'Sök' : 'Search';
    const resultsName = language === 'sv' ? 'Sökresultat' : 'Search results';
    await page.getByRole('main').getByRole('textbox', { name }).fill('report');
    await page.getByRole('main').getByRole('button', { name: search, exact: true }).click();
    await expect(page.getByRole('main').getByRole('grid', { name: resultsName })).toBeVisible();
    expect((await axe(page)).violations).toEqual([]);
  });
}
