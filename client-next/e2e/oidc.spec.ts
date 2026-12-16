import { createHash } from 'node:crypto';
import { expect as baseExpect, test, type Page } from '@playwright/test';
import { axe, mockBackend } from './helpers';

// A sign-in is three full page loads (app, provider, app): more than the default wait on a busy machine.
const expect = baseExpect.configure({ timeout: 15_000 });

const ISSUER = 'https://idp.test';
const APP = 'http://localhost:5173/';
const DISCOVERY = {
  issuer: ISSUER,
  authorization_endpoint: `${ISSUER}/authorize`,
  token_endpoint: `${ISSUER}/token`,
  end_session_endpoint: `${ISSUER}/logout`,
};
const CORS = { 'Access-Control-Allow-Origin': '*' };
const SSO = 'Sign in with single sign-on';

interface Provider {
  /** Query of each request to the authorization endpoint. */
  authorize: URLSearchParams[];
  /** Form body of each request to the token endpoint. */
  token: URLSearchParams[];
  /** Every request the browser sent to the provider. */
  requests: string[];
  /** `Authorization` of every request to the repository, by path. */
  alfresco: { path: string; authorization: string }[];
}

/**
 * A mocked provider and repository in OpenID Connect mode. `answer` turns the authorization request into the query the
 * provider sends the browser back to the app with (default: a code and the same state).
 */
