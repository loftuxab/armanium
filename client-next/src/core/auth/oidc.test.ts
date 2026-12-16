import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../config/config';

const config = vi.hoisted(() => ({ current: {} as Pick<AppConfig, 'auth'> }));
vi.mock('../config/config', async (original) => ({
  ...(await original<typeof import('../config/config')>()),
  getConfig: () => config.current,
}));
vi.mock('../api/client', () => ({ storeSession: vi.fn(), resetApi: vi.fn() }));

const { storeSession, resetApi } = await import('../api/client');
const { endProviderSession, finishLogin, inAppPath, OidcError, pkceChallenge, startLogin, withoutProviderParams } = await import('./oidc');

const APP = 'https://app.example.com/client/';
const ISSUER = 'https://idp.example.com/realms/acme';
const DISCOVERY = {
  issuer: ISSUER,
  authorization_endpoint: `${ISSUER}/protocol/openid-connect/auth`,
  token_endpoint: `${ISSUER}/protocol/openid-connect/token`,
  end_session_endpoint: `${ISSUER}/protocol/openid-connect/logout`,
};

let session: Map<string, string>;
let fetchMock: ReturnType<typeof vi.fn>;
const loc = { href: '', origin: 'https://app.example.com', search: '', assign: vi.fn() };

function useOidc(logout: 'local' | 'idp' = 'local') {
  config.current = { auth: { type: 'oidc', oidc: { issuer: ISSUER, clientId: 'web', scope: 'openid profile email', logout } } };
}
function at(url: string) {
  loc.href = url;
  loc.search = new URL(url).search;
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** Answers discovery, the token endpoint and the two Bearer calls; `overrides` replace an answer by URL part. */
function backend(overrides: Record<string, () => Response> = {}) {
  fetchMock.mockImplementation(async (input: string) => {
    for (const [part, answer] of Object.entries(overrides)) if (input.includes(part)) return answer();
    if (input.endsWith('/.well-known/openid-configuration')) return json(DISCOVERY);
    if (input === DISCOVERY.token_endpoint) return json({ access_token: 'AT', id_token: 'IDT', refresh_token: 'RT' });
    if (input.endsWith('/tickets/-me-')) return json({ entry: { id: 'TICKET_x' } });
    if (input.endsWith('/people/-me-')) return json({ entry: { id: 'ann' } });
    return json({}, 404);
  });
}

beforeEach(() => {
  session = new Map();
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => session.get(k) ?? null,
    setItem: (k: string, v: string) => void session.set(k, v),
    removeItem: (k: string) => void session.delete(k),
  });
  loc.assign = vi.fn();
  at(APP);
  vi.stubGlobal('location', loc);
  vi.stubGlobal('history', { state: null, replaceState: (_s: unknown, _t: string, url: string) => at(url) });
  vi.stubGlobal('document', { baseURI: `${APP}?x=1#h` });
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  vi.mocked(storeSession).mockClear();
  vi.mocked(resetApi).mockClear();
  useOidc();
});
afterEach(() => vi.unstubAllGlobals());

