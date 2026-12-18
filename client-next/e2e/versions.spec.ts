import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { pdf } from './fixtures/make-fixtures.mjs';
import { checkView } from './mobile-helpers';
import { axe, contentReads, file, historyOf, login, mockBackend, panelAction, panelHasItem, panelMenuItems, panelMore, signIn, type MockState, setLanguage } from './helpers';

const main = (page: Page) => page.getByRole('main');
const table = (page: Page) => page.locator('table.doc-table');
const row = (page: Page, name: string) => table(page).getByRole('row', { name: new RegExp(name.replace('.', '\\.')) });
const details = (page: Page) => page.getByRole('complementary');
const notices = (page: Page) => page.getByRole('region', { name: /^(Notifications|Aviseringar)$/ });
const dialog = (page: Page) => page.getByRole('dialog');
const confirm = (page: Page) => page.getByRole('alertdialog');
const menuItems = (page: Page) => page.getByRole('menu').getByRole('menuitem');
const versionsTab = (page: Page) => details(page).getByRole('tab', { name: /^(Versions|Versioner)$/ });
const history = (page: Page) => details(page).getByRole('list', { name: /^(Version history|Versionshistorik)$/ });
/** The history's buttons that change something: all but each version's Download. */
// Not the user names (they open the user pop-up).
const changes = (page: Page) => history(page).locator('button:not(.user-link)').filter({ hasNotText: /^(Download|Ladda ner)$/ });
const versions = (page: Page) => history(page).getByRole('listitem');
const labels = (page: Page) => versions(page).locator('.version-label');
const preview = (page: Page) => page.getByRole('region', { name: /^(Preview|Förhandsgranskning)$/ });
const fileField = (page: Page) => dialog(page).getByLabel(/^(File|Fil)$/);
/** The visible labels of the version type radios. */
const radioLabels = (page: Page) => dialog(page).locator('.radio');

const state = (extra: Partial<MockState> = {}): MockState => ({ expired: false, ...extra });
const node = (s: MockState, id: string) => s.nodes!.find((n) => n.id === id)!;
const uploads = (s: MockState) => s.writes!.filter((w) => w.path.includes('/children')).map((w) => JSON.parse(w.body!) as Record<string, string>);
const txt = (name: string, text = 'new content') => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
/** 13 versions, 5.0 down to 1.0: more than one page of ten. */
const deleteButton = (page: Page, label: string) => history(page).getByRole('button', { name: `Delete version ${label}` });
const deletes = (s: MockState) => s.writes!.filter((w) => w.method === 'DELETE');
/** Where the keyboard is: the tag of the focused element, which is BODY when focus is lost. */
const focusedTag = (page: Page) => page.evaluate(() => document.activeElement?.tagName);
const LONG = file('long', 'long.txt', 'lib', { mime: 'text/plain', size: 300, version: '5.0', modifiedAt: '2024-06-01T10:00:00.000+0000' });
/** A version another user added: in the history, but the page's cached node does not know it. */
const addedElsewhere = (s: MockState, id: string, label: string) =>
  historyOf(s, node(s, id)).unshift({ label, name: node(s, id).name, major: false, size: 5, modifier: 'admin', modifiedAt: '2024-07-01T10:00:00.000+0000' });
