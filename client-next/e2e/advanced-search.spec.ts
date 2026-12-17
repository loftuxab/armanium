import { expect, test, type Page, type Request } from '@playwright/test';
import { axe, login, setLanguage } from './helpers';

test.use({ timezoneId: 'UTC', locale: 'en-US', viewport: { width: 1280, height: 720 } });

const SEARCH = /\/search\/versions\/1\/search$/;
type Body = { query: { query: string }; filterQueries: { query: string; tags?: string[] }[] };

const main = (page: Page) => page.getByRole('main');
const closeSearch = (page: Page) => main(page).getByRole('link', { name: 'Close search' });
const nameField = (page: Page) => main(page).getByRole('textbox', { name: 'Name' });
const textField = (page: Page) => main(page).getByRole('textbox', { name: 'Text', exact: true });
const headerField = (page: Page) => page.getByRole('banner').getByRole('search').getByRole('searchbox');
const hitType = (page: Page) => page.getByRole('radiogroup', { name: 'Type of hit' });
const chips = (page: Page) => main(page).getByRole('list', { name: 'Active filters' });
const searchButton = (page: Page) => main(page).getByRole('button', { name: 'Search', exact: true });
const resultsTable = (page: Page) => main(page).getByRole('grid', { name: 'Search results' }).and(page.locator('table'));
const resultsList = (page: Page) => main(page).getByRole('grid', { name: 'Search results' }).and(page.locator('.hit-list'));
const summary = (page: Page) => page.locator('.search-summary');
const views = (page: Page) => page.getByRole('group', { name: 'Document view' });
const collapseForm = (page: Page) => main(page).getByRole('button', { name: 'Hide Advanced search' });
const expandForm = (page: Page) => main(page).getByRole('button', { name: 'Advanced search', exact: true });
const refine = (page: Page) => page.getByRole('region', { name: 'Refine' });
const details = (page: Page) => page.getByRole('complementary');

const searchRequest = (page: Page, test: (body: Body) => boolean = () => true) =>
  page.waitForRequest((r: Request) => SEARCH.test(r.url()) && test(r.postDataJSON() as Body));

/** The form section is open for the address of the old advanced page. */
async function openAdvanced(page: Page, path = '/search/advanced') {
  await login(page);
  await page.goto(path);
  await expect(nameField(page)).toBeVisible();
}

async function showTable(page: Page) {
  await views(page).getByRole('button', { name: 'Table view' }).click();
  await expect(resultsTable(page)).toBeVisible();
}

test('the old advanced search address opens the form on the search page', async ({ page }) => {
  await openAdvanced(page);
  await expect(page).toHaveURL(/\/search\/?$/);
  await expect(main(page).getByRole('heading', { level: 2, name: 'Advanced search' })).toBeVisible();
});

test('advanced search: the form submits AFTS filters and the hits show on the search page', async ({ page }) => {
  await openAdvanced(page);
  const request = searchRequest(page, (b) =>
    b.filterQueries.some((f) => f.query === 'cm:name:"*report*"')
    && b.filterQueries.some((f) => f.query === 'TYPE:"cm:content"'));
  await nameField(page).fill('report');
  await searchButton(page).click();
  await expect(page).toHaveURL(/\/search\?.*form=content.*sf\.name=report/);
  const body = (await request).postDataJSON() as Body;
  // Only documents are asked for: the form's type, once, also in the query.
  expect(body.query.query).toBe('TYPE:"cm:content"');
  expect(body.filterQueries.filter((f) => f.query.startsWith('TYPE:')).map((f) => f.query)).toEqual(['TYPE:"cm:content"']);

  // The list with the hit highlights is the default view; the criteria are chips like any filter.
  await expect(resultsList(page).getByRole('row').filter({ hasText: 'report.pdf' })).toBeVisible();
  await expect(summary(page)).toContainText(/result/);
  await expect(main(page).getByRole('list', { name: 'Active filters' }).getByText('Name: report')).toBeVisible();
  await expect(nameField(page)).toHaveValue('report');
});

