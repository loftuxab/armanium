import { expect, test, type Page, type Request } from './test';
import { file, login, type MockNode, type MockState } from './helpers';

test.use({ timezoneId: 'UTC', locale: 'en-US' });

const SEARCH = /\/search\/versions\/1\/search$/;
/** Modified at 00:30 on 5 March in Stockholm, which is still 4 March in UTC. */
const EXTRA: MockNode[] = [
  file('late', 'late-night.txt', 'alpha', { mime: 'text/plain', size: 10, modifiedAt: '2024-03-04T23:30:00.000+0000', content: 'Late annual notes.' }),
];
const state = (): MockState => ({ expired: false, extraNodes: EXTRA });

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const remove = (page: Page, chip: string | RegExp) =>
  page.getByRole('button', { name: typeof chip === 'string' ? `Remove filter ${chip}` : chip });
const sortBox = (page: Page) => page.getByRole('main').getByRole('combobox', { name: /^Sort/ });
type Body = { filterQueries: { query: string }[]; sort: unknown[] };
const searchRequest = (page: Page, test: (body: Body) => boolean = () => true) =>
  page.waitForRequest((r: Request) => SEARCH.test(r.url()) && test(r.postDataJSON() as Body));

test.describe('focus after removing a filter', () => {
  const URL = '/search?q=annual&locked=1&f.site=demo&f.site=other&modified=custom&from=2024-01-01';

  test('goes to the chip now in its place, or the previous one after the last', async ({ page }) => {
    await login(page, state(), URL);
    await expect(page.getByRole('list', { name: 'Active filters' }).getByRole('listitem')).toHaveCount(4);
    // A site chip in the middle: the next one takes its place.
    await remove(page, 'Site: Demo Site').focus();
    await page.keyboard.press('Enter');
    await expect(page).not.toHaveURL(/f\.site=demo/);
    await expect(remove(page, 'Site: Zeta Site')).toBeFocused();
    // The date chip, last: the previous one.
    await remove(page, /^Remove filter Modified/).focus();
    await page.keyboard.press('Enter');
    await expect(page).not.toHaveURL(/modified=/);
    await expect(remove(page, 'Site: Zeta Site')).toBeFocused();
    // The quick filter chip, first: the next one.
    await remove(page, 'Checked out').focus();
    await page.keyboard.press('Space');
    await expect(page).not.toHaveURL(/locked=/);
    await expect(remove(page, 'Site: Zeta Site')).toBeFocused();
    // The only chip left: the heading, which announces the new count.
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/search\?q=annual$/);
    await expect(heading(page)).toBeFocused();
    await expect(heading(page)).toHaveText(/results? for “annual”/);
  });

  test('"Clear all filters" moves focus to the heading', async ({ page }) => {
    await login(page, state(), URL);
    await page.getByRole('button', { name: 'Clear all filters' }).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/search\?q=annual$/);
    await expect(heading(page)).toBeFocused();
  });

  test('without words, the last chip leads to the heading of "no search yet"', async ({ page }) => {
    await login(page, state(), '/search?q=&locked=1');
    await remove(page, 'Checked out').focus();
    await page.keyboard.press('Enter');
    await expect(heading(page)).toHaveText('Search results');
    await expect(heading(page)).toBeFocused();
  });
});

test('without words the sort is Last modified and Relevance is not offered; with words it is', async ({ page }) => {
  let request = searchRequest(page, (b) => JSON.stringify(b.sort) === '[{"type":"FIELD","field":"cm:modified","ascending":false}]');
  await login(page, state(), '/search?q=&locked=1');
  await request;
  await expect(sortBox(page)).toHaveValue('modified');
  await expect(sortBox(page).getByRole('option')).toHaveText(['Last modified', 'Name']);
  // An explicit relevance sort without words behaves the same.
  request = searchRequest(page, (b) => JSON.stringify(b.sort) === '[{"type":"FIELD","field":"cm:modified","ascending":false}]');
  await page.goto('/search?q=&locked=1&sort=relevance');
  await request;
  await expect(sortBox(page)).toHaveValue('modified');
  await sortBox(page).selectOption('Name');
  await expect(page).toHaveURL(/sort=name/);

  request = searchRequest(page, (b) => JSON.stringify(b.sort) === '[{"type":"SCORE","ascending":false}]');
  await page.goto('/search?q=annual&locked=1');
  await request;
  await expect(sortBox(page)).toHaveValue('relevance');
  await expect(sortBox(page).getByRole('option')).toHaveText(['Relevance', 'Last modified', 'Name']);
});

