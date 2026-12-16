import { expect, test, type Locator, type Page } from '@playwright/test';
import { axe, login, type MockState, setLanguage } from './helpers';

const main = (page: Page) => page.getByRole('main');
const table = (page: Page) => page.locator('table.doc-table');
const row = (page: Page, name: string) => table(page).getByRole('row', { name: new RegExp(name.replace('.', '\\.')) });
const rowNames = (page: Page) => table(page).getByRole('rowheader').locator('.doc-name-text');
const folderCards = (page: Page) => main(page).getByRole('region', { name: /^Folders/ }).getByRole('link');
const bar = (page: Page) => page.getByRole('group', { name: 'Actions for the checked items' });
const notices = (page: Page) => page.getByRole('region', { name: 'Notifications' });
const picker = (page: Page) => page.getByRole('dialog');
const sites = (page: Page) => picker(page).getByRole('listbox', { name: 'Site' });
const folders = (page: Page) => picker(page).getByRole('tree');
const item = (page: Page, name: string | RegExp) => folders(page).getByRole('treeitem', { name: typeof name === 'string' ? new RegExp(`^${name}`) : name });

const state = (extra: Partial<MockState> = {}): MockState => ({ expired: false, ...extra });
const writes = (s: MockState) => s.writes!.map((w) => `${w.method} ${w.path.replace('/repository/api/-default-/public/alfresco/versions/1', '')} ${w.body ?? ''}`.trim());

/** Presses Tab until `target` has focus (keyboard-only paths). */
async function tabTo(page: Page, target: Locator, max = 20) {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  await expect(target).toBeFocused();
}

async function rowMenu(page: Page, name: string, action: string) {
  await page.getByRole('button', { name: `More actions for ${name}`, exact: true }).click();
  await page.getByRole('menuitem', { name: action }).click();
}