test('advanced search: a form search is a search of the page: words, facets, Refine and Details work with it', async ({ page }) => {
  await openAdvanced(page);
  await nameField(page).fill('report');
  await searchButton(page).click();
  await expect(resultsList(page).getByRole('row').filter({ hasText: 'report.pdf' })).toBeVisible();
  // The left panel is Refine, not Browse, and a selected hit shows in the right panel.
  await expect(refine(page)).toBeVisible();
  await resultsList(page).getByRole('row').filter({ hasText: 'report.pdf' }).click();
  await expect(page).toHaveURL(/sel=/);
  await expect(details(page).getByRole('heading', { level: 3 })).toHaveText('report.pdf');
  // The words of the header search narrow it further, the form stays.
  const request = searchRequest(page, (b) => b.query.query.includes('annual') && b.filterQueries.some((f) => f.query === 'cm:name:"*report*"'));
  await page.getByRole('search').getByRole('searchbox').fill('annual');
  await page.getByRole('search').getByRole('button', { name: 'Search', exact: true }).click();
  await request;
  await expect(page).toHaveURL(/q=annual.*form=content/);
});

test('advanced search: file type adds a mimetype filter and shows as a chip', async ({ page }) => {
  await openAdvanced(page);
  const fileType = main(page).getByRole('combobox', { name: 'File type' });
  const request = searchRequest(page, (b) =>
    b.filterQueries.some((f) => f.query === 'cm:content.mimetype:"application/pdf"'));
  await fileType.selectOption({ label: 'PDF' });
  await searchButton(page).click();
  await expect(page).toHaveURL(/sf\.mimetype=pdf/);
  await request;
  await expect(main(page).getByRole('list', { name: 'Active filters' }).getByText('File type: PDF')).toBeVisible();
  await expect(fileType).toHaveValue('pdf');
});

