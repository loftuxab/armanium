import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { axe, file, mockBackend, mockDocumentServer, panelHasItem, panelMenuItems, panelMore, serveUnder, signIn, type MockState, setLanguage } from './helpers';
import { checkView } from './mobile-helpers';

// Edit online with the OnlyOffice plugin: the switch, the action, the editor page in a new tab, the lock the
// plugin holds while a document is open in its editor. The document server is a stub (`mockDocumentServer`).

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const ON = { onlineEdit: { enabled: true } };

const details = (page: Page) => page.getByRole('complementary');
const table = (page: Page) => page.locator('table.doc-table');
const row = (page: Page, name: string) => table(page).getByRole('row', { name: new RegExp(name.replace(/[.()]/g, '\\$&')) });
const menuItems = (page: Page) => page.getByRole('menu').getByRole('menuitem');
const EDIT = /^(Edit online|Redigera online)/;
/** The panel's Edit online item: its More menu is opened (and left open). */
async function editItem(page: Page) {
  await panelMore(page).click();
  return page.getByRole('menuitem', { name: EDIT });
}
/** Whether the panel offers Edit online, with its menu closed again. */
async function hasEdit(page: Page) {
  const has = await panelHasItem(page, EDIT);
  if (has) await page.keyboard.press('Escape');
  return has;
}
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const settingsRequests = (s: MockState) => s.pluginRequests!.filter((r) => r.startsWith('onlyoffice-settings'));
const check = async (page: Page) => expect((await axe(page)).violations).toEqual([]);

/** The stub editor's iframe (the real script replaces the placeholder element with one named frameEditor). */
const stubEditor = (page: Page) => page.locator('iframe[name="frameEditor"]');

/** What the stub editor of the page was given, as plain data (functions: their names). */
const editorConfig = (page: Page) =>
  page.evaluate(() => {
    const { config } = (window as unknown as { __docEditor: { config: Record<string, any> } }).__docEditor;
    return { ...JSON.parse(JSON.stringify(config)), events: Object.fromEntries(Object.entries(config.events ?? {}).map(([k, v]) => [k, typeof v])) };
  });

/** Plain locks and an open editor, besides the generic repository: documents of the demo site's library. */
const fixtures = (): MockState => ({
  expired: false,
  onlyOffice: {},
  extraNodes: [
    // Locked by the plugin's editor (the user who opened it first: carl), with its aspect.
    file('draft', 'draft.docx', 'lib', { mime: DOCX, size: 900, version: '1.0', locked: true, lockOwner: 'carl', lockType: 'READ_ONLY_LOCK', aspects: ['od:editingInOnlyofficeDocs'] }),
    // The same, opened by the signed-in user.
    file('mine', 'mine.docx', 'lib', { mime: DOCX, size: 900, version: '1.0', locked: true, lockOwner: 'admin', lockType: 'READ_ONLY_LOCK', aspects: ['od:editingInOnlyofficeDocs'] }),
    // The editor's lock ran out: the aspect stays, the document is not locked.
    file('expired', 'expired.docx', 'lib', { mime: DOCX, size: 900, version: '1.0', aspects: ['od:editingInOnlyofficeDocs'] }),
    // The signed-in user's own plain lock.
    file('ownlock', 'ownlock.docx', 'lib', { mime: DOCX, size: 900, version: '1.0', locked: true, lockOwner: 'admin' }),
    file('checkedout', 'checkedout.docx', 'lib', { mime: DOCX, size: 900, version: '1.0', locked: true, lockOwner: 'admin', lockType: 'READ_ONLY_LOCK', checkedOut: true }),
  ],
});

/**
 * Mocks at context level (a new tab shares it), then signs in at `path`. `config` is what app.config.json says
 * (left out: the shipped file, which has online editing off).
 */
async function open(page: Page, s: MockState, path: string, { config, user = 'admin', docs = {} }: { config?: object; user?: string; docs?: { broken?: boolean; throws?: boolean } } = {}) {
  const context: BrowserContext = page.context();
  if (config) await context.route('**/app.config.json', (route) => route.fulfill({ json: config }));
  await mockBackend(context, s);
  await mockDocumentServer(context, docs);
  await page.goto(path);
  if (path.includes('/edit/')) {
    // No shell on the editor page, so no banner to wait for (signIn does).
    await page.getByLabel('Username').fill(user);
    await page.getByLabel('Password').fill(user);
    await page.getByRole('button', { name: 'Sign in' }).click();
  } else await signIn(page, user);
}

