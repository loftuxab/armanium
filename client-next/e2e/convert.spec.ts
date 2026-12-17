import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { axe, file, mockBackend, mockDocumentServer, panelAction, panelHasItem, panelMenuItems, signIn, type MockState, setLanguage } from './helpers';

// Convert format with the OnlyOffice plugin: when it is offered, the dialog and its two ways (a new version of the
// document, a new document next to it), what is sent, and each way it can fail. The plugin's `download-as` and the
// document server are mocks (see `onlyOfficeResponse`).

const ON = { onlineEdit: { enabled: true } };
const ODT = 'application/vnd.oasis.opendocument.text';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const details = (page: Page) => page.getByRole('complementary');
const menuItems = (page: Page) => page.getByRole('menu').getByRole('menuitem');
const dialog = (page: Page) => page.getByRole('dialog', { name: /^(Convert format|Konvertera format)$/ });
const convertButton = (page: Page) => dialog(page).getByRole('button', { name: /^(Convert|Konvertera)$/ });
const check = async (page: Page) => expect((await axe(page)).violations).toEqual([]);
const requests = (s: MockState, start: string) => s.pluginRequests!.filter((r) => r.startsWith(start));
const writes = (s: MockState, pattern: RegExp) => s.writes!.filter((w) => pattern.test(w.path));
const node = (s: MockState, id: string) => s.nodes!.find((n) => n.id === id)!;
const labels = (s: MockState, id: string) => (s.versions?.get(id) ?? []).map((v) => v.label);

/** Documents of the demo site's library to convert, and ones that must not be offered it. */
const fixtures = (): MockState => ({
  expired: false,
  onlyOffice: {},
  extraNodes: [
    file('repo', 'report.odt', 'lib', { mime: ODT, size: 900, version: '1.0' }),
    file('sheet', 'sheet.ods', 'lib', { mime: 'application/vnd.oasis.opendocument.spreadsheet', size: 900, version: '1.0' }),
    file('slides', 'slides.odp', 'lib', { mime: 'application/vnd.oasis.opendocument.presentation', size: 900, version: '1.0' }),
    file('dotted', 'a.b.ODT', 'lib', { mime: ODT, size: 900, version: '1.0' }),
    // The name the new version would get is taken.
    file('taken', 'taken.odt', 'lib', { mime: ODT, size: 900, version: '1.0' }),
    file('taken-docx', 'taken.docx', 'lib', { mime: DOCX, size: 900, version: '1.0' }),
    file('plain', 'plain.odt', 'lib', { mime: ODT, size: 900 }),
    file('own-lock', 'own-lock.odt', 'lib', { mime: ODT, size: 900, version: '1.0', locked: true, lockOwner: 'admin' }),
    file('other-lock', 'other-lock.odt', 'lib', { mime: ODT, size: 900, version: '1.0', locked: true, lockOwner: 'carl' }),
    file('edited', 'edited.odt', 'lib', { mime: ODT, size: 900, version: '1.0', locked: true, lockOwner: 'carl', lockType: 'READ_ONLY_LOCK', aspects: ['od:editingInOnlyofficeDocs'] }),
    file('expired', 'expired.odt', 'lib', { mime: ODT, size: 900, version: '1.0', aspects: ['od:editingInOnlyofficeDocs'] }),
    file('out', 'out.odt', 'lib', { mime: ODT, size: 900, version: '1.0', locked: true, lockOwner: 'admin', lockType: 'READ_ONLY_LOCK', checkedOut: true }),
    file('out-wc', 'out (Working Copy).odt', 'lib', { mime: ODT, size: 900, version: '1.0', workingCopyOf: 'out', workingCopyOwner: 'admin' }),
  ],
});

/** Mocks at context level, then signs in at `path`; `config` is app.config.json (left out: online editing off). */
async function open(page: Page, s: MockState, path = '/browse/lib', { config = ON, user = 'admin' }: { config?: object; user?: string } = {}) {
  const context: BrowserContext = page.context();
  await context.route('**/app.config.json', (route) => route.fulfill({ json: config }));
  await mockBackend(context, s);
  await mockDocumentServer(context);
  await page.goto(path);
  await signIn(page, user);
}

/** The radio's input sits under its label: the label is what is clicked. */
const chooseDocument = (page: Page) => dialog(page).locator('label.radio').filter({ hasText: 'As a new document' }).click();

// In the list: the details panel has a More button of that name too.
const moreActions = (page: Page, name: string) => page.getByRole('main').getByRole('button', { name: `More actions for ${name}`, exact: true });

/** The names of a row menu's items, with the menu closed again. */
async function menuOf(page: Page, name: string) {
  await moreActions(page, name).click();
  const items = await menuItems(page).allTextContents();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  return items;
}

/** Opens the dialog from a row's menu. */
async function openDialog(page: Page, name: string, item = 'Convert format') {
  await moreActions(page, name).click();
  await page.getByRole('menuitem', { name: item, exact: true }).click();
  await expect(dialog(page)).toBeVisible();
}