test.describe('a custom date range means local days', () => {
  test.use({ timezoneId: 'Europe/Stockholm' });

  test('a document modified just after local midnight is on that local day', async ({ page }) => {
    const request = searchRequest(page, (b) =>
      b.filterQueries.some((f) => f.query === 'cm:modified:["2024-03-04T23:00:00.000Z" TO "2024-03-05T22:59:59.999Z"]'));
    await login(page, state(), '/search?q=late&modified=custom&from=2024-03-05&to=2024-03-05');
    await request;
    await expect(heading(page)).toHaveText('1 result for “late”');
    await page.goto('/search?q=late&modified=custom&from=2024-03-04&to=2024-03-04');
    await expect(heading(page)).toHaveText('0 results for “late”');
    await expect(page).toHaveURL(/from=2024-03-04&to=2024-03-04/); // the URL keeps plain days
  });
});

test('search text is capped at 500 characters, so a reload still shows the results', async ({ page }) => {
  await login(page, state());
  await expect(heading(page)).toHaveText('Demo Site');
  const long = 'annual '.repeat(100); // 700 characters
  const searchbox = page.getByRole('banner').getByRole('searchbox');
  await searchbox.fill(long);
  await expect(searchbox).toHaveValue(long.slice(0, 500));
  await searchbox.press('Enter');
  await expect(heading(page)).toHaveText(/^\d+ results? for “annual/);
  await page.reload();
  await expect(heading(page)).toHaveText(/^\d+ results? for “annual/);
  expect(new URL(page.url()).searchParams.get('q')).toHaveLength(500);

  // A longer hand-made URL is cut too.
  await page.goto(`/search?q=${encodeURIComponent(long + long)}`);
  await expect(heading(page)).toHaveText(/^\d+ results? for “annual/);
  await expect(searchbox).toHaveValue(long.slice(0, 500));

  // The site's Filter field has the same limit.
  await page.goto('/browse/lib');
  const filterField = page.getByRole('navigation', { name: 'Browse' }).getByRole('searchbox', { name: 'Search in the site' });
  await filterField.fill(long);
  await expect(filterField).toHaveValue(long.slice(0, 500));
});

// The router writes the URL at once and renders it a moment later; a second change in that moment
// must be built from the URL, not from the search the page still shows, or it drops the first.
test.describe('a change right after another keeps both', () => {
  const pdfBox = (page: Page) =>
    page.getByRole('region', { name: 'Refine' }).getByRole('group', { name: 'File type' }).getByRole('checkbox', { name: /Adobe PDF Document/ });

  test('a facet, then at once a sort', async ({ page }) => {
    await login(page, state(), '/search?q=annual');
    await expect(heading(page)).toHaveText(/results? for “annual”/);
    const [box, sort] = [await pdfBox(page).elementHandle(), await sortBox(page).elementHandle()];
    await page.evaluate(([b, s]) => {
      (b as HTMLInputElement).click();
      const select = s as HTMLSelectElement;
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, 'name');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }, [box, sort]);
    await expect(sortBox(page)).toHaveValue('name');
    await expect(remove(page, /^Remove filter .*Adobe PDF Document/)).toBeVisible();
    await expect(page).toHaveURL(/sort=name&f\.fileType=/);
  });

  test('a facet, then at once a selection', async ({ page }) => {
    await login(page, state(), '/search?q=annual');
    await expect(heading(page)).toHaveText(/results? for “annual”/);
    const row = page.getByRole('main').getByRole('grid').getByRole('row', { name: /report/ }).first();
    const [box, hit] = [await pdfBox(page).elementHandle(), await row.elementHandle()];
    await page.evaluate(([b, r]) => {
      (b as HTMLInputElement).click();
      // A mouse click selects the row (a click without pointer events would open it).
      const row = r as HTMLElement;
      const mouse = { bubbles: true, cancelable: true, composed: true, pointerType: 'mouse', pointerId: 1, isPrimary: true, button: 0, buttons: 1, detail: 1 };
      row.dispatchEvent(new PointerEvent('pointerdown', mouse));
      row.dispatchEvent(new PointerEvent('pointerup', { ...mouse, buttons: 0 }));
      row.dispatchEvent(new MouseEvent('click', mouse));
    }, [box, hit]);
    await expect(remove(page, /^Remove filter .*Adobe PDF Document/)).toBeVisible();
    await expect(page).toHaveURL(/f\.fileType=.*&sel=report/);
  });
});