/** The label of each DELETE request the mock received. */
const deleted = (s: MockState) => deletes(s).map((w) => w.path.replace(/^.*\/versions\//, ''));
/** Another user deletes the current version: the repository reverts the document to the one before (what the real API does). */
const deleteCurrentElsewhere = (s: MockState) => {
  const all = historyOf(s, node(s, 'report'));
  const [, back] = all;
  all.splice(0, 1);
  Object.assign(node(s, 'report'), { version: back.label });
};
/** The pre-read (newest version only) the client makes right before a DELETE. */
const isPreRead = (url: URL) => url.pathname.endsWith('/versions') && url.searchParams.get('maxItems') === '1';
/**
 * The repository's 422 for the only version left (ACS 26.1). The client reads the newest version right before it
 * deletes, so only a race reaches this answer: `others` runs when the DELETE of `label` is answered with it.
 */
async function answerLastVersion(page: Page, label: string, others: () => void = () => {}) {
  const hits = { count: 0 };
  await page.route((url) => url.pathname.endsWith(`/versions/${label}`), (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    hits.count++;
    others();
    return route.fulfill({
      status: 422,
      contentType: 'application/json',
      body: JSON.stringify({ error: { statusCode: 422, briefSummary: `11021413 Cannot delete last version (did you mean to disable versioning instead ?) [report,${label}]` } }),
    });
  }, { times: 1 });
  return hits;
}

async function openVersions(page: Page) {
  await versionsTab(page).click();
  await expect(versionsTab(page)).toHaveAttribute('aria-selected', 'true');
}

/** Presses Tab until `target` has focus (keyboard-only paths). */
async function tabTo(page: Page, target: Locator, max = 40) {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  await expect(target).toBeFocused();
}

test.describe('version history', () => {
  test('newest first with label, kind, date, modifier, size and comment; the current one marked; ten at a time', async ({ page }) => {
    const s = state({ extraNodes: [LONG] });
    await login(page, s, '/browse/lib?sel=long');
    await expect(details(page).getByRole('tab')).toHaveText(['Properties', 'Permissions', 'Versions', 'Comments (0)']);
    await expect(details(page).getByRole('tabpanel')).toContainText('Mimetype');
    await openVersions(page);
    await expect(labels(page)).toHaveText(['5.0', '4.2', '4.1', '4.0', '3.2', '3.1', '3.0', '2.2', '2.1', '2.0']);
    const first = versions(page).first();
    await expect(first).toContainText('Major');
    await expect(first).toContainText('Current');
    await expect(first).toContainText('Release 5.0');
    await expect(first).toContainText('Jun 1, 2024');
    await expect(first).toContainText('Administrator');
    await expect(first).toContainText('300 B');
    await expect(versions(page).nth(1)).toContainText('Minor');
    await expect(versions(page).filter({ hasText: 'Current' })).toHaveCount(1);
    await expect(details(page).getByRole('status').filter({ hasText: 'Showing 10 of 13' })).toBeVisible();
    await details(page).getByRole('button', { name: 'Show more' }).click();
    await expect(labels(page)).toHaveCount(13);
    await expect(labels(page).last()).toHaveText('1.0');
    // No more pages: the button is gone and focus stays in the block.
    await expect(details(page).getByRole('button', { name: 'Show more' })).toHaveCount(0);
    await expect(details(page).getByRole('status').filter({ hasText: 'Showing 13 of 13' })).toBeFocused();
  });

  test('a document that was never versioned says so', async ({ page }) => {
    await login(page, state(), '/browse/alpha?sel=notes');
    await openVersions(page);
    await expect(details(page).getByRole('tabpanel')).toContainText('This document has no version history yet.');
    await expect(history(page)).toHaveCount(0);
  });

  test('on the document page too; a version is read with the ticket in the header and saved', async ({ page }) => {
    const reads = contentReads(page);
    await login(page, state(), '/document/report');
    await openVersions(page);
    await expect(labels(page)).toHaveText(['1.2', '1.1', '1.0']);
    const button = history(page).getByRole('button', { name: 'Download version 1.0' });
    const download = page.waitForEvent('download');
    await button.click();
    const done = await download;
    expect(done.suggestedFilename()).toBe('report.pdf');
    expect(readFileSync((await done.path())!, 'utf8')).toBe('Content of report.pdf 1.0');
    expect(reads.filter((r) => r.path.endsWith('/nodes/report/versions/1.0/content'))).toContainEqual({ path: expect.any(String), header: true, inUrl: false });
    expect(reads.every((r) => !r.inUrl)).toBe(true);
  });

  test('a reader sees the history and downloads, nothing that changes', async ({ page }) => {
    const s = state();
    await mockBackend(page, s);
    await page.goto('/browse/lib?sel=report');
    await signIn(page, 'rita');
    await expect(details(page).getByRole('list', { name: 'Document actions' }).getByRole('link')).toHaveText(['View']);
    await openVersions(page);
    await expect(labels(page)).toHaveText(['1.2', '1.1', '1.0']);
    await expect(history(page).getByRole('button', { name: /^Download version/ })).toHaveText(['Download', 'Download', 'Download']);
    // Only the downloads: nothing that changes.
    await expect(details(page).getByRole('tabpanel').locator('button:not(.user-link)').filter({ hasNotText: 'Download' })).toHaveCount(0);
    await page.getByRole('main').getByRole('button', { name: 'More actions for report.pdf' }).click();
    await expect(menuItems(page)).toHaveText(['View', 'Download', 'Copy to…']);
    expect(s.writes).toEqual([]);
  });
});

test.describe('upload new version', () => {
  test('minor by default from the quick actions, with a comment: history, details, list row and size follow', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await panelAction(page, 'Upload new version');
    await expect(dialog(page).getByRole('heading')).toHaveText('Upload new version of “report.pdf”');
    await expect(fileField(page)).toBeFocused();
    await expect(dialog(page).getByRole('radiogroup', { name: 'Version type' })).toBeVisible();
    await expect(radioLabels(page)).toHaveText(['Minor version (1.3)', 'Major version (2.0)']);
    await expect(dialog(page).getByRole('radio', { name: 'Minor version (1.3)' })).toBeChecked();
    // No file: said under the field, which gets focus.
    await dialog(page).getByRole('button', { name: 'Upload' }).click();
    await expect(dialog(page).locator('.field-error')).toHaveText('Choose a file.');
    await expect(fileField(page)).toBeFocused();
    await expect(fileField(page)).toHaveAttribute('aria-invalid', 'true');
    await fileField(page).setInputFiles({ name: 'report-v2.pdf', mimeType: 'application/pdf', buffer: pdf(5) });
    await expect(dialog(page).locator('.field-warning')).toHaveCount(0);
    await dialog(page).getByRole('textbox', { name: 'Comment' }).fill('Figures for Q4');
    await dialog(page).getByRole('button', { name: 'Upload' }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(notices(page).getByRole('status')).toHaveText('Version 1.3 of “report.pdf” was uploaded.');
    expect(uploads(s)).toEqual([{ filedata: 'report-v2.pdf', name: 'report.pdf', overwrite: 'true', majorVersion: 'false', comment: 'Figures for Q4' }]);
    // Focus is back on the control that opened the dialog.
    await expect(panelMore(page)).toBeFocused();
    await expect(details(page).locator('.details-title .muted')).toHaveText(/v1\.3$/);
    await expect(row(page, 'report.pdf').getByRole('gridcell').nth(3)).toHaveText('1.3');
    await expect(row(page, 'report.pdf')).not.toContainText('2 MB');
    await openVersions(page);
    await expect(labels(page)).toHaveText(['1.3', '1.2', '1.1', '1.0']);
    await expect(versions(page).first()).toContainText('Current');
    await expect(versions(page).first()).toContainText('Figures for Q4');
  });

  test('major from the row menu and from the Versions tab; a file of another type is warned about', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=budget');
    await page.getByRole('main').getByRole('button', { name: 'More actions for budget.xlsx' }).click();
    await page.getByRole('menuitem', { name: 'Upload new version' }).click();
    await fileField(page).setInputFiles(txt('budget-2025.xlsx'));
    await radioLabels(page).filter({ hasText: 'Major version (2.0)' }).click();
    await expect(dialog(page).getByRole('radio', { name: 'Major version (2.0)' })).toBeChecked();
    await dialog(page).getByRole('button', { name: 'Upload' }).click();
    await expect(notices(page).getByRole('status')).toHaveText('Version 2.0 of “budget.xlsx” was uploaded.');
    await expect(page.getByRole('main').getByRole('button', { name: 'More actions for budget.xlsx' })).toBeFocused();

    await openVersions(page);
    await expect(labels(page)).toHaveText(['2.0', '1.0']);
    await details(page).getByRole('tabpanel').getByRole('button', { name: 'Upload new version' }).click();
    await expect(radioLabels(page)).toHaveText(['Minor version (2.1)', 'Major version (3.0)']);
    await fileField(page).setInputFiles(txt('budget.csv'));
    const warning = dialog(page).locator('.field-warning');
    await expect(warning).toHaveText('“budget.csv” is of another type than “budget.xlsx”. The document keeps its name and type, so the new version may not open or preview correctly.');
    await expect(dialog(page).getByRole('status')).toContainText('another type');
    await expect(fileField(page)).toHaveAttribute('aria-describedby', /warning/);
    await fileField(page).setInputFiles(txt('Budget-new.XLSX'));
    await expect(warning).toHaveCount(0);
    await fileField(page).setInputFiles(txt('budget.csv'));
    await dialog(page).getByRole('button', { name: 'Upload' }).click();
    await expect(notices(page).locator('.notice').last()).toHaveText('Version 2.1 of “budget.xlsx” was uploaded.');
    await expect(labels(page)).toHaveText(['2.1', '2.0', '1.0']);
    expect(uploads(s).map((u) => [u.filedata, u.name, u.majorVersion])).toEqual([
      ['budget-2025.xlsx', 'budget.xlsx', 'true'],
      ['budget.csv', 'budget.xlsx', 'false'],
    ]);
  });

  test('progress while it uploads; Escape does not close, Cancel stops it and nothing is stored', async ({ page }) => {
    let release!: () => void;
    const s = state({ uploadHold: new Promise<void>((r) => (release = r)) });
    await login(page, s, '/browse/lib?sel=report');
    await panelAction(page, 'Upload new version');
    await fileField(page).setInputFiles({ name: 'big.pdf', mimeType: 'application/pdf', buffer: pdf(3, 200) });
    await dialog(page).getByRole('button', { name: 'Upload' }).click();
    const bar = dialog(page).getByRole('progressbar', { name: 'Uploading big.pdf' });
    await expect(bar).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeVisible();
    await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog(page)).toHaveCount(0);
    release();
    await openVersions(page);
    await expect(labels(page)).toHaveText(['1.2', '1.1', '1.0']);
    expect(node(s, 'report').version).toBe('1.2');
    await expect(notices(page).getByRole('alert')).toHaveCount(0);
  });

  test('a never-versioned document keeps its content as 1.0 and gets 1.1; also from the upload conflict dialog', async ({ page }) => {
    const s = state({ extraNodes: [file('plain', 'plain.txt', 'alpha', { mime: 'text/plain', size: 5 })] });
    await login(page, s, '/browse/alpha?sel=notes');
    await panelAction(page, 'Upload new version');
    await expect(radioLabels(page)).toHaveText(['Minor version (1.1)', 'Major version (2.0)']);
    await fileField(page).setInputFiles(txt('notes.txt'));
    await dialog(page).getByRole('button', { name: 'Upload' }).click();
    await expect(notices(page).getByRole('status')).toHaveText('Version 1.1 of “notes.txt” was uploaded.');
    expect(s.writes!.map((w) => `${w.method} ${w.path.replace(/\?.*/, '')}`)).toEqual(['PUT /repository/api/-default-/public/alfresco/versions/1/nodes/notes', 'POST /repository/api/-default-/public/alfresco/versions/1/nodes/alpha/children']);
    await openVersions(page);
    await expect(labels(page)).toHaveText(['1.1', '1.0']);

    // The same through the upload queue's conflict dialog.
    const chooser = page.waitForEvent('filechooser');
    await main(page).getByRole('button', { name: 'Upload' }).click();
    await (await chooser).setFiles([txt('plain.txt')]);
    await page.getByRole('region', { name: 'Uploads' }).getByRole('button', { name: 'Choose what to do' }).click();
    await dialog(page).getByRole('button', { name: 'Upload as new version' }).click();
    await expect(page.getByRole('region', { name: 'Uploads' })).toContainText('Uploaded as version 1.1');
    expect(historyOf(s, node(s, 'plain')).map((v) => v.label)).toEqual(['1.1', '1.0']);
  });

  test('refusals: 403, 409 locked and 404 are reported, and the view is updated', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    const tryUpload = async () => {
      await panelAction(page, 'Upload new version');
      await fileField(page).setInputFiles(txt('report.pdf'));
      await dialog(page).getByRole('button', { name: 'Upload' }).click();
      await expect(dialog(page)).toHaveCount(0);
    };
    s.ops = { report: [] };
    await tryUpload();
    await expect(notices(page).getByRole('alert')).toHaveText('You are not allowed to change “report.pdf” (any more). The view has been updated.');
    await expect.poll(() => panelHasItem(page, 'Upload new version')).toBe(false);

    s.ops = {};
    await page.reload();
    await expect.poll(() => panelHasItem(page, 'Upload new version')).toBe(true);
    await page.keyboard.press('Escape');
    node(s, 'report').locked = true;
    await tryUpload();
    await expect(notices(page).getByRole('alert').last()).toHaveText('“report.pdf” is locked. The view has been updated.');
    await expect(details(page).getByText('Locked by Carl Creator')).toBeVisible();
    await expect.poll(() => panelHasItem(page, 'Upload new version')).toBe(false);

    node(s, 'report').locked = false;
    await page.reload();
    await panelAction(page, 'Upload new version');
    s.nodes!.splice(s.nodes!.indexOf(node(s, 'report')), 1);
    await fileField(page).setInputFiles(txt('report.pdf'));
    await dialog(page).getByRole('button', { name: 'Upload' }).click();
    await expect(notices(page).getByRole('alert').last()).toHaveText('“report.pdf” no longer exists. The view has been updated.');
    await expect(row(page, 'report.pdf')).toHaveCount(0);
  });
});

