import { expect, test, type BrowserContext, type Page } from './test';
import { axe, mockBackend, mockDocumentServer, signIn, type MockState, setLanguage } from './helpers';

// Create > Document, Spreadsheet, Presentation, PDF form with the OnlyOffice plugin: the menu, the new tab that
// creates the document once and opens it in the editor, the page's messages. The document server is a stub.

const ON = { onlineEdit: { enabled: true } };

const menuItems = (page: Page) => page.getByRole('menu').getByRole('menuitem');
const create = (page: Page) => page.getByRole('button', { name: 'Create', exact: true }).or(page.getByRole('button', { name: 'Skapa', exact: true }));
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const stubEditor = (page: Page) => page.locator('iframe[name="frameEditor"]');
const check = async (page: Page) => expect((await axe(page)).violations).toEqual([]);
/** The plugin's create requests (a GET of prepare with a parent), as the mock saw them. */
const creates = (s: MockState) => s.pluginRequests!.filter((r) => r.startsWith('prepare?parentNodeRef'));
const created = (s: MockState) => s.nodes!.filter((n) => n.id.startsWith('created-')).map((n) => n.name);

async function open(page: Page, s: MockState, path: string, { config = ON, user = 'admin' }: { config?: object; user?: string } = {}) {
  const context: BrowserContext = page.context();
  await context.route('**/app.config.json', (route) => route.fulfill({ json: config }));
  await mockBackend(context, s);
  await mockDocumentServer(context);
  await page.goto(path);
  if (path.includes('/edit/')) {
    // No shell on the editor page, so no banner to wait for (signIn does).
    await page.getByLabel('Username').fill(user);
    await page.getByLabel('Password').fill(user);
    await page.getByRole('button', { name: 'Sign in' }).click();
  } else await signIn(page, user);
}

/** The Create menu's items, left open. */
async function openMenu(page: Page) {
  await create(page).click();
  await expect(page.getByRole('menu')).toBeVisible();
}

test.describe('the Create menu', () => {
  test('on: New folder first, then the four documents, no product name; each opens a new tab', async ({ page }) => {
    await open(page, { expired: false, onlyOffice: { pdf: true } }, '/browse/lib');
    await openMenu(page);
    await expect(menuItems(page)).toHaveText([
      'New folder', 'Document (opens in a new tab)', 'Spreadsheet (opens in a new tab)', 'Presentation (opens in a new tab)', 'PDF form (opens in a new tab)',
    ]);
    const types = ['docx', 'xlsx', 'pptx', 'pdf'];
    for (const [i, type] of types.entries()) {
      const item = menuItems(page).nth(i + 1);
      await expect(item).toHaveAttribute('href', `/edit/new?parent=lib&type=${type}`);
      await expect(item).toHaveAttribute('target', '_blank');
      await expect(item).toHaveAttribute('rel', /noopener/);
    }
    await expect(menuItems(page).first()).not.toHaveAttribute('href', /.*/);
    await check(page);
  });

  test('only the formats the plugin edits (no pdf in the plugin\'s list: no PDF form)', async ({ page }) => {
    await open(page, { expired: false, onlyOffice: {} }, '/browse/lib');
    await openMenu(page);
    await expect(menuItems(page)).toHaveText(['New folder', 'Document (opens in a new tab)', 'Spreadsheet (opens in a new tab)', 'Presentation (opens in a new tab)']);
  });

  test('off (as shipped), or the plugin not installed: just New folder, and no request when off', async ({ page }) => {
    const s: MockState = { expired: false, onlyOffice: {} };
    await open(page, s, '/browse/lib', { config: {} });
    await openMenu(page);
    await expect(menuItems(page)).toHaveText(['New folder']);
    expect(s.pluginRequests).toEqual([]);
    const missing: MockState = { expired: false };
    await page.goto('/');
    await mockBackend(page.context(), missing);
    await page.context().route('**/app.config.json', (route) => route.fulfill({ json: ON }));
    await page.goto('/browse/lib');
    await openMenu(page);
    await expect(menuItems(page)).toHaveText(['New folder']);
  });

  test('without create permission in the folder there is no Create button at all', async ({ page }) => {
    await open(page, { expired: false, onlyOffice: {}, ops: { lib: ['update'] } }, '/browse/lib');
    await expect(page.locator('table.doc-table')).toBeVisible();
    await expect(create(page)).toHaveCount(0);
  });

  test('Swedish: Dokument, Kalkylark, Presentation, PDF-formulär', async ({ page }) => {
    await open(page, { expired: false, onlyOffice: { pdf: true } }, '/browse/lib');
    await setLanguage(page, 'Svenska');
    await openMenu(page);
    await expect(menuItems(page)).toHaveText([
      'Ny mapp', 'Dokument (öppnas i ny flik)', 'Kalkylark (öppnas i ny flik)', 'Presentation (öppnas i ny flik)', 'PDF-formulär (öppnas i ny flik)',
    ]);
  });

  test('the keyboard opens one in a new tab', async ({ page }) => {
    const s: MockState = { expired: false, onlyOffice: {} };
    await open(page, s, '/browse/lib');
    await create(page).focus();
    await page.keyboard.press('Enter');
    await menuItems(page).nth(2).focus();
    const opened = page.context().waitForEvent('page');
    await page.keyboard.press('Enter');
    const tab = await opened;
    await expect(stubEditor(tab)).toHaveAttribute('title', 'Stub editor: Spreadsheet.xlsx');
    expect(created(s)).toEqual(['Spreadsheet.xlsx']);
  });
});

