import { expect, test, type Page, type Request } from '@playwright/test';
import { axe, dir, file, login, panelAction, setLanguage, type MockNode, type MockState } from './helpers';

// `upload` and `listings.exclude` in app.config.json: files refused before upload, nodes left out of listings.

const UPLOAD = { exclude: ['.exe', 'thumbs.db'], maxSizeMb: 0.001 }; // 1048 bytes
const main = (page: Page) => page.getByRole('main');
const uploads = (page: Page) => page.getByRole('region', { name: /^(Uploads|Uppladdningar)$/ });
const item = (page: Page, name: string) => uploads(page).getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) });
const rowNames = (page: Page) => page.locator('table.doc-table').getByRole('rowheader').locator('.doc-name-text');
const dialog = (page: Page) => page.getByRole('dialog');
const uploadWrites = (s: MockState) => s.writes!.filter((w) => w.path.includes('/children')).map((w) => JSON.parse(w.body!) as Record<string, string>);
const bytes = (name: string, size: number) => ({ name, mimeType: 'text/plain', buffer: Buffer.alloc(size, 'a') });

async function open(page: Page, config: object, s: MockState, path: string) {
  await page.context().route('**/app.config.json', (route) => route.fulfill({ json: config }));
  await login(page, s, path);
}

test('upload: a file of an excluded name or over the size limit is never sent and says why; the others upload', async ({ page }) => {
  const s: MockState = { expired: false };
  await open(page, { upload: UPLOAD }, s, '/browse/alpha');
  await expect(rowNames(page)).toHaveText(['notes.txt']);
  const chooser = page.waitForEvent('filechooser');
  await main(page).getByRole('button', { name: 'Upload' }).click();
  await (await chooser).setFiles([bytes('a.txt', 12), bytes('SETUP.Exe', 12), bytes('big.txt', 1049)]);
  await expect(item(page, 'a.txt')).toContainText('Uploaded');
  await expect(item(page, 'SETUP.Exe')).toContainText('Not uploaded: files of this name or type are not allowed.');
  await expect(item(page, 'big.txt')).toContainText('Not uploaded: the file is larger than 0.001 MB.');
  // Nothing to retry: the refused rows offer Clear only.
  await expect(item(page, 'SETUP.Exe').getByRole('button')).toHaveText('Clear');
  await expect(uploads(page).getByRole('button', { name: /^Retry/ })).toHaveCount(0);
  // Announced at once, as failures are.
  await expect(uploads(page).getByRole('alert')).toHaveText('Upload to “Alpha”: 1 of 3 uploaded, 2 not allowed.');
  await expect(uploads(page).locator('.uploads-summary')).toHaveText('1 uploaded, 2 not allowed');
  await expect(rowNames(page)).toHaveText(['a.txt', 'notes.txt']);
  expect(uploadWrites(s).map((w) => w.name)).toEqual(['a.txt']);
  expect((await axe(page)).violations).toEqual([]);
});

test('upload: a dropped file of an excluded full name is refused, in any letter case', async ({ page }) => {
  const s: MockState = { expired: false };
  await open(page, { upload: UPLOAD }, s, '/browse/beta');
  const transfer = await page.evaluateHandle(() => {
    const dt = new DataTransfer();
    for (const name of ['Thumbs.DB', 'one.txt']) dt.items.add(new File(['content'], name, { type: 'text/plain' }));
    return dt;
  });
  const zone = page.locator('.drop-zone');
  await zone.dispatchEvent('dragenter', { dataTransfer: transfer });
  await zone.dispatchEvent('dragover', { dataTransfer: transfer });
  await zone.dispatchEvent('drop', { dataTransfer: transfer });
  await expect(item(page, 'one.txt')).toContainText('Uploaded');
  await expect(item(page, 'Thumbs.DB')).toContainText('Not uploaded: files of this name or type are not allowed.');
  await expect(uploads(page).getByRole('alert')).toHaveText('Upload to “Beta”: 1 of 2 uploaded, 1 not allowed.');
  expect(uploadWrites(s).map((w) => w.name)).toEqual(['one.txt']);
});