test('advanced search: the table view lists the hits with their location, and Back to search comes back', async ({ page }) => {
  await openAdvanced(page);
  await nameField(page).fill('report');
  await searchButton(page).click();
  await showTable(page);
  const table = resultsTable(page);
  await expect(table.getByRole('columnheader')).toContainText(['Type', 'Name', 'Location', 'Modified', 'Version', 'Size']);
  await expect(table.getByRole('checkbox')).toHaveCount(0);
  const row = table.getByRole('row').filter({ hasText: 'report.pdf' });
  await row.dblclick();
  await expect(page).toHaveURL(/\/document\//);
  await main(page).getByRole('link', { name: 'Back to search' }).click();
  await expect(page).toHaveURL(/\/search\?.*sf\.name=report.*sel=/);
  await expect(resultsTable(page).getByRole('rowheader').filter({ hasText: 'report.pdf' })).toBeVisible();
});

test('advanced search: Folders switches to the folder form, keeps shared values and searches cm:folder', async ({ page }) => {
  await openAdvanced(page);
  const kind = main(page).getByRole('combobox', { name: 'Search for' });
  const fileType = main(page).getByRole('combobox', { name: 'File type' });
  await expect(kind).toHaveValue('content');
  // The core forms come first; the forms of app.config.json and of src/custom follow them.
  await expect(kind.getByRole('option').nth(0)).toHaveText('Documents');
  await expect(kind.getByRole('option').nth(1)).toHaveText('Folders');
  await expect(fileType).toBeVisible();
  await nameField(page).fill('alpha');

  await kind.selectOption({ label: 'Folders' });
  await expect(kind).toHaveValue('folder');
  await expect(fileType).toHaveCount(0);
  await expect(main(page).getByRole('textbox', { name: 'Created' })).toHaveCount(0);
  await expect(nameField(page)).toHaveValue('alpha');

  const request = searchRequest(page, (b) => b.filterQueries.some((f) => f.query === 'TYPE:"cm:folder"' && !f.tags));
  await searchButton(page).click();
  await expect(page).toHaveURL(/form=folder.*sf\.name=alpha/);
  const body = (await request).postDataJSON() as Body;
  // Only folders are asked for: no documents in the query or the filters, and no type chips to widen it.
  expect(body.query.query).toBe('TYPE:"cm:folder"');
  expect(body.filterQueries.filter((f) => f.query.startsWith('TYPE:')).map((f) => f.query)).toEqual(['TYPE:"cm:folder"']);
  await expect(hitType(page)).toHaveCount(0);
  await showTable(page);
  await resultsTable(page).getByRole('row').filter({ hasText: 'Alpha' }).first().dblclick();
  await expect(page).toHaveURL(/\/browse\//);
});

test('advanced search: switching kind with results shown searches again with the shared values', async ({ page }) => {
  await openAdvanced(page, '/search?q=&form=content&sf.name=report&sf.mimetype=pdf&type=documents');
  await expect(resultsList(page).getByRole('row').filter({ hasText: 'report.pdf' })).toBeVisible();
  await main(page).getByRole('combobox', { name: 'Search for' }).selectOption({ label: 'Folders' });
  await expect(page).toHaveURL(/form=folder/);
  await expect(page).not.toHaveURL(/mimetype/);
  await expect(nameField(page)).toHaveValue('report');
  await page.goBack();
  await expect(page).toHaveURL(/form=content.*sf\.mimetype=pdf/);
  await expect(main(page).getByRole('combobox', { name: 'File type' })).toHaveValue('pdf');
});

test('advanced search: switching form shows the other form also when no value carries over', async ({ page }) => {
  await openAdvanced(page, '/search?type=documents&form=content&sf.mimetype=pdf');
  const kind = main(page).getByRole('combobox', { name: 'Search for' });
  await expect(main(page).getByRole('combobox', { name: 'File type' })).toHaveValue('pdf');
  await kind.focus();
  await kind.selectOption({ label: 'Folders' });
  await expect(kind).toHaveValue('folder');
  await expect(main(page).getByRole('combobox', { name: 'File type' })).toHaveCount(0);
  // The page goes from hits to no search: the same form section stays, with focus on the list.
  await expect(kind).toBeFocused();
  await expect(page).toHaveURL(/form=folder/);
  await expect(page).not.toHaveURL(/mimetype/);
  // Neither words nor values: no search, the form stays open with its fields.
  await expect(nameField(page)).toHaveValue('');
  await expect(resultsList(page)).toHaveCount(0);
});

test('advanced search: the form picked stays when the header field searches', async ({ page }) => {
  await openAdvanced(page);
  const kind = main(page).getByRole('combobox', { name: 'Search for' });
  await kind.selectOption({ label: 'Folders' });
  await headerField(page).fill('alpha');
  await page.getByRole('search').getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page).toHaveURL(/\/search\?q=alpha$/);
  await expect(resultsList(page)).toBeVisible();
  await expect(kind).toHaveValue('folder');
  await expect(textField(page)).toHaveValue('alpha');
});

test('advanced search: Clear all filters drops the form with its kind, and removing the form chip focuses the chip left', async ({ page }) => {
  await openAdvanced(page, '/search?q=alpha&type=folders&form=folder&sf.name=alpha&mine=1');
  await expect(chips(page).getByRole('listitem')).toHaveText(['My documents', 'Folders', 'Name: alpha']);
  // The form's field chips go with it: focus goes to the chip now last, not to the heading.
  await chips(page).getByRole('button', { name: 'Remove filter Folders' }).click();
  await expect(page).toHaveURL(/\/search\?q=alpha&mine=1$/);
  await expect(chips(page).getByRole('button', { name: 'Remove filter My documents' })).toBeFocused();

  await page.goto('/search?q=alpha&type=folders&form=folder');
  await expect(chips(page).getByRole('listitem')).toHaveText(['Folders']);
  await main(page).getByRole('button', { name: 'Clear all filters' }).click();
  await expect(page).toHaveURL(/\/search\?q=alpha$/);
  await expect(hitType(page)).toBeVisible();
  await expect(hitType(page).getByRole('radio', { name: /^All/ })).toBeChecked();
});

test('advanced search: the text field searches q like the header field, and shows what the header searched', async ({ page }) => {
  await openAdvanced(page);
  await expect(textField(page)).toHaveValue('');
  // Words alone are a form search: the documents form asks for documents only, with the same text query as the header.
  const request = searchRequest(page, (b) => b.query.query.includes('cm:content:"annual"'));
  await textField(page).fill('annual');
  await searchButton(page).click();
  await expect(page).toHaveURL(/\/search\?q=annual&type=documents&form=content$/);
  const body = (await request).postDataJSON() as Body;
  expect(body.filterQueries.filter((f) => f.query.startsWith('TYPE:')).map((f) => f.query)).toEqual(['TYPE:"cm:content"']);
  await expect(headerField(page)).toHaveValue('annual');
  await expect(resultsList(page).getByRole('row').filter({ hasText: 'report.pdf' })).toBeVisible();

  await headerField(page).fill('report');
  await page.getByRole('search').getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page).toHaveURL(/q=report.*form=content/);
  await expect(textField(page)).toHaveValue('report');
});

