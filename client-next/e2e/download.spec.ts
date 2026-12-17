import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { axe, login, mockBackend, signIn, type MockState, setLanguage } from './helpers';

const main = (page: Page) => page.getByRole('main');
const table = (page: Page) => page.locator('table.doc-table');
const row = (page: Page, name: string) => table(page).getByRole('row', { name: new RegExp(name.replace('.', '\\.')) });
const check = (page: Page, name: string) => row(page, name).locator('label.check');
const folderCheck = (page: Page, name: string) =>
  main(page).locator('.folder-grid > li').filter({ has: page.getByRole('link', { name, exact: true }) }).locator('label.check');
const bar = (page: Page) => page.getByRole('group', { name: /^(Actions for the checked items|Åtgärder för markerade objekt)$/ });
const notices = (page: Page) => page.getByRole('region', { name: /^(Notifications|Aviseringar)$/ });
const dialog = (page: Page) => page.getByRole('dialog');
const progress = (page: Page) => dialog(page).getByRole('progressbar');

const state = (extra: Partial<MockState> = {}): MockState => ({ expired: false, ...extra });
const writes = (s: MockState) => s.writes!.map((w) => `${w.method} ${w.path.replace('/repository/api/-default-/public/alfresco/versions/1', '')} ${w.body ?? ''}`.trim());