test.describe('where it is offered', () => {
  test('off (as shipped): no action, no request to the plugin', async ({ page }) => {
    const s = fixtures();
    await open(page, s, '/browse/lib?sel=repo', { config: {} });
    await expect(details(page).getByRole('list', { name: 'Document actions' })).toBeVisible();
    expect(await menuOf(page, 'report.odt')).not.toContain('Convert format');
    expect(s.pluginRequests).toEqual([]);
  });

  test('on, but the plugin is not installed: no action', async ({ page }) => {
    const s = fixtures();
    delete s.onlyOffice;
    await open(page, s, '/browse/lib?sel=repo');
    await expect(details(page).getByRole('list', { name: 'Document actions' })).toBeVisible();
    expect(await menuOf(page, 'report.odt')).not.toContain('Convert format');
  });

  test('on: files of a format the plugin converts, in the row menu and the details panel; not other formats', async ({ page }) => {
    await open(page, fixtures(), '/browse/lib?sel=repo');
    await expect.poll(() => panelMenuItems(page)).toContain('Convert format');
    for (const name of ['report.odt', 'sheet.ods', 'slides.odp', 'a.b.ODT', 'plain.odt']) expect(await menuOf(page, name)).toContain('Convert format');
    // docx, xlsx and pdf have nothing to convert to; an image is not a document the plugin knows.
    for (const name of ['taken.docx', 'budget.xlsx', 'report.pdf', 'photo.png']) expect(await menuOf(page, name)).not.toContain('Convert format');
    // A text file the plugin edits as well as converts (txt, in the mock).
    await page.goto('/browse/alpha?sel=notes');
    await expect.poll(() => panelMenuItems(page)).toContain('Convert format');
  });

  test('not for a document locked in any way, a checked-out original or a working copy; for one whose editor lock ran out', async ({ page }) => {
    await open(page, fixtures());
    await expect(moreActions(page, 'report.odt')).toBeVisible();
    for (const name of ['own-lock.odt', 'other-lock.odt', 'edited.odt', 'out.odt', 'out (Working Copy).odt']) {
      expect(await menuOf(page, name), name).not.toContain('Convert format');
    }
    expect(await menuOf(page, 'expired.odt')).toContain('Convert format');
  });

  test('needs update on the file or create in its folder, either one is enough', async ({ page }) => {
    const s = fixtures();
    // The folder: no create. The file: update.
    s.ops = { lib: ['update'] };
    await open(page, s, '/browse/lib');
    expect(await menuOf(page, 'report.odt')).toContain('Convert format');
    // Neither update on the file nor create in the folder.
    s.ops = { lib: ['update'], repo: ['delete'] };
    await page.goto('/browse/lib');
    await expect(moreActions(page, 'sheet.ods')).toBeVisible();
    expect(await menuOf(page, 'report.odt')).not.toContain('Convert format');
    // Create in the folder only.
    s.ops = { repo: ['delete'] };
    await page.goto('/browse/lib');
    await expect(moreActions(page, 'sheet.ods')).toBeVisible();
    expect(await menuOf(page, 'report.odt')).toContain('Convert format');
  });

  test('a reader (no update, no create) does not get it', async ({ page }) => {
    await open(page, fixtures(), '/browse/lib', { user: 'rita' });
    await expect(moreActions(page, 'report.odt')).toBeVisible();
    expect(await menuOf(page, 'report.odt')).toEqual(['View', 'Download', 'Download as…', 'Copy to…']);
  });
});

// The document page does not show the folder, so its permissions are read when Convert format could be offered. Unknown is not allowed.
test.describe('on the document page (the folder is not cached)', () => {
  const panelActions = (page: Page) => details(page).getByRole('list', { name: 'Document actions' });
  const folderRead = (page: Page) => page.waitForResponse((r) => /\/nodes\/lib\?/.test(r.url()));

  test('a reader (no update on the file, no create in the folder) does not get it, once the folder is read', async ({ page }) => {
    const s = fixtures();
    const read = folderRead(page);
    await open(page, s, '/document/repo', { user: 'rita' });
    await expect(panelActions(page).getByRole('button', { name: 'Download', exact: true })).toBeVisible();
    await read;
    await expect.poll(() => panelHasItem(page, 'Convert format')).toBe(false);
    expect(requests(s, 'download-as')).toEqual([]);
  });

  test('create in the folder, no update on the file: the action, with the new document as the only way', async ({ page }) => {
    const s = fixtures();
    s.ops = { repo: ['delete'], lib: ['create'] };
    await open(page, s, '/document/repo');
    await panelAction(page, 'Convert format');
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).getByRole('radiogroup')).toHaveCount(0);
    await expect(dialog(page)).toContainText('The result is stored as a new document in the same folder. This document is left as it is.');
    await convertButton(page).click();
    await expect(page.getByRole('status').filter({ hasText: 'the new document “report.docx” was created.' })).toBeVisible();
    expect(s.writes!.map((w) => w.method)).toEqual(['POST']);
    expect(node(s, 'repo')).toMatchObject({ name: 'report.odt', version: '1.0' });
  });

  test('update on the file, no create in the folder: the action, with the new version as the only way', async ({ page }) => {
    const s = fixtures();
    s.ops = { lib: ['update'] };
    const read = folderRead(page);
    await open(page, s, '/document/repo');
    await read;
    await panelAction(page, 'Convert format');
    await expect(dialog(page).getByRole('radiogroup')).toHaveCount(0);
    await expect(dialog(page)).toContainText('The result is stored as a new version of this document.');
  });

  test('while the folder loads the new document is not offered (with no update either, no action), then it is', async ({ page }) => {
    const s = fixtures();
    s.ops = { repo: ['delete'], lib: ['create'] };
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(/\/nodes\/lib\?/, async (route) => {
      await held;
      await route.fallback();
    });
    const settings = page.waitForResponse((r) => r.url().includes('onlyoffice-settings'));
    await open(page, s, '/document/repo');
    await expect(panelActions(page).getByRole('button', { name: 'Download', exact: true })).toBeVisible();
    await settings;
    // Two frames: what the settings answer changed has been rendered, so the absence below is not just "too early".
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect.poll(() => panelHasItem(page, 'Convert format')).toBe(false);
    release();
    await expect.poll(() => panelHasItem(page, 'Convert format')).toBe(true);
  });
});

