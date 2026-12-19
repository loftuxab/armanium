import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { axe, dir, file, historyOf, login, mockBackend, panelAction, panelMenuItems, panelMore, signIn, type MockNode, type MockState, setLanguage } from './helpers';

const main = (page: Page) => page.getByRole('main');
const table = (page: Page) => page.locator('table.doc-table');
const row = (page: Page, name: string) => table(page).getByRole('row', { name: new RegExp(name.replace(/[.()]/g, '\\$&')) });
const rowNames = (page: Page) => table(page).getByRole('rowheader').locator('.doc-name-text');
const details = (page: Page) => page.getByRole('complementary');
const svNotices = (page: Page) => page.getByRole('region', { name: 'Aviseringar' });
const notices = (page: Page) => page.getByRole('region', { name: 'Notifications' });
const dialog = (page: Page) => page.getByRole('dialog').or(page.getByRole('alertdialog'));
const menuItems = (page: Page) => page.getByRole('menu').getByRole('menuitem');
const state = (extra: Partial<MockState> = {}): MockState => ({ expired: false, ...extra });
const node = (s: MockState, id: string) => s.nodes!.find((n) => n.id === id)!;
const copyOf = (s: MockState, id: string) => s.nodes!.find((n) => n.workingCopyOf === id);
const cmisWrites = (s: MockState) => s.writes!.filter((w) => w.path.includes('/cmis/')).map((w) => JSON.parse(w.body!) as Record<string, string>);
const check = async (page: Page) => expect((await axe(page)).violations).toEqual([]);
/** Picks a radio by its visible text (react-aria keeps the input itself visually hidden). */
const choose = (page: Page, text: string | RegExp) => dialog(page).locator('.radio').filter({ hasText: text }).click();
const txt = (name: string, text = 'new content') => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
/** After a lost answer the repository did not settle: no success, no failure. */
const UNKNOWN = 'The repository did not answer. The change may not have been made, or it may still complete. The view has been refreshed: check the document before you try again.';
const unknownNotice = (page: Page) => notices(page).getByRole('alert').locator('p');
/** "Keep it checked out": the check-in confirmed, the answer to the second check-out lost and not settled. */
const keepUnknown = (version: string) =>
  `Version ${version} of “report.pdf” was saved. It is not known whether the document is still checked out: check the document.`;

async function openMenu(page: Page, name: string) {
  await main(page).getByRole('button', { name: `More actions for ${name}`, exact: true }).click();
  await expect(page.getByRole('menu')).toBeVisible();
}

/** Presses Tab until `target` has focus (keyboard-only paths). */
async function tabTo(page: Page, target: Locator, max = 90) {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  await expect(target).toBeFocused();
}