test.describe('revert', () => {
  test('confirms with major/minor and comment; the old content becomes a new version on top', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await openVersions(page);
    // The current version cannot be reverted to.
    await expect(changes(page)).toHaveText(['Revert', 'Delete', 'Revert', 'Delete']);
    await history(page).getByRole('button', { name: 'Revert to version 1.0' }).click();
    await expect(dialog(page).getByRole('heading')).toHaveText('Revert “report.pdf” to version 1.0?');
    await expect(dialog(page)).toContainText('Version 1.0 is restored as a new version on top: its content together with its properties, the name and title included. No version is removed.');
    await expect(dialog(page).getByRole('radio', { name: 'Minor version (1.3)' })).toBeChecked();
    await radioLabels(page).filter({ hasText: 'Major version (2.0)' }).click();
    await expect(dialog(page).getByRole('radio', { name: 'Major version (2.0)' })).toBeChecked();
    await dialog(page).getByRole('textbox', { name: 'Comment' }).fill('Back to the first draft');
    await dialog(page).getByRole('button', { name: 'Revert' }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(notices(page).getByRole('status')).toHaveText('“report.pdf” was reverted to version 1.0; it is now version 2.0.');
    await expect(labels(page)).toHaveText(['2.0', '1.2', '1.1', '1.0']);
    await expect(versions(page).first()).toContainText('Back to the first draft');
    await expect(versions(page).first()).toContainText('Current');
    await expect(history(page).getByRole('button', { name: 'Revert to version 1.0' })).toBeFocused();
    await expect(row(page, 'report.pdf').getByRole('gridcell').nth(3)).toHaveText('2.0');
    expect(s.writes!.at(-1)).toMatchObject({ method: 'POST', body: JSON.stringify({ majorVersion: true, comment: 'Back to the first draft' }) });
  });

  test('refusals: 403, 409 locked and 404 (version gone) are reported, and the view is updated', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await openVersions(page);
    const tryRevert = async (label: string) => {
      await history(page).getByRole('button', { name: `Revert to version ${label}` }).click();
      await dialog(page).getByRole('button', { name: 'Revert' }).click();
      await expect(dialog(page)).toHaveCount(0);
    };
    s.ops = { report: [] };
    await tryRevert('1.1');
    await expect(notices(page).getByRole('alert')).toHaveText('You are not allowed to change “report.pdf” (any more). The view has been updated.');
    await expect(changes(page)).toHaveCount(0);

    s.ops = {};
    await page.reload();
    await openVersions(page);
    await expect(changes(page)).toHaveCount(4);
    node(s, 'report').locked = true;
    await tryRevert('1.1');
    await expect(notices(page).getByRole('alert').last()).toHaveText('“report.pdf” is locked. The view has been updated.');
    await expect(changes(page)).toHaveCount(0);

    node(s, 'report').locked = false;
    await page.reload();
    await openVersions(page);
    await expect(changes(page)).toHaveCount(4);
    const all = historyOf(s, node(s, 'report'));
    all.splice(all.findIndex((v) => v.label === '1.0'), 1);
    await tryRevert('1.0');
    await expect(notices(page).getByRole('alert').last()).toHaveText('“report.pdf” no longer exists. The view has been updated.');
    await expect(labels(page)).toHaveText(['1.2', '1.1']);
    expect(node(s, 'report').version).toBe('1.2');
  });
});