test.describe('the dialog', () => {
  test('says what happens and offers both ways, a new version first; axe finds nothing', async ({ page }) => {
    await open(page, fixtures());
    await openDialog(page, 'report.odt');
    await expect(dialog(page).getByRole('heading', { name: 'Convert format' })).toBeVisible();
    await expect(dialog(page)).toContainText('Convert “report.odt” to the Word document format (.docx).');
    const group = dialog(page).getByRole('radiogroup', { name: 'Store the converted document' });
    await expect(group.getByRole('radio')).toHaveCount(2);
    await expect(group.getByRole('radio', { name: 'As a new version of this document (the version history is kept)' })).toBeChecked();
    await expect(group.getByRole('radio', { name: 'As a new document in the same folder (this one is left as it is)' })).not.toBeChecked();
    await expect(group.getByRole('radio').first()).toBeFocused();
    await check(page);
  });

  test('names the target by type: Excel workbook for a sheet, PowerPoint presentation for slides', async ({ page }) => {
    await open(page, fixtures());
    await openDialog(page, 'sheet.ods');
    await expect(dialog(page)).toContainText('Convert “sheet.ods” to the Excel workbook format (.xlsx).');
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
    await openDialog(page, 'slides.odp');
    await expect(dialog(page)).toContainText('Convert “slides.odp” to the PowerPoint presentation format (.pptx).');
  });

  test('one way only: no radio group, just the explanation', async ({ page }) => {
    const s = fixtures();
    s.ops = { lib: ['update'] };
    await open(page, s);
    await openDialog(page, 'report.odt');
    await expect(dialog(page).getByRole('radiogroup')).toHaveCount(0);
    await expect(dialog(page)).toContainText('The result is stored as a new version of this document. The version history is kept.');
    await check(page);
    await page.keyboard.press('Escape');
    s.ops = { repo: ['delete'] };
    await page.goto('/browse/lib');
    await openDialog(page, 'report.odt');
    await expect(dialog(page).getByRole('radiogroup')).toHaveCount(0);
    await expect(dialog(page)).toContainText('The result is stored as a new document in the same folder. This document is left as it is.');
    await expect(convertButton(page)).toBeFocused();
  });

  test('Cancel and Escape close it and change nothing', async ({ page }) => {
    const s = fixtures();
    await open(page, s);
    await openDialog(page, 'report.odt');
    await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(moreActions(page, 'report.odt')).toBeFocused();
    await openDialog(page, 'report.odt');
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
    expect(requests(s, 'download-as')).toEqual([]);
    expect(s.writes).toEqual([]);
  });
});

