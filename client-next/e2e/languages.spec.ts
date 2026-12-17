import { expect, test, type Page } from '@playwright/test';
import { axe, login, mockBackend, signIn } from './helpers';
import { expectNoOverflow, expectTouchTargets } from './mobile-helpers';

// The header's language control follows the number of configured languages; a first visit follows the browser.

const banner = (page: Page) => page.getByRole('banner');
const html = (page: Page) => page.locator('html');

/** The command palette's switch-language commands, by name; the palette is closed again. */
async function paletteLanguages(page: Page) {
  await banner(page).getByRole('button', { name: /^(Commands|Kommandon) / }).click();
  const palette = page.getByRole('dialog', { name: /^(Commands|Kommandon)$/ });
  await expect(palette.getByRole('option').first()).toBeVisible();
  const names = await palette.getByRole('option', { name: /^(Switch language to|Byt språk till) / }).allTextContents();
  await page.keyboard.press('Escape');
  return names;
}

/** app.config.json with only `languages` (and `defaultLanguage`) set. */
const configure = (page: Page, languages: string[], defaultLanguage?: string) =>
  page.context().route('**/app.config.json', (route) => route.fulfill({ json: { languages, defaultLanguage } }));

test.describe('the switcher', () => {
  test('one language: no switcher, that language', async ({ page }) => {
    await configure(page, ['sv']);
    await mockBackend(page);
    await page.goto('/');
    await expect(html(page)).toHaveAttribute('lang', 'sv');
    await page.getByLabel('Användarnamn').fill('admin');
    await page.getByLabel('Lösenord').fill('admin');
    await page.getByLabel('Lösenord').press('Enter');
    await expect(banner(page).getByRole('button', { name: 'Logga ut' })).toBeVisible();
    await expect(banner(page).getByRole('radiogroup')).toHaveCount(0);
    await expect(banner(page).getByRole('combobox', { name: 'Språk' })).toHaveCount(0);
    expect(await paletteLanguages(page)).toEqual([]);
  });

  test('two languages: side by side', async ({ page }) => {
    await configure(page, ['en', 'sv']);
    await login(page);
    const group = banner(page).getByRole('radiogroup', { name: 'Language' });
    await expect(group.getByRole('radio')).toHaveText(['EN – English', 'SV – Svenska']);
    await expect(banner(page).getByRole('combobox', { name: 'Language' })).toHaveCount(0);
    expect(await paletteLanguages(page)).toEqual(['Switch language to Svenska']);
    await group.getByRole('radio', { name: 'Svenska' }).click();
    await expect(html(page)).toHaveAttribute('lang', 'sv');
    await expect(banner(page).getByRole('radio', { name: 'Svenska' })).toBeChecked();
  });

  test('more than two (the default): a dropdown, by keyboard, with axe', async ({ page }) => {
    await login(page);
    const select = banner(page).getByRole('combobox', { name: 'Language' });
    await expect(banner(page).getByRole('radio')).toHaveCount(0);
    await expect(select).toHaveValue('en');
    await expect(select.getByRole('option')).toHaveText(['English', 'Svenska', 'Português (Brasil)']);
    await expect(select.locator('option[lang="pt-BR"]')).toHaveText('Português (Brasil)');
    expect((await axe(page)).violations).toEqual([]);
    expect(await paletteLanguages(page)).toEqual(['Switch language to Svenska', 'Switch language to Português (Brasil)']);

    // Type-ahead on the closed select (an arrow key opens the list on macOS, and changes the value elsewhere).
    await select.focus();
    await page.keyboard.press('s');
    await expect(html(page)).toHaveAttribute('lang', 'sv');
    const svSelect = banner(page).getByRole('combobox', { name: 'Språk' });
    await expect(svSelect).toHaveValue('sv');
    await expect(svSelect).toBeFocused();
    await expect(page.getByRole('heading', { level: 2, name: 'Bläddra' })).toBeVisible();
    expect((await axe(page)).violations).toEqual([]);
    // An explicit choice is kept.
    expect(await page.evaluate(() => localStorage.getItem('armanium.language'))).toBe('sv');
  });

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test('the dropdown in the drawer fits and is big enough', async ({ page }) => {
      await login(page);
      await banner(page).getByRole('button', { name: 'Menu' }).click();
      const drawer = page.getByRole('dialog', { name: 'Menu' });
      await drawer.getByRole('combobox', { name: 'Language' }).selectOption({ label: 'Português (Brasil)' });
      await expect(html(page)).toHaveAttribute('lang', 'pt-BR');
      await expect(drawer.getByRole('combobox', { name: 'Idioma' })).toHaveValue('pt-BR');
      await expectNoOverflow(page);
      await expectTouchTargets(page);
      expect((await axe(page)).violations).toEqual([]);
    });
  });
});

test.describe('the first visit', () => {
  for (const [locale, lang, [user, password, signInName]] of [
    ['pt-PT', 'pt-BR', ['Usuário', 'Senha', 'Entrar']],
    ['sv-SE', 'sv', ['Användarnamn', 'Lösenord', 'Logga in']],
    ['de-DE', 'en', ['Username', 'Password', 'Sign in']],
  ] as const) {
    test.describe(locale, () => {
      test.use({ locale });

      test(`gets ${lang}, not stored`, async ({ page }) => {
        await mockBackend(page);
        await page.goto('/');
        await expect(html(page)).toHaveAttribute('lang', lang);
        await page.getByLabel(user).fill('admin');
        await page.getByLabel(password).fill('admin');
        const asked = page.waitForRequest('**/repository/api/**');
        await page.getByRole('button', { name: signInName }).click();
        // The API asks for the language the UI shows, not the browser's own.
        expect((await asked).headers()['accept-language']).toBe(lang);
        await expect(banner(page)).toBeVisible();
        expect(await page.evaluate(() => localStorage.getItem('armanium.language'))).toBeNull();
      });
    });
  }

  test.describe('a stored choice', () => {
    test.use({ locale: 'sv-SE' });

    test('wins over the browser', async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem('armanium.language', 'en'));
      await mockBackend(page);
      await page.goto('/');
      await signIn(page, 'admin');
      await expect(html(page)).toHaveAttribute('lang', 'en');
    });
  });
});