test.describe('delete version', () => {
  test('offered on every version but the current one, and only with the delete permission', async ({ page }) => {
    const s = state({ extraNodes: [file('single', 'single.txt', 'lib', { mime: 'text/plain', size: 5, version: '1.0' })] });
    await login(page, s, '/browse/lib?sel=report');
    await openVersions(page);
    await expect(changes(page)).toHaveText(['Revert', 'Delete', 'Revert', 'Delete']);
    await expect(deleteButton(page, '1.2')).toHaveCount(0);
    await expect(deleteButton(page, '1.1')).toBeVisible();
    await expect(deleteButton(page, '1.0')).toBeVisible();
    // One version: the current one, nothing to delete.
    await page.goto('/browse/lib?sel=single');
    await openVersions(page);
    await expect(labels(page)).toHaveText(['1.0']);
    await expect(changes(page)).toHaveCount(0);
  });

  // Cora changes documents but may not delete them; Rita only reads.
  for (const [user, buttons] of [['cora', ['Revert', 'Revert']], ['rita', []]] as const) {
    test(`no Delete without the delete permission (${user})`, async ({ page }) => {
      await mockBackend(page, state());
      await page.goto('/browse/lib?sel=report');
      await signIn(page, user);
      await openVersions(page);
      await expect(labels(page)).toHaveText(['1.2', '1.1', '1.0']);
      await expect(changes(page)).toHaveText(buttons);
    });
  }

  test('confirms first; one DELETE, the row goes, a notice names version and document, focus goes to the next version', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await openVersions(page);
    await deleteButton(page, '1.1').click();
    await expect(confirm(page).getByRole('heading')).toHaveText('Delete version 1.1 of “report.pdf”?');
    await expect(confirm(page)).toContainText('Version 1.1 of “report.pdf” is removed permanently and cannot be restored.');
    await expect(confirm(page).getByRole('button')).toHaveText(['Cancel', 'Delete']);
    await expect(confirm(page).getByRole('button', { name: 'Delete' })).toHaveClass(/btn-danger/);
    await expect(confirm(page).getByRole('button', { name: 'Cancel' })).toBeFocused();
    expect(deletes(s)).toEqual([]);
    await confirm(page).getByRole('button', { name: 'Delete' }).click();
    await expect(confirm(page)).toHaveCount(0);
    await expect(notices(page).getByRole('status')).toHaveText('Version 1.1 of “report.pdf” was deleted.');
    await expect(labels(page)).toHaveText(['1.2', '1.0']);
    await expect(versions(page).nth(1)).toBeFocused();
    expect(await focusedTag(page)).not.toBe('BODY');
    expect(deletes(s).map((w) => w.path.replace(/^.*\/nodes\//, ''))).toEqual(['report/versions/1.1']);
    // The document itself is as before.
    await expect(row(page, 'report.pdf').getByRole('gridcell').nth(3)).toHaveText('1.2');
    expect(node(s, 'report').version).toBe('1.2');
    // The last row in the list: focus goes to the one before it.
    await deleteButton(page, '1.0').click();
    await confirm(page).getByRole('button', { name: 'Delete' }).click();
    await expect(labels(page)).toHaveText(['1.2']);
    await expect(versions(page).first()).toBeFocused();
    await expect(changes(page)).toHaveCount(0);
  });

  test('Cancel and Escape send nothing and focus goes back to the button', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await openVersions(page);
    await deleteButton(page, '1.1').click();
    await confirm(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(confirm(page)).toHaveCount(0);
    await expect(deleteButton(page, '1.1')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(confirm(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(confirm(page)).toHaveCount(0);
    await expect(deleteButton(page, '1.1')).toBeFocused();
    await expect(labels(page)).toHaveText(['1.2', '1.1', '1.0']);
    expect(s.writes).toEqual([]);
  });

  test('refusals: 403, 404 (version gone), 422 (the only one left) and any other failure each say so; the list is read again', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await openVersions(page);
    const tryDelete = async (label: string) => {
      await deleteButton(page, label).click();
      await confirm(page).getByRole('button', { name: 'Delete' }).click();
      await expect(confirm(page)).toHaveCount(0);
    };
    // Any other failure: the repository answers 500, nothing is deleted.
    const failing = (url: URL) => url.pathname.endsWith('/versions/1.0');
    await page.route(failing, (route) =>
      route.request().method() === 'DELETE' ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"statusCode":500}}' }) : route.fallback());
    await tryDelete('1.0');
    await expect(notices(page).getByRole('alert')).toHaveText('Version 1.0 of “report.pdf” could not be deleted. Try again later.');
    await expect(labels(page)).toHaveText(['1.2', '1.1', '1.0']);
    await expect(deleteButton(page, '1.0')).toBeFocused();
    await page.unroute(failing);

    // 404: someone else deleted it first.
    const all = historyOf(s, node(s, 'report'));
    all.splice(all.findIndex((v) => v.label === '1.0'), 1);
    await tryDelete('1.0');
    await expect(notices(page).getByRole('alert').last()).toHaveText('Version 1.0 of “report.pdf” no longer exists. The list has been updated.');
    await expect(labels(page)).toHaveText(['1.2', '1.1']);
    await expect(versions(page).nth(1)).toBeFocused();

    // 422: the others were deleted between the client's read and the DELETE, this is the only one left.
    const last = await answerLastVersion(page, '1.1', () => all.splice(0, 1));
    await tryDelete('1.1');
    expect(last.count).toBe(1);
    await expect(notices(page).getByRole('alert').last()).toHaveText('Version 1.1 of “report.pdf” is the only version left and cannot be deleted.');
    await expect(labels(page)).toHaveText(['1.1']);
    // It is the newest now, so there is no Delete button left to go back to: focus goes to its row.
    await expect(deleteButton(page, '1.1')).toHaveCount(0);
    await expect(versions(page).first()).toBeFocused();

    // 403: the permission was withdrawn; the view is updated, so the button is gone.
    all.unshift({ ...all[0], label: '1.2' });
    await page.reload();
    await openVersions(page);
    await expect(deleteButton(page, '1.1')).toBeVisible();
    s.ops = { report: ['update'] };
    await tryDelete('1.1');
    await expect(notices(page).getByRole('alert').last()).toHaveText('You are not allowed to change “report.pdf” (any more). The view has been updated.');
    await expect(history(page).getByRole('button', { name: /^Delete version/ })).toHaveCount(0);
    await expect(labels(page)).toHaveText(['1.2', '1.1']);
    await expect.poll(() => focusedTag(page)).not.toBe('BODY'); // placed a frame after the list is read again
    expect(deletes(s).map((w) => w.path.replace(/^.*\/versions\//, ''))).toEqual(['1.0', '1.1']); // the 500 and the 422 never reached the mock
  });

  test('a second press while the request runs sends no second request', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await openVersions(page);
    let seen = 0;
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route((url) => url.pathname.endsWith('/versions/1.1'), async (route) => {
      if (route.request().method() === 'DELETE') {
        seen++;
        await held;
      }
      await route.fallback();
    });
    await deleteButton(page, '1.1').click();
    await confirm(page).getByRole('button', { name: 'Delete' }).dblclick();
    await page.keyboard.press('Enter');
    await expect.poll(() => seen).toBe(1);
    // Busy: the dialog stays, Escape does not close it.
    await page.keyboard.press('Escape');
    await expect(confirm(page)).toBeVisible();
    release();
    await expect(notices(page).getByRole('status')).toHaveText('Version 1.1 of “report.pdf” was deleted.');
    await expect(labels(page)).toHaveText(['1.2', '1.0']);
    expect(seen).toBe(1);
    expect(deletes(s)).toHaveLength(1);
  });

  test('with Show more: the shown count and the total stay true after each delete', async ({ page }) => {
    const s = state({ extraNodes: [LONG] });
    await login(page, s, '/browse/lib?sel=long');
    await openVersions(page);
    const status = (text: string) => details(page).getByRole('status').filter({ hasText: text });
    const remove = async (label: string) => {
      await deleteButton(page, label).click();
      await confirm(page).getByRole('button', { name: 'Delete' }).click();
      await expect(confirm(page)).toHaveCount(0);
    };
    await expect(status('Showing 10 of 13')).toBeVisible();
    await remove('4.1');
    await expect(labels(page)).toHaveText(['5.0', '4.2', '4.0', '3.2', '3.1', '3.0', '2.2', '2.1', '2.0', '1.2']);
    await expect(status('Showing 10 of 12')).toBeVisible();
    await details(page).getByRole('button', { name: 'Show more' }).click();
    await expect(labels(page)).toHaveCount(12);
    await expect(status('Showing 12 of 12')).toBeVisible();
    // From the second page: the pages are read again from the start, the count follows.
    await remove('1.0');
    await expect(labels(page)).toHaveText(['5.0', '4.2', '4.0', '3.2', '3.1', '3.0', '2.2', '2.1', '2.0', '1.2', '1.1']);
    await expect(status('Showing 11 of 11')).toBeVisible();
    await expect(versions(page).last()).toBeFocused();
    // Ten left: one page, no "Showing" line any more.
    await remove('1.1');
    await expect(labels(page)).toHaveCount(10);
    await expect(details(page).getByRole('status')).toHaveCount(0);
    expect(deletes(s)).toHaveLength(3);
  });

  test('the mock deletes the current version like the repository does: the document goes back to the one before', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    const answer = (label: string) => page.evaluate(async (l) => (await fetch(`/repository/api/-default-/public/alfresco/versions/1/nodes/report/versions/${l}`, { method: 'DELETE' })).status, label);
    expect(await answer('9.9')).toBe(404);
    expect(await answer('1.2')).toBe(204);
    expect(node(s, 'report').version).toBe('1.1');
    expect(historyOf(s, node(s, 'report')).map((v) => v.label)).toEqual(['1.1', '1.0']);
    expect(await answer('1.0')).toBe(204);
    expect(await answer('1.1')).toBe(422);
  });

  test('a version added by someone else is the current one: marked, and offered neither Delete nor Revert, though the cached node is older', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    addedElsewhere(s, 'report', '1.3');
    await openVersions(page);
    await expect(labels(page)).toHaveText(['1.3', '1.2', '1.1', '1.0']);
    await expect(history(page).locator('.version-current')).toHaveCount(1);
    await expect(versions(page).first()).toContainText('Current');
    await expect(deleteButton(page, '1.3')).toHaveCount(0);
    await expect(history(page).getByRole('button', { name: 'Revert to version 1.3' })).toHaveCount(0);
    // The node's own label (1.2) is guarded as well.
    await expect(deleteButton(page, '1.2')).toHaveCount(0);
    await expect(changes(page)).toHaveText(['Revert', 'Delete', 'Revert', 'Delete']);
    expect(s.writes).toEqual([]);
  });

  test('after Revert, while the node is still being read again, the new top version is not offered Delete', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await openVersions(page);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route((url) => url.pathname.endsWith('/nodes/report'), async (route) => {
      if (route.request().method() === 'GET') await held;
      await route.fallback();
    });
    await history(page).getByRole('button', { name: 'Revert to version 1.0' }).click();
    await dialog(page).getByRole('button', { name: 'Revert' }).click();
    await expect(notices(page).getByRole('status')).toHaveText('“report.pdf” was reverted to version 1.0; it is now version 1.3.');
    await expect(labels(page)).toHaveText(['1.3', '1.2', '1.1', '1.0']);
    // The node still says 1.2.
    await expect(history(page).locator('.version-current')).toHaveCount(1);
    await expect(versions(page).first()).toContainText('Current');
    await expect(deleteButton(page, '1.3')).toHaveCount(0);
    await expect(history(page).getByRole('button', { name: 'Revert to version 1.3' })).toHaveCount(0);
    release();
    await expect(row(page, 'report.pdf').getByRole('gridcell').nth(3)).toHaveText('1.3');
    await expect(deleteButton(page, '1.3')).toHaveCount(0);
    await expect(deleteButton(page, '1.2')).toBeVisible();
    expect(deletes(s)).toEqual([]);
  });

  test('the history changed under the open question: the version is now the newest, and nothing is sent', async ({ page }) => {
    // Date.now() runs ahead on demand, so the cached list counts as stale and loads again on reconnect.
    await page.addInitScript(() => {
      const now = Date.now;
      Date.now = () => now() + ((window as unknown as { skew?: number }).skew ?? 0);
    });
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await openVersions(page);
    await deleteButton(page, '1.1').click();
    await expect(confirm(page)).toBeVisible();
    // Another user deleted 1.2, so 1.1 is the newest.
    historyOf(s, node(s, 'report')).splice(0, 1);
    await page.evaluate(() => {
      (window as unknown as { skew: number }).skew = 120_000;
      window.dispatchEvent(new Event('offline'));
      window.dispatchEvent(new Event('online'));
    });
    await expect(labels(page)).toHaveText(['1.1', '1.0']);
    await expect(deleteButton(page, '1.1')).toHaveCount(0);
    await confirm(page).getByRole('button', { name: 'Delete' }).click();
    await expect(confirm(page)).toHaveCount(0);
    await expect(notices(page).getByRole('alert')).toHaveText('Version 1.1 of “report.pdf” is now the current version and cannot be deleted.');
    expect(deletes(s)).toEqual([]);
    await expect(versions(page).first()).toBeFocused();
  });

  test('the newest version is read from the repository right before the DELETE: the current one was deleted meanwhile, nothing is sent', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await openVersions(page);
    await deleteButton(page, '1.1').click();
    await expect(confirm(page)).toBeVisible();
    // Another user deleted 1.2: as in the repository, the document is back at 1.1. No refetch is forced here.
    deleteCurrentElsewhere(s);
    await expect(labels(page)).toHaveText(['1.2', '1.1', '1.0']);
    await confirm(page).getByRole('button', { name: 'Delete' }).click();
    await expect(confirm(page)).toHaveCount(0);
    await expect(notices(page).getByRole('alert')).toHaveText('Version 1.1 of “report.pdf” is now the current version and cannot be deleted.');
    expect(deletes(s)).toEqual([]);
    await expect(labels(page)).toHaveText(['1.1', '1.0']);
    await expect(versions(page).first()).toContainText('Current');
    await expect(deleteButton(page, '1.1')).toHaveCount(0);
    await expect(deleteButton(page, '1.0')).toBeVisible();
    await expect(row(page, 'report.pdf').getByRole('gridcell').nth(3)).toHaveText('1.1');
    await expect.poll(() => focusedTag(page)).not.toBe('BODY');
  });

  test('the same change made while the user was on another tab: the cache is still fresh, the pre-read still stops the DELETE', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await openVersions(page);
    await details(page).getByRole('tab', { name: 'Properties' }).click();
    deleteCurrentElsewhere(s);
    // Back within the cache time: the tab shows the cached list.
    await openVersions(page);
    await expect(labels(page)).toHaveText(['1.2', '1.1', '1.0']);
    await deleteButton(page, '1.1').click();
    await confirm(page).getByRole('button', { name: 'Delete' }).click();
    await expect(notices(page).getByRole('alert')).toHaveText('Version 1.1 of “report.pdf” is now the current version and cannot be deleted.');
    expect(deletes(s)).toEqual([]);
    await expect(labels(page)).toHaveText(['1.1', '1.0']);
    await expect(deleteButton(page, '1.1')).toHaveCount(0);
    await expect.poll(() => focusedTag(page)).not.toBe('BODY');
  });

  test('the pre-read fails (500): nothing is sent, the general failure is told, focus stays in the page', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await openVersions(page);
    await page.route(isPreRead, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"statusCode":500}}' }));
    await deleteButton(page, '1.1').click();
    await confirm(page).getByRole('button', { name: 'Delete' }).click();
    await expect(confirm(page)).toHaveCount(0);
    await expect(notices(page).getByRole('alert')).toHaveText('Version 1.1 of “report.pdf” could not be deleted. Try again later.');
    expect(deletes(s)).toEqual([]);
    await expect(labels(page)).toHaveText(['1.2', '1.1', '1.0']);
    await expect(deleteButton(page, '1.1')).toBeFocused();
    await expect.poll(() => focusedTag(page)).not.toBe('BODY');
  });

  test('a pre-read that names no version (200, empty list) is a failure: nothing is sent', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await openVersions(page);
    await page.route(isPreRead, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '{"list":{"pagination":{"count":0,"hasMoreItems":false,"totalItems":0,"skipCount":0,"maxItems":1},"entries":[]}}' }));
    await deleteButton(page, '1.1').click();
    await confirm(page).getByRole('button', { name: 'Delete' }).click();
    await expect(confirm(page)).toHaveCount(0);
    await expect(notices(page).getByRole('alert')).toHaveText('Version 1.1 of “report.pdf” could not be deleted. Try again later.');
    expect(deletes(s)).toEqual([]);
    await expect(labels(page)).toHaveText(['1.2', '1.1', '1.0']);
    await expect.poll(() => focusedTag(page)).not.toBe('BODY');
  });

  test('a 403 whose node re-read arrives late and removes the Delete button: focus goes to the version row, not <body>', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await openVersions(page);
    s.ops = { report: ['update'] };
    await page.route((url) => url.pathname.endsWith('/nodes/report'), async (route) => {
      if (route.request().method() === 'GET') await new Promise((resolve) => setTimeout(resolve, 100));
      await route.fallback();
    });
    await deleteButton(page, '1.1').click();
    await confirm(page).getByRole('button', { name: 'Delete' }).click();
    await expect(notices(page).getByRole('alert')).toHaveText('You are not allowed to change “report.pdf” (any more). The view has been updated.');
    await expect(history(page).getByRole('button', { name: /^Delete version/ })).toHaveCount(0);
    await expect(versions(page).nth(1)).toBeFocused();
  });

  test('three activations in one task send one pre-read and one DELETE', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await openVersions(page);
    let preReads = 0;
    await page.route(isPreRead, (route) => (preReads++, route.fallback()));
    await deleteButton(page, '1.1').click();
    await expect(confirm(page)).toBeVisible();
    await page.evaluate(() => {
      const b = [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] .btn-danger')][0];
      b.click();
      b.click();
      b.click();
    });
    await expect(notices(page).getByRole('status')).toHaveText('Version 1.1 of “report.pdf” was deleted.');
    expect(deleted(s)).toEqual(['1.1']);
    expect(preReads).toBe(1);
  });

  test('a version added between two pages: each version once, "Showing" within the total, and the list is read again after a delete and after a 404', async ({ page }) => {
    const problems: string[] = [];
    page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
    const s = state({ extraNodes: [LONG] });
    await login(page, s, '/browse/lib?sel=long');
    await openVersions(page);
    await expect(labels(page)).toHaveCount(10);
    // 5.1 arrives after page 1 was read: page 2 then starts with 2.0 again.
    addedElsewhere(s, 'long', '5.1');
    await details(page).getByRole('button', { name: 'Show more' }).click();
    const all = ['5.0', '4.2', '4.1', '4.0', '3.2', '3.1', '3.0', '2.2', '2.1', '2.0', '1.2', '1.1', '1.0'];
    await expect(labels(page)).toHaveText(all);
    await expect(details(page).getByRole('status').filter({ hasText: 'Showing 13 of 13' })).toBeVisible();
    // The version both pages had: one row, deleted once, and gone after the list is read again.
    await deleteButton(page, '2.0').click();
    await confirm(page).getByRole('button', { name: 'Delete' }).click();
    await expect(confirm(page)).toHaveCount(0);
    await expect(notices(page).getByRole('status')).toHaveText('Version 2.0 of “long.txt” was deleted.');
    const rest = ['5.1', '5.0', '4.2', '4.1', '4.0', '3.2', '3.1', '3.0', '2.2', '2.1', '1.2', '1.1', '1.0'];
    await expect(labels(page)).toHaveText(rest);
    await expect(details(page).getByRole('status').filter({ hasText: 'Showing 13 of 13' })).toBeVisible();
    expect(deleted(s)).toEqual(['2.0']);
    // Deleted by someone else meanwhile: 404, and the row goes with the re-read.
    const history13 = historyOf(s, node(s, 'long'));
    history13.splice(history13.findIndex((v) => v.label === '2.1'), 1);
    await deleteButton(page, '2.1').click();
    await confirm(page).getByRole('button', { name: 'Delete' }).click();
    await expect(notices(page).getByRole('alert')).toHaveText('Version 2.1 of “long.txt” no longer exists. The list has been updated.');
    await expect(labels(page)).toHaveText(rest.filter((l) => l !== '2.1'));
    await expect(deleteButton(page, '2.1')).toHaveCount(0);
    expect(problems.filter((m) => /same key|duplicate|unique "key"/i.test(m))).toEqual([]);
  });

  test('the question closes when the repository has answered, also while the list is read again slowly', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await openVersions(page);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route((url) => url.pathname.endsWith('/nodes/report/versions') && !isPreRead(url), async (route) => {
      await held;
      await route.fallback();
    });
    await deleteButton(page, '1.1').click();
    await confirm(page).getByRole('button', { name: 'Delete' }).click();
    await expect(notices(page).getByRole('status')).toHaveText('Version 1.1 of “report.pdf” was deleted.');
    await expect(confirm(page)).toHaveCount(0);
    // The row is there until the list has been read again; focus is on a row meanwhile.
    await expect(labels(page)).toHaveText(['1.2', '1.1', '1.0']);
    // Placed a frame after the question has gone, which the checks above do not wait for.
    await expect.poll(() => focusedTag(page)).not.toBe('BODY');
    release();
    await expect(labels(page)).toHaveText(['1.2', '1.0']);
    await expect(versions(page).nth(1)).toBeFocused();
  });

  test('when the list cannot be read again after a delete, focus goes to the error, not to the page body', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await openVersions(page);
    await page.route((url) => url.pathname.endsWith('/nodes/report/versions') && !isPreRead(url), (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"statusCode":500}}' }));
    await deleteButton(page, '1.1').click();
    await confirm(page).getByRole('button', { name: 'Delete' }).click();
    await expect(notices(page).getByRole('status')).toHaveText('Version 1.1 of “report.pdf” was deleted.');
    await expect(details(page).locator('.state-error')).toBeVisible();
    await expect(details(page).locator('.state-error')).toBeFocused();
    expect(deleted(s)).toEqual(['1.1']);
  });

  test('after a refusal that leaves the row and the permission (403), focus goes back to the Delete button', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await openVersions(page);
    await page.route((url) => url.pathname.endsWith('/versions/1.1'), (route) =>
      route.request().method() === 'DELETE'
        ? route.fulfill({ status: 403, contentType: 'application/json', body: '{"error":{"statusCode":403,"errorKey":"Cannot delete version","briefSummary":"11021412 Cannot delete version"}}' })
        : route.fallback());
    await deleteButton(page, '1.1').click();
    await confirm(page).getByRole('button', { name: 'Delete' }).click();
    await expect(notices(page).getByRole('alert')).toHaveText('You are not allowed to change “report.pdf” (any more). The view has been updated.');
    await expect(labels(page)).toHaveText(['1.2', '1.1', '1.0']);
    await expect(deleteButton(page, '1.1')).toBeFocused();
  });

  test('on the phone: Escape after a delete closes the sheet and focus goes back to the Details button, as without a delete', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    const s = state();
    await login(page, s, '/browse/lib');
    const trigger = page.getByRole('button', { name: 'Details for report.pdf' });
    await trigger.click();
    const sheet = page.getByRole('dialog', { name: 'Details' });
    await sheet.getByRole('tab', { name: 'Versions' }).click();
    await sheet.getByRole('button', { name: 'Delete version 1.1' }).click();
    await confirm(page).getByRole('button', { name: 'Delete' }).click();
    await expect(notices(page).getByRole('status')).toHaveText('Version 1.1 of “report.pdf” was deleted.');
    await expect(sheet.getByRole('list', { name: 'Version history' }).getByRole('listitem').nth(1)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });

  test('Swedish: Ta bort version, the question, the notice and a refusal', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await setLanguage(page, 'Svenska');
    await openVersions(page);
    await history(page).getByRole('button', { name: 'Ta bort version 1.1' }).click();
    await expect(confirm(page).getByRole('heading')).toHaveText('Ta bort version 1.1 av ”report.pdf”?');
    await expect(confirm(page)).toContainText('Version 1.1 av ”report.pdf” tas bort permanent och kan inte återställas.');
    await expect(confirm(page).getByRole('button')).toHaveText(['Avbryt', 'Ta bort']);
    await confirm(page).getByRole('button', { name: 'Ta bort' }).click();
    await expect(notices(page).getByRole('status')).toHaveText('Version 1.1 av ”report.pdf” har tagits bort.');
    await expect(labels(page)).toHaveText(['1.2', '1.0']);
    const last = await answerLastVersion(page, '1.0');
    await history(page).getByRole('button', { name: 'Ta bort version 1.0' }).click();
    await confirm(page).getByRole('button', { name: 'Ta bort' }).click();
    await expect.poll(() => last.count).toBe(1);
    await expect(notices(page).getByRole('alert')).toHaveText('Version 1.0 av ”report.pdf” är den enda versionen kvar och kan inte tas bort.');
  });

  test('on the phone: the three buttons fit the details sheet without sideways scroll', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    const s = state();
    await login(page, s, '/browse/lib');
    await page.getByRole('button', { name: 'Details for report.pdf' }).click();
    const sheet = page.getByRole('dialog', { name: 'Details' });
    await sheet.getByRole('tab', { name: 'Versions' }).click();
    const buttons = sheet.getByRole('list', { name: 'Version history' }).getByRole('listitem').nth(1).locator('.version-actions > *');
    await expect(buttons).toHaveText(['Download', 'Revert', 'Delete']);
    await checkView(page);
    await sheet.getByRole('button', { name: 'Delete version 1.1' }).click();
    await expect(confirm(page)).toBeVisible();
    await checkView(page);
    await confirm(page).getByRole('button', { name: 'Delete' }).click();
    await expect(notices(page).getByRole('status')).toHaveText('Version 1.1 of “report.pdf” was deleted.');
    await expect(sheet.getByRole('list', { name: 'Version history' }).getByRole('listitem').nth(1)).toBeFocused();
    expect(deletes(s)).toHaveLength(1);
  });
});