test.describe('as a new version', () => {
  test('converts, then stores the file as a minor version under the new name, with the target\'s type and a comment', async ({ page }) => {
    const s = fixtures();
    await open(page, s);
    await openDialog(page, 'report.odt');
    await convertButton(page).click();
    await expect(page.getByRole('status').filter({ hasText: '“report.odt” was converted to “report.docx”.' })).toBeVisible();
    await expect(dialog(page)).toHaveCount(0);
    // The conversion: asked for the node and the target; the result read from the address it gave.
    expect(requests(s, 'download-as')).toEqual(['download-as [{"nodeRef":"workspace://SpacesStore/repo","outputType":"docx"}]']);
    // One write: the node's content with the query the repository takes, the bytes and the content type.
    expect(s.writes).toHaveLength(1);
    const [put] = s.writes!;
    expect(put.method).toBe('PUT');
    expect(put.path).toMatch(/\/nodes\/repo\/content\?majorVersion=false&name=report\.docx&comment=Converted\+from\+ODT$/);
    expect(JSON.parse(put.body!)).toEqual({ contentType: DOCX, size: 'converted to report.docx'.length, text: 'converted to report.docx' });
    // The node: renamed, a new minor version on top of the old one, the format the target's.
    expect(node(s, 'repo')).toMatchObject({ name: 'report.docx', mime: DOCX, version: '1.1' });
    expect(labels(s, 'repo')).toEqual(['1.1', '1.0']);
    expect(s.versions!.get('repo')![0]).toMatchObject({ name: 'report.docx', comment: 'Converted from ODT', major: false });
    // Shown: the row has the new name and is where focus returns.
    const row = page.locator('table.doc-table').getByRole('row', { name: /report\.docx/ });
    await expect(row).toBeVisible();
    await expect(page.locator('table.doc-table').getByRole('row', { name: /report\.odt/ })).toHaveCount(0);
    await expect(moreActions(page, 'report.docx')).toBeFocused();
    // No new document, and no new node.
    expect(s.nodes!.filter((n) => /^report\.(odt|docx)$/.test(n.name))).toHaveLength(1);
  });

  test('a name with dots and capitals: the last extension is replaced', async ({ page }) => {
    const s = fixtures();
    await open(page, s);
    await openDialog(page, 'a.b.ODT');
    await convertButton(page).click();
    await expect(page.getByRole('status').filter({ hasText: '“a.b.ODT” was converted to “a.b.docx”.' })).toBeVisible();
    expect(s.writes![0].path).toMatch(/name=a\.b\.docx&comment=Converted\+from\+ODT$/);
    expect(s.versions!.get('dotted')![0].comment).toBe('Converted from ODT');
  });

  test('a document that was never versioned is made versionable first: its old content is version 1.0', async ({ page }) => {
    const s = fixtures();
    await open(page, s);
    await openDialog(page, 'plain.odt');
    await convertButton(page).click();
    await expect(page.getByRole('status').filter({ hasText: '“plain.odt” was converted to “plain.docx”.' })).toBeVisible();
    expect(node(s, 'plain')).toMatchObject({ name: 'plain.docx', version: '1.1' });
    expect(labels(s, 'plain')).toEqual(['1.1', '1.0']);
    expect(s.writes!.map((w) => w.method + ' ' + w.path.split('/nodes/')[1].split('?')[0])).toEqual(['PUT plain', 'PUT plain/content']);
  });

  test('the details panel shows the converted document and its version history', async ({ page }) => {
    const s = fixtures();
    await open(page, s, '/browse/lib?sel=repo');
    await panelAction(page, 'Convert format');
    await convertButton(page).click();
    await expect(page.getByRole('status').filter({ hasText: 'was converted' })).toBeVisible();
    await expect(details(page).getByRole('heading', { name: 'report.docx' })).toBeVisible();
    await details(page).getByRole('tab', { name: 'Versions' }).click();
    await expect(details(page)).toContainText('Converted from ODT');
  });
});

test.describe('as a new document', () => {
  test('uploads the converted file into the same folder with autoRename; the original is left as it is', async ({ page }) => {
    const s = fixtures();
    await open(page, s);
    await openDialog(page, 'report.odt');
    await chooseDocument(page);
    await convertButton(page).click();
    await expect(page.getByRole('status').filter({ hasText: '“report.odt” was converted: the new document “report.docx” was created.' })).toBeVisible();
    expect(requests(s, 'download-as')).toHaveLength(1);
    expect(s.writes).toHaveLength(1);
    const [post] = s.writes!;
    expect(post.method).toBe('POST');
    expect(post.path).toMatch(/\/nodes\/lib\/children/);
    expect(JSON.parse(post.body!)).toMatchObject({ name: 'report.docx', autoRename: 'true', filedata: 'report.docx' });
    expect(node(s, 'repo')).toMatchObject({ name: 'report.odt', version: '1.0' });
    const created = s.nodes!.find((n) => n.name === 'report.docx')!;
    expect(created).toMatchObject({ parentId: 'lib', mime: DOCX });
    // Both are in the listing, and the new document has focus.
    const table = page.locator('table.doc-table');
    await expect(table.getByRole('row', { name: /report\.docx/ })).toBeVisible();
    await expect(table.getByRole('row', { name: /report\.odt/ })).toBeVisible();
    await expect(table.getByRole('row', { name: /report\.docx/ })).toBeFocused();
  });

  test('a name that is taken is numbered by the repository, and the notice names the new document', async ({ page }) => {
    const s = fixtures();
    await open(page, s);
    await openDialog(page, 'taken.odt');
    await chooseDocument(page);
    await convertButton(page).click();
    await expect(page.getByRole('status').filter({ hasText: '“taken.odt” was converted: the new document “taken-1.docx” was created.' })).toBeVisible();
    expect(node(s, 'taken-docx')).toMatchObject({ name: 'taken.docx', version: '1.0' });
  });

  test('a sheet becomes an xlsx with the workbook content type', async ({ page }) => {
    const s = fixtures();
    await open(page, s);
    await openDialog(page, 'sheet.ods');
    await chooseDocument(page);
    await convertButton(page).click();
    await expect(page.getByRole('status').filter({ hasText: 'the new document “sheet.xlsx” was created.' })).toBeVisible();
    expect(requests(s, 'download-as')).toEqual(['download-as [{"nodeRef":"workspace://SpacesStore/sheet","outputType":"xlsx"}]']);
    expect(s.nodes!.find((n) => n.name === 'sheet.xlsx')).toMatchObject({ mime: XLSX });
  });
});