/** Picks `item` in the details panel's More menu: by pointer, or Tab to the button, Enter and the arrow keys. */
async function chooseInPanel(page: Page, item: string, how: 'keyboard' | 'pointer') {
  if (how === 'pointer') return panelAction(page, item);
  await tabTo(page, panelMore(page));
  await page.keyboard.press('Enter');
  const target = page.getByRole('menuitem', { name: item, exact: true });
  for (let i = 0; i < 12 && !(await target.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('ArrowDown');
  await expect(target).toBeFocused();
  await page.keyboard.press('Enter');
}

/** A document checked out by carl (another user), with its working copy, in the demo site's library. */
const CHECKED_OUT: MockNode[] = [
  file('plan', 'plan.docx', 'lib', {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 900, version: '1.0', creator: 'carl',
    locked: true, lockOwner: 'carl', lockType: 'READ_ONLY_LOCK', checkedOut: true, content: 'The project plan.',
  }),
  file('plan-wc', 'plan (Working Copy).docx', 'lib', {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 950, version: '1.0', creator: 'carl',
    workingCopyOf: 'plan', workingCopyOwner: 'carl', content: 'The project plan, edited.',
  }),
];

/** Someone else checks the working copy in or cancels the check-out, as the repository leaves it. */
const releasedElsewhere = (s: MockState, copyId: string) => {
  const copy = node(s, copyId);
  s.nodes!.splice(s.nodes!.indexOf(copy), 1);
  Object.assign(node(s, copy.workingCopyOf!), { locked: false, checkedOut: false, lockOwner: undefined, lockType: undefined });
};

test.describe('lock only', () => {
  test('check out as lock only: badge, a new version on the locked document, unlock', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await panelAction(page, 'Check out');
    await expect(dialog(page).getByRole('heading')).toHaveText('Check out “report.pdf”');
    const choice = dialog(page).getByRole('radiogroup', { name: 'How to check out' });
    await expect(choice.getByRole('radio')).toHaveCount(2);
    await expect(choice.getByRole('radio', { name: /Lock and create a working copy/ })).toBeChecked();
    await expect(choice.getByRole('radio', { name: /Lock only/ })).toHaveAccessibleName(
      'Lock only Nobody else can change the document; you upload new versions on the document itself.',
    );
    await check(page);
    await choose(page, /^Lock only/);
    await dialog(page).getByRole('button', { name: 'Check out' }).click();
    await expect(notices(page).getByRole('status')).toHaveText('“report.pdf” is locked. Only you can change it.');
    expect(s.writes!.map((w) => `${w.method} ${w.path} ${w.body}`)).toEqual(['POST /repository/api/-default-/public/alfresco/versions/1/nodes/report/lock {"type":"ALLOW_OWNER_CHANGES"}']);
    await expect(row(page, 'report.pdf').locator('.lock-badge')).toHaveText('LockedLocked by you');
    await expect(details(page).locator('.lock-badge')).toHaveText('Locked by you');
    await expect(details(page).locator('.working-copy-badge')).toHaveCount(0);
    // The write lock lets its owner go on: a new version on the document itself.
    await expect.poll(() => panelMenuItems(page)).toEqual(['Unlock', 'Upload new version', 'Copy to…', 'Move to…', 'Delete']);
    await panelAction(page, 'Upload new version');
    await dialog(page).getByLabel('File').setInputFiles(txt('report.pdf'));
    await dialog(page).getByRole('button', { name: 'Upload' }).click();
    await expect(notices(page).getByRole('status').locator('.notice').last()).toHaveText('Version 1.3 of “report.pdf” was uploaded.');
    expect(node(s, 'report').locked).toBe(true);

    await panelAction(page, 'Unlock');
    await expect(notices(page).getByRole('status').locator('.notice').last()).toHaveText('“report.pdf” is unlocked.');
    await expect(details(page).locator('.lock-badge')).toHaveCount(0);
    await expect(row(page, 'report.pdf').locator('.lock-badge')).toHaveCount(0);
    await expect.poll(() => panelMenuItems(page)).toEqual(['Check out', 'Upload new version', 'Copy to…', 'Move to…', 'Delete']);
  });

  test('another user sees the badge and no change; a site manager and an administrator may unlock', async ({ page }) => {
    // A collaborator who did not lock it: read actions and copy only.
    const s = state();
    await mockBackend(page, s);
    await page.goto('/browse/lib?sel=minutes');
    await signIn(page, 'cora');
    await expect(details(page).locator('.lock-badge')).toHaveText('Locked by Carl Creator');
    await expect.poll(() => panelMenuItems(page)).toEqual(['Copy to…']);
    await openMenu(page, 'minutes.docx');
    await expect(menuItems(page)).toHaveText(['View', 'Download', 'Copy to…']);
    await page.keyboard.press('Escape');
    // A consumer: no action that changes, the badge all the same.
    await page.context().clearCookies();
    await page.evaluate(() => localStorage.clear());
    await page.goto('/browse/lib?sel=minutes');
    await signIn(page, 'rita');
    await expect(details(page).locator('.lock-badge')).toHaveText('Locked by Carl Creator');
    await expect.poll(() => panelMenuItems(page)).toEqual(['Copy to…']);
    // The repository administrator unlocks another user's lock.
    await page.evaluate(() => localStorage.clear());
    await page.goto('/browse/lib?sel=minutes');
    await signIn(page, 'sam');
    await expect.poll(() => panelMenuItems(page)).toEqual(['Unlock', 'Copy to…']);
    await panelAction(page, 'Unlock');
    await expect(notices(page).getByRole('status')).toHaveText('“minutes.docx” is unlocked.');
    expect(node(s, 'minutes').locked).toBe(false);
    await expect(details(page).locator('.lock-badge')).toHaveCount(0);
  });
});

test.describe('working copy', () => {
  test('check out with a working copy: both badges, both links, no new version on the original, nothing but check in on the copy', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await panelAction(page, 'Check out');
    await dialog(page).getByRole('button', { name: 'Check out' }).click();
    const copy = copyOf(s, 'report')!;
    expect(copy.name).toBe('report (Working Copy).pdf');
    await expect(notices(page).getByRole('status')).toContainText('“report.pdf” is checked out. Edit the working copy “report (Working Copy).pdf” and check it in.');
    expect(cmisWrites(s)).toEqual([{ cmisaction: 'checkOut', objectId: 'report', succinct: 'true' }]);
    // The list shows the working copy; each has its own badge.
    await expect(row(page, 'report (Working Copy).pdf').locator('.working-copy-badge')).toHaveText('Working copy');
    await expect(row(page, 'report (Working Copy).pdf').locator('.lock-badge')).toHaveCount(0);
    await expect(row(page, 'report.pdf').locator('.lock-badge')).toHaveText('Checked outChecked out by you');
    await expect(details(page).locator('.lock-badge')).toHaveText('Checked out by you');
    await check(page);
    // The original: a link to the working copy, Cancel check-out, and no change at all.
    await expect.poll(() => panelMenuItems(page)).toEqual(['Cancel check-out', 'Copy to…']);
    await openMenu(page, 'report.pdf');
    await expect(menuItems(page)).toHaveText(['View', 'Download', 'Cancel check-out', 'Copy to…']);
    await page.keyboard.press('Escape');
    await details(page).getByRole('tab', { name: 'Versions' }).click();
    await expect(details(page).getByRole('tabpanel').getByRole('button', { name: 'Upload new version' })).toHaveCount(0);
    await details(page).getByRole('tab', { name: 'Properties' }).click();
    await expect(details(page).locator('.checkout-link')).toHaveText('Working copy: report (Working Copy).pdf');
    await details(page).getByRole('link', { name: 'report (Working Copy).pdf' }).click();

    // The working copy: a link back, Check in and Cancel check-out; no rename, move, copy, delete or comments.
    await expect(page).toHaveURL(new RegExp(`sel=${copy.id}`));
    await expect(details(page).getByRole('heading', { level: 3 })).toHaveText('report (Working Copy).pdf');
    await expect(details(page).locator('.working-copy-badge')).toHaveText('Working copy');
    await expect(details(page).locator('.checkout-link')).toHaveText('Original: report.pdf');
    await expect.poll(() => panelMenuItems(page)).toEqual(['Check in', 'Cancel check-out']);
    await openMenu(page, 'report (Working Copy).pdf');
    await expect(menuItems(page)).toHaveText(['View', 'Download', 'Check in', 'Cancel check-out']);
    await page.keyboard.press('Escape');
    await details(page).getByRole('tab', { name: /Comments/ }).click();
    await expect(details(page).getByRole('tabpanel').getByRole('textbox')).toHaveCount(0);
    await details(page).getByRole('tab', { name: 'Versions' }).click();
    // Besides each version's Download and its author's name (the user pop-up), only Check in.
    await expect(details(page).getByRole('tabpanel').getByRole('button', { name: 'Administrator' })).toHaveCount(3);
    await expect(details(page).getByRole('tabpanel').getByRole('button').filter({ hasNotText: /^(Download|Administrator)$/ })).toHaveText(['Check in']);
    // In the selection bar a working copy blocks copy, move and delete.
    await row(page, 'report (Working Copy).pdf').locator('label.check').click();
    await expect(page.getByRole('group', { name: 'Actions for the checked items' })).toContainText('Copy to…, Move to…, Delete: not possible for 1 of the checked items');

    // On the document page too.
    await page.goto(`/document/${copy.id}`);
    await expect(main(page).locator('.working-copy-badge')).toHaveText('Working copy');
    await expect(main(page).locator('.checkout-link')).toHaveText('Original: report.pdf');
    await main(page).getByRole('link', { name: 'report.pdf' }).click();
    await expect(page).toHaveURL(/\/document\/report$/);
    await expect(main(page).locator('.lock-badge')).toHaveText('Checked out by you');
    await expect(main(page).locator('.checkout-link')).toHaveText('Working copy: report (Working Copy).pdf');
    await check(page);
  });

  test('check in with a new file, major, comment, release: the original gets the version and is free', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await panelAction(page, 'Check out');
    await dialog(page).getByRole('button', { name: 'Check out' }).click();
    await notices(page).getByRole('button', { name: 'Open working copy' }).click();
    const copy = copyOf(s, 'report')!;
    await expect(page).toHaveURL(new RegExp(`/document/${copy.id}$`));
    await panelAction(page, 'Check in');
    await expect(dialog(page).getByRole('heading')).toHaveText('Check in “report.pdf”');
    await expect(dialog(page).getByLabel('File')).toHaveAccessibleDescription('Optional. Without a file, the content of the working copy is checked in.');
    await expect(dialog(page).getByRole('radiogroup', { name: 'After the check-in' }).getByRole('radio', { name: 'Release the document' })).toBeChecked();
    await check(page);
    await dialog(page).getByLabel('File').setInputFiles(txt('report.pdf', 'final text'));
    await choose(page, 'Major version (2.0)');
    await dialog(page).getByRole('textbox', { name: 'Comment' }).fill('Final');
    await dialog(page).getByRole('button', { name: 'Check in' }).click();
    await expect(notices(page).getByRole('status').locator('.notice').last()).toHaveText('Version 2.0 of “report.pdf” was checked in.');
    expect(cmisWrites(s).at(-1)).toEqual({ cmisaction: 'checkIn', objectId: copy.id, major: 'true', checkinComment: 'Final', succinct: 'true', content: 'report.pdf' });
    // The page follows the original, which is free again.
    await expect(page).toHaveURL(/\/document\/report$/);
    await expect(main(page).locator('.lock-badge')).toHaveCount(0);
    await expect(main(page).locator('.checkout-link')).toHaveCount(0);
    expect(copyOf(s, 'report')).toBeUndefined();
    expect(historyOf(s, node(s, 'report'))[0]).toMatchObject({ label: '2.0', comment: 'Final', content: Buffer.from('final text') });
    await details(page).getByRole('tab', { name: 'Versions' }).click();
    await expect(details(page).locator('.version').first()).toContainText('Final');
  });

  test('check in and keep it checked out: the selection moves to the new working copy', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await panelAction(page, 'Check out');
    await dialog(page).getByRole('button', { name: 'Check out' }).click();
    const first = copyOf(s, 'report')!;
    await page.goto(`/browse/lib?sel=${first.id}`);
    await openMenu(page, 'report (Working Copy).pdf');
    await page.getByRole('menuitem', { name: 'Check in' }).click();
    await choose(page, 'Keep it checked out');
    await dialog(page).getByRole('button', { name: 'Check in' }).click();
    await expect(notices(page).getByRole('status').locator('.notice').last()).toHaveText('Version 1.3 of “report.pdf” was checked in. It is still checked out to you.');
    const second = copyOf(s, 'report')!;
    expect(second.id).not.toBe(first.id);
    expect(cmisWrites(s).map((w) => w.cmisaction)).toEqual(['checkOut', 'checkIn', 'checkOut']);
    await expect(page).toHaveURL(new RegExp(`sel=${second.id}`));
    await expect(details(page).locator('.checkout-link')).toHaveText('Original: report.pdf');
    await expect(row(page, 'report.pdf').locator('.lock-badge')).toContainText('Checked out by you');
    await expect(rowNames(page).filter({ hasText: 'Working Copy' })).toHaveCount(1);
  });

  test('cancel the check-out: a warning first; from the working copy the page goes to the original', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await panelAction(page, 'Check out');
    await dialog(page).getByRole('button', { name: 'Check out' }).click();
    await panelAction(page, 'Cancel check-out');
    const alert = page.getByRole('alertdialog');
    await expect(alert.getByRole('heading')).toHaveText('Cancel the check-out of “report.pdf”?');
    await expect(alert).toContainText('The working copy is deleted and all changes made in it will be lost.');
    await expect(alert.getByRole('button', { name: 'Keep checked out' })).toBeFocused();
    await check(page);
    await alert.getByRole('button', { name: 'Keep checked out' }).click();
    expect(copyOf(s, 'report')).toBeDefined();

    const copy = copyOf(s, 'report')!;
    await page.goto(`/document/${copy.id}`);
    await panelAction(page, 'Cancel check-out');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel check-out' }).click();
    await expect(notices(page).getByRole('status')).toHaveText('The check-out of “report.pdf” was cancelled.');
    await expect(page).toHaveURL(/\/document\/report$/);
    await expect(main(page).locator('.lock-badge')).toHaveCount(0);
    expect(copyOf(s, 'report')).toBeUndefined();
    expect(cmisWrites(s).at(-1)).toEqual({ cmisaction: 'cancelCheckOut', objectId: copy.id, succinct: 'true' });
    expect(node(s, 'report')).toMatchObject({ locked: false, checkedOut: false });
  });

  test("a site manager cancels another user's check-out; a collaborator who is not its owner gets neither cancel nor check in", async ({ page }) => {
    const s = state({ extraNodes: CHECKED_OUT });
    await mockBackend(page, s);
    await page.goto('/browse/lib?sel=plan');
    await signIn(page, 'cora');
    await expect(details(page).locator('.lock-badge')).toHaveText('Checked out by Carl Creator');
    await expect(details(page).locator('.checkout-link')).toHaveText('Working copy: plan (Working Copy).docx');
    await expect.poll(() => panelMenuItems(page)).toEqual(['Copy to…']);
    await details(page).getByRole('link', { name: 'plan (Working Copy).docx' }).click();
    await expect(details(page).locator('.checkout-link')).toHaveText('Original: plan.docx');
    await expect.poll(() => panelMenuItems(page)).toBeNull();
    await openMenu(page, 'plan (Working Copy).docx');
    await expect(menuItems(page)).toHaveText(['View', 'Download']);
    await page.keyboard.press('Escape');

    await page.evaluate(() => localStorage.clear());
    await page.goto('/browse/lib?sel=plan');
    await signIn(page, 'admin');
    await expect.poll(() => panelMenuItems(page)).toEqual(['Cancel check-out', 'Copy to…']);
    await page.goto('/browse/lib?sel=plan-wc');
    await expect.poll(() => panelMenuItems(page)).toEqual(['Check in', 'Cancel check-out']);
    await page.goto('/browse/lib?sel=plan');
    await panelAction(page, 'Cancel check-out');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel check-out' }).click();
    await expect(notices(page).getByRole('status')).toHaveText('The check-out of “plan.docx” was cancelled.');
    await expect(row(page, 'plan (Working Copy).docx')).toHaveCount(0);
    await expect(details(page).locator('.lock-badge')).toHaveCount(0);
    expect(cmisWrites(s).at(-1)).toEqual({ cmisaction: 'cancelCheckOut', objectId: 'plan;pwc', succinct: 'true' });
  });
});

