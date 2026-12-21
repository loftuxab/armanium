import { readFileSync } from 'node:fs';
import { expect, test, type Page } from './test';
import { axe, dir, file, mockBackend, panelAction, panelHasItem, panelMore, signIn, type MockNode, type MockState, setLanguage } from './helpers';

// Manage aspects, with the sample forms config (the shipped forms.config.sample.json) and an aspect the repository does not know.
const SAMPLE = JSON.parse(readFileSync(new URL('../src/configurator/shipped/forms.config.sample.json', import.meta.url), 'utf8'));
const CONFIG = { ...SAMPLE, aspects: { addable: ['cm:dublincore', 'loftux:identification', 'loftux:measures', 'loftux:retention', 'x:unknown'] } };

const main = (page: Page) => page.getByRole('main');
const details = (page: Page) => page.getByRole('complementary');
const dialog = (page: Page) => page.getByRole('dialog');
const boxes = (page: Page) => dialog(page).getByRole('checkbox');
const box = (page: Page, name: string) => dialog(page).getByRole('checkbox', { name });
const notices = (page: Page) => page.getByRole('region', { name: /^(Notifications|Aviseringar)$/ });
const more = (page: Page, name: string) => page.getByRole('button', { name: `More actions for ${name}`, exact: true });
const menuItems = (page: Page) => page.getByRole('menu').getByRole('menuitem');
const groupHeadings = (page: Page) => details(page).getByRole('tabpanel').locator('.prop-group > h4');
const panelHasAspects = (page: Page) => panelHasItem(page, 'Manage aspects…');
const node = (s: MockState, id: string) => s.nodes!.find((n) => n.id === id)!;
const puts = (s: MockState, id: string) => s.writes!.filter((w) => w.method === 'PUT' && w.path.endsWith(`/nodes/${id}`)).map((w) => JSON.parse(w.body!));

const nodes = (): MockNode[] => [
  file('adoc', 'case2.txt', 'beta', {
    mime: 'text/plain', size: 10, title: 'Hello', description: 'Desc',
    aspects: ['cm:dublincore', 'cm:author', 'loftux:identification'],
    props: { 'cm:publisher': 'Pub', 'loftux:refNumber': 'ABC-2026-001', 'loftux:docStatus': 'Draft' },
  }),
  { ...dir('lcase', 'Case 2026', 'beta'), nodeType: 'loftux:caseFolder', aspects: ['loftux:retention'], props: { 'loftux:caseNumber': '2026-0001' } },
];

async function open(page: Page, path: string, { user = 'admin', config = CONFIG as unknown, ...extra }: Partial<MockState> & { user?: string; config?: unknown } = {}) {
  const s: MockState = { expired: false, extraNodes: nodes(), ...extra };
  if (config) await page.route('**/forms.config.json', (route) => route.fulfill({ json: config }));
  await mockBackend(page, s);
  await page.goto(path);
  await signIn(page, user);
  return s;
}

async function openMenu(page: Page, name: string) {
  await more(page, name).click();
  await expect(page.getByRole('menu')).toBeVisible();
}

