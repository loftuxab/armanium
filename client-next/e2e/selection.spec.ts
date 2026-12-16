import { expect, test, type Page } from '@playwright/test';
import { axe, login, mockBackend, signIn, type MockState, setLanguage } from './helpers';

const main = (page: Page) => page.getByRole('main');
const table = (page: Page) => page.locator('table.doc-table');
const row = (page: Page, name: string) => table(page).getByRole('row', { name: new RegExp(name.replace('.', '\\.')) });
// The visible box of a checkbox (its input is visually hidden, as react-aria draws it).
const check = (page: Page, name: string) => row(page, name).locator('label.check');
const folderCheck = (page: Page, name: string) =>
  main(page).locator('.folder-grid > li').filter({ has: page.getByRole('link', { name, exact: true }) }).locator('label.check');
const rowNames = (page: Page) => table(page).getByRole('rowheader').locator('.doc-name-text');
const folderCards = (page: Page) => main(page).getByRole('region', { name: /^Folders/ }).getByRole('link');
const bar = (page: Page) => page.getByRole('group', { name: 'Actions for the checked items' });
const barButtons = (page: Page) => bar(page).getByRole('button');
const notices = (page: Page) => page.getByRole('region', { name: 'Notifications' });
const dialog = (page: Page) => page.getByRole('dialog').or(page.getByRole('alertdialog'));
const createButton = (page: Page) => main(page).getByRole('button', { name: 'Create' });

// react-aria's Mod+A: in headless Chromium it is Control+A even on macOS (Meta+A does nothing there).
const SELECT_ALL = 'Control+a';

const state = (extra: Partial<MockState> = {}): MockState => ({ expired: false, ...extra });
const writes = (s: MockState) => s.writes!.map((w) => `${w.method} ${w.path.replace('/repository/api/-default-/public/alfresco/versions/1', '')}`);

test.describe('checking items', () => {
  test('by mouse: checkboxes on rows and folder cards; the toolbar becomes the selection bar; Clear', async ({ page }) => {
    await login(page);
    await expect(bar(page)).toHaveCount(0);
    await check(page, 'report.pdf').click();
    await expect(bar(page)).toBeVisible();
    await expect(bar(page)).toContainText('1 selected');
    await expect(createButton(page)).toHaveCount(0);
    await check(page, 'budget.xlsx').click();
    await folderCheck(page, 'Alpha').click();
    await expect(bar(page)).toContainText('3 selected');
    await expect(row(page, 'report.pdf')).toHaveAttribute('aria-selected', 'true');
    // Checking is not the current item: the panel still shows the folder.
    await expect(page).toHaveURL(/\/browse\/lib$/);
    // Clicking a row while items are checked checks it too (react-aria's toggle behaviour).
    await row(page, 'deck.pptx').getByRole('rowheader').click();
    await expect(bar(page)).toContainText('4 selected');
    await bar(page).getByRole('button', { name: 'Select all 8' }).click();
    await expect(bar(page)).toContainText('8 selected');
    await expect(main(page).getByRole('checkbox', { name: 'Select Big' })).toBeChecked();
    await bar(page).getByRole('button', { name: 'Clear selection' }).click();
    await expect(bar(page)).toHaveCount(0);
    await expect(createButton(page)).toBeVisible();
    await expect(page.locator('#main :focus')).toHaveCount(1);
  });

  test('with nothing checked a click makes a row current; the header checkbox checks all loaded documents', async ({ page }) => {
    await login(page);
    await row(page, 'deck.pptx').getByRole('rowheader').click();
    await expect(page).toHaveURL(/\?sel=deck$/);
    await expect(bar(page)).toHaveCount(0);
    await table(page).getByRole('columnheader').locator('label.check').click();
    await expect(bar(page)).toContainText('5 selected');
    // The current item stays what it was.
    await expect(page).toHaveURL(/\?sel=deck$/);
    await expect(row(page, 'deck.pptx')).toHaveAttribute('data-current', 'true');
    // Programmatically too (WCAG 1.3.1), since aria-selected means checked.
    await expect(row(page, 'deck.pptx')).toHaveAttribute('aria-current', 'true');
    await expect(row(page, 'budget.xlsx')).not.toHaveAttribute('aria-current', /.*/);
  });

  test('by keyboard: Space, Shift+arrows, Ctrl+A, Escape; the bar comes right after the list', async ({ page }) => {
    await login(page);
    await row(page, 'budget.xlsx').getByRole('rowheader').click();
    await page.keyboard.press('Space');
    await expect(bar(page)).toContainText('1 selected');
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('Shift+ArrowDown');
    await expect(bar(page)).toContainText('3 selected');
    // A click focuses the cell; the arrows move that focus down.
    await expect(row(page, 'minutes.docx')).toHaveAttribute('data-focus-visible-within', 'true');
    await expect(row(page, 'deck.pptx')).toHaveAttribute('aria-selected', 'true');
    // The current item follows the focus.
    await expect(page).toHaveURL(/\?sel=minutes$/);
    await page.keyboard.press(SELECT_ALL);
    await expect(bar(page)).toContainText('5 selected');
    await page.keyboard.press('Tab');
    await expect(barButtons(page).first()).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Escape');
    await expect(bar(page)).toHaveCount(0);
    // Enter still opens.
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/document\//);
  });

  test('in the grid view: a card checkbox and Ctrl+A', async ({ page }) => {
    await login(page);
    await page.getByRole('button', { name: 'Grid view' }).click();
    const cards = page.locator('.doc-grid');
    await cards.getByRole('row', { name: /deck\.pptx/ }).locator('.doc-name').click();
    await expect(page).toHaveURL(/\?sel=deck$/);
    await expect(cards.getByRole('row', { name: /deck\.pptx/ })).toHaveAttribute('aria-current', 'true');
    await expect(cards.getByRole('row', { name: /photo\.png/ })).not.toHaveAttribute('aria-current', /.*/);
    await cards.getByRole('row', { name: /photo\.png/ }).locator('label.check').click();
    await expect(bar(page)).toContainText('1 selected');
    await cards.getByRole('row', { name: /photo\.png/ }).focus();
    await page.keyboard.press(SELECT_ALL);
    await expect(bar(page)).toContainText('5 selected');
  });

  test('opening another folder clears the selection', async ({ page }) => {
    await login(page);
    await check(page, 'report.pdf').click();
    await expect(bar(page)).toBeVisible();
    await folderCards(page).filter({ hasText: 'Alpha' }).click();
    await expect(page).toHaveURL(/\/browse\/alpha$/);
    await expect(bar(page)).toHaveCount(0);
    await page.goBack();
    await expect(rowNames(page)).toHaveCount(5);
    await expect(bar(page)).toHaveCount(0);
  });
});