test('advanced search: Folders with words finds only folders, with a chip for the form that removing gives all types', async ({ page }) => {
  await openAdvanced(page);
  await main(page).getByRole('combobox', { name: 'Search for' }).selectOption({ label: 'Folders' });
  const request = searchRequest(page, (b) => b.query.query.includes('"alpha"'));
  await textField(page).fill('alpha');
  await searchButton(page).click();
  await expect(page).toHaveURL(/q=alpha&type=folders&form=folder$/);
  const body = (await request).postDataJSON() as Body;
  expect(body.filterQueries.filter((f) => f.query.startsWith('TYPE:')).map((f) => f.query)).toEqual(['TYPE:"cm:folder"']);
  await expect(resultsList(page).getByRole('row').first()).toContainText('Alpha');
  await expect(chips(page).getByRole('listitem')).toHaveText(['Folders']);
  await expect(hitType(page)).toHaveCount(0);

  const all = searchRequest(page, (b) => b.query.query.includes('"alpha"') && !b.filterQueries.some((f) => f.query === 'TYPE:"cm:folder"'));
  await chips(page).getByRole('button', { name: 'Remove filter Folders' }).click();
  await expect(page).toHaveURL(/\/search\?q=alpha$/);
  await all;
  await expect(hitType(page)).toBeVisible();
  await expect(chips(page)).toHaveCount(0);
  await expect(textField(page)).toHaveValue('alpha');
});

test('advanced search: removing the last field chip keeps the form; its chip leaves it', async ({ page }) => {
  await openAdvanced(page, '/search?q=&type=documents&form=content&sf.mimetype=pdf');
  await expect(chips(page).getByRole('listitem')).toHaveText(['Documents', 'File type: PDF']);
  await chips(page).getByRole('button', { name: 'Remove filter File type: PDF' }).click();
  // No words and no values left: no search, the form still picked.
  await expect(page).toHaveURL(/form=content/);
  await expect(page).not.toHaveURL(/mimetype/);
  await expect(main(page).getByRole('combobox', { name: 'Search for' })).toHaveValue('content');
});

test('advanced search: the four views of the hits', async ({ page }) => {
  await openAdvanced(page);
  await nameField(page).fill('report');
  await searchButton(page).click();
  await expect(resultsList(page)).toBeVisible();
  await views(page).getByRole('button', { name: 'Table view' }).click();
  await expect(resultsTable(page)).toBeVisible();
  await expect(resultsList(page)).toHaveCount(0);
  await views(page).getByRole('button', { name: 'Grid view' }).click();
  await expect(main(page).locator('.hit-grid')).toBeVisible();
  await expect(resultsTable(page)).toHaveCount(0);
  await views(page).getByRole('button', { name: 'Large preview' }).click();
  await expect(main(page).locator('.preview-view')).toBeVisible();
  await views(page).getByRole('button', { name: 'List view' }).click();
  await expect(resultsList(page)).toBeVisible();
});

