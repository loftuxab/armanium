import { expect, test, type Page } from './test';
import { axe, login, mockBackend, signIn, type MockState, setLanguage } from './helpers';

test('login page has no axe violations', async ({ page }) => {
  await mockBackend(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  expect((await axe(page)).violations).toEqual([]);
});

test('wrong credentials show an alert and raise no page error', async ({ page }) => {
  const errors: Error[] = [];
  page.on('pageerror', (e) => errors.push(e));
  await mockBackend(page);
  await page.goto('/');
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password').fill('nope');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toHaveText('Wrong username or password.');
  await page.waitForTimeout(300); // an unhandled rejection surfaces a tick after the failure
  expect(errors).toEqual([]);
});

test('the login page is titled Sign in; a failed sign-in from the button keeps focus on it, and a second press while signing in sends nothing', async ({ page }) => {
  await mockBackend(page);
  let posts = 0;
  let release = () => {};
  const held = new Promise<void>((r) => { release = r; });
  await page.route('**/authentication/versions/1/tickets', async (route) => {
    posts++;
    await held;
    return route.fallback();
  });
  await page.goto('/');
  await expect(page).toHaveTitle('Sign in – Armanium');
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password').fill('nope');
  const button = page.getByRole('button', { name: /^(Sign in|Signing in…)$/ });
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(button).toHaveText('Signing in…');
  await page.keyboard.press('Enter');
  release();
  await expect(page.getByRole('alert')).toHaveText('Wrong username or password.');
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeFocused();
  expect(posts).toBe(1);
});

test('logging in shows the shell without axe violations', async ({ page }) => {
  await login(page);
  await expect(page.getByRole('main')).toBeVisible();
  await expect(page.getByRole('banner')).toContainText('Administrator');
  expect((await axe(page)).violations).toEqual([]);
});

test('keyboard resizing the left separator changes aria-valuenow by 16', async ({ page }) => {
  await login(page);
  const separator = page.getByRole('separator', { name: 'Resize Browse' });
  const before = Number(await separator.getAttribute('aria-valuenow'));
  await separator.focus();
  await page.keyboard.press('ArrowRight');
  await expect(separator).toHaveAttribute('aria-valuenow', String(before + 16));
});

test('the separator goes to its minimum with Home, its maximum with End and back to the default with Enter', async ({ page }) => {
  await login(page);
  const separator = page.getByRole('separator', { name: 'Resize Browse' });
  const width = (attr: string) => separator.getAttribute(attr);
  const [initial, min, max] = [await width('aria-valuenow'), await width('aria-valuemin'), await width('aria-valuemax')];
  await separator.focus();
  await page.keyboard.press('Home');
  await expect(separator).toHaveAttribute('aria-valuenow', min!);
  await page.keyboard.press('End');
  await expect(separator).toHaveAttribute('aria-valuenow', max!);
  await page.keyboard.press('Enter');
  await expect(separator).toHaveAttribute('aria-valuenow', initial!);
});

test('switching language changes html lang and a visible label', async ({ page }) => {
  await login(page);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  // The h1 is now the folder name; the left panel title is the translated label.
  await expect(page.getByRole('heading', { level: 2, name: 'Browse' })).toBeVisible();
  await setLanguage(page, 'Svenska');
  await expect(page.locator('html')).toHaveAttribute('lang', 'sv');
  await expect(page.getByRole('heading', { level: 2, name: 'Bläddra' })).toBeVisible();
  await setLanguage(page, 'Português (Brasil)');
  await expect(page.locator('html')).toHaveAttribute('lang', 'pt-BR');
  await expect(page.getByRole('heading', { level: 2, name: 'Navegar' })).toBeVisible();
});

test('search navigates and logout returns to the login page', async ({ page }) => {
  await login(page);
  await page.getByRole('searchbox', { name: 'Search all sites' }).fill('annual report');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/search\?q=annual%20report$/);
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
});

