import { expect, test, type Locator, type Page } from '@playwright/test';
import { axe, login, mockBackend, signIn, type MockState, setLanguage } from './helpers';

const main = (page: Page) => page.getByRole('main');
const rowNames = (page: Page) => page.locator('table.doc-table').getByRole('rowheader').locator('.doc-name-text');
const notices = (page: Page) => page.getByRole('region', { name: /^(Notifications|Aviseringar)$/ });
const uploads = (page: Page) => page.getByRole('region', { name: /^(Uploads|Uppladdningar)$/ });
const item = (page: Page, name: string) => uploads(page).getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) });
const uploadButton = (page: Page) => main(page).getByRole('button', { name: /^(Upload|Ladda upp)$/ });
const dialog = (page: Page) => page.getByRole('dialog');
const overlay = (page: Page) => page.locator('.drop-overlay');

const state = (extra: Partial<MockState> = {}): MockState => ({ expired: false, ...extra });
const txt = (name: string, size = 12) => ({ name, mimeType: 'text/plain', buffer: Buffer.alloc(size, 'a') });
/** Uploads are answered once `release` is called. */
function held(extra: Partial<MockState> = {}) {
  let release!: () => void;
  const s = state({ uploadHold: new Promise<void>((r) => (release = r)), ...extra });
  return { s, release };
}
const uploadWrites = (s: MockState) => s.writes!.filter((w) => w.path.includes('/children')).map((w) => JSON.parse(w.body!) as Record<string, string>);

async function pick(page: Page, names: string[]) {
  const chooser = page.waitForEvent('filechooser');
  await uploadButton(page).click();
  await (await chooser).setFiles(names.map((n) => txt(n)));
}

/** Drags files over the drop zone; `drop` then drops them. A name in `folders` is dropped as a folder. */
async function dragFiles(page: Page, names: string[], folders: string[] = []) {
  await page.evaluate((folderNames) => {
    const original = DataTransferItem.prototype.webkitGetAsEntry;
    DataTransferItem.prototype.webkitGetAsEntry = function (this: DataTransferItem) {
      return folderNames.includes(this.getAsFile()?.name ?? '') ? ({ isDirectory: true } as FileSystemEntry) : original.call(this);
    };
  }, folders);
  const transfer = await page.evaluateHandle((all) => {
    const dt = new DataTransfer();
    for (const name of all) dt.items.add(new File(['content'], name, { type: 'text/plain' }));
    return dt;
  }, [...names, ...folders]);
  const zone = page.locator('.drop-zone');
  await zone.dispatchEvent('dragenter', { dataTransfer: transfer });
  await zone.dispatchEvent('dragover', { dataTransfer: transfer });
  return { drop: () => zone.dispatchEvent('drop', { dataTransfer: transfer }) };
}

/** Presses Tab until `target` has focus (keyboard-only paths). */
async function tabTo(page: Page, target: Locator, max = 60) {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  await expect(target).toBeFocused();
}

test('picker: several files, at most three at a time, progress, one refresh and one announcement in the upload popup', async ({ page }) => {
  const { s, release } = held();
  await login(page, s, '/browse/alpha');
  await expect(rowNames(page)).toHaveText(['notes.txt']);
  const lists: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'GET' && r.url().includes('/nodes/alpha/children') && r.url().includes('isFile')) lists.push(r.url());
  });
  await pick(page, ['a.txt', 'b.txt', 'c.txt', 'd.txt', 'e.txt']);
  await expect(uploads(page).getByRole('progressbar')).toHaveCount(3);
  await expect(item(page, 'a.txt').getByRole('progressbar', { name: 'a.txt' })).toHaveAttribute('aria-valuenow', /^\d+$/);
  await expect(item(page, 'a.txt')).toContainText('Uploading,');
  await expect(item(page, 'd.txt')).toContainText('Waiting');
  await expect(item(page, 'e.txt').getByRole('progressbar')).toHaveCount(0);
  await expect(uploads(page)).toContainText('Uploading: 5 of 5 left');
  // Only three requests reached the server.
  await expect.poll(() => uploadWrites(s).length).toBe(3);
  // The first three, in any order of arrival (they run in parallel).
  expect(uploadWrites(s).map((w) => w.name).sort()).toEqual(['a.txt', 'b.txt', 'c.txt']);
  expect(uploadWrites(s).find((w) => w.name === 'a.txt')).toEqual({ filedata: 'a.txt', name: 'a.txt' });

  release();
  await expect(uploads(page).getByText('Uploaded', { exact: true })).toHaveCount(5);
  await expect(uploads(page)).toContainText('5 uploaded');
  await expect(rowNames(page)).toHaveText(['a.txt', 'b.txt', 'c.txt', 'd.txt', 'e.txt', 'notes.txt']);
  await expect(uploads(page).getByRole('status')).toHaveText('Upload to “Alpha” finished: 5 of 5 uploaded.');
  expect(lists).toHaveLength(1);
  expect(uploadWrites(s)).toHaveLength(5);

  // Close empties the queue; focus goes to the page heading.
  await uploads(page).getByRole('button', { name: 'Close uploads' }).click();
  await expect(uploads(page)).toHaveCount(0);
  await expect(main(page).getByRole('heading', { level: 1 })).toBeFocused();
});

