import { readFileSync } from 'node:fs';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { axe, file, mockBackend, mockDocumentServer, panelAction, panelMore, signIn, type MockState, setLanguage } from './helpers';

// Download as with the OnlyOffice plugin: when it is offered, what is sent, the file the browser saves, and each way it
// can fail. `download-as` and the temporary file are mocks that answer as the plugin does (see `onlyOfficeResponse`):
// the file's name and type do not follow from the chosen format.

const ON = { onlineEdit: { enabled: true } };
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const details = (page: Page) => page.getByRole('complementary');
const dialog = (page: Page) => page.getByRole('dialog', { name: /^(Download as…|Ladda ner som…)$/ });
const downloadButton = (page: Page) => dialog(page).getByRole('button', { name: /^(Download|Ladda ner)$/ });
const alert = (page: Page) => dialog(page).getByRole('alert');
const check = async (page: Page) => expect((await axe(page)).violations).toEqual([]);
const requests = (s: MockState, start: string) => s.pluginRequests!.filter((r) => r.startsWith(start));
const moreActions = (page: Page, name: string) => page.getByRole('main').getByRole('button', { name: `More actions for ${name}`, exact: true });
const failedText = 'The document server could not convert “letter.docx”. Nothing was changed.';

const fixtures = (): MockState => ({
  expired: false,
  onlyOffice: {},
  extraNodes: [
    file('letter', 'letter.docx', 'lib', { mime: DOCX, size: 900, version: '1.0' }),
    // A format the plugin shows but writes to nothing else.
    file('xps', 'scan.xps', 'lib', { mime: 'application/vnd.ms-xpsdocument', size: 900, version: '1.0' }),
    file('locked', 'locked.docx', 'lib', { mime: DOCX, size: 900, version: '1.0', locked: true, lockOwner: 'carl' }),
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

async function openDialog(page: Page, name = 'letter.docx') {
  await moreActions(page, name).click();
  await page.getByRole('menuitem', { name: 'Download as…', exact: true }).click();
  await expect(dialog(page)).toBeVisible();
}

test.describe('where it is offered', () => {
  test('a reader gets it in the row menu and in the panel, for a locked document too', async ({ page }) => {
    await open(page, fixtures(), '/browse/lib?sel=letter', { user: 'rita' });
    await moreActions(page, 'letter.docx').click();
    await expect(page.getByRole('menuitem', { name: 'Download as…', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await panelMore(page).click();
    await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText(['Download as…', 'Copy to…']);
    await page.keyboard.press('Escape');
    await moreActions(page, 'locked.docx').click();
    await expect(page.getByRole('menuitem', { name: 'Download as…', exact: true })).toBeVisible();
  });

  test('not with online editing off, and no request to the plugin', async ({ page }) => {
    const s = fixtures();
    await open(page, s, '/browse/lib', { config: {} });
    await moreActions(page, 'letter.docx').click();
    await expect(page.getByRole('menuitem', { name: 'Download', exact: true })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Download as…' })).toHaveCount(0);
    expect(s.pluginRequests).toEqual([]);
  });

  test('not for a format with no convert list, nor for a folder', async ({ page }) => {
    await open(page, fixtures());
    await expect(moreActions(page, 'letter.docx')).toBeVisible();
    for (const name of ['scan.xps', 'Alpha']) {
      await moreActions(page, name).click();
      await expect(page.getByRole('menuitem', { name: 'Download', exact: true }).or(page.getByRole('menuitem', { name: 'Download as zip' }))).toBeVisible();
      await expect(page.getByRole('menuitem', { name: 'Download as…' })).toHaveCount(0);
      await page.keyboard.press('Escape');
    }
  });

  test('not when the plugin is not installed', async ({ page }) => {
    const s = fixtures();
    delete s.onlyOffice;
    await open(page, s);
    await moreActions(page, 'letter.docx').click();
    await expect(page.getByRole('menuitem', { name: 'Download as…' })).toHaveCount(0);
  });
});

test.describe('the dialog', () => {
  test('lists the format\'s convert list in upper case with PDF selected, and is accessible', async ({ page }) => {
    await open(page, fixtures());
    await openDialog(page);
    const format = dialog(page).getByLabel('Format');
    await expect(format).toBeFocused();
    await expect(format).toHaveValue('pdf');
    await expect(format.locator('option')).toHaveText(['BMP', 'EPUB', 'GIF', 'HTML', 'JPG', 'MD', 'ODT', 'PDF', 'PDF/A', 'PNG', 'TXT']);
    await expect(dialog(page)).toContainText('letter.docx');
    await expect(dialog(page).getByText('one image per page')).toHaveCount(0);
    await check(page);
  });

  test('is in Swedish', async ({ page }) => {
    await open(page, fixtures());
    await setLanguage(page, 'Svenska');
    await page.getByRole('main').getByRole('button', { name: 'Fler åtgärder för letter.docx', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Ladda ner som…', exact: true }).click();
    await expect(dialog(page)).toBeVisible();
    await dialog(page).getByLabel('Format').selectOption('png');
    await expect(dialog(page).getByText('Ett bildformat ger en zip-fil med en bild per sida.')).toBeVisible();
    await check(page);
    await downloadButton(page).click();
    await expect(page.getByRole('status').filter({ hasText: '”letter.zip” har laddats ner.' })).toBeVisible();
  });

  test('can be used with the keyboard and Cancel (or Escape) closes it, focus back on the row\'s menu button', async ({ page }) => {
    const s = fixtures();
    await open(page, s);
    await openDialog(page);
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
    await expect(moreActions(page, 'letter.docx')).toBeFocused();
    await openDialog(page);
    await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(requests(s, 'download-as')).toEqual([]);
  });
});

test.describe('downloading', () => {
  test('a PDF: one request with the chosen format, the plugin\'s file name saved, nothing written to the repository, for a reader', async ({ page }) => {
    const s = fixtures();
    await open(page, s, '/browse/lib', { user: 'rita' });
    await openDialog(page);
    const saved = page.waitForEvent('download');
    await downloadButton(page).click();
    const download = await saved;
    expect(download.suggestedFilename()).toBe('letter.pdf');
    expect(readFileSync((await download.path())!, 'utf8')).toBe('converted to letter.pdf');
    await expect(page.getByRole('status').filter({ hasText: 'Downloaded “letter.pdf”.' })).toBeVisible();
    await expect(dialog(page)).toHaveCount(0);
    await expect(moreActions(page, 'letter.docx')).toBeFocused();
    expect(requests(s, 'download-as')).toEqual(['download-as [{"nodeRef":"workspace://SpacesStore/letter","outputType":"pdf"}]']);
    expect(s.writes ?? []).toEqual([]);
    expect(s.nodes!.find((n) => n.id === 'letter')).toMatchObject({ name: 'letter.docx', version: '1.0' });
  });

  test('an image format comes as a zip with the help line shown; PDF/A is a .pdf', async ({ page }) => {
    const s = fixtures();
    await open(page, s);
    await openDialog(page);
    await dialog(page).getByLabel('Format').selectOption('png');
    await expect(dialog(page).getByText('An image format gives a zip file with one image per page.')).toBeVisible();
    await check(page);
    let saved = page.waitForEvent('download');
    await downloadButton(page).click();
    expect((await saved).suggestedFilename()).toBe('letter.zip');
    expect(requests(s, 'download-as')).toEqual(['download-as [{"nodeRef":"workspace://SpacesStore/letter","outputType":"png"}]']);

    await openDialog(page);
    await dialog(page).getByLabel('Format').selectOption({ label: 'PDF/A' });
    await expect(dialog(page).getByText('one image per page')).toHaveCount(0);
    saved = page.waitForEvent('download');
    await downloadButton(page).click();
    expect((await saved).suggestedFilename()).toBe('letter.pdf');
    expect(requests(s, 'download-as')[1]).toContain('"outputType":"pdfa"');
    expect(s.writes ?? []).toEqual([]);
  });

  test('from the details panel\'s More menu, with the file name as the plugin encodes it', async ({ page }) => {
    const s = fixtures();
    s.extraNodes!.push(file('odd', 'Års rapport 100%.docx', 'lib', { mime: DOCX, size: 900, version: '1.0' }));
    await open(page, s, '/browse/lib?sel=odd');
    await panelAction(page, 'Download as…');
    await expect(dialog(page)).toBeVisible();
    const saved = page.waitForEvent('download');
    await downloadButton(page).click();
    expect((await saved).suggestedFilename()).toBe('Års rapport 100%.pdf');
    await expect(panelMore(page)).toBeFocused();
  });

  test('the button is busy and one request is sent however often it is pressed; Cancel stops it and nothing is saved', async ({ page }) => {
    const s = fixtures();
    let release!: () => void;
    s.onlyOffice = { convertHold: new Promise<void>((resolve) => (release = resolve)) };
    await open(page, s);
    await openDialog(page);
    let downloads = 0;
    page.on('download', () => downloads++);
    // The live region is there before its text, so the text is announced.
    await expect(dialog(page).getByRole('status')).toHaveText('');
    await downloadButton(page).click();
    await expect(dialog(page).getByRole('status')).toHaveText('Converting “letter.docx”…');
    await expect(downloadButton(page)).toHaveAttribute('aria-busy', 'true');
    // aria-disabled while it works: forced, as a user can still press it.
    await downloadButton(page).click({ force: true });
    await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog(page)).toHaveCount(0);
    release();
    await page.waitForTimeout(300);
    expect(requests(s, 'download-as')).toHaveLength(1);
    expect(downloads).toBe(0);
    await expect(page.getByRole('status').filter({ hasText: 'Downloaded' })).toHaveCount(0);
  });
});

test.describe('failures', () => {
  test('a failed conversion is a message in the dialog and nothing is saved', async ({ page }) => {
    const s = fixtures();
    s.onlyOffice = { failConvert: 500 };
    await open(page, s);
    await openDialog(page);
    await downloadButton(page).click();
    await expect(alert(page)).toHaveText(failedText);
    await expect(dialog(page)).toBeVisible();
    await check(page);
    expect(s.writes ?? []).toEqual([]);
  });

  test('a lost connection is told as such', async ({ page }) => {
    const s = fixtures();
    await open(page, s);
    await openDialog(page);
    await page.route('**/parashift/onlyoffice/download-as', (route) => route.abort('connectionreset'));
    await downloadButton(page).click();
    await expect(alert(page)).toHaveText('The connection to the server failed. Check your connection and try again.');
  });

  for (const downloadUrl of ['/../../../x', '//evil.example/repository/s/slingshot/node/content/a.pdf', 'slingshot/node/content/..%2f..%2fx']) {
    test(`an address outside the plugin's content path (${downloadUrl}) is refused: no second request`, async ({ page }) => {
      const s = fixtures();
      s.onlyOffice = { downloadUrl };
      await page.context().route('**/evil.example/**', (route) => route.abort());
      await open(page, s);
      await openDialog(page);
      const seen: string[] = [];
      page.on('request', (r) => seen.push(`${new URL(r.url()).host} ${new URL(r.url()).pathname}`));
      let downloads = 0;
      page.on('download', () => downloads++);
      await downloadButton(page).click();
      await expect(alert(page)).toHaveText(failedText);
      expect(requests(s, 'download-as')).toHaveLength(1);
      expect(seen.filter((r) => /\/x$|evil|slingshot|\/content/.test(r))).toEqual([]);
      expect(downloads).toBe(0);
    });
  }

  test('a redirect on the file request is not followed', async ({ page }) => {
    const s = fixtures();
    s.onlyOffice = { converted: { status: 302, contentType: 'text/plain', body: '', location: '/redirect-target' } };
    await open(page, s);
    await openDialog(page);
    const seen: string[] = [];
    page.on('request', (r) => seen.push(new URL(r.url()).pathname));
    await downloadButton(page).click();
    await expect(alert(page)).toHaveText(failedText);
    expect(seen.filter((r) => /redirect-target/.test(r))).toEqual([]);
  });

  test('can be tried again after a failure', async ({ page }) => {
    const s = fixtures();
    s.onlyOffice = { failConvert: 500 };
    await open(page, s);
    await openDialog(page);
    await downloadButton(page).click();
    await expect(alert(page)).toBeVisible();
    s.onlyOffice = {};
    const saved = page.waitForEvent('download');
    await downloadButton(page).click();
    expect((await saved).suggestedFilename()).toBe('letter.pdf');
  });
});
