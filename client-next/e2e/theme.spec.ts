import { expect, test, type Page } from './test';
import { axe, login, mockBackend, signIn, type MockState } from './helpers';

// The app has no dark theme: it stays light whatever the system's colour scheme, also in a browser
// that darkens pages on its own when the system is dark (Chrome's auto dark mode, forced on here).
test.use({ colorScheme: 'dark', channel: 'chromium', launchOptions: { args: ['--enable-features=WebContentsForceDark'] } });

const main = (page: Page) => page.getByRole('main');
const dialog = (page: Page) => page.getByRole('dialog');
const folders = (page: Page) => dialog(page).getByRole('tree');
const state = (extra: Partial<MockState> = {}): MockState => ({ expired: false, ...extra });
const check = async (page: Page) => expect((await axe(page)).violations).toEqual([]);

async function openCopy(page: Page) {
  await page.getByRole('button', { name: 'More actions for report.pdf', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Copy to…' }).click();
  await expect(folders(page).getByRole('treeitem')).toHaveText([/Demo Site/, 'Alpha', 'Beta', 'Big']);
}

test.describe('system in dark mode', () => {
  test('only a light colour scheme; login, browse, the dialogs and the upload popup pass axe', async ({ page }) => {
    await mockBackend(page, state());
    await page.goto('/browse/lib');
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe('light only');
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
    await check(page);
    await signIn(page, 'admin');
    await expect(main(page).locator('table.doc-table')).toBeVisible();
    await check(page);

    await openCopy(page);
    const row = folders(page).getByRole('treeitem', { name: /^Alpha/ });
    expect(await row.evaluate((el) => getComputedStyle(el).color)).toBe('rgb(24, 34, 47)');
    expect(await page.locator('.modal').evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(255, 255, 255)');
    await check(page);
    await page.keyboard.press('Escape');

    await main(page).getByRole('button', { name: 'Create' }).click();
    await page.getByRole('menuitem', { name: 'New folder' }).click();
    await expect(dialog(page)).toBeVisible();
    await check(page);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'More actions for report.pdf', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await expect(page.getByRole('alertdialog')).toBeVisible();
    await check(page);
    await page.keyboard.press('Escape');

    const chooser = page.waitForEvent('filechooser');
    await main(page).getByRole('button', { name: 'Upload' }).click();
    await (await chooser).setFiles([{ name: 'report.pdf', mimeType: 'text/plain', buffer: Buffer.from('x') }]);
    await expect(page.getByRole('region', { name: 'Uploads' }).getByRole('button', { name: 'Choose what to do' })).toBeVisible();
    await check(page);
  });
});

test.describe('browser darkening pages on its own (Chrome auto dark mode)', () => {
  test('the destination dialog stays light, its folders readable', async ({ page }) => {
    await login(page, state());
    await openCopy(page);
    const png = await folders(page).screenshot();
    // The mean brightness of the folder list as painted (0 black – 255 white).
    const brightness = await page.evaluate(async (data) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const g = canvas.getContext('2d')!;
      g.drawImage(img, 0, 0);
      const px = g.getImageData(0, 0, img.width, img.height).data;
      let sum = 0;
      for (let i = 0; i < px.length; i += 4) sum += (px[i] + px[i + 1] + px[i + 2]) / 3;
      return sum / (px.length / 4);
    }, png.toString('base64'));
    expect(brightness).toBeGreaterThan(200);
  });
});