test('the start of a batch is said in a live region that is there before the first upload', async ({ page }) => {
  const { s, release } = held();
  await login(page, s, '/browse/alpha');
  const region = await page.locator('.dock > [role=status]').elementHandle();
  expect(await region!.textContent()).toBe('');
  await pick(page, ['a.txt', 'b.txt']);
  await expect.poll(() => region!.evaluate((e) => e.isConnected && e.textContent)).toBe('Uploading 2 files to “Alpha”.');
  await expect(uploadButton(page)).toBeFocused();
  release();
  await expect(uploads(page).getByRole('status')).toHaveText('Upload to “Alpha” finished: 2 of 2 uploaded.');
  expect(await region!.textContent()).toBe('');
});

test('drop: a visible, announced drop zone; folders are refused by name, the files are uploaded', async ({ page }) => {
  const s = state();
  await login(page, s, '/browse/beta');
  await expect(main(page)).toContainText('This folder is empty');
  const drag = await dragFiles(page, ['one.txt', 'two.txt'], ['Photos']);
  await expect(overlay(page)).toHaveAttribute('role', 'status');
  await expect(overlay(page)).toHaveText('Drop files to upload them to “Beta”.');
  await expect(overlay(page)).toBeVisible();
  await drag.drop();
  await expect(overlay(page)).toHaveText('');
  await expect(notices(page).getByRole('alert')).toHaveText('Folders cannot be uploaded, only files: Photos.');
  await expect(uploads(page).getByText('Uploaded', { exact: true })).toHaveCount(2);
  await expect(rowNames(page)).toHaveText(['one.txt', 'two.txt']);
  expect(uploadWrites(s).map((w) => w.name)).toEqual(['one.txt', 'two.txt']);
});

test('cancel: a running upload is aborted, a waiting one never starts; the rest finish', async ({ page }) => {
  const { s, release } = held();
  await login(page, s, '/browse/alpha');
  const aborted: string[] = [];
  page.on('requestfailed', (r) => aborted.push(`${r.method()} ${r.failure()?.errorText}`));
  await pick(page, ['a.txt', 'b.txt', 'c.txt', 'd.txt']);
  await expect(uploads(page).getByRole('progressbar')).toHaveCount(3);
  // The waiting one first: cancelling a running one lets the next waiting one start.
  await item(page, 'd.txt').getByRole('button', { name: 'Cancel upload of d.txt' }).click();
  await item(page, 'a.txt').getByRole('button', { name: 'Cancel upload of a.txt' }).click();
  await expect(item(page, 'a.txt')).toContainText('Cancelled');
  await expect(item(page, 'd.txt')).toContainText('Cancelled');
  await expect.poll(() => aborted).toEqual(['POST net::ERR_ABORTED']);
  release();
  await expect(item(page, 'c.txt')).toContainText('Uploaded');
  await expect(item(page, 'b.txt')).toContainText('Uploaded');
  // Not "finished" as if all went well: what was not uploaded is said, and why.
  await expect(uploads(page).getByRole('status')).toHaveText('Upload to “Alpha”: 2 of 4 uploaded, 2 cancelled.');
  await expect(uploads(page).locator('.uploads-summary')).toHaveText('2 uploaded, 2 cancelled');
  // d.txt was never sent.
  // The three ran in parallel: they may reach the server in any order.
  expect(uploadWrites(s).map((w) => w.name).sort()).toEqual(['a.txt', 'b.txt', 'c.txt']);
  await expect(rowNames(page)).toHaveText(['b.txt', 'c.txt', 'notes.txt']);
});