test.describe('while it runs', () => {
  test('shows that it is busy and sends one conversion however often Convert is pressed', async ({ page }) => {
    const s = fixtures();
    let release!: () => void;
    s.onlyOffice = { convertHold: new Promise<void>((resolve) => (release = resolve)) };
    await open(page, s);
    await openDialog(page, 'report.odt');
    // The live region is there before its text, so the text is announced.
    await expect(dialog(page).getByRole('status')).toHaveText('');
    await convertButton(page).click();
    await expect(dialog(page).getByRole('status')).toHaveText('Converting “report.odt”…');
    await convertButton(page).click();
    await page.keyboard.press('Enter');
    await check(page);
    release();
    await expect(page.getByRole('status').filter({ hasText: 'was converted to' })).toBeVisible();
    expect(requests(s, 'download-as')).toHaveLength(1);
    expect(s.writes).toHaveLength(1);
  });

  test('Cancel during the conversion closes the dialog and nothing is written afterwards', async ({ page }) => {
    const s = fixtures();
    let release!: () => void;
    s.onlyOffice = { convertHold: new Promise<void>((resolve) => (release = resolve)) };
    await open(page, s);
    await openDialog(page, 'report.odt');
    await convertButton(page).click();
    await expect(dialog(page).getByRole('status')).toBeVisible();
    await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog(page)).toHaveCount(0);
    release();
    await page.waitForTimeout(500);
    expect(s.writes).toEqual([]);
    expect(node(s, 'repo')).toMatchObject({ name: 'report.odt', version: '1.0' });
    await expect(page.getByRole('status').filter({ hasText: 'was converted' })).toHaveCount(0);
  });

  test('Escape during the conversion does the same', async ({ page }) => {
    const s = fixtures();
    let release!: () => void;
    s.onlyOffice = { convertHold: new Promise<void>((resolve) => (release = resolve)) };
    await open(page, s);
    await openDialog(page, 'report.odt');
    await chooseDocument(page);
    await convertButton(page).click();
    await expect(dialog(page).getByRole('status')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
    release();
    await page.waitForTimeout(500);
    expect(s.writes).toEqual([]);
  });
});

