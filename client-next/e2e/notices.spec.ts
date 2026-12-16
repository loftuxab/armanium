import { expect, test, type Page } from '@playwright/test';
import { axe, login, type MockState, setLanguage } from './helpers';

// Notices, the upload popup and the message centre: what closes when, and where it goes.

const main = (page: Page) => page.getByRole('main');
const heading = (page: Page) => main(page).getByRole('heading', { level: 1 });
const details = (page: Page) => page.getByRole('complementary');
const notices = (page: Page) => page.getByRole('region', { name: 'Notifications' });
const uploads = (page: Page) => page.getByRole('region', { name: 'Uploads' });
const dialog = (page: Page) => page.getByRole('dialog');
const bell = (page: Page) => page.getByRole('banner').getByRole('button', { name: /^Messages/ });
const centre = (page: Page) => page.getByRole('dialog', { name: 'Messages' });
const folderCards = (page: Page) => main(page).getByRole('region', { name: /^Folders/ }).getByRole('link');
const treeItem = (page: Page, name: string) => dialog(page).getByRole('tree').getByRole('treeitem', { name: new RegExp(`^${name}`) });

const state = (extra: Partial<MockState> = {}): MockState => ({ expired: false, ...extra });
const writes = (s: MockState) => s.writes!.map((w) => `${w.method} ${w.path.replace('/repository/api/-default-/public/alfresco/versions/1', '')} ${w.body ?? ''}`.trim());

async function pick(page: Page, names: string[]) {
  const chooser = page.waitForEvent('filechooser');
  await main(page).getByRole('button', { name: 'Upload', exact: true }).click();
  await (await chooser).setFiles(names.map((name) => ({ name, mimeType: 'text/plain', buffer: Buffer.from('content') })));
}

async function rowMenu(page: Page, name: string, action: string) {
  await page.getByRole('button', { name: `More actions for ${name}`, exact: true }).click();
  await page.getByRole('menuitem', { name: action }).click();
}

async function newFolder(page: Page, name: string) {
  await main(page).getByRole('button', { name: 'Create' }).click();
  await page.getByRole('menuitem', { name: 'New folder' }).click();
  await dialog(page).getByRole('textbox', { name: 'Name' }).fill(name);
  await dialog(page).getByRole('button', { name: 'Create' }).click();
  await expect(notices(page).getByRole('status')).toHaveText(`Folder “${name}” was created.`);
}

/** Nothing under the pointer: a hovered popup keeps its time. */
const pointerAway = (page: Page) => page.mouse.move(5, 5);

test('one popup per upload batch: the conflict choice and the result are at its bottom, never a separate notice', async ({ page }) => {
  await login(page, state(), '/browse/lib');
  await pick(page, ['report.pdf', 'new.txt']);
  await expect(uploads(page).getByRole('status')).toHaveText('“report.pdf” already exists in “Demo Site”.Choose what to do');
  // Exactly one control for the choice, and nothing about the upload in the notification region.
  await expect(page.getByRole('button', { name: 'Choose what to do' })).toHaveCount(1);
  await expect(notices(page).locator('.notice')).toHaveCount(0);
  await expect(uploads(page).locator('.uploads-list ~ .uploads-notes .notice')).toHaveCount(1);
  await uploads(page).getByRole('button', { name: 'Choose what to do' }).click();
  await dialog(page).getByRole('button', { name: 'Keep both' }).click();
  await expect(uploads(page).getByRole('status')).toHaveText('Upload to “Demo Site” finished: 2 of 2 uploaded.');
  await expect(notices(page).locator('.notice')).toHaveCount(0);
  // Each new notice is announced on its own, not the whole region again; leaving is not announced.
  for (const region of [uploads(page).getByRole('status'), notices(page).getByRole('status')]) {
    await expect(region).toHaveAttribute('aria-atomic', 'false');
    await expect(region).toHaveAttribute('aria-relevant', 'additions');
  }
  await expect((await axe(page)).violations).toEqual([]);
  // Close dismisses all of the popup, and an explicit dismissal keeps nothing.
  await uploads(page).getByRole('button', { name: 'Close uploads' }).click();
  await expect(uploads(page)).toHaveCount(0);
  await expect(bell(page)).toHaveAccessibleName('Messages: none');
});