test('each failure says why; a failed upload can be retried', async ({ page }) => {
  const s = state({ uploadFailures: { 'big.txt': 413, 'full.txt': 507, 'lost.txt': 'drop', 'no.txt': 403, 'odd.txt': 500 } });
  await login(page, s, '/browse/alpha');
  await pick(page, ['big.txt', 'full.txt', 'lost.txt', 'no.txt', 'odd.txt']);
  await expect(item(page, 'big.txt')).toContainText('Failed: the file is larger than the server accepts.');
  await expect(item(page, 'full.txt')).toContainText('Failed: there is no storage space left (quota exceeded).');
  await expect(item(page, 'lost.txt')).toContainText('Failed: the connection to the server was lost.');
  await expect(item(page, 'no.txt')).toContainText('Failed: you are not allowed to add documents to “Alpha”.');
  await expect(item(page, 'odd.txt')).toContainText('Failed: the server could not store the file. Try again later.');
  await expect(uploads(page).getByRole('alert')).toHaveText('Upload to “Alpha”: 0 of 5 uploaded, 5 failed.');

  delete s.uploadFailures!['full.txt'];
  await item(page, 'full.txt').getByRole('button', { name: 'Retry upload of full.txt' }).click();
  await expect(item(page, 'full.txt')).toContainText('Uploaded');
  await expect(uploads(page).getByRole('status')).toHaveText('“full.txt” was uploaded to “Alpha”.');
  await expect(rowNames(page)).toHaveText(['full.txt', 'notes.txt']);
  // A finished item can be removed on its own; focus moves to the next row's button.
  await item(page, 'full.txt').getByRole('button', { name: 'Clear full.txt from the list' }).click();
  await expect(item(page, 'full.txt')).toHaveCount(0);
  await expect(item(page, 'lost.txt').getByRole('button', { name: 'Retry upload of lost.txt' })).toBeFocused();
});

test('a batch whose only file failed is summarised as failed, not as finished', async ({ page }) => {
  await login(page, state({ uploadFailures: { 'no.txt': 403 } }), '/browse/alpha');
  await pick(page, ['no.txt']);
  await expect(item(page, 'no.txt')).toContainText('Failed');
  await expect(uploads(page).locator('.uploads-summary')).toHaveText('1 failed');
  await expect(uploads(page).getByRole('alert')).toHaveText('Upload to “Alpha”: 0 of 1 uploaded, 1 failed.');
  await setLanguage(page, 'Svenska');
  await expect(uploads(page).locator('.uploads-summary')).toHaveText('1 misslyckades');
  await pick(page, ['ok.txt']);
  await expect(uploads(page).locator('.uploads-summary')).toHaveText('1 uppladdad, 1 misslyckades');
});

test('Cancel and Retry while a name conflict is being looked up: the file still gets its choice', async ({ page }) => {
  let release!: () => void;
  const lookup = new Promise<void>((r) => (release = r));
  await login(page, state(), '/browse/lib');
  // The existing document is read after the 409; hold that read.
  await page.route(/\/nodes\/lib\?.*relativePath=/, async (route) => {
    await lookup;
    await route.fallback();
  });
  const reading = page.waitForRequest(/relativePath=/);
  await pick(page, ['report.pdf']);
  await reading;
  await item(page, 'report.pdf').getByRole('button', { name: 'Cancel upload of report.pdf' }).click();
  await item(page, 'report.pdf').getByRole('button', { name: 'Retry upload of report.pdf' }).click();
  release();
  await expect(item(page, 'report.pdf')).toContainText('Already exists: choose what to do');
  await expect(uploads(page).getByRole('button', { name: 'Choose what to do' })).toBeVisible();
});

