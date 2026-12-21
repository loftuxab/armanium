import { expect, test } from '@playwright/test';
import { axe, panelMenuItems } from '../helpers';
import { open, rowMenu } from './sample-backend';

// src/extension-samples/useSamplePublishAvailable.ts: the sample Publish action is offered by the answers of two
// webscripts of an invented product (see sample-backend.ts): the user's permissions, once per session, and the folder's
// status, once per folder. Until both have answered, or when one fails, it is not offered.

test('50 rows, several row menus and the panel: one permissions request and one folder-status request', async ({ page }) => {
  const { asked, answered } = await open(page, '/browse/beta?sel=pub-3');
  await answered;
  // The panel first: Escape in a row menu also clears the current row.
  await expect.poll(() => panelMenuItems(page)).toContain('Publish');
  for (const name of ['pub-00.txt', 'pub-01.txt', 'pub-49.txt']) await expect.poll(() => rowMenu(page, name)).toContain('Publish');
  expect(asked).toEqual({ permissions: 1, folders: ['beta'] });
});

test('without the product\'s permission the action is in no menu', async ({ page }) => {
  const { asked, answered } = await open(page, '/browse/beta?sel=pub-3', { permissions: [] });
  await answered;
  expect(await panelMenuItems(page)).toContain('Info: pub-03.txt');
  expect(await panelMenuItems(page)).not.toContain('Publish');
  expect(await rowMenu(page, 'pub-00.txt')).not.toContain('Publish');
  expect(asked).toEqual({ permissions: 1, folders: ['beta'] });
});

test('while the folder status is not known the action is not offered; it is once the answer comes', async ({ page }) => {
  const { asked, answered, release } = await open(page, '/browse/beta', { hold: true });
  await answered;
  await expect.poll(() => asked.folders).toEqual(['beta']);
  const items = await rowMenu(page, 'pub-00.txt');
  expect(items).toContain('Download');
  expect(items).not.toContain('Publish');
  await release();
  await expect.poll(() => rowMenu(page, 'pub-00.txt')).toContain('Publish');
  expect(asked).toEqual({ permissions: 1, folders: ['beta'] });
});

test('a failed call: the action is not offered, no error is shown and the page works', async ({ page }) => {
  const { asked, answered } = await open(page, '/browse/beta?sel=pub-3', { publishable: 500 });
  await answered;
  const panel = await panelMenuItems(page);
  expect(panel).toContain('Info: pub-03.txt');
  expect(panel).not.toContain('Publish');
  const items = await rowMenu(page, 'pub-00.txt');
  expect(items).toContain('Download');
  expect(items).not.toContain('Publish');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.locator('.notice')).toHaveCount(0);
  // Not asked again for each row or menu.
  expect(asked).toEqual({ permissions: 1, folders: ['beta'] });
});

test('axe finds nothing on the open row menu with the action', async ({ page }) => {
  const { answered } = await open(page, '/browse/beta');
  await answered;
  await expect.poll(() => rowMenu(page, 'pub-00.txt')).toContain('Publish');
  await page.getByRole('main').getByRole('button', { name: 'More actions for pub-00.txt', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Publish', exact: true })).toBeVisible();
  expect((await axe(page)).violations).toEqual([]);
});