test.describe('the new tab', () => {
  test('creates the document once, opens it in the editor under its own address, and the folder shows it on return', async ({ page }) => {
    const s: MockState = { expired: false, onlyOffice: {} };
    await open(page, s, '/browse/lib');
    const table = page.locator('table.doc-table');
    await expect(table.getByRole('row', { name: /report\.pdf/ })).toBeVisible();
    await openMenu(page);
    const opened = page.context().waitForEvent('page');
    await menuItems(page).nth(1).click();
    const tab = await opened;
    await expect(stubEditor(tab)).toHaveAttribute('title', 'Stub editor: Document.docx');
    // The address is the document's now, not the page that creates.
    await expect(tab).toHaveURL(/\/edit\/created-/);
    expect(creates(s)).toEqual(['prepare?parentNodeRef=workspace%3A%2F%2FSpacesStore%2Flib&new=application%2Fvnd.openxmlformats-officedocument.wordprocessingml.document']);
    expect(created(s)).toEqual(['Document.docx']);
    expect(s.nodes!.find((n) => n.name === 'Document.docx')).toMatchObject({ parentId: 'lib', mime: expect.stringContaining('wordprocessingml') });
    expect(await tab.evaluate(() => window.opener)).toBeNull();
    // The editor was prepared for the new document, and the title is its name.
    expect(s.pluginRequests!.filter((r) => r.startsWith('prepare?nodeRef'))).toHaveLength(1);
    await expect(tab).toHaveTitle('Document.docx – Armanium');
    // The original tab: nothing yet, then on its next focus the listing has the new document.
    await expect(table.getByRole('row', { name: /Document\.docx/ })).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(table.getByRole('row', { name: /Document\.docx/ })).toBeVisible();
  });

  test('a reload of the resulting page, and Back and Forward, never create again', async ({ page }) => {
    const s: MockState = { expired: false, onlyOffice: {} };
    await open(page, s, '/browse/lib');
    await openMenu(page);
    const opened = page.context().waitForEvent('page');
    await menuItems(page).nth(1).click();
    const tab = await opened;
    await expect(stubEditor(tab)).toHaveCount(1);
    await tab.reload();
    await expect(stubEditor(tab)).toHaveAttribute('title', 'Stub editor: Document.docx');
    // The tab has one history entry (the address was replaced): there is no Back to the page that creates.
    expect(await tab.goBack()).toBeNull();
    await expect(tab).toHaveURL(/\/edit\/created-/);
    expect(creates(s)).toHaveLength(1);
    expect(created(s)).toEqual(['Document.docx']);
  });

  test('in the one tab: Back from the editor and Forward again do not create, the page that created is not in the history', async ({ page }) => {
    const s: MockState = { expired: false, onlyOffice: {} };
    await open(page, s, '/browse/lib');
    await page.goto('/edit/new?parent=lib&type=pptx');
    await expect(stubEditor(page)).toHaveAttribute('title', 'Stub editor: Presentation.pptx');
    await page.goBack();
    await expect(page).toHaveURL(/\/browse\/lib$/);
    await page.goForward();
    await expect(stubEditor(page)).toHaveAttribute('title', 'Stub editor: Presentation.pptx');
    await expect(page).toHaveURL(/\/edit\/created-/);
    expect(creates(s)).toHaveLength(1);
  });

  test('one request even though the page renders and its effects run twice (strict mode in dev)', async ({ page }) => {
    const s: MockState = { expired: false, onlyOffice: {} };
    await open(page, s, '/edit/new?parent=lib&type=docx');
    await expect(stubEditor(page)).toHaveAttribute('title', 'Stub editor: Document.docx');
    // Let anything that would repeat the call do so.
    await page.waitForTimeout(500);
    expect(creates(s)).toHaveLength(1);
    expect(created(s)).toEqual(['Document.docx']);
  });

  test('each type, and a second document of the same type is numbered by the plugin', async ({ page }) => {
    const s: MockState = { expired: false, onlyOffice: { pdf: true } };
    await open(page, s, '/edit/new?parent=lib&type=xlsx');
    await expect(stubEditor(page)).toHaveAttribute('title', 'Stub editor: Spreadsheet.xlsx');
    for (const [type, name] of [['pdf', 'PDF Form.pdf'], ['docx', 'Document.docx'], ['docx', 'Document (1).docx']]) {
      await page.goto(`/edit/new?parent=lib&type=${type}`);
      await expect(stubEditor(page)).toHaveAttribute('title', `Stub editor: ${name}`);
    }
    expect(created(s)).toEqual(['Spreadsheet.xlsx', 'PDF Form.pdf', 'Document.docx', 'Document (1).docx']);
    expect(creates(s)).toHaveLength(4);
  });

  test('shows a loading message while it creates', async ({ page }) => {
    const s: MockState = { expired: false, onlyOffice: {} };
    await open(page, s, '/browse/lib');
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.context().route('**/onlyoffice/prepare?parentNodeRef*', async (route) => {
      await gate;
      await route.fallback();
    });
    await page.goto('/edit/new?parent=lib&type=docx');
    await expect(page.getByRole('status')).toContainText('Creating the document…');
    await expect(heading(page)).toHaveCount(1);
    await check(page);
    release();
    await expect(stubEditor(page)).toHaveAttribute('title', 'Stub editor: Document.docx');
  });
});