test('a failure beside a name conflict is in the summary while the choice waits', async ({ page }) => {
  await login(page, state({ uploadFailures: { 'bad.txt': 422 } }), '/browse/lib');
  await pick(page, ['report.pdf', 'bad.txt']);
  await expect(uploads(page).getByRole('button', { name: 'Choose what to do' })).toBeVisible();
  await expect(uploads(page).locator('.uploads-summary')).toHaveText('1 waiting for your choice, 1 failed');
  await setLanguage(page, 'Svenska');
  await expect(uploads(page).locator('.uploads-summary')).toHaveText('1 väntar på ditt val, 1 misslyckades');
});

test('failed, Retry, Cancel: the result says the file was cancelled, not uploaded', async ({ page }) => {
  const s = state({ uploadFailures: { 'odd.txt': 500 } });
  await login(page, s, '/browse/alpha');
  await pick(page, ['odd.txt']);
  await expect(item(page, 'odd.txt')).toContainText('Failed');
  delete s.uploadFailures!['odd.txt'];
  s.uploadHold = new Promise<void>(() => {});
  await item(page, 'odd.txt').getByRole('button', { name: 'Retry upload of odd.txt' }).click();
  await item(page, 'odd.txt').getByRole('button', { name: 'Cancel upload of odd.txt' }).click();
  await expect(item(page, 'odd.txt')).toContainText('Cancelled');
  await expect(uploads(page).getByRole('status')).toHaveText('Upload to “Alpha”: 0 of 1 uploaded, 1 cancelled.');
  // Nothing left to do: the popup closes on the next click elsewhere and its result goes to the bell.
  await main(page).getByRole('heading', { level: 1 }).click();
  await expect(uploads(page)).toHaveCount(0);
  const bell = page.getByRole('banner').getByRole('button', { name: /^Messages/ });
  await expect(bell).toHaveAccessibleName('Messages: 1');
  await bell.click();
  await expect(page.getByRole('dialog', { name: 'Messages' })).toContainText('Upload to “Alpha”: 0 of 1 uploaded, 1 cancelled.');
  await expect(page.getByRole('dialog', { name: 'Messages' })).not.toContainText('was uploaded');
});

test('a folder no longer writable, or gone, meanwhile: the folder view is refreshed', async ({ page }) => {
  const s = state();
  await login(page, s, '/browse/alpha');
  await expect(main(page).getByRole('button', { name: 'Create' })).toBeVisible();
  s.ops = { alpha: ['update'] };
  await pick(page, ['one.txt']);
  await expect(item(page, 'one.txt')).toContainText('Failed: you are not allowed to add documents to “Alpha”.');
  await expect(uploadButton(page)).toHaveCount(0);
  await expect(main(page).getByRole('button', { name: 'Create' })).toHaveCount(0);

  await main(page).getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Demo Site' }).click();
  await main(page).getByRole('region', { name: /^Folders/ }).getByRole('link', { name: 'Beta' }).click();
  await expect(uploadButton(page)).toBeVisible();
  await page.waitForLoadState('networkidle');
  // Deleted by someone else just before the upload arrives.
  await page.route(/\/nodes\/beta\/children/, (route) => {
    if (route.request().method() === 'POST') s.nodes!.splice(s.nodes!.findIndex((n) => n.id === 'beta'), 1);
    return route.fallback();
  });
  await pick(page, ['two.txt']);
  await expect(item(page, 'two.txt')).toContainText('Failed');
  await expect(main(page).getByText('This folder does not exist, or you do not have access to it.')).toBeVisible();
  await expect(uploadButton(page)).toHaveCount(0);
});