test.describe('when it fails', () => {
  const alert = (page: Page) => dialog(page).getByRole('alert');

  test('the conversion fails (500, an HTML page): a message, the page is not shown, nothing written, it can be tried again', async ({ page }) => {
    const s = fixtures();
    s.onlyOffice = { failConvert: 500 };
    await open(page, s);
    await openDialog(page, 'report.odt');
    await convertButton(page).click();
    await expect(alert(page)).toHaveText('The document server could not convert “report.odt”. Nothing was changed.');
    await expect(page.locator('body')).not.toContainText('endConvert');
    await expect(page.locator('body')).not.toContainText('HTTP Status');
    expect(s.writes).toEqual([]);
    await check(page);
    // Fixed: the same dialog converts.
    s.onlyOffice = {};
    await convertButton(page).click();
    await expect(page.getByRole('status').filter({ hasText: 'was converted to “report.docx”' })).toBeVisible();
    expect(requests(s, 'download-as')).toHaveLength(2);
  });

  test('the name is taken (409): says so and suggests the other way; the document is unchanged; the other way works', async ({ page }) => {
    const s = fixtures();
    await open(page, s);
    await openDialog(page, 'taken.odt');
    await convertButton(page).click();
    await expect(alert(page)).toHaveText('There is already a document named “taken.docx” in this folder, so “taken.odt” cannot be converted to it as a new version. Choose “As a new document” instead, or rename the other document first.');
    expect(s.writes).toHaveLength(1);
    expect(node(s, 'taken')).toMatchObject({ name: 'taken.odt', version: '1.0' });
    await check(page);
    await chooseDocument(page);
    await convertButton(page).click();
    await expect(page.getByRole('status').filter({ hasText: '“taken-1.docx” was created' })).toBeVisible();
  });

  test('the name is taken and there is no other way: no suggestion', async ({ page }) => {
    const s = fixtures();
    s.ops = { lib: ['update'] };
    await open(page, s);
    await openDialog(page, 'taken.odt');
    await convertButton(page).click();
    await expect(alert(page)).toHaveText('There is already a document named “taken.docx” in this folder, so “taken.odt” cannot be converted to it as a new version.');
  });

  test('not allowed (403) any more, as a new version and as a new document', async ({ page }) => {
    const s = fixtures();
    await open(page, s);
    await openDialog(page, 'report.odt');
    s.ops = { repo: ['delete'] };
    await convertButton(page).click();
    await expect(alert(page)).toHaveText('You are not allowed to do this with “report.odt” (any more). The view has been updated.');
    expect(node(s, 'repo')).toMatchObject({ name: 'report.odt', version: '1.0' });
    s.ops = { lib: ['update'] };
    await chooseDocument(page);
    await convertButton(page).click();
    await expect(alert(page)).toHaveText('You are not allowed to do this with “report.odt” (any more). The view has been updated.');
    expect(s.nodes!.some((n) => n.name === 'report.docx')).toBe(false);
  });

  test('the document was locked meanwhile (409)', async ({ page }) => {
    const s = fixtures();
    await open(page, s);
    await openDialog(page, 'report.odt');
    Object.assign(node(s, 'repo'), { locked: true, lockOwner: 'carl' });
    await convertButton(page).click();
    await expect(alert(page)).toHaveText('“report.odt” is locked. The view has been updated.');
    expect(node(s, 'repo')).toMatchObject({ name: 'report.odt', version: '1.0' });
  });

  test('the document is gone (404)', async ({ page }) => {
    const s = fixtures();
    await open(page, s);
    await openDialog(page, 'report.odt');
    s.nodes!.splice(s.nodes!.findIndex((n) => n.id === 'repo'), 1);
    await convertButton(page).click();
    await expect(alert(page)).toHaveText('“report.odt” no longer exists. The view has been updated.');
  });

  test('the connection fails, while converting and while storing', async ({ page }) => {
    const s = fixtures();
    await open(page, s);
    await openDialog(page, 'report.odt');
    const conversion = async (route: { abort: () => Promise<void> }) => route.abort();
    await page.route('**/onlyoffice/download-as', conversion);
    await convertButton(page).click();
    await expect(alert(page)).toHaveText('The connection to the server failed. Check your connection and try again.');
    await page.unroute('**/onlyoffice/download-as', conversion);
    await page.route('**/nodes/repo/content*', (route) => route.abort());
    await convertButton(page).click();
    await expect(alert(page)).toHaveText('The connection to the server failed. Check your connection and try again.');
    expect(node(s, 'repo')).toMatchObject({ name: 'report.odt', version: '1.0' });
  });

  test('anything else (500 when storing): the usual message', async ({ page }) => {
    const s = fixtures();
    await open(page, s);
    await openDialog(page, 'report.odt');
    await page.route('**/nodes/repo/content*', (route) => route.fulfill({ status: 500, contentType: 'text/html', body: '<html>boom</html>' }));
    await convertButton(page).click();
    await expect(alert(page)).toHaveText('The change to “report.odt” could not be saved. Try again later.');
    await expect(page.locator('body')).not.toContainText('boom');
  });
});