async function oidc(page: Page, {
  logout = 'local',
  language = 'en',
  answer = (q: URLSearchParams) => `code=CODE1&state=${q.get('state')}&session_state=s1&iss=${encodeURIComponent(ISSUER)}`,
}: { logout?: 'local' | 'idp'; language?: string; answer?: (q: URLSearchParams) => string } = {}): Promise<Provider> {
  const provider: Provider = { authorize: [], token: [], requests: [], alfresco: [] };
  await page.context().route('**/app.config.json', (route) => route.fulfill({
    json: { defaultLanguage: language, auth: { type: 'oidc', oidc: { issuer: ISSUER, clientId: 'web-client', logout } } },
  }));
  await mockBackend(page);
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.origin === ISSUER) provider.requests.push(url.pathname);
    if (url.pathname.startsWith('/repository/')) provider.alfresco.push({ path: url.pathname, authorization: request.headers().authorization ?? '' });
  });
  await page.route(`${ISSUER}/.well-known/openid-configuration`, (route) => route.fulfill({ json: DISCOVERY, headers: CORS }));
  await page.route(`${ISSUER}/authorize?*`, (route) => {
    const query = new URL(route.request().url()).searchParams;
    provider.authorize.push(query);
    return route.fulfill({ contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(`${APP}?${answer(query)}`)})</script>` });
  });
  await page.route(`${ISSUER}/token`, (route) => {
    provider.token.push(new URLSearchParams(route.request().postData() ?? ''));
    return route.fulfill({ json: { access_token: 'ACCESS1', id_token: 'ID1', refresh_token: 'REFRESH1', token_type: 'Bearer' }, headers: CORS });
  });
  await page.route(`${ISSUER}/logout?*`, (route) => route.fulfill({ contentType: 'text/html', body: '<title>Signed out</title><p>Signed out</p>' }));
  // The repository's identity-service subsystem: the provider's token is accepted on the two exchange calls. Any other
  // call, and these with the ticket, go to the mock unchanged (registered later, so this handler is asked first).
  await page.route(
    (url) => /\/authentication\/versions\/1\/tickets\/-me-$|\/alfresco\/versions\/1\/people\/-me-$/.test(url.pathname),
    (route) => {
      const authorization = route.request().headers().authorization ?? '';
      if (!authorization.startsWith('Bearer ')) return route.fallback();
      if (authorization !== 'Bearer ACCESS1') return route.fulfill({ status: 401, json: { error: { statusCode: 401 } } });
      return route.fulfill({ json: { entry: { id: route.request().url().includes('/tickets/') ? 'TICKET_test' : 'admin' } } });
    },
  );
  return provider;
}

test('the login page offers only single sign-on, without axe violations (en, and sv on a phone)', async ({ page }) => {
  await oidc(page);
  await page.goto('/');
  await expect(page.getByRole('button', { name: SSO })).toBeVisible();
  await expect(page.getByRole('textbox')).toHaveCount(0);
  expect((await axe(page)).violations).toEqual([]);

  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.context().unrouteAll({ behavior: 'ignoreErrors' });
  await oidc(page, { language: 'sv' });
  await page.setViewportSize({ width: 375, height: 812 }); // the mobile layout
  // The browser's English now wins over defaultLanguage on a first visit: choose Swedish as a user would have.
  await page.evaluate(() => localStorage.setItem('armanium.language', 'sv'));
  await page.reload();
  await expect(page.getByRole('button', { name: 'Logga in med SSO' })).toBeVisible();
  await expect(page.getByRole('textbox')).toHaveCount(0);
  expect((await axe(page)).violations).toEqual([]);
});

test('an unreachable provider keeps focus on the sign-in button', async ({ page }) => {
  await oidc(page);
  await page.route(`${ISSUER}/.well-known/openid-configuration`, (route) => route.abort('connectionrefused'));
  await page.goto('/');
  await page.getByRole('button', { name: SSO }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('Could not reach the sign-in service. Try again later.');
  await expect(page.getByRole('button', { name: SSO })).toBeFocused();
});

test('a deep link signs in through the provider and lands on the deep link', async ({ page }) => {
  const provider = await oidc(page);
  await page.goto('/search?q=annual%20report#x');
  await page.getByRole('button', { name: SSO }).click();
  await expect(page.getByRole('banner')).toContainText('Administrator');
  await expect(page).toHaveURL(`${APP}search?q=annual%20report#x`);

  expect(provider.authorize).toHaveLength(1);
  const [query] = provider.authorize;
  expect(Object.fromEntries(query)).toMatchObject({
    response_type: 'code', client_id: 'web-client', redirect_uri: APP, scope: 'openid profile email', code_challenge_method: 'S256',
  });
  // Redeemed once (StrictMode runs the start effect twice), with the verifier of the challenge and no secret.
  expect(provider.token).toHaveLength(1);
  const [form] = provider.token;
  expect([...form.keys()].sort()).toEqual(['client_id', 'code', 'code_verifier', 'grant_type', 'redirect_uri']);
  expect(Object.fromEntries(form)).toMatchObject({ grant_type: 'authorization_code', code: 'CODE1', redirect_uri: APP, client_id: 'web-client' });
  expect(createHash('sha256').update(form.get('code_verifier')!).digest('base64url')).toBe(query.get('code_challenge'));

  // The access token is sent to the two exchange calls only; everything after that carries the ticket.
  const bearer = provider.alfresco.filter((r) => r.authorization.startsWith('Bearer '));
  expect(bearer.map((r) => r.path).sort()).toEqual([
    '/repository/api/-default-/public/alfresco/versions/1/people/-me-',
    '/repository/api/-default-/public/authentication/versions/1/tickets/-me-',
  ]);
  const rest = provider.alfresco.filter((r) => !r.authorization.startsWith('Bearer '));
  expect(rest.length).toBeGreaterThan(0);
  // js-api sends `ROLE_TICKET:<ticket>`, the client's own fetches the bare ticket; both are the ticket.
  const ticket = ['ROLE_TICKET:TICKET_test', 'TICKET_test'].map((t) => `Basic ${Buffer.from(t).toString('base64')}`);
  expect(rest.filter((r) => !ticket.includes(r.authorization))).toEqual([]);
  expect(await page.evaluate(() => Object.keys(sessionStorage))).toEqual([]);
});

test('a tampered returnTo that normalises to another origin ends signed in at the landing page', async ({ page }) => {
  const errors: Error[] = [];
  page.on('pageerror', (e) => errors.push(e));
  await oidc(page);
  // Rewrites the pending entry on the way back from the provider, before the app reads it.
  await page.addInitScript(() => {
    const raw = location.hostname === 'localhost' && location.search.includes('code=') && sessionStorage.getItem('armanium.oidc.pending');
    if (raw) sessionStorage.setItem('armanium.oidc.pending', JSON.stringify({ ...JSON.parse(raw), returnTo: '/.//evil.example.com' }));
  });
  await page.goto('/search?q=report');
  await page.getByRole('button', { name: SSO }).click();
  await expect(page.getByRole('banner')).toContainText('Administrator');
  expect(new URL(page.url()).origin).toBe(new URL(APP).origin);
  expect(page.url()).not.toContain('evil');
  expect(page.url()).not.toContain('search');
  expect(errors).toEqual([]);
});