test('upload new version: a file over the size limit is refused in the dialog, with no request', async ({ page }) => {
  const s: MockState = { expired: false };
  // An excluded name does not matter here: the new version keeps the document's name.
  await open(page, { upload: UPLOAD }, s, '/browse/lib?sel=report');
  await panelAction(page, 'Upload new version');
  const field = dialog(page).getByLabel('File');
  await field.setInputFiles(bytes('report-v2.exe', 1049));
  await expect(dialog(page).locator('.field-error')).toHaveText('The file is larger than 0.001 MB, the most that can be uploaded.');
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await dialog(page).getByRole('button', { name: 'Upload' }).click();
  await expect(field).toBeFocused();
  await expect(dialog(page)).toBeVisible();
  expect(s.writes).toEqual([]);
  // Within the limit (and of an excluded name): uploaded.
  await field.setInputFiles(bytes('report-v2.exe', 1048));
  await expect(dialog(page).locator('.field-error')).toHaveCount(0);
  await dialog(page).getByRole('button', { name: 'Upload' }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect(uploadWrites(s).map((w) => w.filedata)).toEqual(['report-v2.exe']);
});

const EXCLUDE = { types: ['loftux:caseFolder', 'loftux:document'], aspects: ['loftux:classified'] };
const NODES: MockNode[] = [
  dir('xf', 'Mixed', 'lib'),
  dir('xf-plain', 'Plain folder', 'xf'),
  { ...dir('xf-case', 'Case folder', 'xf'), nodeType: 'loftux:caseFolder' },
  { ...dir('xf-secret', 'Classified folder', 'xf'), aspects: ['loftux:classified'] },
  file('xf-a', 'plain.txt', 'xf', { mime: 'text/plain', size: 10, version: '1.0', content: 'zebra' }),
  { ...file('xf-b', 'typed.txt', 'xf', { mime: 'text/plain', size: 10, version: '1.0', content: 'zebra' }), nodeType: 'loftux:document' },
  { ...file('xf-c', 'classified.txt', 'xf', { mime: 'text/plain', size: 10, version: '1.0', content: 'zebra' }), aspects: ['loftux:classified'] },
];
const SEARCH = /\/search\/versions\/1\/search$/;

test('listings: a node of an excluded type or with an excluded aspect is not in the folder lists, the tree or search', async ({ page }) => {
  await open(page, { listings: { exclude: EXCLUDE } }, { expired: false, extraNodes: NODES }, '/browse/xf');
  const folders = main(page).getByRole('region', { name: /^Folders/ });
  await expect(folders.getByRole('link')).toHaveText(['Plain folder']);
  await expect(rowNames(page)).toHaveText(['plain.txt']);
  // The counts leave them out too (all on the first page).
  await expect(folders.locator('.section-count')).toHaveText('1');
  await expect(main(page).getByRole('region', { name: /^Documents/ }).locator('.section-count')).toHaveText('1');
  const tree = page.getByRole('tree', { name: 'Folders' });
  await tree.getByRole('treeitem', { name: 'Mixed', exact: true }).locator('.tree-chevron').click();
  await expect(tree.getByRole('treeitem', { name: 'Plain folder', exact: true })).toBeVisible();
  await expect(tree.getByRole('treeitem', { name: /^(Case|Classified) folder$/ })).toHaveCount(0);

  const request = page.waitForRequest((r: Request) => SEARCH.test(r.url()));
  await page.getByRole('banner').getByRole('searchbox').fill('zebra');
  await page.getByRole('banner').getByRole('searchbox').press('Enter');
  const body = (await request).postDataJSON() as { filterQueries: { query: string }[] };
  expect(body.filterQueries.map((f) => f.query)).toContain('-EXACTTYPE:"loftux:caseFolder" AND -EXACTTYPE:"loftux:document" AND -ASPECT:"loftux:classified"');
  await expect(main(page).getByRole('grid').getByRole('row').filter({ hasText: '.txt' })).toHaveCount(1);
  await expect(main(page).getByRole('grid')).toContainText('plain.txt');
});

test('listings: without exclusions every node is listed', async ({ page }) => {
  await open(page, {}, { expired: false, extraNodes: NODES }, '/browse/xf');
  await expect(main(page).getByRole('region', { name: /^Folders/ }).getByRole('link')).toHaveText(['Case folder', 'Classified folder', 'Plain folder']);
  await expect(rowNames(page)).toHaveText(['classified.txt', 'plain.txt', 'typed.txt']);
});

test('listings: a first page of 50 excluded nodes does not hide the ones after it, in the browse list and the tree', async ({ page }) => {
  const nodes: MockNode[] = [
    dir('xp', 'Paged', 'lib'),
    ...Array.from({ length: 50 }, (_, i) => ({ ...dir(`xp-d${i}`, `Case ${String(i).padStart(2, '0')}`, 'xp'), nodeType: 'loftux:caseFolder' })),
    dir('xp-zeta', 'Zeta', 'xp'),
    ...Array.from({ length: 50 }, (_, i) => ({ ...file(`xp-f${i}`, `a-${String(i).padStart(2, '0')}.txt`, 'xp', { mime: 'text/plain', size: 10, version: '1.0' }), aspects: ['loftux:classified'] })),
    file('xp-z', 'z.txt', 'xp', { mime: 'text/plain', size: 10, version: '1.0' }),
  ];
  await open(page, { listings: { exclude: EXCLUDE } }, { expired: false, extraNodes: nodes }, '/browse/xp');
  await expect(main(page).getByRole('region', { name: /^Folders/ }).getByRole('link')).toHaveText(['Zeta']);
  await expect(rowNames(page)).toHaveText(['z.txt']);
  const tree = page.getByRole('tree', { name: 'Folders' });
  await tree.getByRole('treeitem', { name: 'Paged', exact: true }).locator('.tree-chevron').click();
  await expect(tree.getByRole('treeitem', { name: 'Zeta', exact: true })).toBeVisible();
  await expect(tree.getByRole('treeitem', { name: /^Case / })).toHaveCount(0);
});

test('check in with a new file over the size limit: refused in the dialog, no request', async ({ page }) => {
  const s: MockState = { expired: false };
  await open(page, { upload: UPLOAD }, s, '/browse/lib?sel=report');
  await panelAction(page, 'Check out');
  await dialog(page).getByRole('button', { name: 'Check out' }).click();
  await page.getByRole('region', { name: 'Notifications' }).getByRole('button', { name: 'Open working copy' }).click();
  await panelAction(page, 'Check in');
  const writes = s.writes!.length;
  const field = dialog(page).getByLabel('File');
  await field.setInputFiles(bytes('report.pdf', 1049));
  await expect(dialog(page).locator('.field-error')).toHaveText('The file is larger than 0.001 MB, the most that can be uploaded.');
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(field).toHaveAccessibleDescription(/^The file is larger than 0\.001 MB/);
  await dialog(page).getByRole('button', { name: 'Check in' }).click();
  await expect(field).toBeFocused();
  await expect(dialog(page)).toBeVisible();
  expect(s.writes!.length).toBe(writes);
  expect((await axe(page)).violations).toEqual([]);
});

test('Swedish: the size limit is written as a Swedish number', async ({ page }) => {
  const s: MockState = { expired: false };
  await open(page, { upload: UPLOAD }, s, '/browse/lib?sel=report');
  await setLanguage(page, 'Svenska');
  await panelAction(page, 'Ladda upp ny version');
  await dialog(page).getByLabel('Fil').setInputFiles(bytes('report.pdf', 1049));
  await expect(dialog(page).locator('.field-error')).toHaveText('Filen är större än 0,001 MB, den största storlek som kan laddas upp.');
  await dialog(page).getByRole('button', { name: 'Avbryt' }).click();
  const chooser = page.waitForEvent('filechooser');
  await main(page).getByRole('button', { name: 'Ladda upp', exact: true }).click();
  await (await chooser).setFiles([bytes('big.txt', 1049)]);
  await expect(item(page, 'big.txt')).toContainText('Inte uppladdad: filen är större än 0,001 MB.');
  expect(uploadWrites(s)).toEqual([]);
});
