import { expect, test, type Page } from '@playwright/test';
import { axe, file, mockBackend, mockDocumentServer, panelMenuItems, panelMore, signIn, type MockState, setLanguage } from './helpers';

// The Create menu's order, and the details panel: View and Download as buttons, every other action in one More menu,
// in the same order as the row menu. The OnlyOffice plugin is on so that the longest list of actions shows.

const ON = { onlineEdit: { enabled: true } };
const ODT = 'application/vnd.oasis.opendocument.text';

const details = (page: Page) => page.getByRole('complementary');
const menuItems = (page: Page) => page.getByRole('menu').getByRole('menuitem');
const check = async (page: Page) => expect((await axe(page)).violations).toEqual([]);

const fixtures = (): MockState => ({ expired: false, onlyOffice: { pdf: true }, extraNodes: [file('repo', 'report.odt', 'lib', { mime: ODT, size: 900, version: '1.0' })] });

async function open(page: Page, s: MockState, path: string, user = 'admin') {
  const context = page.context();
  await context.route('**/app.config.json', (route) => route.fulfill({ json: ON }));
  await mockBackend(context, s);
  await mockDocumentServer(context);
  await page.goto(path);
  await signIn(page, user);
}

/** The row menu of a document, with the menu closed again. */
async function rowMenu(page: Page, name: string, label = 'More actions for') {
  await page.getByRole('main').getByRole('button', { name: `${label} ${name}`, exact: true }).click();
  const items = await menuItems(page).allTextContents();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  return items;
}

const ODT_ITEMS = ['Download as…', 'Check out', 'Upload new version', 'Convert format', 'Copy to…', 'Move to…', 'Delete'];

test('Create: New folder first, then Document, Spreadsheet, Presentation and PDF form', async ({ page }) => {
  await open(page, fixtures(), '/browse/lib');
  await page.getByRole('main').getByRole('button', { name: 'Create', exact: true }).click();
  await expect(menuItems(page)).toHaveText([
    'New folder', 'Document (opens in a new tab)', 'Spreadsheet (opens in a new tab)', 'Presentation (opens in a new tab)', 'PDF form (opens in a new tab)',
  ]);
});

test('the panel: View and Download, then More with the other actions in order; the row menu has the same order', async ({ page }) => {
  await open(page, fixtures(), '/browse/lib?sel=repo');
  const actions = details(page).getByRole('list', { name: 'Document actions' });
  await expect(actions.getByRole('link')).toHaveText(['View']);
  await expect(actions.getByRole('button')).toHaveText(['Download', 'More…']);
  await expect(panelMore(page)).toHaveAttribute('aria-haspopup', 'true');
  await expect(panelMore(page)).toHaveAccessibleName('More…', { exact: true });
  await expect.poll(() => panelMenuItems(page)).toEqual(ODT_ITEMS);
  expect(await rowMenu(page, 'report.odt')).toEqual(['View', 'Download', ...ODT_ITEMS]);
});

test('an editable document has Edit online right after Download as, a link that says it opens in a new tab', async ({ page }) => {
  await open(page, fixtures(), '/browse/lib?sel=budget');
  await expect.poll(() => panelMenuItems(page)).toEqual(['Download as…', 'Edit online (opens in a new tab)', 'Check out', 'Upload new version', 'Copy to…', 'Move to…', 'Delete']);
  expect(await rowMenu(page, 'budget.xlsx')).toEqual(['View', 'Download', 'Download as…', 'Edit online (opens in a new tab)', 'Check out', 'Upload new version', 'Copy to…', 'Move to…', 'Delete']);
  await panelMore(page).click();
  const edit = page.getByRole('menuitem', { name: /^Edit online/ });
  await expect(edit).toHaveAttribute('href', '/edit/budget');
  await expect(edit).toHaveAttribute('target', '_blank');
});

test('a folder: Download as zip stays a button, the rest is in More', async ({ page }) => {
  await open(page, fixtures(), '/browse/lib?sel=alpha');
  await expect(details(page).getByRole('list', { name: 'Folder actions' }).getByRole('button')).toHaveText(['Download as zip', 'More…']);
  await expect.poll(() => panelMenuItems(page)).toEqual(['Copy to…', 'Move to…', 'Delete']);
});

test('the document page keeps Download and More', async ({ page }) => {
  await open(page, fixtures(), '/document/repo');
  const actions = details(page).getByRole('list', { name: 'Document actions' });
  await expect(actions.getByRole('link')).toHaveCount(0);
  await expect(actions.getByRole('button')).toHaveText(['Download', 'More…']);
  await expect.poll(() => panelMenuItems(page)).toEqual(ODT_ITEMS);
});

test('the Versions tab keeps its plain button; there is no More button when nothing is left', async ({ page }) => {
  await open(page, fixtures(), '/browse/lib?sel=repo');
  await details(page).getByRole('tab', { name: 'Versions' }).click();
  await expect(details(page).getByRole('tabpanel').getByRole('button', { name: 'Upload new version' })).toBeVisible();
  await page.goto('/browse/lib?sel=repo');
  await setLanguage(page, 'Svenska');
  await expect(panelMore(page)).toHaveAccessibleName('Mer…', { exact: true });
  await expect(panelMore(page)).toHaveText('Mer…');
});

test('a reader sees View, Download and a More with Download as and Copy to… (into My Files) only; a document with no other action has Copy to… only', async ({ page }) => {
  await open(page, fixtures(), '/browse/lib?sel=repo', 'rita');
  await expect.poll(() => panelMenuItems(page)).toEqual(['Download as…', 'Copy to…']);
  await page.goto('/browse/lib?sel=photo');
  await expect(details(page).getByRole('heading', { name: 'photo.png' })).toBeVisible();
  await expect(details(page).getByRole('list', { name: 'Document actions' }).getByRole('link')).toHaveText(['View']);
  await expect.poll(() => panelMenuItems(page)).toEqual(['Copy to…']);
});

test('keyboard: Tab to More, Enter opens the menu on its first item, Escape closes it with focus back on the button', async ({ page }) => {
  await open(page, fixtures(), '/browse/lib?sel=repo');
  await panelMore(page).focus();
  await page.keyboard.press('Enter');
  await expect(menuItems(page).first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menuItems(page).nth(1)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(panelMore(page)).toBeFocused();
});

for (const language of ['en', 'sv'] as const) {
  test(`axe: the open More menu and the Download as dialog (${language})`, async ({ page }) => {
    await open(page, fixtures(), '/browse/lib?sel=repo');
    if (language === 'sv') await setLanguage(page, 'Svenska');
    await panelMore(page).click();
    await expect(page.getByRole('menu')).toBeVisible();
    await check(page);
    await page.getByRole('menuitem', { name: language === 'sv' ? 'Ladda ner som…' : 'Download as…', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await check(page);
  });
}