test('nothing pending: the upload popup and a notice close on the next click or keyboard activation elsewhere, or on navigation', async ({ page }) => {
  await login(page, state(), '/browse/lib');
  await folderCards(page).filter({ hasText: 'Alpha' }).click();
  await expect(heading(page)).toHaveText('Alpha');
  await pick(page, ['a.txt']);
  await expect(uploads(page).getByRole('status')).toHaveText('“a.txt” was uploaded to “Alpha”.');
  // A click inside the popup is not elsewhere.
  await uploads(page).getByRole('button', { name: 'Upload list' }).click();
  await expect(uploads(page)).toBeVisible();
  await heading(page).click();
  await expect(uploads(page)).toHaveCount(0);
  await expect(bell(page)).toHaveAccessibleName('Messages: 1');

  await newFolder(page, 'Gamma');
  const create = main(page).getByRole('button', { name: 'Create' });
  await create.focus();
  await page.keyboard.press('Enter');
  await expect(notices(page).locator('.notice')).toHaveCount(0);
  await expect(bell(page)).toHaveAccessibleName('Messages: 2');
  await page.keyboard.press('Escape');

  await newFolder(page, 'Delta');
  await page.goBack();
  await expect(heading(page)).toHaveText('Demo Site');
  await expect(notices(page).locator('.notice')).toHaveCount(0);
  await expect(bell(page)).toHaveAccessibleName('Messages: 3');
});

test('nothing pending: the popup closes after 30 s, paused while hovered or focused; a pending choice or a failure keeps it', async ({ page }) => {
  await page.clock.install();
  await login(page, state({ uploadFailures: { 'no.txt': 403 } }), '/browse/lib');
  await pick(page, ['report.pdf']);
  const choose = uploads(page).getByRole('button', { name: 'Choose what to do' });
  await expect(choose).toBeVisible();
  // Waiting for a choice: neither a click nor time closes it.
  await heading(page).click();
  await pointerAway(page);
  await page.clock.fastForward(60_000);
  await expect(choose).toBeVisible();
  await choose.click();
  await dialog(page).getByRole('button', { name: 'Skip' }).click();
  await expect(uploads(page).getByRole('status')).toHaveText('Upload to “Demo Site”: 0 of 1 uploaded, 1 skipped.');
  // Focus inside (the queue's toggle got it back) pauses the time; so does the pointer.
  await expect(page.locator('#uploads-toggle')).toBeFocused();
  await page.clock.fastForward(40_000);
  await expect(uploads(page)).toBeVisible();
  await uploads(page).hover();
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.clock.fastForward(40_000);
  await expect(uploads(page)).toBeVisible();
  await pointerAway(page);
  await page.clock.fastForward(29_000);
  await expect(uploads(page)).toBeVisible();
  await page.clock.fastForward(2_000);
  await expect(uploads(page)).toHaveCount(0);
  await expect(bell(page)).toHaveAccessibleName('Messages: 1');

  // A failure waits for Retry: neither clicks, navigation nor time close it, only the user.
  await pick(page, ['no.txt']);
  await expect(uploads(page).getByRole('alert')).toHaveText('Upload to “Demo Site”: 0 of 1 uploaded, 1 failed.');
  const retry = uploads(page).getByRole('button', { name: 'Retry upload of no.txt' });
  await heading(page).click();
  await pointerAway(page);
  await page.clock.fastForward(61_000);
  await expect(retry).toBeVisible();
  await expect(uploads(page)).toContainText('Failed: you are not allowed to add documents to “Demo Site”.');
  await folderCards(page).filter({ hasText: 'Alpha' }).click();
  await expect(heading(page)).toHaveText('Alpha');
  await pointerAway(page);
  await page.clock.fastForward(61_000);
  await expect(retry).toBeVisible();
  await uploads(page).getByRole('button', { name: 'Close uploads' }).click();
  await expect(uploads(page)).toHaveCount(0);
  await expect(bell(page)).toHaveAccessibleName('Messages: 1');
});

test('closing happens once: two clicks elsewhere in one task (a click that clicks a file input in turn) keep the result once', async ({ page }) => {
  await login(page, state(), '/browse/lib');
  await pick(page, ['a.txt']);
  await expect(uploads(page).getByRole('status')).toHaveText('“a.txt” was uploaded to “Demo Site”.');
  // Dispatched from a script, the second click comes before React has rendered the first one's close.
  await page.evaluate(() => {
    const h1 = document.querySelector<HTMLElement>('#main h1')!;
    h1.click();
    h1.click();
  });
  await expect(uploads(page)).toHaveCount(0);
  await expect(bell(page)).toHaveAccessibleName('Messages: 1');
  await pick(page, ['b.txt']);
  await expect(uploads(page).getByRole('status')).toHaveText('“b.txt” was uploaded to “Demo Site”.');
  await heading(page).click();
  await expect(bell(page)).toHaveAccessibleName('Messages: 2');
});