test.describe('name conflicts: asked once per batch', () => {
  test('new version of each existing document, in any letter case; minor version', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib');
    await pick(page, ['report.pdf', 'Budget.xlsx', 'new.txt']);
    await expect(item(page, 'new.txt')).toContainText('Uploaded');
    await expect(item(page, 'report.pdf')).toContainText('Already exists: choose what to do');
    await expect(uploads(page)).toContainText('2 files already exist in “Demo Site”.');
    const notice = uploads(page).getByRole('status');
    await expect(notice).toHaveText('2 files already exist in “Demo Site”.Choose what to do');
    // Not refreshed yet: the batch is not finished.
    await expect(rowNames(page)).not.toContainText(['new.txt']);
    await uploads(page).getByRole('button', { name: 'Choose what to do' }).click();
    await expect(dialog(page).getByRole('heading')).toHaveText('2 files already exist in “Demo Site”');
    await expect(dialog(page).getByRole('listitem')).toHaveText(['report.pdf', 'Budget.xlsx']);
    await expect(dialog(page).getByRole('button')).toHaveText(['Skip', 'Keep both', 'Upload as new version']);
    await expect(dialog(page).getByRole('button', { name: 'Upload as new version' })).toBeFocused();
    await dialog(page).getByRole('button', { name: 'Upload as new version' }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(item(page, 'report.pdf')).toContainText('Uploaded as version 1.3');
    await expect(item(page, 'Budget.xlsx')).toContainText('Uploaded as version 1.1');
    // The conflict notice is replaced by the result.
    await expect(notice).toHaveText('Upload to “Demo Site” finished: 3 of 3 uploaded.');
    await expect(rowNames(page)).toHaveText(['budget.xlsx', 'deck.pptx', 'minutes.docx', 'new.txt', 'photo.png', 'report.pdf']);
    const versions = uploadWrites(s).filter((w) => w.overwrite);
    expect(versions).toEqual([
      { filedata: 'report.pdf', name: 'report.pdf', overwrite: 'true', majorVersion: 'false' },
      { filedata: 'Budget.xlsx', name: 'budget.xlsx', overwrite: 'true', majorVersion: 'false' },
    ]);
    // The focus had nowhere to return to (the Choose button is gone): it goes to the queue.
    await expect(page.locator('#uploads-toggle')).toBeFocused();
  });

  test('keep both (repository auto-rename), from the notice; skip', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib');
    await pick(page, ['report.pdf']);
    const notice = uploads(page).getByRole('status');
    await notice.getByRole('button', { name: 'Choose what to do' }).click();
    await expect(dialog(page).getByRole('heading')).toHaveText('“report.pdf” already exists in “Demo Site”');
    await dialog(page).getByRole('button', { name: 'Keep both' }).click();
    await expect(item(page, 'report.pdf')).toContainText('Uploaded as “report-1.pdf”');
    await expect(notice).toHaveText('“report-1.pdf” was uploaded to “Demo Site”.');
    await expect(rowNames(page)).toContainText(['report-1.pdf']);
    expect(uploadWrites(s).at(-1)).toEqual({ filedata: 'report.pdf', name: 'report.pdf', autoRename: 'true' });

    await uploads(page).getByRole('button', { name: 'Close uploads' }).click();
    await pick(page, ['deck.pptx']);
    // Not "0 finished" while the file waits for a decision.
    await expect(uploads(page).locator('.uploads-summary')).toHaveText('1 waiting for your choice');
    await uploads(page).getByRole('button', { name: 'Choose what to do' }).click();
    await dialog(page).getByRole('button', { name: 'Skip' }).click();
    await expect(item(page, 'deck.pptx')).toContainText('Skipped');
    // A skipped file is neither uploaded nor "finished".
    await expect(uploads(page).getByRole('status').locator('.notice').last()).toHaveText('Upload to “Demo Site”: 0 of 1 uploaded, 1 skipped.');
    await expect(uploads(page).locator('.uploads-summary')).toHaveText('1 skipped');
    expect(uploadWrites(s).filter((w) => w.name === 'deck.pptx')).toHaveLength(1);
  });

  test('a failed file keeps its reason and Retry through a choice, a click, navigation and time; a removed row still counts', async ({ page }) => {
    await page.clock.install();
    await login(page, state({ uploadFailures: { 'bad.txt': 422 } }), '/browse/lib');
    await pick(page, ['report.pdf', 'bad.txt', 'ok.txt']);
    const retry = item(page, 'bad.txt').getByRole('button', { name: 'Retry upload of bad.txt' });
    const reason = 'Failed: the repository does not accept the name “bad.txt”.';
    await expect(uploads(page).getByRole('button', { name: 'Choose what to do' })).toBeVisible();
    // No bulk control besides Close: a failed row leaves only by Retry or with the whole popup.
    const names = await uploads(page).getByRole('button').evaluateAll((all) => all.map((b) => b.getAttribute('aria-label') ?? b.textContent));
    expect(names).toEqual(['Upload list', 'Close uploads', 'Cancel upload of report.pdf', 'Retry upload of bad.txt', 'Clear ok.txt from the list', 'Choose what to do']);
    await item(page, 'ok.txt').getByRole('button', { name: 'Clear ok.txt from the list' }).click();
    await uploads(page).getByRole('button', { name: 'Choose what to do' }).click();
    await dialog(page).getByRole('button', { name: 'Skip' }).click();
    await expect(uploads(page).getByRole('alert')).toHaveText('Upload to “Demo Site”: 1 of 3 uploaded, 1 failed, 1 skipped.');
    await expect(rowNames(page)).toContainText(['ok.txt']);
    await main(page).getByRole('heading', { level: 1 }).click();
    await main(page).getByRole('region', { name: /^Folders/ }).getByRole('link', { name: 'Alpha' }).click();
    await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('Alpha');
    await page.mouse.move(5, 5);
    await page.clock.fastForward(60_000);
    await expect(item(page, 'bad.txt')).toContainText(reason);
    await expect(retry).toBeVisible();
    await expect(page.getByRole('banner').getByRole('button', { name: /^Messages/ })).toHaveAccessibleName('Messages: none');
  });

  test('a refused file keeps its reason through a click, navigation and time', async ({ page }) => {
    await page.clock.install();
    await page.context().route('**/app.config.json', (route) => route.fulfill({ json: { upload: { exclude: ['.exe'] } } }));
    await login(page, state(), '/browse/lib');
    await pick(page, ['ok.txt', 'setup.exe']);
    const reason = 'Not uploaded: files of this name or type are not allowed.';
    await expect(uploads(page).getByRole('alert')).toHaveText('Upload to “Demo Site”: 1 of 2 uploaded, 1 not allowed.');
    await main(page).getByRole('heading', { level: 1 }).click();
    await main(page).getByRole('region', { name: /^Folders/ }).getByRole('link', { name: 'Alpha' }).click();
    await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('Alpha');
    await page.mouse.move(5, 5);
    await page.clock.fastForward(60_000);
    await expect(item(page, 'setup.exe')).toContainText(reason);
    await expect(page.getByRole('banner').getByRole('button', { name: /^Messages/ })).toHaveAccessibleName('Messages: none');
  });

  test('no new version over a folder or a document locked by someone else; a lock meanwhile fails the version', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib');
    await pick(page, ['minutes.docx', 'Alpha']);
    await uploads(page).getByRole('button', { name: 'Choose what to do' }).click();
    await expect(dialog(page).getByRole('button')).toHaveText(['Skip', 'Keep both']);
    await expect(dialog(page)).toContainText('A new version is not possible');
    await expect(dialog(page).getByRole('button', { name: 'Keep both' })).toBeFocused();
    // Escape decides nothing: the batch keeps waiting.
    await page.keyboard.press('Escape');
    await expect(uploads(page).getByRole('button', { name: 'Choose what to do' })).toBeVisible();
    await uploads(page).getByRole('button', { name: 'Choose what to do' }).click();
    await dialog(page).getByRole('button', { name: 'Keep both' }).click();
    await expect(item(page, 'Alpha')).toContainText('Uploaded as “Alpha-1”');
    await expect(item(page, 'minutes.docx')).toContainText('Uploaded as “minutes-1.docx”');

    await pick(page, ['photo.png']);
    await uploads(page).getByRole('button', { name: 'Choose what to do' }).click();
    s.nodes!.find((n) => n.id === 'photo')!.locked = true;
    await dialog(page).getByRole('button', { name: 'Upload as new version' }).click();
    await expect(item(page, 'photo.png')).toContainText('Failed: “photo.png” is locked.');
  });
});