test.describe('copy and move', () => {
  test('while the copy runs, Cancel is disabled and Escape does not close the dialog', async ({ page }) => {
    await login(page, state());
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    await page.route(/\/nodes\/report\/copy/, async (route) => {
      await hold;
      await route.fallback();
    });
    await rowMenu(page, 'report.pdf', 'Copy to…');
    await item(page, 'Alpha').click();
    await picker(page).getByRole('button', { name: 'Copy here' }).click();
    await expect(picker(page).getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await item(page, 'Alpha').focus();
    await page.keyboard.press('Escape');
    await expect(picker(page)).toBeVisible();
    release();
    await expect(picker(page)).toHaveCount(0);
    await expect(notices(page).getByRole('status')).toHaveText('“report.pdf” was copied to “Alpha”.');
  });

  test('copy one document from its row menu to another folder of the site', async ({ page }) => {
    const s = state();
    await login(page, s);
    await rowMenu(page, 'report.pdf', 'Copy to…');
    await expect(picker(page).getByRole('heading', { level: 2 })).toHaveText('Copy “report.pdf” to…');
    // It starts in the site the document is in; only folders are shown.
    await expect(sites(page).getByRole('option', { name: 'Demo Site' })).toHaveAttribute('aria-selected', 'true');
    await expect(sites(page).getByRole('option')).toHaveText(['Demo Site', 'Zeta Site']);
    await expect(item(page, 'Demo Site')).toHaveAccessibleName('Demo Site (the items are here now)');
    await expect(item(page, 'Demo Site')).toHaveAttribute('aria-disabled', 'true');
    await expect(folders(page).getByRole('treeitem')).toHaveText([/Demo Site/, 'Alpha', 'Beta', 'Big']);
    await expect(picker(page).getByRole('button', { name: 'Copy here' })).toBeDisabled();
    await item(page, 'Alpha').click();
    await expect(item(page, 'Alpha')).toHaveAttribute('aria-selected', 'true');
    await expect(picker(page).getByRole('status').filter({ hasText: 'Destination' })).toHaveText('Destination: “Alpha”.');
    await picker(page).getByRole('button', { name: 'Copy here' }).click();
    await expect(picker(page)).toHaveCount(0);
    await expect(notices(page).getByRole('status')).toContainText('“report.pdf” was copied to “Alpha”.');
    expect(writes(s)).toEqual(['POST /nodes/report/copy {"targetParentId":"alpha"}']);
    await expect(rowNames(page)).toHaveText(['budget.xlsx', 'deck.pptx', 'minutes.docx', 'photo.png', 'report.pdf']);
    await folderCards(page).filter({ hasText: 'Alpha' }).click();
    await expect(rowNames(page)).toHaveText(['notes.txt', 'report.pdf']);
  });

  test('move checked items to another site; the lists refresh; Undo moves them back', async ({ page }) => {
    const s = state();
    await login(page, s);
    await row(page, 'budget.xlsx').locator('label.check').click();
    await row(page, 'deck.pptx').locator('label.check').click();
    await bar(page).getByRole('button', { name: 'Move to…' }).click();
    await expect(picker(page).getByRole('heading', { level: 2 })).toHaveText('Move 2 items to…');
    await sites(page).getByRole('option', { name: 'Zeta Site' }).click();
    await item(page, 'Zeta Site').click();
    await picker(page).getByRole('button', { name: 'Move here' }).click();
    const notice = notices(page).getByRole('status');
    await expect(notice).toContainText('2 items were moved to “Zeta Site”.');
    await expect(rowNames(page)).toHaveText(['minutes.docx', 'photo.png', 'report.pdf']);
    await expect(bar(page)).toHaveCount(0);
    expect(writes(s).sort()).toEqual(['POST /nodes/budget/move {"targetParentId":"lib2"}', 'POST /nodes/deck/move {"targetParentId":"lib2"}']);
    await notice.getByRole('button', { name: 'Undo' }).click();
    await expect(notice).toContainText('2 items were moved back.');
    await expect(rowNames(page)).toHaveText(['budget.xlsx', 'deck.pptx', 'minutes.docx', 'photo.png', 'report.pdf']);
  });

  test('a name taken in the destination: the failed item and why, the others done', async ({ page }) => {
    const s = state({ extraNodes: [{ id: 'other-report', name: 'REPORT.pdf', parentId: 'alpha', isFolder: false, mime: 'application/pdf' }] });
    await login(page, s);
    await row(page, 'report.pdf').locator('label.check').click();
    await row(page, 'photo.png').locator('label.check').click();
    await bar(page).getByRole('button', { name: 'Copy to…' }).click();
    await item(page, 'Alpha').click();
    await picker(page).getByRole('button', { name: 'Copy here' }).click();
    await expect(notices(page).getByRole('alert')).toContainText('“photo.png” was copied to “Alpha”. 1 failed: report.pdf (an item with that name already exists there).');
  });

  test('folders where the user may not add are not selectable; a refusal at the server is reported', async ({ page }) => {
    const s = state({ ops: { beta: ['update'] } });
    await login(page, s);
    await rowMenu(page, 'photo.png', 'Move to…');
    await expect(item(page, 'Beta')).toHaveAccessibleName('Beta (you may not add items here)');
    await expect(item(page, 'Beta')).toHaveAttribute('aria-disabled', 'true');
    await item(page, 'Beta').click({ force: true });
    await expect(item(page, 'Beta')).toHaveAttribute('aria-selected', 'false');
    await expect(picker(page).getByRole('status').filter({ hasText: 'folder' })).toHaveText('No folder chosen yet.');
    await item(page, 'Alpha').click();
    s.ops!.alpha = []; // taken away meanwhile
    await picker(page).getByRole('button', { name: 'Move here' }).click();
    await expect(notices(page).getByRole('alert')).toContainText('1 failed: photo.png (not allowed).');
    await expect(rowNames(page)).toContainText(['photo.png']);
  });

  test('a folder is never moved into itself or below it', async ({ page }) => {
    const s = state();
    await login(page, s);
    await rowMenu(page, 'Alpha', 'Move to…');
    await expect(item(page, 'Alpha')).toHaveAccessibleName('Alpha (is being moved)');
    await item(page, 'Alpha').locator('.tree-chevron').click();
    await expect(item(page, 'Alpha One')).toHaveAccessibleName('Alpha One (is inside a folder being moved)');
    // Folder lists carry no path (only what `include` asks for): the tree's own ancestry decides.
    await item(page, 'Alpha One').locator('.tree-chevron').click();
    await expect(item(page, 'Alpha Deep')).toHaveAccessibleName('Alpha Deep (is inside a folder being moved)');
    await item(page, 'Alpha Deep').click({ force: true });
    await item(page, 'Alpha One').click({ force: true });
    await expect(picker(page).getByRole('button', { name: 'Move here' })).toBeDisabled();
    await item(page, 'Beta').click();
    await picker(page).getByRole('button', { name: 'Move here' }).click();
    await expect(notices(page).getByRole('status')).toContainText('“Alpha” was moved to “Beta”.');
    await expect(folderCards(page)).toHaveText(['Beta', 'Big']);
    await expect(page.getByRole('tree', { name: 'Folders' }).getByRole('treeitem', { name: 'Alpha' })).toHaveCount(0);
    expect(writes(s)).toEqual(['POST /nodes/alpha/move {"targetParentId":"beta"}']);
  });

  test('keyboard only: site list, folder tree and buttons', async ({ page }) => {
    const s = state();
    await login(page, s);
    await page.getByRole('button', { name: 'More actions for photo.png', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menu')).toBeVisible();
    while (!(await page.getByRole('menuitem', { name: 'Move to…' }).evaluate((el) => el === document.activeElement))) await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(picker(page)).toBeVisible();
    // Filter, site list, tree.
    await tabTo(page, picker(page).getByRole('searchbox', { name: 'Filter sites' }));
    await page.keyboard.press('Tab');
    await expect(sites(page).getByRole('option', { name: 'Demo Site' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(sites(page).getByRole('option', { name: 'Zeta Site' })).toHaveAttribute('aria-selected', 'true');
    await expect(item(page, 'Zeta Site')).toBeVisible();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Space');
    await expect(item(page, 'Demo Site')).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(item(page, 'Demo Site')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(item(page, 'Alpha')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(item(page, 'Alpha One')).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await expect(item(page, 'Alpha One')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(item(page, 'Alpha One')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(picker(page).getByRole('button', { name: 'Move here' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(notices(page).getByRole('status')).toContainText('“photo.png” was moved to “Alpha One”.');
    expect(writes(s)).toEqual(['POST /nodes/photo/move {"targetParentId":"alpha-one"}']);
    await expect(page.locator('#main :focus')).toHaveCount(1);
  });

  test('the site filter narrows the list', async ({ page }) => {
    await login(page);
    await rowMenu(page, 'report.pdf', 'Copy to…');
    await picker(page).getByRole('searchbox', { name: 'Filter sites' }).fill('zet');
    await expect(sites(page).getByRole('option')).toHaveText(['Zeta Site']);
    await picker(page).getByRole('searchbox', { name: 'Filter sites' }).fill('nothing');
    await expect(sites(page).getByRole('option')).toHaveCount(0);
    await expect(picker(page)).toContainText('No sites match the filter.');
  });
});

for (const lang of ['en', 'sv'] as const) {
  test(`axe: the destination picker (${lang})`, async ({ page }) => {
    await login(page, state({ ops: { beta: [] } }));
    if (lang === 'sv') await setLanguage(page, 'Svenska');
    await page.getByRole('button', { name: lang === 'sv' ? 'Fler åtgärder för report.pdf' : 'More actions for report.pdf', exact: true }).click();
    await page.getByRole('menuitem', { name: lang === 'sv' ? 'Flytta till…' : 'Move to…' }).click();
    await expect(picker(page).getByRole('heading', { level: 2 })).toHaveText(lang === 'sv' ? 'Flytta ”report.pdf” till…' : 'Move “report.pdf” to…');
    await expect(folders(page).getByRole('treeitem')).toHaveCount(4);
    await folders(page).getByRole('treeitem').nth(1).click();
    const results = await axe(page);
    expect(results.violations).toEqual([]);
  });
}