test.describe('refusals', () => {
  test('409: locked or checked out by someone else meanwhile', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await panelAction(page, 'Check out');
    Object.assign(node(s, 'report'), { locked: true, lockOwner: 'carl', lockType: 'WRITE_LOCK' });
    await dialog(page).getByRole('button', { name: 'Check out' }).click();
    await expect(notices(page).getByRole('alert')).toHaveText('“report.pdf” is already locked or checked out. The view has been updated.');
    await expect(details(page).locator('.lock-badge')).toHaveText('Locked by Carl Creator');
    expect(copyOf(s, 'report')).toBeUndefined();
  });

  test('403: no permission (any more)', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await panelAction(page, 'Check out');
    s.ops = { report: [] };
    await dialog(page).getByRole('button', { name: 'Check out' }).click();
    await expect(notices(page).getByRole('alert')).toHaveText('You are not allowed to change “report.pdf” (any more). The view has been updated.');
    await expect.poll(() => panelMenuItems(page)).toEqual(['Copy to…']);
  });

  test('check in refused: the working copy was renamed to a name that is taken', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await panelAction(page, 'Check out');
    await dialog(page).getByRole('button', { name: 'Check out' }).click();
    const copy = copyOf(s, 'report')!;
    // Renamed elsewhere: at check-in the original would become deck.pptx, which exists.
    copy.name = 'deck (Working Copy).pptx';
    await page.goto(`/browse/lib?sel=${copy.id}`);
    await panelAction(page, 'Check in');
    await dialog(page).getByRole('button', { name: 'Check in' }).click();
    await expect(notices(page).getByRole('alert')).toHaveText(
      '“deck (Working Copy).pptx” could not be checked in: the working copy was renamed to a name that already exists in the folder. It is still checked out.',
    );
    expect(node(s, 'report')).toMatchObject({ checkedOut: true, version: '1.2' });
    await expect(details(page).locator('.working-copy-badge')).toHaveText('Working copy');
  });

  test('keep it checked out: when the second check-out fails, the version is saved and that is said plainly', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await panelAction(page, 'Check out');
    await dialog(page).getByRole('button', { name: 'Check out' }).click();
    const copy = copyOf(s, 'report')!;
    await page.goto(`/browse/lib?sel=${copy.id}`);
    await panelAction(page, 'Check in');
    await choose(page, 'Keep it checked out');
    s.cmisFailures = { checkOut: 500 };
    await dialog(page).getByRole('button', { name: 'Check in' }).click();
    await expect(notices(page).getByRole('alert')).toHaveText('Version 1.3 of “report.pdf” was saved, but the document is no longer checked out.');
    await expect(page).toHaveURL(/sel=report$/);
    await expect(details(page).locator('.lock-badge')).toHaveCount(0);
    expect(copyOf(s, 'report')).toBeUndefined();
  });
});