test('a notice with Undo stays through clicks and navigation and leaves after 30 s; Undo works from the message centre', async ({ page }) => {
  await page.clock.install();
  const s = state();
  await login(page, s, '/browse/lib');
  await rowMenu(page, 'report.pdf', 'Move to…');
  await treeItem(page, 'Alpha').click();
  await dialog(page).getByRole('button', { name: 'Move here' }).click();
  const notice = notices(page).locator('.notice');
  await expect(notice).toContainText('“report.pdf” was moved to “Alpha”.');
  await heading(page).click();
  await folderCards(page).filter({ hasText: 'Beta' }).click();
  await expect(heading(page)).toHaveText('Beta');
  await expect(notice).toHaveCount(1);
  await pointerAway(page);
  await page.clock.fastForward(29_000);
  await expect(notice).toHaveCount(1);
  await page.clock.fastForward(2_000);
  await expect(notice).toHaveCount(0);
  // Moving to the message centre is silent: no live region announces it.
  await expect(bell(page)).toHaveAccessibleName('Messages: 1');
  await expect(bell(page)).toHaveText('1');

  await bell(page).click();
  const messages = centre(page).getByRole('listitem');
  await expect(messages).toHaveCount(1);
  await expect(messages.locator('.message-text')).toHaveText('“report.pdf” was moved to “Alpha”.');
  await expect(messages.locator('time')).toHaveCount(1);
  await expect((await axe(page)).violations).toEqual([]);
  await centre(page).getByRole('button', { name: 'Undo' }).click();
  await expect(centre(page)).toHaveCount(0);
  await expect(bell(page)).toBeFocused();
  await expect(notices(page).getByRole('status')).toHaveText('“report.pdf” was moved back.');
  await expect(bell(page)).toHaveAccessibleName('Messages: none');
  expect(writes(s)).toEqual(['POST /nodes/report/move {"targetParentId":"alpha"}', 'POST /nodes/report/move {"targetParentId":"lib"}']);
});

test('the message centre: newest first, at most ten, clear one by keyboard, clear all', async ({ page }) => {
  await login(page, state(), '/browse/lib?sel=report');
  await rowMenu(page, 'report.pdf', 'Copy to…');
  await treeItem(page, 'Alpha').click();
  await dialog(page).getByRole('button', { name: 'Copy here' }).click();
  await expect(notices(page).getByRole('status')).toHaveText('“report.pdf” was copied to “Alpha”.');
  await details(page).getByRole('tab', { name: /^Comments/ }).click();
  await expect(bell(page)).toHaveAccessibleName('Messages: 1');

  const add = async (n: number) => {
    await details(page).getByRole('textbox', { name: 'Add a comment' }).fill(`Comment ${n}`);
    await details(page).getByRole('button', { name: 'Add comment' }).click();
    await expect(notices(page).locator('.notice')).toHaveText(['Your comment was added.']);
  };
  await add(1);
  await bell(page).click();
  await expect(centre(page).locator('.message-text')).toHaveText(['Your comment was added.', '“report.pdf” was copied to “Alpha”.']);
  await page.keyboard.press('Escape');
  await expect(bell(page)).toBeFocused();
  for (let n = 2; n <= 10; n++) {
    await add(n);
    await expect(bell(page)).toHaveAccessibleName(`Messages: ${Math.min(n, 10)}`);
  }
  // The eleventh message drops the oldest (the copy).
  await heading(page).click();
  await expect(bell(page)).toHaveAccessibleName('Messages: 10');
  await bell(page).click();
  await expect(centre(page).locator('.message-text')).toHaveText(Array(10).fill('Your comment was added.'));

  const clears = centre(page).getByRole('button', { name: 'Clear message' });
  await clears.first().focus();
  await page.keyboard.press('Enter');
  await expect(centre(page).getByRole('listitem')).toHaveCount(9);
  await expect(clears.first()).toBeFocused();
  await expect(bell(page)).toHaveAccessibleName('Messages: 9');
  await centre(page).getByRole('button', { name: 'Clear all' }).click();
  await expect(centre(page)).toHaveCount(0);
  await expect(bell(page)).toHaveAccessibleName('Messages: none');
  await expect(bell(page)).toBeFocused();
  await bell(page).click();
  await expect(centre(page)).toContainText('No messages.');
});

test('Swedish: the bell and the message centre', async ({ page }) => {
  await login(page, state(), '/browse/lib');
  await setLanguage(page, 'Svenska');
  await newFolderSv(page);
  await heading(page).click();
  const klocka = page.getByRole('banner').getByRole('button', { name: /^Meddelanden/ });
  await expect(klocka).toHaveAccessibleName('Meddelanden: 1');
  await klocka.click();
  const list = page.getByRole('dialog', { name: 'Meddelanden' });
  await expect(list.locator('.message-text')).toHaveText(['Mappen ”Gamma” skapades.']);
  await expect(list.getByRole('button', { name: 'Rensa meddelandet' })).toBeVisible();
  await expect((await axe(page)).violations).toEqual([]);
  await list.getByRole('button', { name: 'Rensa alla' }).click();
  await expect(klocka).toHaveAccessibleName('Meddelanden: inga');
});

async function newFolderSv(page: Page) {
  await main(page).getByRole('button', { name: 'Skapa' }).click();
  await page.getByRole('menuitem', { name: 'Ny mapp' }).click();
  await dialog(page).getByRole('textbox', { name: 'Namn' }).fill('Gamma');
  await dialog(page).getByRole('button', { name: 'Skapa' }).click();
  await expect(page.getByRole('region', { name: 'Aviseringar' }).getByRole('status')).toHaveText('Mappen ”Gamma” skapades.');
}