test('advanced search: hiding the form keeps the search; showing it restores the fields', async ({ page }) => {
  await openAdvanced(page);
  await nameField(page).fill('report');
  await searchButton(page).click();
  await expect(resultsList(page).getByRole('row').filter({ hasText: 'report.pdf' })).toBeVisible();

  await collapseForm(page).click();
  await expect(expandForm(page)).toBeVisible();
  await expect(expandForm(page)).toBeFocused();
  await expect(nameField(page)).toHaveCount(0);
  await expect(main(page).getByRole('list', { name: 'Active filters' }).getByText('Name: report')).toBeVisible();
  await expect(resultsList(page).getByRole('row').filter({ hasText: 'report.pdf' })).toBeVisible();

  await expandForm(page).click();
  await expect(nameField(page)).toHaveValue('report');
  await expect(collapseForm(page)).toBeFocused();
});

test('advanced search: a form from app.config.json, with its own columns in the table', async ({ page }) => {
  await page.context().route('**/app.config.json', (route) => route.fulfill({
    json: {
      searchForms: [{
        id: 'memo',
        label: { en: 'Memos' },
        title: { en: 'Find memos' },
        kind: 'documents',
        appliesTo: ['cm:content'],
        fields: [{ id: 'name', property: 'cm:name', label: { en: 'Memo name' } }],
        columns: [{ property: 'cm:author', label: { en: 'Written by' } }],
      }, { id: 'broken', label: { en: 'Broken' }, appliesTo: [], fields: [] }],
    },
  }));
  await openAdvanced(page);
  const kind = main(page).getByRole('combobox', { name: 'Search for' });
  await expect(kind.getByRole('option')).toHaveText(['Documents', 'Folders', 'Memos']);
  await expect(main(page).locator('.advanced-search-lead')).toHaveText(/^Find documents by name/);
  await kind.selectOption({ label: 'Memos' });
  // A configured form without a lead of its own has none: the core text describes other fields.
  await expect(main(page).locator('.advanced-search-lead')).toHaveCount(0);
  await expect(textField(page)).toBeVisible();
  await main(page).getByRole('textbox', { name: 'Memo name' }).fill('report');
  await searchButton(page).click();
  await expect(page).toHaveURL(/form=memo.*sf\.name=report/);
  await showTable(page);
  await expect(resultsTable(page).getByRole('columnheader')).toContainText(['Type', 'Name', 'Location', 'Modified', 'Version', 'Size', 'Written by']);

  // The default form has none of them: the columns of the form are the form's.
  await kind.selectOption({ label: 'Documents' });
  await expect(page).toHaveURL(/form=content/);
  await expect(resultsTable(page)).toBeVisible();
  await expect(resultsTable(page).getByRole('columnheader', { name: 'Written by' })).toHaveCount(0);
});

test('advanced search: Close search returns to where the user started', async ({ page }) => {
  await login(page);
  await main(page).getByRole('link', { name: 'Alpha', exact: true }).click();
  await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('Alpha');
  const mac = process.platform === 'darwin';
  await page.keyboard.press(mac ? 'Meta+k' : 'Control+k');
  const palette = page.getByRole('dialog', { name: 'Commands' });
  await expect(palette).toBeVisible();
  await palette.getByRole('textbox').fill('Advanced search');
  await palette.getByRole('option', { name: 'Advanced search', exact: true }).click();
  await expect(nameField(page)).toBeVisible();
  await expect(closeSearch(page)).toHaveAttribute('href', '/browse/alpha');
  await closeSearch(page).click();
  await expect(page).toHaveURL(/\/browse\/alpha$/);
  await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('Alpha');
});