const pending = (state = 'S1', returnTo = '/site/demo?x=1#y') =>
  session.set('armanium.oidc.pending', JSON.stringify({ verifier: 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk', state, returnTo }));

it('makes the RFC 7636 appendix B challenge', async () => {
  expect(await pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
});

it('keeps only in-app paths', () => {
  expect(inAppPath('/site/demo?q=1#x')).toBe('/site/demo?q=1#x');
  for (const bad of [
    'https://evil.example.com/', '//evil.example.com/x', '/\\evil.example.com', '/\t/evil.example.com', 'site', 7, undefined,
    // Each normalises to `//evil.example.com`.
    '/.//evil.example.com', '/a/..//evil.example.com', '/%2e//evil.example.com', '/search?q=a\\b',
  ]) {
    expect(inAppPath(bad)).toBe('/');
  }
});

it('removes the provider parameters from an in-app path', () => {
  expect(withoutProviderParams('/search?q=x&code=C&state=S&session_state=1&iss=i&error=e&error_description=d#h')).toBe('/search?q=x#h');
  expect(withoutProviderParams('//evil.example.com/?code=C')).toBe('/');
});

it('answers "/" for anything unparsable instead of throwing', () => {
  // `new URL` throws for each of these strings.
  for (const bad of ['//', '/\\', '//:99', '//[', '//?code=x&state=y', '', null, 7, {}, undefined]) {
    expect(inAppPath(bad)).toBe('/');
    expect(withoutProviderParams(bad)).toBe('/');
  }
});

describe('startLogin', () => {
  it('stores the pending sign-in and goes to the authorization endpoint with PKCE', async () => {
    backend();
    await startLogin('/site/demo');
    expect(fetchMock).toHaveBeenCalledWith(`${ISSUER}/.well-known/openid-configuration`);
    const url = new URL(loc.assign.mock.calls[0][0]);
    expect(url.origin + url.pathname).toBe(DISCOVERY.authorization_endpoint);
    const stored = JSON.parse(session.get('armanium.oidc.pending')!);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code', client_id: 'web', redirect_uri: APP, scope: 'openid profile email', state: stored.state,
      code_challenge: await pkceChallenge(stored.verifier), code_challenge_method: 'S256',
    });
    expect(stored.returnTo).toBe('/site/demo');
    expect(stored.verifier).toMatch(/^[\w-]{43}$/);
    expect(stored.state).not.toBe(stored.verifier);
  });

  it('refuses a discovery document with an endpoint that is not https', async () => {
    backend({ 'openid-configuration': () => json({ ...DISCOVERY, authorization_endpoint: 'http://idp.example.com/auth' }) });
    await expect(startLogin('/')).rejects.toMatchObject({ kind: 'invalid' });
    backend({ 'openid-configuration': () => json({ ...DISCOVERY, token_endpoint: 'javascript:alert(1)' }) });
    await expect(startLogin('/')).rejects.toMatchObject({ kind: 'invalid' });
    expect(loc.assign).not.toHaveBeenCalled();
    expect(session.size).toBe(0);
  });

  it('reports an unreachable provider', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(startLogin('/')).rejects.toMatchObject({ kind: 'unreachable' });
  });
});

describe('finishLogin', () => {
  it('does nothing without code or error, but drops a stale pending sign-in', async () => {
    pending();
    at(`${APP}site/demo`);
    expect(await finishLogin()).toBeNull();
    expect(session.size).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does nothing in password mode', async () => {
    config.current = { auth: { type: 'basic' } };
    pending();
    at(`${APP}?code=C&state=S1`);
    expect(await finishLogin()).toBeNull();
    expect(loc.href).toBe(`${APP}?code=C&state=S1`);
    expect(session.has('armanium.oidc.pending')).toBe(true);
  });

  it('refuses a callback it did not start, with the URL cleaned and no request', async () => {
    backend();
    at(`${APP}?code=STRAY&state=S&keep=1`);
    await expect(finishLogin()).rejects.toMatchObject({ kind: 'invalid' });
    expect(loc.href).toBe(`${APP}?keep=1`);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a discovery document of another issuer, or none', async () => {
    for (const issuer of ['https://other.example.com/realms/acme', undefined]) {
      backend({ 'openid-configuration': () => json({ ...DISCOVERY, issuer }) });
      pending();
      at(`${APP}?code=C&state=S1`);
      await expect(finishLogin()).rejects.toMatchObject({ kind: 'invalid', detail: 'issuer' });
      await expect(startLogin('/')).rejects.toMatchObject({ kind: 'invalid', detail: 'issuer' });
    }
    expect(fetchMock.mock.calls.some(([u]) => u === DISCOVERY.token_endpoint)).toBe(false);
    expect(loc.assign).not.toHaveBeenCalled();
  });

  it('checks the iss parameter of the callback (RFC 9207), ignoring a trailing slash', async () => {
    backend({ 'openid-configuration': () => json({ ...DISCOVERY, issuer: `${ISSUER}/` }) });
    pending();
    at(`${APP}?code=C&state=S1&iss=${encodeURIComponent(ISSUER)}`);
    expect(await finishLogin()).toEqual({ returnTo: '/site/demo?x=1#y' });
    backend();
    pending();
    at(`${APP}?code=C&state=S1&iss=${encodeURIComponent('https://other.example.com')}`);
    await expect(finishLogin()).rejects.toMatchObject({ kind: 'invalid', detail: 'iss' });
    expect(fetchMock.mock.calls.filter(([u]) => u === DISCOVERY.token_endpoint)).toHaveLength(1);
  });

  it('redeems the code, gets a ticket with the access token and returns to the deep link', async () => {
    backend();
    pending();
    at(`${APP}?code=C&state=S1&session_state=abc&iss=${encodeURIComponent(ISSUER)}&keep=1`);
    expect(await finishLogin()).toEqual({ returnTo: '/site/demo?x=1#y' });
    expect(loc.href).toBe(`${APP}?keep=1`);
    const [, init] = fetchMock.mock.calls.find(([u]) => u === DISCOVERY.token_endpoint)!;
    expect(init.method).toBe('POST');
    expect(Object.fromEntries(init.body as URLSearchParams)).toEqual({
      grant_type: 'authorization_code', code: 'C', redirect_uri: APP, client_id: 'web', code_verifier: 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk',
    });
    for (const path of ['/repository/api/-default-/public/authentication/versions/1/tickets/-me-', '/repository/api/-default-/public/alfresco/versions/1/people/-me-']) {
      expect(fetchMock).toHaveBeenCalledWith(`https://app.example.com${path}`, { headers: { Authorization: 'Bearer AT' } });
    }
    expect(storeSession).toHaveBeenCalledWith('TICKET_x', 'ann');
    expect(resetApi).toHaveBeenCalledWith('TICKET_x');
    expect(session.size).toBe(0); // no tokens kept with logout "local"
    expect(await finishLogin()).toBeNull(); // the code is redeemed once
  });

  it('keeps the id token for logout "idp" only, never the access or refresh token', async () => {
    useOidc('idp');
    backend();
    pending();
    at(`${APP}?code=C&state=S1`);
    await finishLogin();
    expect([...session.entries()]).toEqual([['armanium.oidc.idToken', 'IDT']]);
  });

  it('does not follow a hostile or unparsable returnTo', async () => {
    backend();
    for (const hostile of ['https://evil.example.com/', '//evil.example.com/x', '//', '//[']) {
      pending('S1', hostile);
      at(`${APP}?code=C&state=S1`);
      expect(await finishLogin()).toEqual({ returnTo: '/' });
    }
  });

  it('refuses a state mismatch before any request, with the URL cleaned', async () => {
    backend();
    pending('S1');
    at(`${APP}?code=C&state=OTHER`);
    await expect(finishLogin()).rejects.toMatchObject({ kind: 'invalid' });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(loc.href).toBe(APP);
    expect(session.size).toBe(0);
  });

  it('reports the provider error with its description', async () => {
    backend();
    pending();
    at(`${APP}?error=access_denied&error_description=User+cancelled&state=S1`);
    const error = await finishLogin().catch((e) => e);
    expect(error).toBeInstanceOf(OidcError);
    expect(error).toMatchObject({ kind: 'refused', detail: 'User cancelled' });
    expect(loc.href).toBe(APP);
    pending();
    at(`${APP}?error=access_denied&state=S1`);
    await expect(finishLogin()).rejects.toMatchObject({ kind: 'refused', detail: 'access_denied' });
  });

  it('reports a token endpoint that refuses the code', async () => {
    backend({ '/token': () => json({ error: 'invalid_grant', error_description: 'Code expired' }, 400) });
    pending();
    at(`${APP}?code=C&state=S1`);
    await expect(finishLogin()).rejects.toMatchObject({ kind: 'refused', detail: 'Code expired' });
    expect(storeSession).not.toHaveBeenCalled();
  });

  it('reports a repository that does not accept the token', async () => {
    backend({ '/tickets/-me-': () => json({ error: { statusCode: 401 } }, 401) });
    pending();
    at(`${APP}?code=C&state=S1`);
    await expect(finishLogin()).rejects.toMatchObject({ kind: 'repository', detail: '401' });
    expect(storeSession).not.toHaveBeenCalled();
  });
});

describe('endProviderSession', () => {
  it('leaves the provider alone with logout "local"', async () => {
    backend();
    await endProviderSession();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(loc.assign).not.toHaveBeenCalled();
  });

  it('goes to the end-session endpoint with logout "idp"', async () => {
    useOidc('idp');
    backend();
    session.set('armanium.oidc.idToken', 'IDT');
    await endProviderSession();
    const url = new URL(loc.assign.mock.calls[0][0]);
    expect(url.origin + url.pathname).toBe(DISCOVERY.end_session_endpoint);
    expect(Object.fromEntries(url.searchParams)).toEqual({ post_logout_redirect_uri: APP, client_id: 'web', id_token_hint: 'IDT' });
    expect(session.size).toBe(0);
  });
});
