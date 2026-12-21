import { expect, type Page, type Route } from '@playwright/test';
import { file, mockBackend, signIn } from '../helpers';

// The mocked backend for the samples: core's (../helpers.ts) with a folder Beta of 50 documents, and the two webscripts
// of the invented product that src/extension-samples/useSamplePublishAvailable.ts asks (the sample's own, not core
// endpoints): the user's permissions and a folder's status.

export const DOCS = Array.from({ length: 50 }, (_, i) => file(`pub-${i}`, `pub-${String(i).padStart(2, '0')}.txt`, 'beta', { mime: 'text/plain', size: 10, version: '1.0' }));

export interface Sample {
  /** The product's actions for the user, or an HTTP status the permissions call fails with. */
  permissions?: string[] | number;
  /** The folder's status, or an HTTP status the call fails with. */
  publishable?: boolean | number;
  /** Hold the folder-status calls until `release()`. */
  hold?: boolean;
}

const answer = (route: Route, value: object | number) =>
  typeof value === 'number' ? route.fulfill({ status: value, body: 'failed' }) : route.fulfill({ json: value });

/** Mocks core's backend and the two webscripts; `answered` settles when the first answers have come. */
export async function mockSample(page: Page, { permissions = ['publish'], publishable = true, hold = false }: Sample = {}) {
  const asked = { permissions: 0, folders: [] as string[] };
  const held: Route[] = [];
  await mockBackend(page, { expired: false, extraNodes: DOCS });
  // After mockBackend, so these routes come first.
  await page.route('**/repository/s/sample/permissions', (route) => {
    asked.permissions++;
    return answer(route, typeof permissions === 'number' ? permissions : { actions: permissions });
  });
  await page.route('**/repository/s/sample/folders/*/status', (route) => {
    asked.folders.push(new URL(route.request().url()).pathname.split('/').at(-2)!);
    if (hold) return void held.push(route);
    return answer(route, typeof publishable === 'number' ? publishable : { publishable });
  });
  const answered = Promise.all([page.waitForResponse('**/s/sample/permissions'), ...(hold ? [] : [page.waitForResponse('**/s/sample/folders/*/status')])]);
  return {
    asked,
    answered,
    release: () => Promise.all(held.splice(0).map((r) => answer(r, typeof publishable === 'number' ? publishable : { publishable }))),
  };
}

/** `mockSample`, then `path` signed in as admin. */
export async function open(page: Page, path: string, sample: Sample = {}) {
  const mocked = await mockSample(page, sample);
  await page.goto(path);
  await signIn(page, 'admin');
  return mocked;
}

/** The items of a row's ⋯ menu, with the menu closed again. */
export async function rowMenu(page: Page, name: string) {
  await page.getByRole('main').getByRole('button', { name: `More actions for ${name}`, exact: true }).click();
  const items = await page.getByRole('menu').getByRole('menuitem').allTextContents();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  return items;
}