test('advanced search: the header search control opens it, and Close search returns', async ({ page }) => {
  await login(page);
  await main(page).getByRole('link', { name: 'Alpha', exact: true }).click();
  await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('Alpha');
  await page.getByRole('search').getByRole('link', { name: 'Advanced search' }).click();
  await expect(nameField(page)).toBeVisible();
  await expect(closeSearch(page)).toHaveAttribute('href', '/browse/alpha');
  // Taken once: a later change of the search leaves the section as the user has it.
  await collapseForm(page).click();
  await page.getByRole('search').getByRole('searchbox').fill('annual');
  await page.getByRole('search').getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page).toHaveURL(/q=annual/);
  await expect(nameField(page)).toHaveCount(0);
  await expect(closeSearch(page)).toHaveAttribute('href', '/browse/alpha');
});

test('advanced search: the header search control carries the words typed but not searched', async ({ page }) => {
  await login(page);
  await main(page).getByRole('link', { name: 'Alpha', exact: true }).click();
  await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('Alpha');
  await headerField(page).fill('  annual ');
  await page.getByRole('search').getByRole('link', { name: 'Advanced search' }).click();
  await expect(page).toHaveURL(/\/search\?q=annual$/);
  await expect(textField(page)).toHaveValue('annual');
  await expect(headerField(page)).toHaveValue('annual');
  await expect(resultsList(page).getByRole('row').filter({ hasText: 'report.pdf' })).toBeVisible();

  // On the search page too: the words replace those searched, the rest of the search is kept.
  await headerField(page).fill('report');
  await page.getByRole('search').getByRole('link', { name: 'Advanced search' }).click();
  await expect(page).toHaveURL(/\/search\?q=report$/);
  await expect(textField(page)).toHaveValue('report');
});

test('advanced search: the palette entry carries the words typed in the header field', async ({ page }) => {
  await login(page);
  await headerField(page).fill('annual');
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
  const palette = page.getByRole('dialog', { name: 'Commands' });
  await palette.getByRole('textbox').fill('Advanced search');
  await palette.getByRole('option', { name: 'Advanced search', exact: true }).click();
  await expect(page).toHaveURL(/\/search\?q=annual$/);
  await expect(textField(page)).toHaveValue('annual');
});

test('advanced search: Clear drops the form filters and their results', async ({ page }) => {
  await openAdvanced(page, '/search?q=&form=content&sf.name=report&type=documents');
  await expect(nameField(page)).toHaveValue('report');
  await expect(resultsList(page).getByRole('row').filter({ hasText: 'report.pdf' })).toBeVisible();
  await main(page).getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(page).not.toHaveURL(/form=/);
  await expect(nameField(page)).toHaveValue('');
  await expect(resultsList(page)).toHaveCount(0);
});

for (const language of ['en', 'sv'] as const) {
  test(`axe finds nothing on the advanced search form and results (${language})`, async ({ page }) => {
    await login(page);
    if (language === 'sv') await setLanguage(page, 'Svenska');
    await page.goto('/search/advanced');
    const name = language === 'sv' ? 'Namn' : 'Name';
    const search = language === 'sv' ? 'Sök' : 'Search';
    const resultsName = language === 'sv' ? 'Sökresultat' : 'Search results';
    await expect(main(page).getByRole('textbox', { name })).toBeVisible();
    expect((await axe(page)).violations).toEqual([]);

    await main(page).getByRole('textbox', { name }).fill('report');
    await main(page).getByRole('button', { name: search, exact: true }).click();
    await expect(main(page).getByRole('grid', { name: resultsName })).toBeVisible();
    expect((await axe(page)).violations).toEqual([]);
    await page.getByRole('group').filter({ has: page.locator('button[aria-label="Tabellvy"], button[aria-label="Table view"]') }).getByRole('button', { name: language === 'sv' ? 'Tabellvy' : 'Table view' }).click();
    await expect(main(page).getByRole('grid', { name: resultsName }).and(page.locator('table'))).toBeVisible();
    expect((await axe(page)).violations).toEqual([]);
  });
}