test('the open document shows the new content after a new version and after a revert; thumbnails reload', async ({ page }) => {
  const s = state();
  await login(page, s, '/document/report');
  await expect(preview(page).getByText('of 3')).toBeVisible();
  await panelAction(page, 'Upload new version');
  await fileField(page).setInputFiles({ name: 'report.pdf', mimeType: 'application/pdf', buffer: pdf(5) });
  await dialog(page).getByRole('button', { name: 'Upload' }).click();
  await expect(preview(page).getByText('of 5')).toBeVisible();
  await expect(details(page).locator('.details-title .muted')).toHaveText(/v1\.3$/);
  await openVersions(page);
  await history(page).getByRole('button', { name: 'Revert to version 1.2' }).click();
  await dialog(page).getByRole('button', { name: 'Revert' }).click();
  await expect(preview(page).getByText('of 3')).toBeVisible();
  await expect(labels(page)).toHaveText(['1.4', '1.3', '1.2', '1.1', '1.0']);

  // Grid view: the thumbnail is read again for the new content (its address has the new stamp, so a new object URL).
  await page.goto('/browse/lib?sel=photo');
  await page.getByRole('button', { name: 'Grid view' }).click();
  const thumb = main(page).locator('.doc-card').filter({ hasText: 'photo.png' }).locator('img');
  await expect(thumb).toHaveAttribute('src', /^blob:/);
  const before = await thumb.getAttribute('src');
  await panelAction(page, 'Upload new version');
  await fileField(page).setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from('png') });
  await dialog(page).getByRole('button', { name: 'Upload' }).click();
  await expect(notices(page).getByRole('status').last()).toContainText('Version 1.1 of “photo.png”');
  await expect(thumb).toHaveAttribute('src', /^blob:/);
  await expect(thumb).not.toHaveAttribute('src', before!);
});