test.describe('what the bar offers', () => {
  test('an action is offered only when every checked item allows it; the bar says what is left out', async ({ page }) => {
    await login(page);
    await check(page, 'report.pdf').click();
    await expect(bar(page).getByRole('button', { name: 'Delete' })).toBeVisible();
    // minutes.docx is locked by someone else.
    await check(page, 'minutes.docx').click();
    await expect(bar(page).getByRole('button', { name: 'Delete' })).toHaveCount(0);
    await expect(bar(page).getByRole('button', { name: 'Move to…' })).toHaveCount(0);
    await expect(bar(page)).toContainText('Move to…, Delete: not possible for 1 of the checked items (locked, or you may not change it).');
    await expect(bar(page).getByRole('button', { name: 'Copy to…' })).toBeVisible();
  });

  test('a consumer gets no change action; copy only since My Files takes it (no site to add to)', async ({ page }) => {
    await mockBackend(page, state());
    await page.goto('/browse/lib');
    await signIn(page, 'rita');
    await check(page, 'report.pdf').click();
    await expect(bar(page)).toContainText('1 selected');
    await expect(bar(page).getByRole('button', { name: 'Delete' })).toHaveCount(0);
    await expect(bar(page).getByRole('button', { name: /Move/ })).toHaveCount(0);
    await expect(bar(page).getByRole('button', { name: 'Copy to…' })).toBeVisible();
  });
});

