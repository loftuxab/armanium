import { expect, test, type Page } from './test';
import { axe, mockBackend } from './helpers';

const VALIDATE = '**/authentication/versions/1/tickets/-me-';
const ticket = (page: Page) => page.evaluate(() => localStorage.getItem('armanium.ticket'));

/** A stored session as left by an earlier visit, then a reload so the app restores it. */
async function withStoredSession(page: Page) {
  await mockBackend(page);
  await page.goto('/');
  await page.evaluate(() => {
    localStorage.setItem('armanium.ticket', 'TICKET_test');
    localStorage.setItem('armanium.user', 'admin');
  });
}

test('a server error while validating the ticket keeps the session and offers a retry', async ({ page }) => {
  await withStoredSession(page);
  await page.route(VALIDATE, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }));
  await page.reload();

  await expect(page.getByRole('alert')).toHaveText('Could not restore your session. Try again.');
  await expect(page.getByRole('button', { name: 'Sign in' })).toHaveCount(0);
  await expect(page.getByRole('banner')).toHaveCount(0);
  expect(await ticket(page)).toBe('TICKET_test');
  expect((await axe(page)).violations).toEqual([]);

  await page.unroute(VALIDATE);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('banner')).toContainText('Administrator');
  expect(await ticket(page)).toBe('TICKET_test');
});

test('an aborted ticket validation keeps the session', async ({ page }) => {
  await withStoredSession(page);
  await page.route(VALIDATE, (route) => route.abort());
  await page.reload();

  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in' })).toHaveCount(0);
  expect(await ticket(page)).toBe('TICKET_test');
});

test('a rejected ticket clears the session and shows the login page', async ({ page }) => {
  await withStoredSession(page);
  await page.route(VALIDATE, (route) => route.fulfill({ status: 401, contentType: 'application/json', body: '{}' }));
  await page.reload();

  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  expect(await ticket(page)).toBeNull();
});

test('the restore error is shown in Swedish', async ({ page }) => {
  await withStoredSession(page);
  await page.evaluate(() => localStorage.setItem('armanium.language', 'sv'));
  await page.route(VALIDATE, (route) => route.fulfill({ status: 503, body: '' }));
  await page.reload();
  await expect(page.getByRole('button', { name: 'Försök igen' })).toBeVisible();
});

test('a network failure during login shows the network message without a page error', async ({ page }) => {
  const errors: Error[] = [];
  page.on('pageerror', (e) => errors.push(e));
  await mockBackend(page);
  await page.route('**/authentication/versions/1/tickets', (route) => route.abort());
  await page.goto('/');
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password').fill('admin');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toHaveText('Could not reach the server. Try again later.');
  await page.waitForTimeout(300);
  expect(errors).toEqual([]);
});