test.describe('what the server answers is checked', () => {
  const alert = (page: Page) => dialog(page).getByRole('alert');
  const failedText = 'The document server could not convert “report.odt”. Nothing was changed.';
  /** Every request the page makes from now on, as `host path`. */
  const watch = (page: Page) => {
    const seen: string[] = [];
    page.on('request', (r) => seen.push(`${new URL(r.url()).host} ${new URL(r.url()).pathname}`));
    return seen;
  };

  const TEMP = 'slingshot/node/content/workspace/SpacesStore/5c2f1d9e-7a3b-4c68-9d10-2e4f6a8b0c13';
  for (const downloadUrl of [
    '/../../../x', '../../x', '//evil.example/repository/s/slingshot/node/content/a.docx', 'https://evil.example/repository/s/slingshot/node/content/a.docx', 'slingshot/node/content/..%2f..%2fx',
    // The server strips ;params from each segment and then resolves "..": these reach the REST API and stored its answer as the new version.
    'slingshot/node/content/..;/..;/..;/api/-default-/public/alfresco/versions/1/nodes/other/content', `${TEMP}/..;/x`, `${TEMP}/%2e%2e`, `${TEMP}/a;b.docx`,
  ]) {
    test(`an address outside the plugin's content path (${downloadUrl}) is a failed conversion: nothing is fetched or stored`, async ({ page }) => {
      const s = fixtures();
      s.onlyOffice = { downloadUrl };
      await page.context().route('**/evil.example/**', (route) => route.abort());
      await open(page, s);
      await openDialog(page, 'report.odt');
      const seen = watch(page);
      await convertButton(page).click();
      await expect(alert(page)).toHaveText(failedText);
      expect(requests(s, 'download-as')).toHaveLength(1);
      expect(seen.filter((r) => /\/x$|evil|slingshot|\/content/.test(r))).toEqual([]);
      expect(s.writes).toEqual([]);
      expect(node(s, 'repo')).toMatchObject({ name: 'report.odt', version: '1.0' });
    });
  }

  for (const [what, converted] of [
    ['an HTML page (status 200)', { contentType: 'text/html;charset=UTF-8', body: '<html><body>the app</body></html>' }],
    ['an empty file', { contentType: `${DOCX};charset=UTF-8`, body: '' }],
    ['another type of file', { contentType: XLSX, body: 'bytes' }],
    ['a type that only starts with the target\'s', { contentType: `${DOCX}x`, body: 'bytes' }],
    ['a type with a suffix', { contentType: `${DOCX}+xml`, body: 'bytes' }],
  ] as const) {
    test(`${what} instead of the converted file is a failed conversion, in both ways: nothing is stored`, async ({ page }) => {
      const s = fixtures();
      s.onlyOffice = { converted };
      await open(page, s);
      await openDialog(page, 'report.odt');
      await convertButton(page).click();
      await expect(alert(page)).toHaveText(failedText);
      await chooseDocument(page);
      await convertButton(page).click();
      await expect(alert(page)).toHaveText(failedText);
      expect(requests(s, 'download-as')).toHaveLength(2);
      expect(s.writes).toEqual([]);
      expect(node(s, 'repo')).toMatchObject({ name: 'report.odt', version: '1.0' });
      expect(s.nodes!.some((n) => n.name === 'report.docx')).toBe(false);
    });
  }

  test('a redirect on the file request is not followed: a failed conversion, nothing stored, no request to the target', async ({ page }) => {
    const s = fixtures();
    s.onlyOffice = { converted: { status: 302, contentType: 'text/plain', body: '', location: '/redirect-target' } };
    await open(page, s);
    await openDialog(page, 'report.odt');
    const seen = watch(page);
    await convertButton(page).click();
    await expect(alert(page)).toHaveText(failedText);
    expect(seen.filter((r) => /redirect-target/.test(r))).toEqual([]);
    expect(s.writes).toEqual([]);
    expect(node(s, 'repo')).toMatchObject({ name: 'report.odt', version: '1.0' });
  });

  for (const status of [403, 404, 500]) {
    test(`${status} on the file request is a failed conversion, not "not allowed" or "gone", and the node is not read again`, async ({ page }) => {
      const s = fixtures();
      s.onlyOffice = { converted: { status, contentType: 'text/html', body: '<html><body>nope</body></html>' } };
      await open(page, s);
      await openDialog(page, 'report.odt');
      const seen = watch(page);
      await convertButton(page).click();
      await expect(alert(page)).toHaveText(failedText);
      await page.waitForTimeout(300);
      expect(seen.filter((r) => /\/nodes\/repo$/.test(r))).toEqual([]);
      expect(s.writes).toEqual([]);
    });
  }

  test('a name with a space, å and % (as the real plugin encodes it) converts: not encoded twice', async ({ page }) => {
    const s = fixtures();
    s.extraNodes!.push(file('real', 'Års rapport 100%.odt', 'lib', { mime: ODT, size: 900, version: '1.0' }));
    await open(page, s);
    await openDialog(page, 'Års rapport 100%.odt');
    await convertButton(page).click();
    await expect(page.getByRole('status').filter({ hasText: '“Års rapport 100%.odt” was converted to “Års rapport 100%.docx”.' })).toBeVisible();
    expect(node(s, 'real')).toMatchObject({ name: 'Års rapport 100%.docx', mime: DOCX, version: '1.1' });
    expect(JSON.parse(s.writes![0].body!)).toMatchObject({ contentType: DOCX, text: 'converted to Års rapport 100%.docx' });
  });
  test('a name with every character the plugin encodes or leaves raw converts: the address is read as the plugin gave it', async ({ page }) => {
    const name = 'Test (kopia) ~ å!\'+=,;@$[]{}';
    const s = fixtures();
    s.extraNodes!.push(file('real2', `${name}.odt`, 'lib', { mime: ODT, size: 900, version: '1.0' }));
    const fetched: string[] = [];
    page.on('request', (r) => fetched.push(new URL(r.url()).pathname));
    await open(page, s);
    await openDialog(page, `${name}.odt`);
    await convertButton(page).click();
    await expect(page.getByRole('status').filter({ hasText: `“${name}.odt” was converted to “${name}.docx”.` })).toBeVisible();
    // Space is %20, hex is lower case and ( ) ~ ! stay raw, as probed against the real plugin.
    expect(fetched).toContain('/repository/s/slingshot/node/content/workspace/SpacesStore/5c2f1d9e-7a3b-4c68-9d10-2e4f6a8b0c13/Test%20(kopia)%20~%20%c3%a5!%27%2b%3d%2c%3b%40%24%5b%5d%7b%7d.docx');
    expect(new URL(s.writes![0].path, 'http://x').searchParams.get('name')).toBe(`${name}.docx`);
    expect(node(s, 'real2')).toMatchObject({ name: `${name}.docx`, mime: DOCX, version: '1.1' });
    expect(JSON.parse(s.writes![0].body!)).toMatchObject({ contentType: DOCX, text: `converted to ${name}.docx` });
  });
});