/** The names of a row menu's items, with the menu closed again. */
async function menuOf(page: Page, name: string) {
  await page.getByRole('main').getByRole('button', { name: `More actions for ${name}`, exact: true }).click();
  const items = await menuItems(page).allTextContents();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  return items;
}

test.describe('the switch', () => {
  test('off (as shipped): no action, and no request to the plugin', async ({ page }) => {
    const s = fixtures();
    await open(page, s, '/browse/lib?sel=budget');
    await expect(details(page).getByRole('list', { name: 'Document actions' })).toBeVisible();
    expect(await menuOf(page, 'budget.xlsx')).not.toContain('Edit online (opens in a new tab)');
    expect(await hasEdit(page)).toBe(false);
    expect(s.pluginRequests).toEqual([]);
  });

  test('on: the settings are read once, and only the plugin\'s editable formats get the action', async ({ page }) => {
    const s = fixtures();
    await open(page, s, '/browse/lib?sel=budget', { config: ON });
    await expect.poll(() => hasEdit(page)).toBe(true);
    // Edit: xlsx, pptx. Not: pdf (not in the plugin's list), png, a document with a plain lock.
    expect(await menuOf(page, 'budget.xlsx')).toContain('Edit online (opens in a new tab)');
    expect(await menuOf(page, 'deck.pptx')).toContain('Edit online (opens in a new tab)');
    for (const name of ['report.pdf', 'photo.png', 'minutes.docx']) expect(await menuOf(page, name)).not.toContain('Edit online (opens in a new tab)');
    expect(settingsRequests(s)).toHaveLength(1);
    // A lossy format the plugin's settings switch on (txt in the mock).
    await page.goto('/browse/alpha?sel=notes');
    await expect.poll(() => hasEdit(page)).toBe(true);
  });

  test('on, but the plugin is not installed: no action, no error shown', async ({ page }) => {
    const s = fixtures();
    delete s.onlyOffice;
    await open(page, s, '/browse/lib?sel=budget', { config: ON });
    await expect(details(page).getByRole('list', { name: 'Document actions' })).toBeVisible();
    expect(await menuOf(page, 'budget.xlsx')).toEqual(['View', 'Download', 'Check out', 'Upload new version', 'Copy to…', 'Move to…', 'Delete']);
    expect(await hasEdit(page)).toBe(false);
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(settingsRequests(s)).toHaveLength(1);
  });

  test('a user who may not update does not get the action', async ({ page }) => {
    await open(page, fixtures(), '/browse/lib?sel=budget', { config: ON, user: 'rita' });
    // The panel's actions have rendered (the reader's Download) before the absence of Edit online means anything.
    await expect(details(page).getByRole('list', { name: 'Document actions' }).getByRole('button', { name: 'Download', exact: true })).toBeVisible();
    expect(await hasEdit(page)).toBe(false);
    expect(await menuOf(page, 'budget.xlsx')).toEqual(['View', 'Download', 'Download as…', 'Copy to…']);
  });
});

