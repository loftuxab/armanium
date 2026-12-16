import { expect, test, type Page } from '@playwright/test';
import { ACTIVITIES, axe, file, login, type MockState } from './helpers';
import { checkView } from './mobile-helpers';

// The Home page (/home): the user's recent documents, the activities of their sites and their favourites.
test.use({ locale: 'en-US', timezoneId: 'UTC' });

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

/** Two recent documents of admin's (a site and My Files), an old one, and a recent one of another user's. */
const recent = (): MockState['extraNodes'] => [
  file('r-site', 'budget.xlsx', 'lib', { mime: 'application/vnd.ms-excel', size: 100, creator: 'admin', modifier: 'admin', modifiedAt: hoursAgo(2) }),
  file('r-home', 'todo.txt', 'home-admin-projects', { mime: 'text/plain', size: 10, creator: 'admin', modifier: 'admin', modifiedAt: hoursAgo(30) }),
  file('r-old', 'archive.txt', 'lib', { mime: 'text/plain', size: 10, creator: 'admin', modifier: 'admin', modifiedAt: '2020-01-01T00:00:00.000Z' }),
  file('r-cora', 'cora-draft.txt', 'lib', { mime: 'text/plain', size: 10, creator: 'cora', modifier: 'cora', modifiedAt: hoursAgo(1) }),
];
const state = (extra: Partial<MockState> = {}): MockState => ({ expired: false, extraNodes: recent(), ...extra });

const card = (page: Page, name: string) => page.getByRole('region', { name });

test('lists recent documents, site activities and favourites, and opens them', async ({ page }) => {
  await login(page, state(), '/home');
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
  await expect(page).toHaveTitle(/^Home – /);

  const recentCard = card(page, 'My recent documents');
  await expect(recentCard.getByRole('link')).toHaveText(['budget.xlsx', 'todo.txt']);
  await expect(recentCard.getByRole('listitem').first()).toContainText('Demo Site');
  await expect(recentCard.getByRole('listitem').first()).toContainText('2 hours ago');
  await expect(recentCard.getByRole('listitem').nth(1)).toContainText('My Files');

  const activities = card(page, 'Site activities');
  const items = activities.getByRole('listitem');
  await expect(items).toHaveCount(3);
  await expect(items.nth(0)).toContainText('Cora Collaborator updated a document');
  await expect(items.nth(0).getByRole('link', { name: 'report.pdf' })).toHaveAttribute('href', /\/document\/report$/);
  await expect(items.nth(1)).toContainText('Administrator added a folder');
  await expect(items.nth(1).getByRole('link', { name: 'Alpha' })).toHaveAttribute('href', /\/browse\/alpha$/);
  await expect(items.nth(2)).toContainText('Rita Reader joined the site');
  await expect(items.nth(0).getByRole('link', { name: 'Demo Site' })).toHaveAttribute('href', /\/site\/demo$/);

  await expect(card(page, 'Favourites').getByRole('link')).toHaveText(['Beta', 'notes.txt']);
  expect((await axe(page)).violations).toEqual([]);

  await recentCard.getByRole('link', { name: 'budget.xlsx' }).click();
  await expect(page).toHaveURL(/\/document\/r-site$/);
});

test('filters the activities by who did them', async ({ page }) => {
  await login(page, state(), '/home');
  const activities = card(page, 'Site activities');
  await activities.getByLabel('Show').selectOption({ label: 'Mine' });
  await expect(activities.getByRole('listitem')).toHaveCount(2);
  await activities.getByLabel('Show').selectOption({ label: 'Others' });
  await expect(activities.getByRole('listitem')).toHaveCount(1);
  await expect(activities.getByRole('listitem')).toContainText('Cora Collaborator');
});

test('says when there is nothing, and when the feed cannot be read', async ({ page }) => {
  await login(page, state({ extraNodes: [], activitiesStatus: 501 }), '/home');
  await expect(card(page, 'My recent documents')).toContainText('You have not created or changed any document in the last 30 days.');
  await expect(card(page, 'Site activities').getByRole('alert')).toBeVisible();
});

test('pages through a long activity feed', async ({ page }) => {
  const many = Array.from({ length: 25 }, (_, i) => ({ ...ACTIVITIES[0], id: 100 - i }));
  await login(page, state({ activities: many }), '/home');
  const activities = card(page, 'Site activities');
  await expect(activities.getByRole('listitem')).toHaveCount(20);
  await activities.getByRole('button', { name: /more/i }).click();
  await expect(activities.getByRole('listitem')).toHaveCount(25);
});

test('is reached from the left panel, and is the start page when the config says so', async ({ page }) => {
  await login(page, state());
  await expect(page).toHaveURL(/\/browse\//);
  await page.getByRole('link', { name: 'Home', exact: true }).click();
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByRole('link', { name: 'Home', exact: true })).toHaveAttribute('aria-current', 'page');

  await page.context().route('**/app.config.json', (route) => route.fulfill({ json: { home: { start: true } } }));
  await page.goto('/');
  await expect(page).toHaveURL(/\/home$/);
});

test('is left out when switched off', async ({ page }) => {
  await page.context().route('**/app.config.json', (route) => route.fulfill({ json: { home: { enabled: false } } }));
  await login(page, state(), '/home');
  await expect(page).toHaveURL(/\/browse\//);
  await expect(page.getByRole('link', { name: 'Home', exact: true })).toHaveCount(0);
});

test.describe('mobile', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('is in the bottom navigation and fits the screen', async ({ page }) => {
    await login(page, state());
    await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Home' }).click();
    await expect(page).toHaveURL(/\/home$/);
    await expect(card(page, 'My recent documents').getByRole('link')).toHaveText(['budget.xlsx', 'todo.txt']);
    await checkView(page);
  });
});
