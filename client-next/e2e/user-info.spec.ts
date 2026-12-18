import { expect, test, type Page } from '@playwright/test';
import { axe, file, login, type MockState } from './helpers';

const details = (page: Page) => page.getByRole('complementary');
const popup = (page: Page) => page.getByRole('dialog');
const state = (extra: Partial<MockState> = {}): MockState => ({ expired: false, ...extra });

test.describe('the user pop-up', () => {
  test('a name in the details opens what is stored about the user; a press outside closes it, Escape returns focus', async ({ page }) => {
    await login(page, state(), '/browse/lib?sel=budget');
    const name = details(page).getByRole('button', { name: 'Ann Author' }).first();
    // In the sentence, as the name was before.
    await expect(details(page).locator('dd', { has: page.getByRole('button', { name: 'Ann Author' }) }).first()).toHaveText(/^\S.*, Ann Author$/);
    await name.click();
    await expect(popup(page).getByRole('heading')).toHaveText('Ann Author');
    await expect(popup(page).locator('dt')).toHaveText(['User name', 'E-mail', 'Job title', 'Organisation', 'Location', 'Telephone']);
    await expect(popup(page).locator('dd')).toHaveText(['ann', 'ann@example.com', 'Editor', 'Example Publishing', 'Stockholm', '+46 8 123 45 67']);
    await expect(popup(page).getByRole('link', { name: 'ann@example.com' })).toHaveAttribute('href', 'mailto:ann@example.com');
    expect((await axe(page)).violations).toEqual([]);

    // A press anywhere outside (on the underlay that covers the page).
    await page.mouse.click(5, 300);
    await expect(popup(page)).toHaveCount(0);

    await name.focus();
    await page.keyboard.press('Enter');
    await expect(popup(page).getByRole('heading')).toHaveText('Ann Author');
    await page.keyboard.press('Escape');
    await expect(popup(page)).toHaveCount(0);
    await expect(name).toBeFocused();
  });

  test('a disabled account says so; a user the repository no longer knows has no more information', async ({ page }) => {
    const s = state({ extraNodes: [file('ghostly', 'ghostly.txt', 'lib', { mime: 'text/plain', size: 10, creator: 'carl', modifier: 'ghost' })] });
    await login(page, s, '/browse/lib?sel=ghostly');
    await details(page).getByRole('button', { name: 'Carl Creator' }).click();
    await expect(popup(page)).toContainText('This account is disabled.');
    await page.keyboard.press('Escape');
    await details(page).getByRole('button', { name: 'ghost', exact: true }).click();
    await expect(popup(page).getByRole('status')).toHaveText('No more information about this user is available.');
  });

  test('in a search hit and a table row the name opens the pop-up, not the row', async ({ page }) => {
    await login(page, state(), '/search?q=budget');
    const hit = page.getByRole('grid').getByRole('row').filter({ hasText: 'budget.xlsx' });
    await hit.getByRole('button', { name: 'Ann Author' }).click();
    await expect(popup(page).getByRole('heading')).toHaveText('Ann Author');
    await expect(page).toHaveURL(/\/search\?/);
    await page.keyboard.press('Escape');

    await page.goto('/browse/lib');
    await page.getByRole('button', { name: 'List view' }).click();
    const row = page.locator('table.doc-table').getByRole('row').filter({ hasText: 'deck.pptx' });
    await row.getByRole('button', { name: 'Carl Creator' }).click();
    await expect(popup(page).getByRole('heading')).toHaveText('Carl Creator');
    await expect(page).not.toHaveURL(/sel=deck/);
  });
});