// The landing redirect from `/` waits for the sites; whatever the user does meanwhile wins.
for (const [name, go, url] of [
  ['a search', (page: Page) => page.getByRole('searchbox', { name: 'Search all sites' }).fill('annual report').then(() => page.keyboard.press('Enter')), /\/search\?q=annual%20report$/],
  ['a link to a document', async (page: Page) => {
      await page.getByRole('button', { name: /Favourites/ }).click();
      await page.getByRole('link', { name: 'notes.txt' }).click();
    }, /\/document\/notes$/],
] as const) {
  test(`${name} followed before the landing site is known is not overridden by the landing redirect`, async ({ page }) => {
    await mockBackend(page);
    // Every sites request is held back, so the landing redirect waits until the user has moved on.
    await page.route(/\/(queries\/)?sites\?/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.fallback();
    });
    await page.goto('/');
    await signIn(page, 'admin');
    await go(page);
    await expect(page).toHaveURL(url);
    await page.waitForTimeout(2500);
    await expect(page).toHaveURL(url);
  });
}

// react-router changes the URL first and re-renders afterwards, and the redirect can fire in between.
// Here the URL changes while the page has not caught up, as it does when the user acts at that moment.
for (const target of ['/search?q=annual%20report', '/document/notes']) {
  test(`the landing redirect does not override a navigation to ${target.split('?')[0]} that the page has not rendered yet`, async ({ page }) => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await mockBackend(page);
    await page.route(/relativePath=.*documentLibrary/, async (route) => {
      await held;
      await route.fallback();
    });
    await page.goto('/');
    await signIn(page, 'admin');
    await expect(page.getByRole('main').getByRole('status').filter({ hasText: 'Loading…' })).toBeVisible();
    await page.evaluate((to) => history.pushState(null, '', to), target);
    release();
    await page.waitForTimeout(1000);
    expect(page.url()).toBe(new URL(target, page.url()).href);
  });
}

test('a 401 from any API call clears the session and shows the login page', async ({ page }) => {
  const state = { expired: false };
  await login(page, state);
  expect(await page.evaluate(() => localStorage.getItem('armanium.ticket'))).toBeTruthy();
  state.expired = true;
  // No M0 user action makes an authenticated call, so call the app's own api module directly.
  await page.evaluate(async () => {
    const { apis } = await import('/src/core/api/client.ts');
    await apis.people.getPerson('-me-').catch(() => undefined);
  });
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('armanium.ticket'))).toBeNull();
});

test('customer theme.css overrides theme tokens regardless of load order', async ({ page }) => {
  await page.route('**/theme.css', (route) =>
    route.fulfill({ contentType: 'text/css', body: ':root{--header-bg:#003300}' }),
  );
  await login(page);
  await expect(page.getByRole('banner')).toHaveCSS('background-color', 'rgb(0, 51, 0)');
});

test('hiding and showing a side panel keeps keyboard focus on the toggle button', async ({ page }) => {
  await login(page);
  await expect(page.locator('body')).toBeFocused(); // initial render must not steal focus
  const hide = page.getByRole('button', { name: 'Hide Browse' });
  await hide.focus();
  await page.keyboard.press('Enter');
  const show = page.getByRole('button', { name: 'Show Browse' });
  await expect(show).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Hide Browse' })).toBeFocused();
});

test('language buttons: accessible name starts with the visible text and axe does not flag them', async ({ page }) => {
  // The side-by-side buttons are shown for exactly two languages.
  await page.context().route('**/app.config.json', (route) => route.fulfill({ json: { languages: ['en', 'sv'] } }));
  await login(page);
  const sv = page.getByRole('radio', { name: 'SV' });
  await expect(sv).toHaveText(/^SV/);
  await expect(sv).toContainText('Svenska');
  const results = await axe(page);
  const ids = [...results.violations, ...results.incomplete].map((r) => r.id);
  expect(ids).not.toContain('label-content-name-mismatch');
});

