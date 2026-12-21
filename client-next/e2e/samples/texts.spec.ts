import { expect, test, type Page } from '@playwright/test';
import { axe, panelAction, setLanguage, signIn } from '../helpers';
import { mockSample } from './sample-backend';

// src/extension-samples/messages.ts: the sample's own texts (the Publish action's label, its dialog, its notice) follow
// the language switcher; samplePublishBody is missing in Portuguese and shows the English text; loginSubtitle is an
// override of a core text.

const dialog = (page: Page) => page.getByRole('dialog');
const lastNotice = (page: Page) => page.locator('.notice').last();

test('the sample texts in English, Swedish and Portuguese, with the fallback and the core override', async ({ page }) => {
  const { answered } = await mockSample(page);
  await page.goto('/browse/beta?sel=pub-3');
  await expect(page.getByText('Sign in to the sample archive')).toBeVisible();
  await signIn(page, 'admin');
  await answered;

  await panelAction(page, 'Publish');
  await expect(dialog(page).getByRole('heading')).toHaveText('Publish “pub-03.txt”');
  await expect(dialog(page)).toContainText('The sample product makes “pub-03.txt” public on its site.');
  expect((await axe(page)).violations).toEqual([]);
  await dialog(page).getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(lastNotice(page)).toHaveText('“pub-03.txt” was published.');

  // No reload: the switcher changes every text at once (the marker on window would be gone after a reload).
  await page.evaluate(() => Object.assign(window, { sampleNoReload: true }));
  await setLanguage(page, 'Svenska');
  await panelAction(page, 'Publicera');
  await expect(dialog(page).getByRole('heading')).toHaveText('Publicera ”pub-03.txt”');
  await expect(dialog(page)).toContainText('Exempelprodukten gör ”pub-03.txt” offentlig på sin webbplats.');
  await dialog(page).getByRole('button', { name: 'Publicera', exact: true }).click();
  await expect(lastNotice(page)).toHaveText('”pub-03.txt” publicerades.');

  await setLanguage(page, 'Português (Brasil)');
  // panelAction knows More and Mer only.
  await page.getByRole('complementary').locator('ul.quick-actions').getByRole('button', { name: 'Mais…' }).click();
  await page.getByRole('menuitem', { name: 'Publicar', exact: true }).click();
  await expect(dialog(page).getByRole('heading')).toHaveText('Publicar “pub-03.txt”');
  await expect(dialog(page)).toContainText('The sample product makes “pub-03.txt” public on its site.');
  await dialog(page).getByRole('button', { name: 'Cancelar' }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { sampleNoReload?: boolean }).sampleNoReload)).toBe(true);
});