test.describe('a 401 ends the session', () => {
  const signInButton = (page: Page) => page.getByRole('button', { name: 'Sign in' });
  const ticket = (page: Page) => page.evaluate(() => localStorage.getItem('armanium.ticket'));
  const session = (page: Page) => page.evaluate(() => localStorage.getItem('armanium.user'));
  const unauthorized = (route: { fulfill: (o: object) => Promise<void> }) => route.fulfill({ status: 401, contentType: 'application/json', body: '{}' });

  test('during the conversion: the login page, nothing written; signed in again, the app works', async ({ page }) => {
    const s = fixtures();
    await open(page, s);
    await openDialog(page, 'report.odt');
    await page.route('**/onlyoffice/download-as', unauthorized);
    await convertButton(page).click();
    await expect(signInButton(page)).toBeVisible();
    await expect(page.locator('body')).not.toContainText('could not convert');
    expect(await ticket(page)).toBeNull();
    expect(await session(page)).toBeNull();
    expect(s.writes).toEqual([]);
    await page.unroute('**/onlyoffice/download-as');
    await signIn(page, 'admin');
    await expect(page.getByRole('banner')).toContainText('Administrator');
    expect(node(s, 'repo')).toMatchObject({ name: 'report.odt', version: '1.0' });
  });

  test('while storing the new version: the login page instead of the failure to save', async ({ page }) => {
    const s = fixtures();
    await open(page, s);
    await openDialog(page, 'report.odt');
    await page.route('**/nodes/repo/content*', unauthorized);
    await convertButton(page).click();
    await expect(signInButton(page)).toBeVisible();
    await expect(page.locator('body')).not.toContainText('could not be saved');
    expect(await ticket(page)).toBeNull();
    expect(s.writes).toEqual([]);
    expect(node(s, 'repo')).toMatchObject({ name: 'report.odt', version: '1.0' });
  });

  test('while reading the converted file', async ({ page }) => {
    const s = fixtures();
    await open(page, s);
    await openDialog(page, 'report.odt');
    await page.route('**/slingshot/node/content/**', unauthorized);
    await convertButton(page).click();
    await expect(signInButton(page)).toBeVisible();
    expect(await ticket(page)).toBeNull();
    expect(s.writes).toEqual([]);
  });
});

test.describe('by keyboard and in Swedish', () => {
  test('keyboard: the menu, the arrow keys choose the way, Tab and Enter convert', async ({ page }) => {
    const s = fixtures();
    await open(page, s);
    await moreActions(page, 'report.odt').focus();
    await page.keyboard.press('Enter');
    await page.getByRole('menuitem', { name: 'Convert format' }).focus();
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toBeVisible();
    // Focus is on the chosen way; the arrow key chooses the other.
    await expect(dialog(page).getByRole('radio', { name: /As a new version/ })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(dialog(page).getByRole('radio', { name: /As a new document/ })).toBeChecked();
    await page.keyboard.press('Tab');
    await expect(dialog(page).getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(convertButton(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('status').filter({ hasText: 'the new document “report.docx” was created.' })).toBeVisible();
    expect(s.writes!.map((w) => w.method)).toEqual(['POST']);
  });

  test('Swedish: the label, the dialog, the comment and the notice', async ({ page }) => {
    const s = fixtures();
    await open(page, s);
    await setLanguage(page, 'Svenska');
    await moreActions(page, 'report.odt').or(page.getByRole('main').getByRole('button', { name: 'Fler åtgärder för report.odt', exact: true })).click();
    await page.getByRole('menuitem', { name: 'Konvertera format', exact: true }).click();
    await expect(dialog(page)).toContainText('Konvertera ”report.odt” till formatet Word-dokument (.docx).');
    await expect(dialog(page).getByRole('radiogroup', { name: 'Spara det konverterade dokumentet' })).toBeVisible();
    await expect(dialog(page).getByRole('radio', { name: 'Som en ny version av dokumentet (versionshistoriken behålls)' })).toBeChecked();
    await expect(dialog(page).getByRole('radio', { name: 'Som ett nytt dokument i samma mapp (det här lämnas orört)' })).toBeVisible();
    await check(page);
    await convertButton(page).click();
    await expect(page.getByRole('status').filter({ hasText: '”report.odt” har konverterats till ”report.docx”.' })).toBeVisible();
    expect(s.versions!.get('repo')![0].comment).toBe('Konverterad från ODT');
  });

  test('Swedish: a failure', async ({ page }) => {
    const s = fixtures();
    s.onlyOffice = { failConvert: 500 };
    await open(page, s);
    await setLanguage(page, 'Svenska');
    await page.getByRole('main').getByRole('button', { name: 'Fler åtgärder för report.odt', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Konvertera format', exact: true }).click();
    await convertButton(page).click();
    await expect(dialog(page).getByRole('alert')).toHaveText('Dokumentservern kunde inte konvertera ”report.odt”. Inget har ändrats.');
  });
});