test.describe('where it is offered', () => {
  test('not without addable aspects in the forms config', async ({ page }) => {
    await open(page, '/browse/lib', { config: null });
    await openMenu(page, 'report.pdf');
    await expect(menuItems(page)).not.toContainText(['Manage aspects…']);
  });

  test('with them: documents and folders, row menu, details panel and document page', async ({ page }) => {
    await open(page, '/browse/lib');
    await openMenu(page, 'report.pdf');
    await expect(menuItems(page).filter({ hasText: 'Manage aspects…' })).toHaveCount(1);
    await page.keyboard.press('Escape');
    await openMenu(page, 'Alpha');
    await expect(menuItems(page).filter({ hasText: 'Manage aspects…' })).toHaveCount(1);
    await page.keyboard.press('Escape');
    await page.goto('/browse/lib?sel=report');
    await expect.poll(() => panelHasAspects(page)).toBe(true);
    await page.goto('/document/report');
    await expect.poll(() => panelHasAspects(page)).toBe(true);
  });

  test('not without update permission, and not on a node locked by someone else', async ({ page }) => {
    await open(page, '/browse/lib', { user: 'rita' });
    await openMenu(page, 'report.pdf');
    await expect(menuItems(page).filter({ hasText: 'Manage aspects…' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.goto('/browse/lib?sel=minutes');
    await expect(details(page).getByRole('heading', { name: 'minutes.docx' })).toBeVisible();
    await expect.poll(() => panelHasAspects(page)).toBe(false);
  });
});

test('add: one PUT with the fresh list plus the new aspects; the Properties tab shows their groups', async ({ page }) => {
  const warnings: string[] = [];
  page.on('console', (m) => m.type() === 'warning' && warnings.push(m.text()));
  const s = await open(page, '/browse/lib');
  await openMenu(page, 'report.pdf');
  await menuItems(page).filter({ hasText: 'Manage aspects…' }).click();
  await expect(dialog(page).getByRole('heading')).toHaveText('Manage aspects of “report.pdf”');
  // Titles from the repository; the unknown aspect is left out with a warning.
  await expect(boxes(page)).toHaveCount(4);
  await expect(dialog(page).locator('label')).toHaveText(['Dublin Core', 'Identification', 'Measures', 'Retention']);
  expect(warnings.join('\n')).toContain('x:unknown');
  await expect(boxes(page).first()).toBeFocused();
  for (const b of await boxes(page).all()) await expect(b).not.toBeChecked();
  await box(page, 'Dublin Core').check();
  await box(page, 'Measures').check();
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect(puts(s, 'report')).toEqual([{ aspectNames: ['cm:titled', 'cm:auditable', 'cm:versionable', 'cm:dublincore', 'loftux:measures'] }]);
  await expect(notices(page).getByRole('status')).toHaveText('The aspects of “report.pdf” were updated.');
  await expect(more(page, 'report.pdf')).toBeFocused();
  await page.goto('/browse/lib?sel=report');
  await expect(groupHeadings(page)).toHaveText(['Summary', 'General', 'Dublin Core', 'Measures']);
});

test('remove: the dialog names the aspects and the values that go, and asks once more; then one PUT', async ({ page }) => {
  const s = await open(page, '/browse/beta?sel=adoc');
  await expect(groupHeadings(page)).toHaveText(['Summary', 'General', 'Dublin Core', 'Identification']);
  await panelAction(page, 'Manage aspects…');
  await expect(box(page, 'Dublin Core')).toBeChecked();
  await expect(box(page, 'Identification')).toBeChecked();
  await box(page, 'Dublin Core').uncheck();
  await box(page, 'Identification').uncheck();
  const save = dialog(page).locator('button[type="submit"]');
  await save.click();
  const warning = dialog(page).getByRole('alert');
  await expect(warning).toContainText('Removing Dublin Core and Identification deletes their values on “case2.txt”. This cannot be undone.');
  // cm:dublincore lists the title and description (from cm:titled): removing it deletes them too.
  await expect(warning).toContainText(/These values will be deleted: .*Title.*/);
  await expect(warning).toContainText('Description');
  await expect(warning).toContainText('Publisher');
  await expect(warning).toContainText('Reference number');
  await expect(save).toHaveText('Remove and save');
  expect(puts(s, 'adoc')).toEqual([]);
  // Changing the choice takes the question back.
  await box(page, 'Identification').check();
  await expect(warning).toHaveCount(0);
  await expect(save).toHaveText('Save');
  await box(page, 'Identification').uncheck();
  await save.click();
  await save.click();
  await expect(dialog(page)).toHaveCount(0);
  expect(puts(s, 'adoc')).toEqual([{ aspectNames: ['cm:author', 'cm:titled', 'cm:auditable'] }]);
  await expect(groupHeadings(page)).toHaveText(['Summary', 'General']);
  expect(node(s, 'adoc').props).toEqual({});
  await expect(panelMore(page)).toBeFocused();
});

test('a stale panel never drops an aspect someone else added meanwhile', async ({ page }) => {
  const s = await open(page, '/browse/beta?sel=adoc');
  await expect(groupHeadings(page)).toHaveText(['Summary', 'General', 'Dublin Core', 'Identification']);
  // Someone else adds an aspect the panel does not know about.
  node(s, 'adoc').aspects!.push('loftux:classified');
  await panelAction(page, 'Manage aspects…');
  await box(page, 'Measures').check();
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect(puts(s, 'adoc')).toEqual([{
    aspectNames: ['cm:dublincore', 'cm:author', 'loftux:identification', 'loftux:classified', 'cm:titled', 'cm:auditable', 'loftux:measures'],
  }]);
  expect(node(s, 'adoc').props).toMatchObject({ 'cm:publisher': 'Pub', 'loftux:refNumber': 'ABC-2026-001' });
});

test('a mandatory aspect of the type is shown checked and cannot be removed', async ({ page }) => {
  const s = await open(page, '/browse/beta?sel=lcase');
  await panelAction(page, 'Manage aspects…');
  const retention = box(page, /^Retention/);
  await expect(retention).toBeChecked();
  await expect(retention).toBeDisabled();
  await expect(dialog(page).locator('label').filter({ hasText: 'Retention' })).toHaveText('Retention (required by the type)');
  await expect(box(page, 'Dublin Core')).toBeFocused();
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect(puts(s, 'lcase')).toEqual([]);
});

test('a refusal keeps the dialog and the choice, says why and refreshes the view', async ({ page }) => {
  const s = await open(page, '/browse/beta?sel=adoc');
  await panelAction(page, 'Manage aspects…');
  await box(page, 'Measures').check();
  node(s, 'adoc').locked = true;
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await expect(dialog(page).getByRole('alert')).toHaveText('“case2.txt” is locked. The view has been updated.');
  await expect(box(page, 'Measures')).toBeChecked();
  await expect(box(page, 'Identification')).toBeChecked();
  expect(puts(s, 'adoc')).toHaveLength(1);
  expect(node(s, 'adoc').aspects).not.toContain('loftux:measures');
  // Changing the choice takes the message away.
  await box(page, 'Measures').uncheck();
  await expect(dialog(page).getByRole('alert')).toHaveCount(0);
  await dialog(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => panelHasAspects(page)).toBe(false);
});

test('a refusal without a reason the client knows (400) keeps the dialog too', async ({ page }) => {
  const s = await open(page, '/browse/beta?sel=adoc');
  await page.route('**/nodes/adoc?*', (route) => (route.request().method() === 'PUT'
    ? route.fulfill({ status: 400, json: { error: { statusCode: 400, briefSummary: '11030000 Unknown aspect: loftux:measures' } } })
    : route.fallback()));
  await panelAction(page, 'Manage aspects…');
  await box(page, 'Measures').check();
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await expect(dialog(page).getByRole('alert')).toHaveText('The repository did not accept the change. Check the aspects and try again.');
  await expect(box(page, 'Measures')).toBeChecked();
  expect(node(s, 'adoc').aspects).not.toContain('loftux:measures');
});

test('Swedish: titles, warning and button in Swedish', async ({ page }) => {
  await open(page, '/browse/beta?sel=adoc');
  await setLanguage(page, 'Svenska');
  await panelAction(page, 'Hantera aspekter…');
  await expect(dialog(page).getByRole('heading')).toHaveText('Hantera aspekter för ”case2.txt”');
  await expect(dialog(page).locator('label')).toHaveText(['Dublin Core', 'Identifiering', 'Mått', 'Gallring']);
  await box(page, 'Identifiering').uncheck();
  await dialog(page).locator('button[type="submit"]').click();
  // One aspect: "dess", not "deras".
  await expect(dialog(page).getByRole('alert')).toContainText('Om du tar bort Identifiering raderas dess värden på ”case2.txt”. Det går inte att ångra.');
  await expect(dialog(page).locator('button[type="submit"]')).toHaveText('Ta bort och spara');
});

for (const language of ['en', 'sv']) {
  test(`axe: the dialog with the warning, and a mandatory aspect (${language})`, async ({ page }) => {
    await open(page, '/browse/beta?sel=adoc');
    if (language === 'sv') await setLanguage(page, 'Svenska');
    await panelAction(page, language === 'sv' ? 'Hantera aspekter…' : 'Manage aspects…');
    await boxes(page).first().uncheck();
    await dialog(page).locator('button[type="submit"]').click();
    await expect(dialog(page).getByRole('alert')).toBeVisible();
    expect((await axe(page)).violations).toEqual([]);
    await page.goto('/browse/beta?sel=lcase');
    await panelAction(page, language === 'sv' ? 'Hantera aspekter…' : 'Manage aspects…');
    await expect(boxes(page).last()).toBeDisabled();
    expect((await axe(page)).violations).toEqual([]);
  });
}