test('Close dismisses the whole popup: not while uploading; a file waiting for a choice is given up; nothing is kept', async ({ page }) => {
  const { s, release } = held();
  await login(page, s, '/browse/lib');
  await pick(page, ['report.pdf', 'new.txt']);
  await expect(item(page, 'new.txt')).toContainText('Uploading,');
  const close = uploads(page).getByRole('button', { name: 'Close uploads' });
  await expect(close).toHaveCount(0);
  release();
  await expect(uploads(page).getByRole('button', { name: 'Choose what to do' })).toBeVisible();
  await close.click();
  await expect(uploads(page)).toHaveCount(0);
  await expect(main(page).getByRole('heading', { level: 1 })).toBeFocused();
  // The batch is over: its folder shows what it uploaded.
  await expect(rowNames(page)).toContainText(['new.txt']);
  await expect(page.getByRole('banner').getByRole('button', { name: /^Messages/ })).toHaveAccessibleName('Messages: none');
  expect(uploadWrites(s).filter((w) => w.name === 'report.pdf')).toHaveLength(1);
});

test('a reader gets no upload button, and a drop is refused with the reason', async ({ page }) => {
  const s = state();
  await mockBackend(page, s);
  await page.goto('/browse/lib');
  await signIn(page, 'rita');
  await expect(rowNames(page)).toHaveCount(5);
  await expect(uploadButton(page)).toHaveCount(0);
  const drag = await dragFiles(page, ['one.txt']);
  await expect(overlay(page)).toHaveText('You cannot upload to “Demo Site”: you are not allowed to add documents there.');
  await expect(page.locator('.drop-zone.drop-refused')).toBeVisible();
  await drag.drop();
  await expect(notices(page).getByRole('alert')).toHaveText('You cannot upload to “Demo Site”: you are not allowed to add documents there.');
  await expect(uploads(page)).toHaveCount(0);
  expect(s.writes).toEqual([]);
});