test('after a new version the preview waits for the re-created rendition instead of failing', async ({ page }) => {
  const s = state();
  await login(page, s, '/document/minutes');
  node(s, 'minutes').locked = false;
  await page.reload();
  await expect(preview(page).getByText('of 3')).toBeVisible();
  // The repository is re-creating the pdf rendition: its content is missing for a moment.
  s.renditionFailures = 2;
  await panelAction(page, 'Upload new version');
  await fileField(page).setInputFiles(txt('minutes.docx', 'new text'));
  await dialog(page).getByRole('button', { name: 'Upload' }).click();
  await expect(notices(page).getByRole('status').last()).toContainText('Version 2.1 of “minutes.docx”');
  await expect.poll(() => s.renditionFailures).toBe(0);
  await expect(preview(page).getByText('of 3')).toBeVisible();
  await expect(preview(page)).not.toContainText('could not be loaded');
});

test('the Revert confirmation says the properties, name and title too, come back with the content', async ({ page }) => {
  await login(page, state(), '/browse/lib?sel=report');
  await openVersions(page);
  await history(page).getByRole('button', { name: 'Revert to version 1.0' }).click();
  await expect(dialog(page)).toContainText('Version 1.0 is restored as a new version on top: its content together with its properties, the name and title included.');
  await dialog(page).getByRole('button', { name: 'Cancel' }).click();
  await setLanguage(page, 'Svenska');
  await openVersions(page);
  await history(page).getByRole('button', { name: 'Återställ till version 1.0' }).click();
  await expect(dialog(page)).toContainText('Version 1.0 återställs som en ny version överst: innehållet tillsammans med egenskaperna, även namn och titel.');
});