test.describe('the messages', () => {
  async function expectMessage(page: Page, title: string, text: string, back: [string, string]) {
    await expect(heading(page)).toHaveText(title);
    await expect(heading(page)).toHaveCount(1);
    await expect(page.getByRole('main')).toContainText(text);
    await expect(page.getByRole('link', { name: back[0] })).toHaveAttribute('href', back[1]);
    await check(page);
  }

  test('an unknown type, or no folder: the usual message, and the plugin is never called', async ({ page }) => {
    const s: MockState = { expired: false, onlyOffice: {} };
    await open(page, s, '/edit/new?parent=lib&type=odt');
    await expectMessage(page, 'The document could not be opened for editing', 'Something went wrong', ['Back to the folder', '/browse/lib']);
    await page.goto('/edit/new?type=docx');
    await expectMessage(page, 'The document could not be opened for editing', 'Something went wrong', ['Back to the start page', '/']);
    await page.goto('/edit/new?parent=lib');
    await expect(heading(page)).toHaveText('The document could not be opened for editing');
    await page.goto('/edit/new?parent=lib&type=constructor');
    await expect(heading(page)).toHaveText('The document could not be opened for editing');
    expect(creates(s)).toEqual([]);
    expect(created(s)).toEqual([]);
  });

  test('the plugin cannot create (500): a message with a link back to the folder, nothing created, no second try', async ({ page }) => {
    const s: MockState = { expired: false, onlyOffice: { failCreate: 500 } };
    await open(page, s, '/edit/new?parent=lib&type=docx');
    await expectMessage(page, 'The document could not be created', 'You may not be allowed to create documents in this folder', ['Back to the folder', '/browse/lib']);
    await expect(page.getByRole('alert')).toBeVisible();
    await page.waitForTimeout(300);
    expect(creates(s)).toHaveLength(1);
    expect(created(s)).toEqual([]);
    await page.getByRole('link', { name: 'Back to the folder' }).click();
    await expect(page).toHaveURL(/\/browse\/lib$/);
  });

  test('a 401 ends the session: the login page, no failure message, nothing created', async ({ page }) => {
    const s: MockState = { expired: false, onlyOffice: {} };
    let asked = 0;
    await page.route('**/onlyoffice/prepare*', (route) => {
      asked++;
      return route.fulfill({ status: 401, contentType: 'application/json', body: '{}' });
    });
    await open(page, s, '/edit/new?parent=lib&type=docx');
    await expect.poll(() => asked).toBe(1);
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'The document could not be created' })).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('armanium.ticket'))).toBeNull();
    // Signed in again (the plugin answers now): the session works and the create that got the 401 made nothing.
    await page.unroute('**/onlyoffice/prepare*');
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password').fill('admin');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('banner')).toContainText('Administrator');
    expect(asked).toBe(1);
    expect(created(s)).toEqual([]);
  });

  test('no permission to create in the folder: the plugin\'s refusal (500, HTML) is the same message', async ({ page }) => {
    const s: MockState = { expired: false, onlyOffice: {}, ops: { lib: ['update'] } };
    await open(page, s, '/edit/new?parent=lib&type=docx');
    await expectMessage(page, 'The document could not be created', 'You may not be allowed', ['Back to the folder', '/browse/lib']);
    await expect(page.locator('body')).not.toContainText('HTTP Status');
    expect(created(s)).toEqual([]);
  });

  test('a folder that does not exist (404)', async ({ page }) => {
    await open(page, { expired: false, onlyOffice: {} }, '/edit/new?parent=nope&type=docx');
    await expectMessage(page, 'The document could not be created', 'Try again later', ['Back to the folder', '/browse/nope']);
  });

  test('online editing switched off in the config: no request to the plugin', async ({ page }) => {
    const s: MockState = { expired: false, onlyOffice: {} };
    await open(page, s, '/edit/new?parent=lib&type=docx', { config: {} });
    await expectMessage(page, 'Online editing is switched off', 'not enabled in this installation', ['Back to the folder', '/browse/lib']);
    expect(s.pluginRequests).toEqual([]);
  });

  test('Swedish', async ({ page }) => {
    const s: MockState = { expired: false, onlyOffice: { failCreate: 500 } };
    await open(page, s, '/browse/lib');
    await setLanguage(page, 'Svenska');
    await page.goto('/edit/new?parent=lib&type=docx');
    await expect(heading(page)).toHaveText('Dokumentet kunde inte skapas');
    await expect(page.getByRole('link', { name: 'Tillbaka till mappen' })).toHaveAttribute('href', '/browse/lib');
    await expect(page.locator('html')).toHaveAttribute('lang', 'sv');
    await check(page);
    await page.goto('/edit/new?parent=lib&type=odt');
    await expect(heading(page)).toHaveText('Dokumentet kunde inte öppnas för redigering');
  });
});