test.describe('locks', () => {
  test('not offered for a document locked any other way (plain lock, check-out), offered after the editor lock expired', async ({ page }) => {
    await open(page, fixtures(), '/browse/lib', { config: ON });
    await expect(row(page, 'ownlock.docx')).toBeVisible();
    for (const name of ['ownlock.docx', 'checkedout.docx']) expect(await menuOf(page, name)).not.toContain('Edit online (opens in a new tab)');
    expect(await menuOf(page, 'ownlock.docx')).toContain('Unlock');
    // An expired editor lock is a normal node, with the plugin's aspect left over.
    await expect(row(page, 'expired.docx').locator('.lock-badge')).toHaveCount(0);
    expect(await menuOf(page, 'expired.docx')).toContain('Edit online (opens in a new tab)');
  });

  test('a document open in the editor: Being edited online, Edit online for everyone, no Unlock, nothing else that changes', async ({ page }) => {
    await open(page, fixtures(), '/browse/lib', { config: ON });
    await expect(row(page, 'draft.docx').locator('.lock-badge')).toHaveText('Being edited onlineBeing edited online by Carl Creator');
    await expect(row(page, 'mine.docx').locator('.lock-badge')).toHaveText('Being edited onlineBeing edited online by you');
    // The editor's lock is a lock like any other for everything but Edit online: nothing that changes the document.
    expect(await menuOf(page, 'draft.docx')).toEqual(['View', 'Download', 'Download as…', 'Edit online (opens in a new tab)', 'Copy to…']);
    expect(await menuOf(page, 'mine.docx')).toEqual(['View', 'Download', 'Download as…', 'Edit online (opens in a new tab)', 'Copy to…']);
    await row(page, 'mine.docx').click();
    await expect(details(page).locator('.lock-badge')).toHaveText('Being edited online by you');
    expect(await panelMenuItems(page)).toEqual(['Download as…', 'Edit online (opens in a new tab)', 'Copy to…']);
    await expect.poll(() => hasEdit(page)).toBe(true);
    // Even the administrator gets no Unlock: the plugin releases the lock.
    await check(page);
  });

  test('the document page and a search hit say it too', async ({ page }) => {
    await open(page, fixtures(), '/document/draft', { config: ON });
    await expect(page.getByRole('main').locator('.lock-badge')).toHaveText('Being edited online by Carl Creator');
    await expect.poll(() => hasEdit(page)).toBe(true);
    await page.goto('/search?q=draft');
    await expect(page.locator('.hit').filter({ hasText: 'draft.docx' }).locator('.lock-badge')).toHaveText('Being edited onlineBeing edited online by Carl Creator');
  });

  test('Swedish: Redigeras online', async ({ page }) => {
    await open(page, fixtures(), '/browse/lib?sel=draft', { config: ON });
    await setLanguage(page, 'Svenska');
    await expect(details(page).locator('.lock-badge')).toHaveText('Redigeras online av Carl Creator');
    await expect(row(page, 'draft.docx').locator('.lock-badge')).toHaveText('Redigeras onlineRedigeras online av Carl Creator');
    await expect(await editItem(page)).toHaveText('Redigera online (öppnas i ny flik)');
    await page.keyboard.press('Escape');
    await page.getByRole('main').getByRole('button', { name: 'Fler åtgärder för draft.docx', exact: true }).click();
    await expect(menuItems(page)).toHaveText(['Visa', 'Ladda ner', 'Ladda ner som…', 'Redigera online (öppnas i ny flik)', 'Kopiera till…']);
  });
});