test('the queue survives navigation inside the app; leaving the page warns while uploads run', async ({ page }) => {
  const { s, release } = held();
  await login(page, s, '/browse/alpha');
  await pick(page, ['a.txt']);
  await expect(item(page, 'a.txt')).toContainText('Uploading,');
  await main(page).getByRole('link', { name: 'Alpha One' }).click();
  await expect(page).toHaveURL(/\/browse\/alpha-one$/);
  await expect(item(page, 'a.txt')).toContainText('Uploading,');

  const dialogShown = page.waitForEvent('dialog');
  await page.close({ runBeforeUnload: true });
  const warning = await dialogShown;
  expect(warning.type()).toBe('beforeunload');
  await warning.dismiss();
  expect(page.isClosed()).toBe(false);

  release();
  await expect(item(page, 'a.txt')).toContainText('Uploaded');
  await expect(uploads(page).getByRole('status')).toHaveText('“a.txt” was uploaded to “Alpha”.');
  // Nothing running: no warning.
  let warned = false;
  page.on('dialog', (d) => ((warned = true), void d.dismiss()));
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => page.isClosed()).toBe(true);
  expect(warned).toBe(false);
});

test('keyboard only: upload, cancel, retry, decide, collapse; finishing uploads never move the focus', async ({ page }) => {
  const { s, release } = held();
  await login(page, s, '/browse/lib');
  // Playwright turns file chooser interception on without waiting for it: subscribing just before a key
  // press (much faster than a click) let the chooser open unintercepted now and then. Subscribe early.
  const chooser = page.waitForEvent('filechooser');
  await tabTo(page, uploadButton(page));
  await page.keyboard.press('Enter');
  await (await chooser).setFiles([txt('a.txt'), txt('report.pdf')]);
  const action = item(page, 'a.txt').getByRole('button');
  await tabTo(page, action);
  await expect(action).toHaveAccessibleName('Cancel upload of a.txt');
  // The mock must see the abort before the uploads are released, or it would store the cancelled file.
  const aborted = page.waitForEvent('requestfailed', (r) => r.url().includes('/children'));
  await page.keyboard.press('Enter');
  await aborted;
  // The same button, now Retry, keeps the focus.
  await expect(action).toHaveAccessibleName('Retry upload of a.txt');
  await expect(action).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(action).toHaveAccessibleName('Cancel upload of a.txt');
  // Focus elsewhere while the uploads finish.
  const sort = main(page).getByRole('combobox', { name: 'Sort by' });
  await sort.focus();
  release();
  await expect(item(page, 'a.txt')).toContainText('Uploaded');
  await expect(uploads(page).getByRole('button', { name: 'Choose what to do' })).toBeVisible();
  await expect(sort).toBeFocused();

  await tabTo(page, uploads(page).getByRole('button', { name: 'Choose what to do' }));
  await page.keyboard.press('Enter');
  await expect(dialog(page).getByRole('button', { name: 'Upload as new version' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog(page).getByRole('button', { name: 'Keep both' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(item(page, 'report.pdf')).toContainText('Uploaded as “report-1.pdf”');
  const toggle = uploads(page).getByRole('button', { name: 'Upload list' });
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(uploads(page).getByRole('listitem')).toHaveCount(0);
  await expect(uploads(page)).toContainText('2 uploaded');
  await page.keyboard.press('Space');
  await expect(uploads(page).getByRole('listitem')).toHaveCount(2);
});

test('Swedish: Ladda upp, the queue, the conflict dialog and the messages', async ({ page }) => {
  const s = state({ uploadFailures: { 'full.txt': 507 } });
  await login(page, s, '/browse/lib');
  await setLanguage(page, 'Svenska');
  await pick(page, ['ny.txt', 'full.txt', 'report.pdf']);
  await expect(uploads(page).getByRole('heading')).toHaveText('Uppladdningar');
  await expect(item(page, 'ny.txt')).toContainText('Uppladdad');
  await expect(item(page, 'full.txt')).toContainText('Misslyckades: lagringsutrymmet är slut (kvoten är överskriden).');
  await expect(item(page, 'full.txt').getByRole('button', { name: 'Försök igen med uppladdningen av full.txt' })).toBeVisible();
  await expect(uploads(page)).toContainText('”report.pdf” finns redan i ”Demo Site”.');
  await uploads(page).getByRole('button', { name: 'Välj vad som ska göras' }).click();
  await expect(dialog(page).getByRole('heading')).toHaveText('”report.pdf” finns redan i ”Demo Site”');
  await expect(dialog(page).getByRole('button')).toHaveText(['Hoppa över', 'Behåll båda', 'Ladda upp som ny version']);
  await dialog(page).getByRole('button', { name: 'Ladda upp som ny version' }).click();
  await expect(item(page, 'report.pdf')).toContainText('Uppladdad som version 1.3');
  await expect(uploads(page).getByRole('alert')).toHaveText('Uppladdningen till ”Demo Site”: 2 av 3 uppladdade, 1 misslyckades.');
  await expect(uploads(page).getByRole('button', { name: 'Stäng uppladdningar' })).toBeVisible();
  const drag = await dragFiles(page, ['x.txt']);
  await expect(overlay(page)).toHaveText('Släpp filerna för att ladda upp dem till ”Demo Site”.');
  await drag.drop();
  await expect(item(page, 'x.txt')).toContainText('Uppladdad');
  await uploads(page).getByRole('button', { name: 'Stäng uppladdningar' }).click();
  await pick(page, ['ett.txt']);
  await expect(item(page, 'ett.txt')).toContainText('Uppladdad');
  await expect(uploads(page).locator('.uploads-summary')).toHaveText('1 uppladdad');
});

for (const language of ['en', 'sv'] as const) {
  test(`axe finds nothing on the queue with mixed states and on the conflict dialog (${language})`, async ({ page }) => {
    const { s, release } = held({ uploadFailures: { 'full.txt': 507 } });
    await login(page, s, '/browse/lib');
    if (language === 'sv') await setLanguage(page, 'Svenska');
    const check = async () => expect((await axe(page)).violations).toEqual([]);
    await pick(page, ['report.pdf', 'full.txt', 'a.txt', 'b.txt', 'c.txt']);
    await item(page, 'c.txt').getByRole('button').click();
    await expect(uploads(page).getByRole('progressbar')).toHaveCount(3);
    // Running, waiting-cancelled: checked while uploads run.
    await check();
    release();
    await expect(uploads(page).locator('.upload-conflict')).toHaveCount(1);
    await expect(uploads(page).locator('.upload-failed')).toHaveCount(1);
    await expect(uploads(page).locator('.upload-done')).toHaveCount(2);
    await check();
    await uploads(page).locator('.uploads-decide').getByRole('button').click();
    await expect(dialog(page)).toBeVisible();
    await check();
  });
}