test.describe('locked by another user', () => {
  test('says by whom in list, grid, panel and document page, and offers nothing that changes anywhere', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=minutes');
    const badge = row(page, 'minutes.docx').locator('.lock-badge');
    await expect(badge).toHaveText('LockedLocked by Carl Creator');
    await expect(badge.locator('.visually-hidden')).toHaveText('Locked by Carl Creator');
    await expect(details(page).locator('.lock-badge')).toHaveText('Locked by Carl Creator');
    // Copying leaves the locked document as it is; the site manager may unlock it (M3b), nothing else.
    await expect.poll(() => panelMenuItems(page)).toEqual(['Unlock', 'Copy to…']);
    await openVersions(page);
    await expect(labels(page)).toHaveText(['2.0', '1.2', '1.1', '1.0']);
    // Only the downloads: nothing that changes.
    await expect(details(page).getByRole('tabpanel').locator('button:not(.user-link)').filter({ hasNotText: 'Download' })).toHaveCount(0);
    await page.getByRole('main').getByRole('button', { name: 'More actions for minutes.docx' }).click();
    await expect(menuItems(page)).toHaveText(['View', 'Download', 'Unlock', 'Copy to…']);
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Grid view' }).click();
    await expect(main(page).locator('.doc-card').filter({ hasText: 'minutes.docx' }).locator('.visually-hidden')).toHaveText('Locked by Carl Creator');

    await page.getByRole('button', { name: 'List view' }).click();
    await page.goto('/document/minutes');
    await expect(main(page).locator('.lock-badge')).toHaveText('Locked by Carl Creator');
    await expect(details(page).getByRole('button')).not.toHaveText([/Upload new version|Edit properties|Delete/]);
    await openVersions(page);
    // Only the downloads: nothing that changes.
    await expect(details(page).getByRole('tabpanel').locator('button:not(.user-link)').filter({ hasNotText: 'Download' })).toHaveCount(0);

    // The upload conflict dialog offers no new version of it either.
    await page.goto('/browse/lib');
    const chooser = page.waitForEvent('filechooser');
    await main(page).getByRole('button', { name: 'Upload' }).click();
    await (await chooser).setFiles([txt('minutes.docx')]);
    await page.getByRole('region', { name: 'Uploads' }).getByRole('button', { name: 'Choose what to do' }).click();
    await expect(dialog(page).getByRole('button')).toHaveText(['Skip', 'Keep both']);
    expect(s.writes!.filter((w) => !w.path.includes('/children'))).toEqual([]);
  });

  test('locked by the signed-in user: "you", and the actions stay', async ({ page }) => {
    const s = state();
    await mockBackend(page, s);
    s.nodes!.find((n) => n.id === 'minutes')!.lockOwner = 'admin';
    await page.goto('/browse/lib?sel=minutes');
    await signIn(page, 'admin');
    await expect(row(page, 'minutes.docx').locator('.visually-hidden')).toHaveText('Locked by you');
    await expect(details(page).locator('.lock-badge')).toHaveText('Locked by you');
    await expect.poll(() => panelMenuItems(page)).toEqual(['Unlock', 'Upload new version', 'Copy to…', 'Move to…', 'Delete']);
    await openVersions(page);
    await expect(changes(page)).toHaveText(['Revert', 'Delete', 'Revert', 'Delete', 'Revert', 'Delete']);
  });
});

test('Swedish: Versioner, Ladda upp ny version, Återställ, låst av', async ({ page }) => {
  const s = state();
  await login(page, s, '/browse/lib?sel=report');
  await setLanguage(page, 'Svenska');
  await expect(details(page).getByRole('tab')).toHaveText(['Egenskaper', 'Behörigheter', 'Versioner', 'Kommentarer (2)']);
  await openVersions(page);
  await expect(versions(page).first()).toContainText('Delversion');
  await expect(versions(page).first()).toContainText('Aktuell');
  await expect(history(page).getByRole('button', { name: 'Ladda ner version 1.1' })).toHaveText('Ladda ner');
  await details(page).getByRole('tabpanel').getByRole('button', { name: 'Ladda upp ny version' }).click();
  await expect(dialog(page).getByRole('heading')).toHaveText('Ladda upp ny version av ”report.pdf”');
  await expect(dialog(page).getByRole('radiogroup', { name: 'Versionstyp' })).toBeVisible();
  await expect(radioLabels(page)).toHaveText(['Delversion (1.3)', 'Huvudversion (2.0)']);
  await fileField(page).setInputFiles(txt('rapport.txt'));
  await expect(dialog(page).locator('.field-warning')).toContainText('är av en annan typ än ”report.pdf”');
  await dialog(page).getByRole('textbox', { name: 'Kommentar' }).fill('Ny text');
  await dialog(page).getByRole('button', { name: 'Ladda upp' }).click();
  await expect(notices(page).getByRole('status')).toHaveText('Version 1.3 av ”report.pdf” har laddats upp.');
  await history(page).getByRole('button', { name: 'Återställ till version 1.1' }).click();
  await expect(dialog(page).getByRole('heading')).toHaveText('Återställa ”report.pdf” till version 1.1?');
  await dialog(page).getByRole('button', { name: 'Återställ' }).click();
  await expect(notices(page).getByRole('status').locator('.notice').last()).toHaveText('”report.pdf” har återställts till version 1.1 och är nu version 1.4.');
  await page.goto('/browse/lib?sel=minutes');
  // A lock only is "Låst av"; "Utcheckad av" is for a checked-out original (M3b).
  await expect(details(page).locator('.lock-badge')).toHaveText('Låst av Carl Creator');
  await expect(row(page, 'minutes.docx').locator('.visually-hidden')).toHaveText('Låst av Carl Creator');
});