test.describe('opening the editor', () => {
  test('the panel link opens /edit/<id> in a new tab, signed in, with the editor given the config', async ({ page }) => {
    const s = fixtures();
    await open(page, s, '/browse/lib?sel=budget', { config: ON });
    const link = await editItem(page);
    await expect(link).toHaveAttribute('href', '/edit/budget');
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', /noopener/);
    const opened = page.context().waitForEvent('page');
    await link.click();
    const tab = await opened;
    await expect(tab).toHaveURL(/\/edit\/budget$/);
    await expect(stubEditor(tab)).toHaveAttribute('title', 'Stub editor: budget.xlsx');
    expect(await tab.evaluate(() => window.opener)).toBeNull();
    await expect(tab).toHaveTitle('budget.xlsx – Armanium');
    // No header or panels; the one h1 is the document's name.
    await expect(tab.getByRole('heading', { level: 1 })).toHaveText('budget.xlsx');
    await expect(tab.getByRole('banner')).toHaveCount(0);
    const config = await editorConfig(tab);
    expect(config.editorConfig.lang).toBe('en');
    expect(config.editorConfig.customization).toEqual({ feedback: false, help: true, compactHeader: false, chat: true, anonymous: { request: false }, forcesave: false, close: { visible: true, text: 'Close' } });
    expect(config.editorConfig).not.toHaveProperty('createUrl');
    expect(config.editorConfig).not.toHaveProperty('templates');
    expect(config).toMatchObject({ type: 'desktop', token: 'signed-by-the-plugin', document: { title: 'budget.xlsx' }, editorConfig: { mode: 'edit' }, events: { onRequestClose: 'function' } });
    expect(s.pluginRequests!.filter((r) => r.startsWith('prepare'))).toEqual(['prepare?nodeRef=workspace%3A%2F%2FSpacesStore%2Fbudget']);
    // The Close button closes the tab.
    const closed = tab.waitForEvent('close');
    await tab.evaluate(() => (window as unknown as { __docEditor: { config: { events: { onRequestClose: () => void } } } }).__docEditor.config.events.onRequestClose());
    await closed;
  });

  test('the row menu item and the keyboard open it too', async ({ page }) => {
    await open(page, fixtures(), '/browse/lib?sel=report', { config: ON });
    await page.getByRole('main').getByRole('button', { name: 'More actions for deck.pptx', exact: true }).click();
    const item = page.getByRole('menuitem', { name: 'Edit online (opens in a new tab)' });
    await expect(item).toHaveAttribute('href', '/edit/deck');
    await expect(item).toHaveAttribute('target', '_blank');
    const opened = page.context().waitForEvent('page');
    await item.click();
    await expect(stubEditor(await opened)).toHaveAttribute('title', 'Stub editor: deck.pptx');
    // By keyboard: focus the panel link, press Enter.
    await row(page, 'budget.xlsx').click();
    await expect(details(page).getByRole('heading', { name: 'budget.xlsx' })).toBeVisible();
    await panelMore(page).focus();
    await page.keyboard.press('Enter');
    await page.getByRole('menuitem', { name: EDIT }).focus();
    const viaKey = page.context().waitForEvent('page');
    await page.keyboard.press('Enter');
    await expect(stubEditor(await viaKey)).toHaveAttribute('title', 'Stub editor: budget.xlsx');
  });

  test('under a sub-path the new tab opens under it', async ({ page }) => {
    const context = page.context();
    await serveUnder(context, '/client/');
    await open(page, fixtures(), '/client/browse/lib?sel=budget', { config: ON });
    await expect(await editItem(page)).toHaveAttribute('href', '/client/edit/budget');
    const opened = context.waitForEvent('page');
    await page.getByRole('menuitem', { name: EDIT }).click();
    const tab = await opened;
    await expect(tab).toHaveURL(/\/client\/edit\/budget$/);
    await expect(stubEditor(tab)).toHaveAttribute('title', 'Stub editor: budget.xlsx');
    await expect(tab.getByRole('link', { name: 'Back to the document' })).toHaveCount(0); // the editor is shown, not a message
  });

  test('co-editing: a document already open in the editor gets the editor too, and the lock stays', async ({ page }) => {
    const s = fixtures();
    await open(page, s, '/browse/lib?sel=draft', { config: ON });
    const opened = page.context().waitForEvent('page');
    await (await editItem(page)).click();
    const tab = await opened;
    await expect(stubEditor(tab)).toHaveAttribute('title', 'Stub editor: draft.docx');
    expect((await editorConfig(tab)).editorConfig.mode).toBe('edit');
    const draft = s.nodes!.find((n) => n.id === 'draft')!;
    expect(draft.lockOwner).toBe('carl');
  });

  test('the editor locks the document: the original tab shows it on its next focus, then not stale for long', async ({ page }) => {
    const s = fixtures();
    await open(page, s, '/browse/lib?sel=budget', { config: ON });
    await expect(row(page, 'budget.xlsx')).toBeVisible();
    await expect(row(page, 'budget.xlsx').locator('.lock-badge')).toHaveCount(0);
    const opened = page.context().waitForEvent('page');
    await (await editItem(page)).click();
    const tab = await opened;
    await expect(stubEditor(tab)).toHaveAttribute('title', 'Stub editor: budget.xlsx');
    expect(s.nodes!.find((n) => n.id === 'budget')).toMatchObject({ locked: true, lockOwner: 'admin' });
    // Back in the original tab: refetching on focus is off, and nothing has changed on the page yet.
    await expect(row(page, 'budget.xlsx').locator('.lock-badge')).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(row(page, 'budget.xlsx').locator('.lock-badge')).toHaveText('Being edited onlineBeing edited online by you');
    await expect(details(page).locator('.lock-badge')).toHaveText('Being edited online by you');
    await expect.poll(() => hasEdit(page)).toBe(true);
    // The editor is closed and the plugin releases its lock: the next focus shows the document free.
    Object.assign(s.nodes!.find((n) => n.id === 'budget')!, { locked: false, lockOwner: undefined, lockType: undefined });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(row(page, 'budget.xlsx').locator('.lock-badge')).toHaveCount(0);
    await expect(details(page).locator('.lock-badge')).toHaveCount(0);
  });

  test('Swedish: the label, the new tab\'s language and Close button', async ({ page }) => {
    await open(page, fixtures(), '/browse/lib?sel=budget', { config: ON });
    await setLanguage(page, 'Svenska');
    const edit = await editItem(page);
    await expect(edit).toHaveText('Redigera online (öppnas i ny flik)');
    const opened = page.context().waitForEvent('page');
    await edit.click();
    const tab = await opened;
    await expect(stubEditor(tab)).toHaveAttribute('title', 'Stub editor: budget.xlsx');
    const config = await editorConfig(tab);
    expect(config.editorConfig.lang).toBe('sv');
    expect(config.editorConfig.customization.close).toEqual({ visible: true, text: 'Stäng' });
    await expect(tab.locator('html')).toHaveAttribute('lang', 'sv');
  });

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test('the More menu of the document bar has it, and the editor is the mobile one', async ({ page }) => {
      await open(page, fixtures(), '/document/budget', { config: ON });
      await expect(heading(page)).toHaveText('budget.xlsx');
      await page.getByRole('group', { name: 'Document actions' }).getByRole('button', { name: 'More…' }).click();
      await checkView(page);
      const item = page.getByRole('menuitem', { name: 'Edit online (opens in a new tab)' });
      await expect(item).toHaveAttribute('href', '/edit/budget');
      const opened = page.context().waitForEvent('page');
      await item.click();
      const tab = await opened;
      await expect(stubEditor(tab)).toHaveAttribute('title', 'Stub editor: budget.xlsx');
      expect((await editorConfig(tab)).type).toBe('mobile');
    });
  });
});