test.describe('download', () => {
  test('one checked document downloads directly; the selection clears', async ({ page }) => {
    const s = state();
    await login(page, s);
    await check(page, 'photo.png').click();
    const download = page.waitForEvent('download');
    await bar(page).getByRole('button', { name: 'Download' }).click();
    expect((await download).suggestedFilename()).toBe('photo.png');
    // Saved from an object URL: the content was read with the ticket in the header, not in an address.
    expect((await download).url()).toMatch(/^blob:/);
    await expect(bar(page)).toHaveCount(0);
    await expect(dialog(page)).toHaveCount(0);
    expect(writes(s)).toEqual([]);
  });

  test('several items, a folder among them, become a zip: progress, then the download', async ({ page }) => {
    const s = state({ zipSteps: 3 });
    await login(page, s);
    await check(page, 'report.pdf').click();
    await folderCheck(page, 'Alpha').click();
    const download = page.waitForEvent('download');
    await bar(page).getByRole('button', { name: 'Download' }).click();
    await expect(dialog(page).getByRole('heading', { level: 2 })).toHaveText('Download 2 items as zip');
    await expect(dialog(page).getByRole('status')).toHaveText('Preparing the zip file…');
    await expect(progress(page)).toHaveAccessibleName('Preparing the zip file…');
    await expect(progress(page)).toHaveAttribute('aria-valuetext', /of 62 files added/);
    const zip = await download;
    expect(zip.suggestedFilename()).toBe('archive.zip');
    const entries = (await readFile((await zip.path())!, 'utf8')).split('\n');
    expect(entries).toEqual(expect.arrayContaining(['report.pdf', 'Alpha/', 'Alpha/notes.txt', 'Alpha/Alpha One/Alpha Deep/doc-00.txt']));
    await expect(dialog(page)).toHaveCount(0);
    await expect(notices(page).getByRole('status')).toContainText('The zip file is ready; the download has started.');
    await expect(bar(page)).toHaveCount(0);
    expect(writes(s)).toEqual(['POST /downloads {"nodeIds":["alpha","report"]}']);
    await expect(page.locator('#main :focus')).toHaveCount(1);
  });

  test('"Download as zip" in a folder\'s menu; Cancel cancels it on the server and focus returns', async ({ page }) => {
    const s = state({ zipSteps: 1000 });
    await login(page, s);
    const trigger = page.getByRole('button', { name: 'More actions for Alpha', exact: true });
    await trigger.click();
    await expect(page.getByRole('menuitem')).toHaveText(['Download as zip', 'Copy to…', 'Move to…', 'Delete']);
    await page.getByRole('menuitem', { name: 'Download as zip' }).click();
    await expect(dialog(page).getByRole('heading', { level: 2 })).toHaveText('Download “Alpha” as zip');
    await expect(dialog(page)).toContainText(/\d+ of 61 files added/);
    await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(notices(page).getByRole('status')).toContainText('The zip download was cancelled.');
    await expect.poll(() => writes(s)).toEqual(['POST /downloads {"nodeIds":["alpha"]}', 'DELETE /downloads/zip-1']);
    expect(s.downloads!.get('zip-1')!.status).toBe('CANCELLED');
    await expect(trigger).toBeFocused();
  });

  test('keyboard only: Escape cancels the zip', async ({ page }) => {
    const s = state({ zipSteps: 1000 });
    await login(page, s);
    await check(page, 'report.pdf').click();
    await check(page, 'photo.png').click();
    await bar(page).getByRole('button', { name: 'Download' }).focus();
    await page.keyboard.press('Enter');
    await expect(dialog(page).getByRole('button', { name: 'Cancel' })).toBeFocused();
    await expect(progress(page)).toHaveAttribute('aria-valuetext', /of 2 files added/);
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
    await expect.poll(() => writes(s)).toContain('DELETE /downloads/zip-1');
    // The selection stays (nothing was done), and so does the button.
    await expect(bar(page).getByRole('button', { name: 'Download' })).toBeFocused();
  });

  test('failures are shown in the dialog: too large, and an item gone meanwhile', async ({ page }) => {
    const s = state({ zipOutcome: 'MAX_CONTENT_SIZE_EXCEEDED' });
    await login(page, s);
    await check(page, 'report.pdf').click();
    await check(page, 'photo.png').click();
    await bar(page).getByRole('button', { name: 'Download' }).click();
    await expect(dialog(page).getByRole('alert')).toHaveText('The items are too large to download together. Choose fewer items.');
    await expect(progress(page)).toHaveCount(0);
    await dialog(page).getByRole('button', { name: 'Close' }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(bar(page)).toBeVisible();

    s.nodes = s.nodes!.filter((n) => n.id !== 'photo');
    await bar(page).getByRole('button', { name: 'Download' }).click();
    await expect(dialog(page).getByRole('alert')).toHaveText('The zip file could not be prepared: it or the folder no longer exists.');
  });

  test('a reader: the bar offers Download and Copy to… (into My Files) only, and the zip works', async ({ page }) => {
    const s = state();
    await mockBackend(page, s);
    await page.goto('/browse/lib');
    await signIn(page, 'rita');
    await check(page, 'report.pdf').click();
    await check(page, 'budget.xlsx').click();
    await expect(bar(page).getByRole('button')).toHaveText(['Download', 'Copy to…', 'Select all 8', 'Clear selection']);
    const download = page.waitForEvent('download');
    await bar(page).getByRole('button', { name: 'Download' }).click();
    expect((await download).suggestedFilename()).toBe('archive.zip');
    await page.getByRole('button', { name: 'More actions for Alpha', exact: true }).click();
    await expect(page.getByRole('menuitem')).toHaveText(['Download as zip', 'Copy to…']);
  });

  test('Swedish', async ({ page }) => {
    const s = state({ zipSteps: 1000 });
    await login(page, s);
    await setLanguage(page, 'Svenska');
    await page.getByRole('button', { name: 'Fler åtgärder för Alpha', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Ladda ner som zip' }).click();
    await expect(dialog(page).getByRole('heading', { level: 2 })).toHaveText('Ladda ner ”Alpha” som zip');
    await expect(dialog(page).getByRole('status')).toHaveText('Zip-filen förbereds…');
    await expect(dialog(page)).toContainText(/\d+ av 61 filer tillagda/);
    await dialog(page).getByRole('button', { name: 'Avbryt' }).click();
    await expect(notices(page).getByRole('status')).toContainText('Nedladdningen av zip-filen avbröts.');
  });
});

for (const lang of ['en', 'sv'] as const) {
  test(`axe: zip progress (${lang})`, async ({ page }) => {
    await login(page, state({ zipSteps: 1000 }));
    if (lang === 'sv') await setLanguage(page, 'Svenska');
    await check(page, 'report.pdf').click();
    await check(page, 'photo.png').click();
    await bar(page).getByRole('button', { name: lang === 'sv' ? 'Ladda ner' : 'Download' }).click();
    await expect(progress(page)).toHaveAttribute('aria-valuetext', lang === 'sv' ? /av 2 filer/ : /of 2 files/);
    const results = await axe(page);
    expect(results.violations).toEqual([]);
  });
}