test('keyboard only: open the Versions tab, upload a major version, revert, download link reachable', async ({ page }) => {
  const s = state();
  await login(page, s, '/document/report');
  const tab = versionsTab(page);
  await tabTo(page, details(page).getByRole('tab', { name: 'Properties' }));
  // Past Permissions.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(tab).toBeFocused();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  const upload = details(page).getByRole('tabpanel').getByRole('button', { name: 'Upload new version' });
  // Playwright turns file chooser interception on without waiting for it: subscribe well before the key press.
  const chooser = page.waitForEvent('filechooser');
  await tabTo(page, upload);
  await page.keyboard.press('Enter');
  await expect(fileField(page)).toBeFocused();
  await page.keyboard.press('Space');
  await (await chooser).setFiles([{ name: 'report.pdf', mimeType: 'application/pdf', buffer: pdf(3) }]);
  await page.keyboard.press('Tab');
  await expect(dialog(page).getByRole('radio', { name: 'Minor version (1.3)' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(dialog(page).getByRole('radio', { name: 'Major version (2.0)' })).toBeChecked();
  await page.keyboard.press('Tab');
  await page.keyboard.type('Keyboard');
  await tabTo(page, dialog(page).getByRole('button', { name: 'Upload' }));
  await page.keyboard.press('Enter');
  await expect(notices(page).getByRole('status')).toHaveText('Version 2.0 of “report.pdf” was uploaded.');
  await expect(upload).toBeFocused();

  const revert = history(page).getByRole('button', { name: 'Revert to version 1.2' });
  await tabTo(page, history(page).getByRole('button', { name: 'Download version 1.2' }));
  await page.keyboard.press('Tab');
  await expect(revert).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toBeVisible();
  await tabTo(page, dialog(page).getByRole('button', { name: 'Revert' }));
  await page.keyboard.press('Enter');
  await expect(notices(page).getByRole('status').locator('.notice').last()).toHaveText('“report.pdf” was reverted to version 1.2; it is now version 2.1.');
  await expect(revert).toBeFocused();
  // Escape closes the dialog and focus goes back to the Revert button.
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(revert).toBeFocused();
});

test('the Revert dialog gives focus back to its button while an earlier dialog still waits for the list', async ({ page }) => {
  await login(page, state(), '/browse/lib?sel=report');
  // The list's refetch after the new version is held, so the view has not settled after that dialog.
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    (url) => url.pathname.endsWith('/nodes/lib/children'),
    async (route) => {
      if (route.request().method() === 'GET') await held;
      await route.fallback();
    },
  );
  await panelAction(page, 'Upload new version');
  await fileField(page).setInputFiles({ name: 'report.pdf', mimeType: 'application/pdf', buffer: pdf(3) });
  await dialog(page).getByRole('button', { name: 'Upload' }).click();
  await expect(notices(page).getByRole('status')).toHaveText('Version 1.3 of “report.pdf” was uploaded.');
  await openVersions(page);
  await expect(labels(page).first()).toHaveText('1.3');
  const revert = history(page).getByRole('button', { name: 'Revert to version 1.1' });
  // Each close puts focus on the page body for a moment before it goes back: the earlier dialog must not take it.
  for (let i = 0; i < 15; i++) {
    await revert.click();
    await expect(dialog(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
    await expect(revert).toBeFocused();
  }
  release();
});

test('Revert pressed the moment the new version dialog closes: focus goes back to Revert, not to Upload new version', async ({ page }) => {
  await login(page, state(), '/browse/lib?sel=report');
  await openVersions(page);
  const panel = details(page).getByRole('tabpanel');
  const revert = history(page).getByRole('button', { name: 'Revert to version 1.1' });
  await panel.getByRole('button', { name: 'Upload new version' }).click();
  await fileField(page).setInputFiles({ name: 'report.pdf', mimeType: 'application/pdf', buffer: pdf(3) });
  // As the dialog goes, the user presses Revert: sooner than Playwright could, before the closed dialog placed focus.
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      if (document.querySelector('.modal-overlay')) return;
      observer.disconnect();
      const button = document.querySelector<HTMLElement>('[aria-label="Revert to version 1.1"]')!;
      const { x, y, width, height } = button.getBoundingClientRect();
      const at = { bubbles: true, cancelable: true, composed: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, detail: 1, clientX: x + width / 2, clientY: y + height / 2 };
      button.dispatchEvent(new PointerEvent('pointerdown', { ...at, buttons: 1 }));
      button.focus(); // as the browser does on a real mouse down
      button.dispatchEvent(new PointerEvent('pointerup', at));
      button.dispatchEvent(new MouseEvent('click', at));
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  await dialog(page).getByRole('button', { name: 'Upload' }).click();
  await expect(dialog(page).getByRole('heading')).toHaveText('Revert “report.pdf” to version 1.1?');
  await expect(labels(page).first()).toHaveText('1.3');
  // Escape just before a pending focus check of the closed dialog runs (if one is pending: its 50 ms timer).
  // The check then comes after the Revert dialog has gone but before react-aria gives focus back.
  await page.evaluate(async () => {
    const timeout = window.setTimeout;
    const pending = await new Promise<TimerHandler | null>((resolve) => {
      window.setTimeout = ((handler: TimerHandler, ms?: number, ...args: unknown[]) =>
        ms === 50 ? (resolve(handler), 0) : timeout(handler, ms, ...args)) as typeof window.setTimeout;
      timeout(() => resolve(null), 200);
    });
    window.setTimeout = timeout;
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    if (typeof pending === 'function') pending();
  });
  await expect(dialog(page)).toHaveCount(0);
  await expect(revert).toBeFocused();
});

for (const language of ['en', 'sv'] as const) {
  test(`axe finds nothing on the Versions tab and its three dialogs (${language})`, async ({ page }) => {
    await login(page, state({ extraNodes: [LONG] }), '/browse/lib?sel=long');
    if (language === 'sv') await setLanguage(page, 'Svenska');
    const t = (en: string, sv: string) => (language === 'en' ? en : sv);
    const check = async () => expect((await axe(page)).violations).toEqual([]);
    await openVersions(page);
    await expect(labels(page)).toHaveCount(10);
    await check();
    await details(page).getByRole('tabpanel').getByRole('button', { name: t('Upload new version', 'Ladda upp ny version') }).click();
    await dialog(page).getByRole('button', { name: t('Upload', 'Ladda upp') }).click();
    await fileField(page).setInputFiles(txt('long.csv'));
    await expect(dialog(page).locator('.field-warning')).toBeVisible();
    await check();
    await page.keyboard.press('Escape');
    await history(page).getByRole('button', { name: t('Revert to version 4.2', 'Återställ till version 4.2') }).click();
    await expect(dialog(page)).toBeVisible();
    await check();
    await page.keyboard.press('Escape');
    await history(page).getByRole('button', { name: t('Delete version 4.2', 'Ta bort version 4.2') }).click();
    await expect(confirm(page)).toBeVisible();
    await check();
  });
}