for (const [opened, clean] of [['/?code=STRAY&state=S', APP], ['/search?q=report&code=STRAY&state=S', `${APP}search?q=report`]]) {
  test(`a callback the app did not start is refused: ${opened}`, async ({ page }) => {
    const provider = await oidc(page);
    await page.goto(opened);
    await expect(page.getByRole('alert')).toHaveText('The answer from the sign-in service could not be trusted. Sign in again.');
    expect(page.url()).toBe(clean);
    await page.waitForTimeout(300);
    expect(page.url()).toBe(clean);
    expect(provider.token).toEqual([]);
    expect(provider.requests).toEqual([]);
    // The router dropped them too: a sign-in from here returns to the page without them.
    await page.getByRole('button', { name: SSO }).click();
    await expect(page.getByRole('banner')).toContainText('Administrator');
    expect(page.url()).not.toMatch(/[?&](code|state)=/);
    if (opened.startsWith('/search')) await expect(page).toHaveURL(`${APP}search?q=report`);
  });
}

test('a callback on "//" (unparsable as a path) shows the login page with the alert', async ({ page }) => {
  const errors: Error[] = [];
  page.on('pageerror', (e) => errors.push(e));
  const provider = await oidc(page);
  await page.goto(`${APP}/?code=x&state=y`);
  await expect(page.getByRole('alert')).toHaveText('The answer from the sign-in service could not be trusted. Sign in again.');
  await expect(page.getByRole('button', { name: SSO })).toBeEnabled();
  expect(page.url()).toBe(APP);
  expect(provider.token).toEqual([]);
  expect(errors).toEqual([]);
});

test('a sign-in started at "//" ends signed in at the landing page', async ({ page }) => {
  const errors: Error[] = [];
  page.on('pageerror', (e) => errors.push(e));
  const provider = await oidc(page);
  await page.goto(`${APP}/`);
  await page.getByRole('button', { name: SSO }).click();
  await expect(page.getByRole('banner')).toContainText('Administrator');
  expect(provider.token).toHaveLength(1);
  expect(new URL(page.url()).pathname).not.toMatch(/^\/\//);
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a refusal by the provider is shown on the login page', async ({ page }) => {
  await oidc(page, { answer: (q) => `error=access_denied&error_description=The+user+cancelled&state=${q.get('state')}` });
  await page.goto('/');
  await page.getByRole('button', { name: SSO }).click();
  await expect(page.getByRole('alert')).toHaveText('The sign-in service did not sign you in: The user cancelled');
  expect(page.url()).toBe(APP);
  await expect(page.getByRole('button', { name: SSO })).toBeEnabled();
});

test('an answer with another state is refused', async ({ page }) => {
  const provider = await oidc(page, { answer: () => 'code=CODE1&state=forged' });
  await page.goto('/');
  await page.getByRole('button', { name: SSO }).click();
  await expect(page.getByRole('alert')).toHaveText('The answer from the sign-in service could not be trusted. Sign in again.');
  expect(page.url()).toBe(APP);
  expect(provider.token).toEqual([]);
});

test('logout "local" returns to the login page and leaves the provider alone', async ({ page }) => {
  const provider = await oidc(page);
  await page.goto('/');
  await page.getByRole('button', { name: SSO }).click();
  await expect(page.getByRole('banner')).toBeVisible();
  const before = provider.requests.length;
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page.getByRole('button', { name: SSO })).toBeVisible();
  await page.waitForTimeout(300);
  expect(provider.requests.slice(before)).toEqual([]);
  expect(page.url()).toBe(APP);
});

test('logout "idp" goes on to the provider\'s end-session endpoint', async ({ page }) => {
  await oidc(page, { logout: 'idp' });
  await page.goto('/');
  await page.getByRole('button', { name: SSO }).click();
  await expect(page.getByRole('banner')).toBeVisible();
  await page.getByRole('button', { name: 'Log out' }).click();
  await page.waitForURL(`${ISSUER}/logout?*`);
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({ post_logout_redirect_uri: APP, client_id: 'web-client', id_token_hint: 'ID1' });
});

test('password mode keeps the username and password form', async ({ page }) => {
  await mockBackend(page);
  await page.goto('/');
  await expect(page.getByLabel('Username')).toBeVisible();
  await expect(page.getByLabel('Password')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: SSO })).toHaveCount(0);
});