test.describe('the editor page', () => {
  /** The page's message: one h1, a link back to the document, no violations. */
  async function expectMessage(page: Page, title: string, text: string, back = 'budget') {
    await expect(heading(page)).toHaveText(title);
    await expect(heading(page)).toHaveCount(1);
    await expect(page.getByRole('main')).toContainText(text);
    await expect(page.getByRole('link', { name: 'Back to the document' })).toHaveAttribute('href', `/document/${back}`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await check(page);
  }

  test('signed out: the login first, then the editor', async ({ page }) => {
    await open(page, fixtures(), '/edit/budget', { config: ON });
    await expect(page).toHaveURL(/\/edit\/budget$/);
    await expect(stubEditor(page)).toHaveAttribute('title', 'Stub editor: budget.xlsx');
  });

  test('view mode (the user lost write permission): the editor opens in it, no lock is set', async ({ page }) => {
    const s = fixtures();
    s.ops = { budget: ['delete'] };
    await open(page, s, '/edit/budget', { config: ON });
    await expect(stubEditor(page)).toHaveAttribute('title', 'Stub editor: budget.xlsx');
    expect((await editorConfig(page)).editorConfig).toMatchObject({ mode: 'view' });
    expect(s.nodes!.find((n) => n.id === 'budget')!.locked).toBeFalsy();
  });

  test('loading, then the editor', async ({ page }) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const s = fixtures();
    await open(page, s, '/browse/lib', { config: ON });
    await page.context().route('**/onlyoffice/prepare*', async (route) => {
      await gate;
      await route.fallback();
    });
    await page.goto('/edit/budget');
    await expect(page.getByRole('status')).toContainText('Opening the editor…');
    await expect(heading(page)).toHaveCount(1);
    await check(page);
    release();
    await expect(stubEditor(page)).toHaveAttribute('title', 'Stub editor: budget.xlsx');
    await expect(page.getByRole('status')).toHaveCount(0);
    await expect(heading(page)).toHaveCount(1);
  });

  test('the document server replaces the placeholder: no page error, the hidden h1 names the document, one editor', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await open(page, fixtures(), '/edit/budget', { config: ON });
    await expect(stubEditor(page)).toHaveCount(1);
    await expect(page.locator('#online-editor')).toHaveCount(0);
    await expect(heading(page)).toHaveText('budget.xlsx');
    await expect(heading(page)).toHaveClass(/visually-hidden/);
    await expect(page.getByRole('status')).toHaveCount(0);
    // Away (the editor's Close button, in a tab the browser will not close) and back: a new editor, no stale iframe.
    await page.evaluate(() => (window as unknown as { __docEditor: { config: { events: { onRequestClose: () => void } } } }).__docEditor.config.events.onRequestClose());
    await expect(page).toHaveURL(/\/document\/budget$/);
    await expect(stubEditor(page)).toHaveCount(0);
    await page.goBack();
    await expect(page).toHaveURL(/\/edit\/budget$/);
    await expect(stubEditor(page)).toHaveCount(1);
    await expect(heading(page)).toHaveCount(1);
    expect(errors).toEqual([]);
  });

  test('a 401 ends the session like any other call: the login page, the ticket gone, no failure message', async ({ page }) => {
    const s = fixtures();
    let asked = false;
    await page.route('**/onlyoffice/prepare*', (route) => {
      asked = true;
      return route.fulfill({ status: 401, contentType: 'application/json', body: '{}' });
    });
    await open(page, s, '/edit/budget', { config: ON });
    await expect.poll(() => asked).toBe(true);
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'The document could not be opened for editing' })).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('armanium.ticket'))).toBeNull();
  });

  test('a document that does not exist (404)', async ({ page }) => {
    await open(page, fixtures(), '/edit/nope', { config: ON });
    await expectMessage(page, 'Document not found', 'does not exist', 'nope');
  });

  test('no access (403)', async ({ page }) => {
    const s = fixtures();
    s.unreadable = ['budget'];
    await open(page, s, '/edit/budget', { config: ON });
    await expectMessage(page, 'No access', 'You do not have access to this document.');
  });

  test('a file type the plugin does not support (500)', async ({ page }) => {
    await open(page, fixtures(), '/edit/photo', { config: ON });
    await expectMessage(page, 'This file type cannot be edited online', 'does not support this type of file', 'photo');
  });

  test('any other failure', async ({ page }) => {
    const s = fixtures();
    s.onlyOffice = { failPrepare: 502 };
    await open(page, s, '/edit/budget', { config: ON });
    await expectMessage(page, 'The document could not be opened for editing', 'Something went wrong');
  });

  test('online editing switched off in the config: no request to the plugin', async ({ page }) => {
    const s = fixtures();
    await open(page, s, '/edit/budget');
    await expectMessage(page, 'Online editing is switched off', 'not enabled in this installation');
    expect(s.pluginRequests).toEqual([]);
  });

  test('the document server cannot be reached', async ({ page }) => {
    await open(page, fixtures(), '/edit/budget', { config: ON, docs: { broken: true } });
    await expectMessage(page, 'The document editor could not be reached', 'could not be reached');
  });

  test('the editor cannot start (the constructor throws): the same message as for an unreachable server', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await open(page, fixtures(), '/edit/budget', { config: ON, docs: { throws: true } });
    await expectMessage(page, 'The document editor could not be reached', 'could not be reached');
    expect(errors).toEqual([]);
  });

  test('a reconnect and a focus long after the editor started do not call prepare again or rebuild the editor', async ({ page }) => {
    await page.clock.install();
    const s = fixtures();
    await open(page, s, '/edit/budget', { config: ON });
    await expect(stubEditor(page)).toHaveCount(1);
    const prepares = () => s.pluginRequests!.filter((r) => r.startsWith('prepare')).length;
    expect(prepares()).toBe(1);
    // Past the query cache's stale time (30 s), then a network drop and a window focus.
    await page.clock.fastForward(60_000);
    await page.context().setOffline(true);
    await page.context().setOffline(false);
    await page.evaluate(() => (window.dispatchEvent(new Event('focus')), document.dispatchEvent(new Event('visibilitychange'))));
    await page.waitForTimeout(500);
    expect(prepares()).toBe(1);
    expect(await page.evaluate(() => (window as unknown as { __docEditor: { destroyed: boolean } }).__docEditor.destroyed)).toBe(false);
    await expect(stubEditor(page)).toHaveCount(1);
    expect((await editorConfig(page)).token).toBe('signed-by-the-plugin');
  });

  test('Swedish messages', async ({ page }) => {
    const s = fixtures();
    await open(page, s, '/browse/lib', { config: ON });
    await setLanguage(page, 'Svenska');
    await page.goto('/edit/nope');
    await expect(heading(page)).toHaveText('Dokumentet finns inte');
    await expect(page.getByRole('link', { name: 'Tillbaka till dokumentet' })).toHaveAttribute('href', '/document/nope');
    await expect(page.locator('html')).toHaveAttribute('lang', 'sv');
    await check(page);
    await page.goto('/edit/photo');
    await expect(heading(page)).toHaveText('Den här filtypen kan inte redigeras online');
    s.onlyOffice = { failPrepare: 502 };
    await page.goto('/edit/budget');
    await expect(heading(page)).toHaveText('Dokumentet kunde inte öppnas för redigering');
  });

  test('the link back opens the document page in the app', async ({ page }) => {
    await open(page, fixtures(), '/edit/nope', { config: ON });
    await page.getByRole('link', { name: 'Back to the document' }).click();
    await expect(page).toHaveURL(/\/document\/nope$/);
  });
});