test('the selected language button shows a focus ring that contrasts with its white background', async ({ page }) => {
  await page.context().route('**/app.config.json', (route) => route.fulfill({ json: { languages: ['en', 'sv'] } }));
  await login(page);
  const en = page.getByRole('radio', { name: /^EN/ });
  await page.getByRole('radio', { name: /^SV/ }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(en).toBeFocused();
  await expect(en).toHaveAttribute('aria-checked', 'true');
  await expect(en).toHaveCSS('outline-color', 'rgb(13, 71, 161)'); // --primary-text on #fff, 8.6:1
});

test('the header search field, its scope list and the panel separators are visible at rest (3:1)', async ({ page }) => {
  await login(page);
  // White at 0.7 over the default accent #1565c0: 3.7:1.
  await expect(page.locator('.header-search')).toHaveCSS('border-top-color', 'rgba(255, 255, 255, 0.7)');
  // The scope list and the language dropdown (more than two languages, as by default).
  await expect(page.locator('.header-scope')).toHaveCount(2);
  for (const select of await page.locator('.header-scope').all()) await expect(select).toHaveCSS('border-top-color', 'rgba(255, 255, 255, 0.7)');
  // A grip in --border-strong (#7d8896): 3.2:1 on --bg, 3.6:1 on white.
  await expect(page.getByRole('separator', { name: 'Resize Browse' })).toHaveCSS('background-image', /rgb\(125, 136, 150\)/);
});

test('nothing cached for one user is shown to the next, after logout and after a 401', async ({ page }) => {
  const state: MockState = { expired: false };
  const sites = () => page.getByRole('navigation', { name: 'Browse' }).getByRole('region', { name: 'Sites' }).getByRole('list').first().getByRole('link');
  await login(page, state);
  await expect(sites()).toHaveText([/Demo Site/, /Zeta Site/]);
  await page.getByRole('button', { name: 'Log out' }).click();
  await signIn(page, 'bob');
  await expect(page.getByRole('banner')).toContainText('Bob Builder');
  await expect(sites()).toHaveText([/Zeta Site/]);
  await expect(page.getByRole('banner')).not.toContainText('Demo Site');

  // The session expires; admin signs in again and must not see bob's data. Any call made from
  // now on gets the 401 (a background refetch may come first), so make one directly.
  state.expired = true;
  await page.evaluate(async () => {
    const { apis } = await import('/src/core/api/client.ts');
    await apis.people.getPerson('-me-').catch(() => undefined);
  });
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  state.expired = false;
  await signIn(page, 'admin');
  await expect(page.getByRole('banner')).toContainText('Administrator');
  await expect(sites()).toHaveText([/Demo Site/, /Zeta Site/]);
});

test.describe('the place of an ended session is not the next one\'s', () => {
  const lastSites = (page: Page) =>
    page.evaluate(() => [localStorage.getItem('armanium.lastSite.admin'), localStorage.getItem('armanium.lastSite.bob')]);

  test('after logout the next user lands by the normal rule', async ({ page }) => {
    await login(page, { expired: false }, '/browse/alpha');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Alpha');
    await page.getByRole('button', { name: 'Log out' }).click();
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
    await expect(page).toHaveURL('/');
    await signIn(page, 'bob');
    // bob is not a member of the private Demo Site; his only site is Zeta Site.
    await expect(page).toHaveURL(/\/browse\/lib2$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Zeta Site');
    expect(await lastSites(page)).toEqual(['demo', 'other']);
  });

  test('after a 401 the next user lands by the normal rule', async ({ page }) => {
    const state: MockState = { expired: false };
    await login(page, state, '/browse/alpha');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Alpha');
    state.expired = true;
    await page.evaluate(async () => {
      const { apis } = await import('/src/core/api/client.ts');
      await apis.people.getPerson('-me-').catch(() => undefined);
    });
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
    await expect(page).toHaveURL('/');
    state.expired = false;
    await signIn(page, 'bob');
    await expect(page).toHaveURL(/\/browse\/lib2$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Zeta Site');
    expect(await lastSites(page)).toEqual(['demo', 'other']);
  });

  test('a link opened while signed out is where login leads, also when the stored session was rejected', async ({ page }) => {
    await mockBackend(page);
    await page.goto('/browse/alpha');
    await signIn(page, 'admin');
    await expect(page).toHaveURL(/\/browse\/alpha$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Alpha');

    await page.evaluate(() => localStorage.setItem('armanium.ticket', 'TICKET_old'));
    await page.route('**/authentication/versions/1/tickets/-me-', (route) =>
      route.request().method() === 'GET' ? route.fulfill({ status: 401, contentType: 'application/json', body: '{}' }) : route.fallback(),
    );
    await page.goto('/browse/beta');
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
    await page.unroute('**/authentication/versions/1/tickets/-me-');
    await signIn(page, 'admin');
    await expect(page).toHaveURL(/\/browse\/beta$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Beta');
  });
});