test.describe('delete several', () => {
  test('one confirmation with the count, folders with their content; Undo restores all', async ({ page }) => {
    const s = state();
    await login(page, s);
    await check(page, 'budget.xlsx').click();
    await check(page, 'deck.pptx').click();
    await folderCheck(page, 'Beta').click();
    await bar(page).getByRole('button', { name: 'Delete' }).click();
    const confirm = page.getByRole('alertdialog');
    await expect(confirm.getByRole('heading')).toHaveText('Delete 3 items?');
    await expect(confirm).toContainText('folders with everything in them');
    await confirm.getByRole('button', { name: 'Delete' }).click();
    await expect(confirm).toHaveCount(0);
    await expect(rowNames(page)).toHaveText(['minutes.docx', 'photo.png', 'report.pdf']);
    await expect(folderCards(page)).toHaveText(['Alpha', 'Big']);
    await expect(bar(page)).toHaveCount(0);
    await expect(page.locator('#main :focus')).toHaveCount(1);
    const notice = notices(page).getByRole('status');
    await expect(notice).toContainText('3 items were moved to the trashcan.');
    expect(writes(s).sort()).toEqual(['DELETE /nodes/beta', 'DELETE /nodes/budget', 'DELETE /nodes/deck']);

    await notice.getByRole('button', { name: 'Undo' }).click();
    await expect(notice).toContainText('3 items were restored.');
    await expect(rowNames(page)).toHaveText(['budget.xlsx', 'deck.pptx', 'minutes.docx', 'photo.png', 'report.pdf']);
    await expect(folderCards(page)).toHaveText(['Alpha', 'Beta', 'Big']);
  });

  test('a partial failure is reported per item, as an alert; Undo restores what was deleted', async ({ page }) => {
    const s = state({ ops: {} });
    await login(page, s);
    await check(page, 'budget.xlsx').click();
    await check(page, 'deck.pptx').click();
    // Someone takes the permission away meanwhile.
    s.ops!.deck = [];
    await bar(page).getByRole('button', { name: 'Delete' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
    const alert = notices(page).getByRole('alert');
    await expect(alert).toContainText('“budget.xlsx” was moved to the trashcan. 1 failed: deck.pptx (not allowed).');
    await expect(rowNames(page)).toHaveText(['deck.pptx', 'minutes.docx', 'photo.png', 'report.pdf']);
    await alert.getByRole('button', { name: 'Undo' }).click();
    await expect(notices(page).getByRole('status')).toContainText('“budget.xlsx” was restored.');
    await expect(rowNames(page)).toHaveText(['budget.xlsx', 'deck.pptx', 'minutes.docx', 'photo.png', 'report.pdf']);
  });

  test('keyboard only: check, Tab to the bar, delete, focus stays in the list', async ({ page }) => {
    await login(page);
    await row(page, 'photo.png').getByRole('rowheader').click();
    await page.keyboard.press('Space');
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('Tab');
    await expect(barButtons(page).first()).toBeFocused();
    const del = bar(page).getByRole('button', { name: 'Delete' });
    while (!(await del.evaluate((el) => el === document.activeElement))) await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(rowNames(page)).toHaveText(['budget.xlsx', 'deck.pptx', 'minutes.docx']);
    await expect(page.locator('#main :is(.doc-row, .doc-card, .folder-card, h1):focus')).toHaveCount(1);
  });
});

for (const lang of ['en', 'sv'] as const) {
  test(`axe: the selection bar with a note (${lang})`, async ({ page }) => {
    await login(page);
    if (lang === 'sv') await setLanguage(page, 'Svenska');
    await check(page, 'report.pdf').click();
    await check(page, 'minutes.docx').click();
    await folderCheck(page, 'Alpha').click();
    await expect(main(page).getByRole('checkbox', { name: lang === 'sv' ? 'Markera Alpha' : 'Select Alpha' })).toBeChecked();
    await expect(page.locator('.selection-note')).toBeVisible();
    if (lang === 'sv') {
      await expect(bar(page).or(page.getByRole('group', { name: 'Åtgärder för markerade objekt' }))).toContainText('3 markerade');
      await expect(row(page, 'report.pdf').getByRole('checkbox')).toHaveAccessibleName(/^Markera/);
    }
    const results = await axe(page);
    expect(results.violations).toEqual([]);
  });
}

test('the bar and the delete confirmation in Swedish', async ({ page }) => {
  await login(page);
  await setLanguage(page, 'Svenska');
  const svBar = page.getByRole('group', { name: 'Åtgärder för markerade objekt' });
  await check(page, 'budget.xlsx').click();
  await check(page, 'deck.pptx').click();
  await expect(svBar).toContainText('2 markerade');
  await svBar.getByRole('button', { name: 'Ta bort' }).click();
  await expect(dialog(page).getByRole('heading')).toHaveText('Ta bort 2 objekt?');
  await dialog(page).getByRole('button', { name: 'Avbryt' }).click();
  await svBar.getByRole('button', { name: 'Avmarkera' }).click();
  await expect(svBar).toHaveCount(0);
});