test.describe('gone meanwhile', () => {
  test('a node that answers 404 shows the not-found state: no stale data, no actions', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await expect(panelMore(page)).toBeVisible();
    // Deleted elsewhere; the next request for it is 404.
    s.nodes!.splice(s.nodes!.indexOf(node(s, 'report')), 1);
    await panelAction(page, 'Check out');
    await dialog(page).getByRole('button', { name: 'Check out' }).click();
    await expect(notices(page).getByRole('alert')).toContainText('“report.pdf” no longer exists.');
    await expect(details(page).getByText('The selected document does not exist, or you do not have access to it.')).toBeVisible();
    await expect(details(page).getByRole('heading', { name: 'report.pdf' })).toHaveCount(0);
    await expect.poll(() => panelMenuItems(page)).toBeNull();

    // The document page: its panel too.
    s.nodes!.push(file('report', 'report.pdf', 'lib', { mime: 'application/pdf', size: 10, version: '1.0' }));
    await page.goto('/document/report');
    await expect(details(page).getByRole('heading', { name: 'report.pdf' })).toBeVisible();
    s.nodes!.splice(s.nodes!.indexOf(node(s, 'report')), 1);
    await panelAction(page, 'Check out');
    await dialog(page).getByRole('button', { name: 'Check out' }).click();
    await expect(main(page).getByRole('heading', { name: 'Not found or no access' })).toBeVisible();
    await expect(details(page).getByText('The selected document does not exist, or you do not have access to it.')).toBeVisible();
    await expect(details(page).locator('.quick-actions')).toHaveCount(0);
  });

  test('a working copy checked in or cancelled by someone else: Check in leads to the original and says why', async ({ page }) => {
    const s = state({ extraNodes: CHECKED_OUT });
    await login(page, s, '/browse/lib?sel=plan-wc');
    await expect(details(page).locator('.checkout-link')).toHaveText('Original: plan.docx');
    releasedElsewhere(s, 'plan-wc');
    await panelAction(page, 'Check in');
    await dialog(page).getByRole('button', { name: 'Check in' }).click();
    await expect(notices(page).getByRole('alert')).toHaveText(
      '“plan.docx” is no longer checked out: it has been checked in, or the check-out was cancelled. The view has been refreshed.',
    );
    await expect(page).toHaveURL(/sel=plan$/);
    await expect(details(page).getByRole('heading', { level: 3 })).toHaveText('plan.docx');
    await expect(details(page).locator('.lock-badge')).toHaveCount(0);
    await expect(row(page, 'plan (Working Copy).docx')).toHaveCount(0);

    // On the document page, with Cancel check-out: the page opens the original.
    const t = state({ extraNodes: CHECKED_OUT });
    await mockBackend(page, t);
    await page.goto('/document/plan-wc');
    await expect(main(page).locator('.checkout-link')).toHaveText('Original: plan.docx');
    releasedElsewhere(t, 'plan-wc');
    await panelAction(page, 'Cancel check-out');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel check-out' }).click();
    await expect(notices(page).getByRole('alert')).toContainText('“plan.docx” is no longer checked out');
    await expect(page).toHaveURL(/\/document\/plan$/);
    await expect(main(page).getByRole('heading', { name: 'plan.docx' })).toBeVisible();
    await expect(main(page).locator('.lock-badge')).toHaveCount(0);
    await check(page);
  });

  test('cancel on an original that is no longer checked out (CMIS 404): says so and updates the view', async ({ page }) => {
    const s = state({ extraNodes: CHECKED_OUT });
    await login(page, s, '/browse/lib?sel=plan');
    await expect(details(page).locator('.checkout-link')).toHaveText('Working copy: plan (Working Copy).docx');
    releasedElsewhere(s, 'plan-wc');
    await panelAction(page, 'Cancel check-out');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel check-out' }).click();
    await expect(notices(page).getByRole('alert')).toHaveText(
      '“plan.docx” is no longer checked out: it has been checked in, or the check-out was cancelled. The view has been refreshed.',
    );
    expect(cmisWrites(s).at(-1)).toEqual({ cmisaction: 'cancelCheckOut', objectId: 'plan;pwc', succinct: 'true' });
    await expect(details(page).locator('.lock-badge')).toHaveCount(0);
    await expect(details(page).locator('.checkout-link')).toHaveCount(0);
    await expect.poll(() => panelMenuItems(page)).toEqual(['Check out', 'Upload new version', 'Copy to…', 'Move to…', 'Delete']);
    await expect(row(page, 'plan (Working Copy).docx')).toHaveCount(0);
    // In Swedish.
    const t = state({ extraNodes: CHECKED_OUT });
    await mockBackend(page, t);
    await page.goto('/browse/lib?sel=plan');
    await setLanguage(page, 'Svenska');
    await expect(details(page).locator('.checkout-link')).toHaveText('Arbetskopia: plan (Working Copy).docx');
    releasedElsewhere(t, 'plan-wc');
    await panelAction(page, 'Avbryt utcheckning');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Avbryt utcheckning' }).click();
    await expect(svNotices(page).getByRole('alert')).toHaveText(
      '”plan.docx” är inte längre utcheckat: det har checkats in, eller så har utcheckningen avbrutits. Vyn har uppdaterats.',
    );
  });

  test('a working copy whose original was deleted: check in fails, its notice offers Delete working copy without claiming the deletion', async ({ page }) => {
    // DELETE of a checked-out original succeeds (ACS 26.1) and leaves its working copy behind.
    const s = state({ extraNodes: CHECKED_OUT.filter((n) => n.id !== 'plan') });
    await login(page, s, '/browse/lib?sel=plan-wc');
    // Not offered up front: an empty link lookup does not prove the original deleted.
    await expect.poll(() => panelMenuItems(page)).toEqual(['Check in', 'Cancel check-out']);
    await panelAction(page, 'Check in');
    await dialog(page).getByRole('button', { name: 'Check in' }).click();
    const alertNotice = notices(page).getByRole('alert');
    await expect(alertNotice.locator('p')).toHaveText(`${UNKNOWN} If the original of “plan (Working Copy).docx” has been deleted, you can delete this working copy.`);
    await expect(details(page).locator('.working-copy-badge')).toHaveText('Working copy');
    await expect.poll(() => panelMenuItems(page)).toEqual(['Check in', 'Cancel check-out']);
    await alertNotice.getByRole('button', { name: 'Delete working copy' }).click();
    const alert = page.getByRole('alertdialog');
    await expect(alert.getByRole('heading')).toHaveText('Delete the working copy “plan (Working Copy).docx”?');
    // Changed from "Its original no longer exists. …": an empty link lookup does not prove the deletion.
    await expect(alert.locator('p')).toHaveText('The working copy and all changes made in it are deleted for good; it does not go to the trashcan.');
    await expect(alert.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await check(page);
    // Busy until the repository answered: no second request, no Cancel.
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route((url) => url.pathname.endsWith('/nodes/plan-wc'), async (route) => {
      if (route.request().method() === 'DELETE') await held;
      await route.fallback();
    });
    await alert.getByRole('button', { name: 'Delete working copy' }).click();
    await expect(alert.getByRole('button', { name: 'Delete working copy' })).toBeDisabled();
    await expect(alert.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    release();
    await expect(notices(page).getByRole('status').locator('.notice').last()).toHaveText('The working copy “plan (Working Copy).docx” was deleted.');
    expect(s.writes!.filter((w) => w.method === 'DELETE')).toEqual([
      expect.objectContaining({ path: '/repository/api/-default-/public/alfresco/versions/1/nodes/plan-wc' }),
    ]);
    // The notice that offered it is gone, with its button.
    await expect(notices(page).getByRole('alert')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Delete working copy' })).toHaveCount(0);
    await expect(row(page, 'plan (Working Copy).docx')).toHaveCount(0);
    await expect(page).not.toHaveURL(/sel=/);
    // Its owner without delete on it: the reason, no way to delete.
    const t = state({ extraNodes: [{ ...CHECKED_OUT[1], workingCopyOwner: 'cora' }] });
    await mockBackend(page, t);
    await page.evaluate(() => localStorage.clear());
    await page.goto('/browse/lib?sel=plan-wc');
    await signIn(page, 'cora');
    await panelAction(page, 'Cancel check-out');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel check-out' }).click();
    await expect(notices(page).getByRole('alert')).toHaveText(UNKNOWN);
    await expect(notices(page).getByRole('button', { name: 'Delete working copy' })).toHaveCount(0);
  });

  test('original unreadable: no Delete working copy offered, Check in refused with the permission text', async ({ page }) => {
    // ACS 26.1 leaves an unreadable original out of the lookup (200, empty); check-in and DELETE are 403.
    const s = state({
      extraNodes: [{ ...CHECKED_OUT[0], parentId: 'beta', lockOwner: 'cora' }, { ...CHECKED_OUT[1], workingCopyOwner: 'cora' }],
      unreadable: ['plan'],
      ops: { 'plan-wc': ['update', 'delete'] },
    });
    await mockBackend(page, s);
    await page.goto('/browse/lib?sel=plan-wc');
    await signIn(page, 'cora');
    await expect(details(page).locator('.working-copy-badge')).toHaveText('Working copy');
    await expect.poll(() => panelMenuItems(page)).toEqual(['Check in', 'Cancel check-out']);
    await openMenu(page, 'plan (Working Copy).docx');
    await expect(menuItems(page)).toHaveText(['View', 'Download', 'Check in', 'Cancel check-out']);
    await page.keyboard.press('Escape');
    await panelAction(page, 'Check in');
    await dialog(page).getByRole('button', { name: 'Check in' }).click();
    await expect(notices(page).getByRole('alert')).toHaveText('You are not allowed to change “plan (Working Copy).docx” (any more). The view has been updated.');
    await expect(notices(page).getByRole('button', { name: 'Delete working copy' })).toHaveCount(0);
    expect(node(s, 'plan')).toMatchObject({ checkedOut: true });
    expect(s.writes!.some((w) => w.method === 'DELETE')).toBe(false);
  });

  test('a lost answer (500) to a check-in or cancel that went through is reported as done', async ({ page }) => {
    const s = state({ cmisLostAnswers: { checkIn: 500, cancelCheckOut: 500 } });
    await login(page, s, '/browse/lib?sel=report');
    await panelAction(page, 'Check out');
    await dialog(page).getByRole('button', { name: 'Check out' }).click();
    let copy = copyOf(s, 'report')!;
    await page.goto(`/browse/lib?sel=${copy.id}`);
    await panelAction(page, 'Check in');
    await dialog(page).getByRole('button', { name: 'Check in' }).click();
    await expect(notices(page).getByRole('status').locator('.notice').last()).toHaveText('Version 1.3 of “report.pdf” was checked in.');
    await expect(notices(page).getByRole('alert')).toHaveCount(0);
    await expect(page).toHaveURL(/sel=report$/);
    await expect(details(page).locator('.lock-badge')).toHaveCount(0);

    // Keep it checked out: the second check-out follows.
    await panelAction(page, 'Check out');
    await dialog(page).getByRole('button', { name: 'Check out' }).click();
    copy = copyOf(s, 'report')!;
    await page.goto(`/document/${copy.id}`);
    await panelAction(page, 'Check in');
    await choose(page, 'Keep it checked out');
    await dialog(page).getByRole('button', { name: 'Check in' }).click();
    await expect(notices(page).getByRole('status').locator('.notice').last()).toHaveText('Version 1.4 of “report.pdf” was checked in. It is still checked out to you.');
    const again = copyOf(s, 'report')!;
    expect(again.id).not.toBe(copy.id);
    await expect(page).toHaveURL(new RegExp(`/document/${again.id}$`));

    // Cancel, from the working copy.
    await panelAction(page, 'Cancel check-out');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel check-out' }).click();
    await expect(notices(page).getByRole('status').locator('.notice').last()).toHaveText('The check-out of “report.pdf” was cancelled.');
    await expect(page).toHaveURL(/\/document\/report$/);
    expect(copyOf(s, 'report')).toBeUndefined();
    await expect(notices(page).getByRole('alert')).toHaveCount(0);

    // A 500 where nothing happened: the working copy is still there, but it may still be checked in: unknown.
    s.cmisLostAnswers = {};
    s.cmisFailures = { checkIn: 500 };
    await panelAction(page, 'Check out');
    await dialog(page).getByRole('button', { name: 'Check out' }).click();
    copy = copyOf(s, 'report')!;
    await page.goto(`/browse/lib?sel=${copy.id}`);
    await panelAction(page, 'Check in');
    await dialog(page).getByRole('button', { name: 'Check in' }).click();
    await expect(unknownNotice(page)).toHaveText(UNKNOWN);
    await expect(details(page).locator('.working-copy-badge')).toHaveText('Working copy');
  });

  test("check out answered with the original's properties: the working copy is looked up", async ({ page }) => {
    const s = state({ checkOutAnswer: 'original' });
    await login(page, s, '/browse/lib?sel=report');
    await panelAction(page, 'Check out');
    await dialog(page).getByRole('button', { name: 'Check out' }).click();
    const copy = copyOf(s, 'report')!;
    await expect(notices(page).getByRole('status')).toContainText('“report.pdf” is checked out. Edit the working copy “report (Working Copy).pdf” and check it in.');
    await notices(page).getByRole('button', { name: 'Open working copy' }).click();
    await expect(page).toHaveURL(new RegExp(`/document/${copy.id}$`));
    // None to be found: checked out, without the button.
    const t = state({ checkOutAnswer: 'originalNoCopy' });
    await mockBackend(page, t);
    await page.goto('/browse/lib?sel=report');
    await panelAction(page, 'Check out');
    await dialog(page).getByRole('button', { name: 'Check out' }).click();
    await expect(notices(page).getByRole('status').locator('.notice').last()).toHaveText('“report.pdf” is checked out. Its working copy could not be found yet; the view has been updated.');
    await expect(notices(page).getByRole('button', { name: 'Open working copy' })).toHaveCount(0);
    await expect(details(page).locator('.lock-badge')).toHaveText('Checked out by you');
  });

  test('a folder with a checked-out document is deleted with it (ACS 26.1: 204), and Undo brings both back', async ({ page }) => {
    const s = state({
      extraNodes: [dir('proj', 'Project', 'lib'), ...CHECKED_OUT.map((n) => ({ ...n, parentId: 'proj' }))],
    });
    await login(page, s, '/browse/lib?sel=proj');
    await panelAction(page, 'Delete');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
    await expect(notices(page).getByRole('status').locator('.notice').last()).toContainText('“Project” was moved to the trashcan.');
    expect(s.nodes!.some((n) => n.id === 'plan' || n.id === 'plan-wc')).toBe(false);
    await notices(page).getByRole('button', { name: 'Undo' }).click();
    await expect(notices(page).getByRole('status').locator('.notice').last()).toContainText('“Project” was restored.');
    expect(node(s, 'plan')).toMatchObject({ checkedOut: true });
    expect(node(s, 'plan-wc')).toMatchObject({ workingCopyOf: 'plan' });
    // Delete stays hidden on the checked-out original itself.
    await page.goto('/browse/proj?sel=plan');
    await expect.poll(() => panelMenuItems(page)).toEqual(['Cancel check-out', 'Copy to…']);
  });

  test("comments on a locked document: only the holder of a write lock may add them", async ({ page }) => {
    const s = state();
    // minutes.docx: write-locked by carl.
    await login(page, s, '/browse/lib?sel=minutes');
    await details(page).getByRole('tab', { name: /Comments/ }).click();
    await expect(details(page).getByRole('tabpanel')).toContainText('You may read the comments but not add any.');
    await expect(details(page).getByRole('tabpanel').getByRole('textbox')).toHaveCount(0);
    // Under the own write lock the box is there, and the comment is saved.
    await page.goto('/browse/lib?sel=report');
    await panelAction(page, 'Check out');
    await choose(page, /^Lock only/);
    await dialog(page).getByRole('button', { name: 'Check out' }).click();
    await expect(details(page).locator('.lock-badge')).toHaveText('Locked by you');
    await details(page).getByRole('tab', { name: /Comments/ }).click();
    await details(page).getByRole('textbox', { name: 'Add a comment' }).fill('Under my lock');
    await details(page).getByRole('button', { name: 'Add comment' }).click();
    await expect(details(page).locator('.comment-list > li').first()).toContainText('Under my lock');
  });
});

test.describe('lost answers', () => {
  const lastStatus = (page: Page) => notices(page).getByRole('status').locator('.notice').last();
  const answer = (status: number) => ({ status, contentType: 'application/json', body: JSON.stringify({ error: { statusCode: status } }) });
  /** report.pdf checked out with a working copy by the signed-in user; the page then selects the copy. */
  async function checkOutReport(page: Page, s: MockState) {
    await login(page, s, '/browse/lib?sel=report');
    return checkOutAgain(page, s);
  }
  /** The same, signed in already. */
  async function checkOutAgain(page: Page, s: MockState) {
    await page.goto('/browse/lib?sel=report');
    await panelAction(page, 'Check out');
    await dialog(page).getByRole('button', { name: 'Check out' }).click();
    await expect(details(page).locator('.lock-badge')).toHaveText('Checked out by you');
    const copy = copyOf(s, 'report')!;
    await page.goto(`/browse/lib?sel=${copy.id}`);
    await expect(details(page).locator('.checkout-link')).toHaveText('Original: report.pdf');
    return copy;
  }
  /** GET of the node goes to `handle` (the re-read after a lost answer); other methods to the mock. */
  const onGet = (page: Page, id: string, handle: (route: Route) => Promise<void>) =>
    page.route((url) => url.pathname.endsWith(`/nodes/${id}`), (route) => (route.request().method() === 'GET' ? handle(route) : route.fallback()));
  const hold = () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    return { held, release };
  };

  test('check in: busy until the outcome is known, one request and one notice', async ({ page }) => {
    const s = state({ cmisLostAnswers: { checkIn: 500 } });
    await checkOutReport(page, s);
    await panelAction(page, 'Check in');
    const { held, release } = hold();
    await onGet(page, copyOf(s, 'report')!.id, async (route) => {
      await held;
      await route.fallback();
    });
    await dialog(page).getByRole('button', { name: 'Check in' }).click();
    await expect(dialog(page).getByRole('button', { name: 'Check in' })).toBeDisabled();
    await expect(dialog(page).getByRole('button', { name: 'Cancel' })).toBeDisabled();
    // Pending, not disabled: focus stays on it (a disabled button would drop focus to the page body).
    await expect(dialog(page).getByRole('button', { name: 'Check in' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeVisible();
    release();
    await expect(lastStatus(page)).toHaveText('Version 1.3 of “report.pdf” was checked in.');
    await expect(dialog(page)).toHaveCount(0);
    await expect(notices(page).getByRole('status').locator('.notice')).toHaveCount(1);
    expect(cmisWrites(s).filter((w) => w.cmisaction === 'checkIn')).toHaveLength(1);
  });

  test('check in done, the link to the original still loading on the working copy page: success, to the folder', async ({ page }) => {
    const s = state({ cmisLostAnswers: { checkIn: 500 } });
    const copy = await checkOutReport(page, s);
    // The original is never known: its lookup does not answer.
    await page.route((url) => url.pathname.endsWith(`/nodes/${copy.id}/targets`), () => {});
    await page.goto(`/document/${copy.id}`);
    await panelAction(page, 'Check in');
    await dialog(page).getByRole('button', { name: 'Check in' }).click();
    await expect(lastStatus(page)).toHaveText('“report (Working Copy).pdf” was checked in.');
    await expect(page).toHaveURL(/\/browse\/lib$/);
    await expect(notices(page).getByRole('alert')).toHaveCount(0);
    expect(copyOf(s, 'report')).toBeUndefined();
    expect(historyOf(s, node(s, 'report'))[0]).toMatchObject({ label: '1.3' });
  });

  test('cancel done, the original unknown (its lookup fails): success, to the folder', async ({ page }) => {
    const s = state({ cmisLostAnswers: { cancelCheckOut: 500 } });
    const copy = await checkOutReport(page, s);
    await page.route((url) => url.pathname.endsWith(`/nodes/${copy.id}/targets`), (route) => route.fulfill(answer(500)));
    await page.goto(`/document/${copy.id}`);
    await panelAction(page, 'Cancel check-out');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel check-out' }).click();
    await expect(lastStatus(page)).toHaveText('The check-out of “report (Working Copy).pdf” was cancelled.');
    await expect(page).toHaveURL(/\/browse\/lib$/);
    await expect(notices(page).getByRole('alert')).toHaveCount(0);
    expect(copyOf(s, 'report')).toBeUndefined();
  });

  test('check in: the re-read of the working copy does not answer either: the result is unknown', async ({ page }) => {
    const s = state({ cmisLostAnswers: { checkIn: 500 } });
    const copy = await checkOutReport(page, s);
    await panelAction(page, 'Check in');
    await onGet(page, copy.id, (route) => route.fulfill(answer(503)));
    await dialog(page).getByRole('button', { name: 'Check in' }).click();
    await expect(unknownNotice(page)).toHaveText(UNKNOWN);
    await expect(dialog(page)).toHaveCount(0);
    await expect(notices(page).getByRole('status').locator('.notice')).toHaveCount(0);
  });

  test('cancel: busy until the outcome is known; the re-read does not answer: the result is unknown', async ({ page }) => {
    const s = state({ cmisLostAnswers: { cancelCheckOut: 500 } });
    const copy = await checkOutReport(page, s);
    await panelAction(page, 'Cancel check-out');
    const alert = page.getByRole('alertdialog');
    const { held, release } = hold();
    await onGet(page, copy.id, async (route) => {
      await held;
      await route.fulfill(answer(503));
    });
    await alert.getByRole('button', { name: 'Cancel check-out' }).click();
    await expect(alert.getByRole('button', { name: 'Cancel check-out' })).toBeDisabled();
    await expect(alert.getByRole('button', { name: 'Cancel check-out' })).toBeFocused();
    await expect(alert.getByRole('button', { name: 'Keep checked out' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(alert).toBeVisible();
    release();
    await expect(unknownNotice(page)).toHaveText(UNKNOWN);
    await expect(alert).toHaveCount(0);
    await expect(notices(page).getByRole('status').locator('.notice')).toHaveCount(0);
    expect(cmisWrites(s).filter((w) => w.cmisaction === 'cancelCheckOut')).toHaveLength(1);
  });

  test('cancel: a 500 where nothing happened (the working copy is still there) is unknown, never a failure', async ({ page }) => {
    const s = state({ cmisFailures: { cancelCheckOut: 500 } });
    await checkOutReport(page, s);
    await panelAction(page, 'Cancel check-out');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel check-out' }).click();
    await expect(unknownNotice(page)).toHaveText(UNKNOWN);
    await expect(notices(page).getByRole('button', { name: 'Delete working copy' })).toHaveCount(0);
    await expect(details(page).locator('.working-copy-badge')).toHaveText('Working copy');
    expect(copyOf(s, 'report')).toBeDefined();
  });

  test('a 5xx while the original is unreadable: the notice never claims it deleted; the repository refuses the delete', async ({ page }) => {
    const s = state({
      extraNodes: [{ ...CHECKED_OUT[0], parentId: 'beta', lockOwner: 'cora' }, { ...CHECKED_OUT[1], workingCopyOwner: 'cora' }],
      unreadable: ['plan'],
      ops: { 'plan-wc': ['update', 'delete'] },
      cmisFailures: { checkIn: 500 },
    });
    await mockBackend(page, s);
    await page.goto('/browse/lib?sel=plan-wc');
    await signIn(page, 'cora');
    await panelAction(page, 'Check in');
    await dialog(page).getByRole('button', { name: 'Check in' }).click();
    const notice = notices(page).getByRole('alert');
    await expect(notice.locator('p')).toHaveText(`${UNKNOWN} If the original of “plan (Working Copy).docx” has been deleted, you can delete this working copy.`);
    await notice.getByRole('button', { name: 'Delete working copy' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete working copy' }).click();
    await expect(notices(page).getByRole('alert').last()).toHaveText('You are not allowed to change “plan (Working Copy).docx” (any more). The view has been updated.');
    expect(node(s, 'plan-wc')).toBeDefined();
    expect(node(s, 'plan')).toMatchObject({ checkedOut: true });
  });

  test('keep it checked out: the second check-out went through but its answer was lost', async ({ page }) => {
    const s = state();
    const copy = await checkOutReport(page, s);
    await panelAction(page, 'Check in');
    await choose(page, 'Keep it checked out');
    s.cmisLostAnswers = { checkOut: 500 };
    await dialog(page).getByRole('button', { name: 'Check in' }).click();
    // The original reads as checked out again: a success, and the view follows the new working copy.
    await expect(lastStatus(page)).toHaveText('Version 1.3 of “report.pdf” was checked in. It is still checked out to you.');
    await expect(notices(page).getByRole('alert')).toHaveCount(0);
    const again = copyOf(s, 'report')!;
    expect(again.id).not.toBe(copy.id);
    await expect(page).toHaveURL(new RegExp(`sel=${again.id}$`));

    // The original cannot be read afterwards either: the check-in is done, whether it is checked out again is unknown.
    await panelAction(page, 'Check in');
    await choose(page, 'Keep it checked out');
    await onGet(page, 'report', (route) => route.fulfill(answer(503)));
    await dialog(page).getByRole('button', { name: 'Check in' }).click();
    // Changed from the "did not answer" text, which made the confirmed check-in look lost.
    await expect(unknownNotice(page)).toHaveText(keepUnknown('1.4'));
    await expect(dialog(page)).toHaveCount(0);
  });

  test('the repository finishes after the re-read: unknown, never "could not be saved", and it does complete', async ({ page }) => {
    const s = state();
    let copy = await checkOutReport(page, s);
    await panelAction(page, 'Check in');
    s.cmisLateAnswers = { checkIn: 504 };
    await dialog(page).getByRole('button', { name: 'Check in' }).click();
    await expect(unknownNotice(page)).toHaveText(UNKNOWN);
    await expect(notices(page).getByRole('status').locator('.notice')).toHaveCount(0);
    expect(cmisWrites(s).filter((w) => w.cmisaction === 'checkIn')).toHaveLength(1);
    expect(copyOf(s, 'report')).toBeUndefined();
    expect(historyOf(s, node(s, 'report'))[0]).toMatchObject({ label: '1.3' });

    // Cancel, the same.
    s.cmisLateAnswers = {};
    copy = await checkOutAgain(page, s);
    await panelAction(page, 'Cancel check-out');
    s.cmisLateAnswers = { cancelCheckOut: 504 };
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel check-out' }).click();
    await expect(unknownNotice(page)).toHaveText(UNKNOWN);
    await expect(notices(page).getByRole('status').locator('.notice')).toHaveCount(0);
    expect(s.nodes!.some((n) => n.id === copy.id)).toBe(false);
  });

  test('unknown, but the working copy turns out gone: the notice opens the original; a selection of it moves there', async ({ page }) => {
    const s = state({ cmisLostAnswers: { checkIn: 500 } });
    let copy = await checkOutReport(page, s);
    // On the working copy's page: only the re-read fails.
    await page.goto(`/document/${copy.id}`);
    await expect(main(page).locator('.checkout-link')).toHaveText('Original: report.pdf');
    let first = true;
    await onGet(page, copy.id, (route) => (first ? ((first = false), route.fulfill(answer(503))) : route.fallback()));
    await panelAction(page, 'Check in');
    await dialog(page).getByRole('button', { name: 'Check in' }).click();
    await expect(unknownNotice(page)).toHaveText(UNKNOWN);
    await notices(page).getByRole('button', { name: 'Open the original' }).click();
    await expect(page).toHaveURL(/\/document\/report$/);
    await expect(main(page).getByRole('heading', { name: 'report.pdf' })).toBeVisible();

    // In the list with the working copy selected: the selection moves to the original.
    copy = await checkOutAgain(page, s);
    await panelAction(page, 'Check in');
    first = true;
    await onGet(page, copy.id, (route) => (first ? ((first = false), route.fulfill(answer(503))) : route.fallback()));
    await dialog(page).getByRole('button', { name: 'Check in' }).click();
    await expect(unknownNotice(page)).toHaveText(UNKNOWN);
    await expect(page).toHaveURL(/sel=report$/);
    await expect(details(page).getByRole('heading', { level: 3 })).toHaveText('report.pdf');
  });

  test('keep it checked out: the second step lost, and the document is now checked out by someone else: unknown', async ({ page }) => {
    const s = state();
    await checkOutReport(page, s);
    await panelAction(page, 'Check in');
    await choose(page, 'Keep it checked out');
    // The check-out answers 500; meanwhile carl checked the document out.
    await page.route((url) => url.pathname.endsWith('/cmis/versions/1.1/browser/root'), (route) => {
      if (!route.request().postData()?.includes('checkOut')) return route.fallback();
      Object.assign(node(s, 'report'), { locked: true, lockOwner: 'carl', lockType: 'READ_ONLY_LOCK', checkedOut: true });
      s.nodes!.push(file('report-carl', 'report (Working Copy).pdf', 'lib', { mime: 'application/pdf', size: 10, version: '1.0', workingCopyOf: 'report', workingCopyOwner: 'carl', creator: 'carl' }));
      return route.fulfill(answer(500));
    });
    await dialog(page).getByRole('button', { name: 'Check in' }).click();
    // Changed from the "did not answer" text: the check-in was confirmed, only the second step is unknown.
    await expect(unknownNotice(page)).toHaveText(keepUnknown('1.3'));
    await expect(notices(page).getByRole('status').locator('.notice')).toHaveCount(0);
    await expect(page).toHaveURL(/sel=report$/);
  });

  test('delete working copy: a lost answer to a delete that went through is a success; one that did not is unknown', async ({ page }) => {
    const s = state({ extraNodes: CHECKED_OUT.filter((n) => n.id !== 'plan') });
    await login(page, s, '/browse/lib?sel=plan-wc');
    const deleteFromNotice = async (done: boolean) => {
      await panelAction(page, 'Check in');
      await dialog(page).getByRole('button', { name: 'Check in' }).click();
      await notices(page).getByRole('alert').getByRole('button', { name: 'Delete working copy' }).click();
      await page.route((url) => url.pathname.endsWith('/nodes/plan-wc'), (route) => {
        if (route.request().method() !== 'DELETE') return route.fallback();
        if (done) s.nodes!.splice(s.nodes!.indexOf(node(s, 'plan-wc')), 1);
        return route.fulfill(answer(500));
      });
      await page.getByRole('alertdialog').getByRole('button', { name: 'Delete working copy' }).click();
    };
    await deleteFromNotice(false);
    await expect(notices(page).getByRole('alert').last().locator('p')).toHaveText(UNKNOWN);
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await page.unrouteAll({ behavior: 'wait' });
    await mockBackend(page, s);
    await page.goto('/browse/lib?sel=plan-wc');
    await deleteFromNotice(true);
    await expect(lastStatus(page)).toHaveText('The working copy “plan (Working Copy).docx” was deleted.');
    await expect(notices(page).getByRole('alert')).toHaveCount(0);
    await expect(row(page, 'plan (Working Copy).docx')).toHaveCount(0);
    await expect(page).not.toHaveURL(/sel=/);
  });
});

test.describe('focus once the view has settled', () => {
  const answer500 = { status: 500, contentType: 'application/json', body: JSON.stringify({ error: { statusCode: 500 } }) };
  /**
   * A slower page, as on the real stack: there the dialog's unmount (and react-aria lifting `inert` from the
   * page) can come after the host's first focus attempt, and focus was left on the page body.
   */
  const slowCpu = async (page: Page) => (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: 4 });
  /** Reached by Tab and pressed with Enter, or clicked. */
  const press = async (page: Page, button: Locator, how: 'keyboard' | 'pointer') => {
    if (how === 'pointer') return button.click();
    await tabTo(page, button);
    await page.keyboard.press('Enter');
  };
  /** Focus is on `target` and stays there once the view has settled; never on the page body. */
  async function settledOn(page: Page, target: Locator) {
    await expect(target).toBeFocused();
    await page.waitForTimeout(1000);
    expect(await page.evaluate(() => document.activeElement !== document.body && !!document.activeElement?.isConnected)).toBe(true);
    await expect(target).toBeFocused();
  }
  async function workingCopySelected(page: Page, s: MockState) {
    await login(page, s, '/browse/lib?sel=report');
    await panelAction(page, 'Check out');
    await dialog(page).getByRole('button', { name: 'Check out' }).click();
    await expect(details(page).locator('.lock-badge')).toHaveText('Checked out by you');
    const copy = copyOf(s, 'report')!;
    await page.goto(`/browse/lib?sel=${copy.id}`);
    await expect(details(page).locator('.checkout-link')).toHaveText('Original: report.pdf');
    return copy;
  }

  for (const how of ['keyboard', 'pointer'] as const) {
    test(`${how}: cancel check-out of a working copy selected in browse ends on the original's row`, async ({ page }) => {
      const s = state();
      await workingCopySelected(page, s);
      await slowCpu(page);
      await chooseInPanel(page, 'Cancel check-out', how);
      await press(page, page.getByRole('alertdialog').getByRole('button', { name: 'Cancel check-out' }), how);
      await expect(notices(page).getByRole('status')).toHaveText('The check-out of “report.pdf” was cancelled.');
      await expect(page).toHaveURL(/sel=report$/);
      await expect(rowNames(page).filter({ hasText: 'Working Copy' })).toHaveCount(0);
      await settledOn(page, row(page, 'report.pdf'));
    });

    for (const action of ['Check in', 'Cancel check-out']) {
      test(`${how}: ${action} of a working copy no longer checked out (CMIS 404) ends on the original's row`, async ({ page }) => {
        const s = state({ extraNodes: CHECKED_OUT });
        await login(page, s, '/browse/lib?sel=plan-wc');
        await expect(details(page).locator('.checkout-link')).toHaveText('Original: plan.docx');
        releasedElsewhere(s, 'plan-wc');
        await slowCpu(page);
        await chooseInPanel(page, action, how);
        await press(page, dialog(page).getByRole('button', { name: action }), how);
        await expect(notices(page).getByRole('alert')).toContainText('“plan.docx” is no longer checked out');
        await expect(page).toHaveURL(/sel=plan$/);
        await expect(row(page, 'plan (Working Copy).docx')).toHaveCount(0);
        await settledOn(page, row(page, 'plan.docx'));
      });
    }

    test(`${how}: delete working copy answered 500, not done, ends on its row, still selected`, async ({ page }) => {
      const s = state({ extraNodes: CHECKED_OUT.filter((n) => n.id !== 'plan') });
      await login(page, s, '/browse/lib?sel=plan-wc');
      await panelAction(page, 'Check in');
      await dialog(page).getByRole('button', { name: 'Check in' }).click();
      await page.route((url) => url.pathname.endsWith('/nodes/plan-wc'), (route) =>
        route.request().method() === 'DELETE' ? route.fulfill(answer500) : route.fallback());
      await slowCpu(page);
      await press(page, notices(page).getByRole('alert').getByRole('button', { name: 'Delete working copy' }), how);
      await press(page, page.getByRole('alertdialog').getByRole('button', { name: 'Delete working copy' }), how);
      await expect(notices(page).getByRole('alert').last().locator('p')).toHaveText(UNKNOWN);
      await expect(page.getByRole('alertdialog')).toHaveCount(0);
      expect(node(s, 'plan-wc')).toBeDefined();
      await expect(page).toHaveURL(/sel=plan-wc$/);
      await settledOn(page, row(page, 'plan (Working Copy).docx'));
    });
  }

  test('focus moved to a text field or into another dialog before the view settled stays there', async ({ page }) => {
    const s = state();
    await workingCopySelected(page, s);
    // The folder's lists answer only when released: the view has not settled.
    const holdLists = async () => {
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      const lists = (url: URL) => url.pathname.endsWith('/nodes/lib/children');
      const handler = async (route: Route) => {
        await held;
        await route.fallback();
      };
      await page.route(lists, handler);
      return () => (release(), page.unroute(lists, handler));
    };
    let release = await holdLists();
    await panelAction(page, 'Cancel check-out');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel check-out' }).click();
    await expect(notices(page).getByRole('status')).toHaveText('The check-out of “report.pdf” was cancelled.');
    await expect(row(page, 'report.pdf')).toBeFocused();
    const search = page.getByRole('banner').getByRole('searchbox');
    await search.click();
    await page.keyboard.type('plan');
    await release();
    await expect(rowNames(page).filter({ hasText: 'Working Copy' })).toHaveCount(0);
    await settledOn(page, search);
    await expect(search).toHaveValue('plan');

    // Another dialog opened meanwhile keeps focus in it.
    await page.goto('/browse/lib?sel=report');
    await panelAction(page, 'Check out');
    await dialog(page).getByRole('button', { name: 'Check out' }).click();
    await expect(details(page).locator('.lock-badge')).toHaveText('Checked out by you');
    await page.goto(`/browse/lib?sel=${copyOf(s, 'report')!.id}`);
    await expect(details(page).locator('.checkout-link')).toHaveText('Original: report.pdf');
    release = await holdLists();
    await panelAction(page, 'Cancel check-out');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel check-out' }).click();
    await expect(notices(page).getByRole('status').locator('.notice').last()).toHaveText('The check-out of “report.pdf” was cancelled.');
    await main(page).getByRole('button', { name: 'Create' }).click();
    await page.getByRole('menuitem', { name: 'New folder' }).click();
    const name = dialog(page).getByRole('textbox', { name: 'Name' });
    await expect(name).toBeFocused();
    await release();
    await expect(rowNames(page).filter({ hasText: 'Working Copy' })).toHaveCount(0);
    await settledOn(page, name);
  });
});

test('a list does not read the other half of each check-out until a row menu opens', async ({ page }) => {
  const s = state({ extraNodes: CHECKED_OUT });
  const targets: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/targets')) targets.push(new URL(r.url()).pathname);
  });
  await login(page, s, '/browse/lib');
  await expect(row(page, 'plan (Working Copy).docx')).toBeVisible();
  await expect(row(page, 'plan.docx').locator('.lock-badge')).toContainText('Checked out by Carl Creator');
  expect(targets).toEqual([]);
  await openMenu(page, 'plan.docx');
  await expect(menuItems(page)).toHaveText(['View', 'Download', 'Cancel check-out', 'Copy to…']);
  expect(targets).toEqual(['/repository/api/-default-/public/alfresco/versions/1/nodes/plan/targets']);
  await check(page);
});

test('search: badges on the hits, the link in the details', async ({ page }) => {
  const s = state({ extraNodes: CHECKED_OUT });
  await login(page, s, '/search?q=plan');
  const hits = main(page).locator('.hit');
  await expect(hits).toHaveCount(2);
  const original = hits.filter({ hasText: 'plan.docx' });
  const copy = hits.filter({ hasText: 'plan (Working Copy).docx' });
  await expect(original.locator('.lock-badge')).toHaveText('Checked outChecked out by Carl Creator');
  await expect(copy.locator('.working-copy-badge')).toHaveText('Working copy');
  await check(page);
  await copy.click();
  await expect(details(page).locator('.working-copy-badge')).toHaveText('Working copy');
  await expect(details(page).locator('.checkout-link')).toHaveText('Original: plan.docx');
  await details(page).getByRole('link', { name: 'plan.docx' }).click();
  await expect(page).toHaveURL(/sel=plan$/);
  await expect(details(page).locator('.lock-badge')).toHaveText('Checked out by Carl Creator');
  await expect(details(page).locator('.checkout-link')).toHaveText('Working copy: plan (Working Copy).docx');
});

test('keyboard only: check out with a working copy, open it, check it in', async ({ page }) => {
  const s = state();
  await login(page, s, '/browse/lib?sel=report');
  await chooseInPanel(page, 'Check out', 'keyboard');
  // The preselected choice has focus; the arrow keys change it, Tab goes on to the buttons.
  await expect(dialog(page).getByRole('radio', { name: /Lock and create a working copy/ })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(dialog(page).getByRole('radio', { name: /Lock only/ })).toBeChecked();
  await page.keyboard.press('ArrowDown');
  await expect(dialog(page).getByRole('radio', { name: /Lock and create a working copy/ })).toBeChecked();
  await tabTo(page, dialog(page).getByRole('button', { name: 'Check out' }));
  await page.keyboard.press('Enter');
  await expect(notices(page).getByRole('status')).toContainText('is checked out');
  const link = details(page).getByRole('link', { name: 'report (Working Copy).pdf' });
  await tabTo(page, link);
  await page.keyboard.press('Enter');
  await expect(details(page).locator('.working-copy-badge')).toHaveText('Working copy');
  await chooseInPanel(page, 'Check in', 'keyboard');
  await expect(dialog(page).getByLabel('File')).toBeFocused();
  await tabTo(page, dialog(page).getByRole('textbox', { name: 'Comment' }));
  await page.keyboard.type('By keyboard');
  await tabTo(page, dialog(page).getByRole('button', { name: 'Check in' }));
  await page.keyboard.press('Enter');
  await expect(notices(page).getByRole('status').locator('.notice').last()).toHaveText('Version 1.3 of “report.pdf” was checked in.');
  await expect(page).toHaveURL(/sel=report$/);
  // Focus is not lost to the page body: it lands on the original's row once the dialog has closed (the
  // dialog host waits a task and a frame for that; the notice and the address come first).
  await expect(table(page).locator('tr[data-key="report"]')).toBeFocused();
  expect(cmisWrites(s).at(-1)).toMatchObject({ cmisaction: 'checkIn', checkinComment: 'By keyboard', major: 'false' });
});

test('Swedish: dialog, working copy named in Swedish, badges and links', async ({ page }) => {
  const s = state();
  await login(page, s, '/browse/lib?sel=report');
  await setLanguage(page, 'Svenska');
  await panelAction(page, 'Checka ut');
  await expect(dialog(page).getByRole('heading')).toHaveText('Checka ut ”report.pdf”');
  await expect(dialog(page).getByRole('radiogroup', { name: 'Hur dokumentet checkas ut' }).getByRole('radio')).toHaveCount(2);
  await expect(dialog(page).getByRole('radio', { name: /Lås och skapa en arbetskopia/ })).toBeChecked();
  await expect(dialog(page)).toContainText('Ingen annan kan ändra dokumentet; du laddar upp nya versioner på dokumentet självt.');
  await dialog(page).getByRole('button', { name: 'Checka ut' }).click();
  await expect(svNotices(page).getByRole('status')).toContainText('”report.pdf” är utcheckat. Redigera arbetskopian ”report (Arbetskopia).pdf” och checka in den.');
  await expect(svNotices(page).getByRole('button', { name: 'Öppna arbetskopian' })).toBeVisible();
  await expect(details(page).locator('.lock-badge')).toHaveText('Utcheckad av dig');
  await expect(details(page).locator('.checkout-link')).toHaveText('Arbetskopia: report (Arbetskopia).pdf');
  await expect(row(page, 'report (Arbetskopia).pdf').locator('.working-copy-badge')).toHaveText('Arbetskopia');
  await expect.poll(() => panelMenuItems(page)).toEqual(['Avbryt utcheckning', 'Kopiera till…']);
  await details(page).getByRole('link', { name: 'report (Arbetskopia).pdf' }).click();
  await expect(details(page).locator('.checkout-link')).toHaveText('Original: report.pdf');
  await expect.poll(() => panelMenuItems(page)).toEqual(['Checka in', 'Avbryt utcheckning']);
  await panelAction(page, 'Checka in');
  await expect(dialog(page).getByRole('heading')).toHaveText('Checka in ”report.pdf”');
  await expect(dialog(page).getByRole('radiogroup', { name: 'Efter incheckningen' }).locator('.radio')).toHaveText(['Släpp dokumentet', 'Behåll det utcheckat']);
  await dialog(page).getByRole('button', { name: 'Avbryt' }).click();
  await panelAction(page, 'Avbryt utcheckning');
  await expect(page.getByRole('alertdialog')).toContainText('Arbetskopian tas bort och alla ändringar som gjorts i den går förlorade.');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Avbryt utcheckning' }).click();
  await expect(svNotices(page).getByRole('status').locator('.notice').last()).toHaveText('Utcheckningen av ”report.pdf” har avbrutits.');
  await panelAction(page, 'Checka ut');
  await choose(page, /Lås bara/);
  await dialog(page).getByRole('button', { name: 'Checka ut' }).click();
  await expect(details(page).locator('.lock-badge')).toHaveText('Låst av dig');
  await panelAction(page, 'Lås upp');
  await expect(svNotices(page).getByRole('status').locator('.notice').last()).toHaveText('”report.pdf” är upplåst.');
});
