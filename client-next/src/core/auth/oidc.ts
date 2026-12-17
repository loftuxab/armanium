import { REPOSITORY } from '../api/repository';
// OpenID Connect sign-in: Authorization Code with PKCE (S256), public client, full-page redirect.
// The access token is used once, to get an Alfresco ticket; from then on the session is the same as after a password login.
import { resetApi, storeSession } from '../api/client';
import { getConfig, isSecureUrl } from '../config/config';

const PENDING = 'armanium.oidc.pending';
const ID_TOKEN = 'armanium.oidc.idToken';

/**
 * `unreachable`: the provider did not answer; `refused`: it answered with an error (`detail` is its description);
 * `invalid`: its answer cannot be trusted (state mismatch, endpoints that are not https); `repository`: the repository
 * did not accept the provider's token (`detail` is the HTTP status).
 */
export class OidcError extends Error {
  readonly kind: 'unreachable' | 'refused' | 'invalid' | 'repository';
  readonly detail: string;
  constructor(kind: OidcError['kind'], detail = '') {
    super(detail ? `${kind}: ${detail}` : kind);
    this.kind = kind;
    this.detail = detail;
  }
}

interface Pending {
  verifier: string;
  state: string;
  returnTo: string;
}

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** 32 random bytes, base64url: the PKCE verifier and the state. */
export const randomToken = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

export async function pkceChallenge(verifier: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
}

/** The app root (the app may live under a base path): registered with the provider as the redirect URI. */
export function redirectUri(): string {
  const url = new URL(document.baseURI);
  url.search = '';
  url.hash = '';
  return url.href;
}

const APP_ORIGIN = 'http://app.invalid';

/** The path of `value` read as a URL on the app's origin, or null (unparsable, like `//[`, or another origin). */
function parsePath(value: unknown): URL | null {
  if (typeof value !== 'string' || !value.startsWith('/')) return null;
  try {
    const url = new URL(value, APP_ORIGIN);
    return url.origin === APP_ORIGIN ? url : null;
  } catch {
    return null;
  }
}

/** A path inside the app, or "/" for anything else: what the provider round trip carried is never followed off the app. */
export function inAppPath(value: unknown): string {
  const url = parsePath(value);
  const path = url ? url.pathname + url.search + url.hash : '/';
  // `/.//host` normalises to `//host`, which a browser reads as another origin.
  return path.startsWith('//') || path.includes('\\') ? '/' : path;
}

/** Removes what a provider adds to the redirect URI (RFC 6749 and 9207, `session_state`). */
function stripProviderParams(params: URLSearchParams) {
  for (const key of [...params.keys()]) {
    if (['code', 'state', 'session_state', 'iss'].includes(key) || key.startsWith('error')) params.delete(key);
  }
}

/** An in-app path (router location) without the provider's parameters, or "/" for anything else. */
export function withoutProviderParams(path: unknown): string {
  const url = parsePath(path);
  if (!url) return '/';
  stripProviderParams(url.searchParams);
  return inAppPath(url.pathname + url.search + url.hash);
}

const sameIssuer = (a: unknown, b: string) => typeof a === 'string' && a.replace(/\/+$/, '') === b.replace(/\/+$/, '');

function oidcConfig() {
  const { auth } = getConfig();
  return auth.type === 'oidc' ? auth.oidc : null;
}

async function discover(issuer: string) {
  let doc: Record<string, unknown>;
  try {
    const res = await fetch(`${issuer.replace(/\/+$/, '')}/.well-known/openid-configuration`);
    if (!res.ok) throw new Error(String(res.status));
    doc = await res.json();
  } catch {
    throw new OidcError('unreachable');
  }
  if (!isSecureUrl(doc.authorization_endpoint) || !isSecureUrl(doc.token_endpoint)) throw new OidcError('invalid', 'discovery');
  // A document that names another issuer may send the code to another provider (mix-up).
  if (!sameIssuer(doc.issuer, issuer)) throw new OidcError('invalid', 'issuer');
  return {
    authorization: doc.authorization_endpoint,
    token: doc.token_endpoint,
    endSession: isSecureUrl(doc.end_session_endpoint) ? doc.end_session_endpoint : null,
  };
}

/** Sends the browser to the provider's sign-in page; `returnTo` (an in-app path) is opened after the sign-in. */
export async function startLogin(returnTo: string): Promise<void> {
  const config = oidcConfig();
  if (!config) throw new Error('OpenID Connect is not configured');
  const { authorization } = await discover(config.issuer);
  const pending: Pending = { verifier: randomToken(), state: randomToken(), returnTo };
  const url = new URL(authorization);
  const params = {
    response_type: 'code',
    client_id: config.clientId,
    redirect_uri: redirectUri(),
    scope: config.scope,
    state: pending.state,
    code_challenge: await pkceChallenge(pending.verifier),
    code_challenge_method: 'S256',
  };
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  sessionStorage.setItem(PENDING, JSON.stringify(pending));
  location.assign(url.href);
}

function takePending(): Pending | null {
  try {
    const raw = sessionStorage.getItem(PENDING);
    sessionStorage.removeItem(PENDING);
    return raw ? (JSON.parse(raw) as Pending) : null;
  } catch {
    return null;
  }
}

/**
 * At app start: completes a sign-in the provider has just sent the browser back from. Null when there is none (password
 * mode, or no `code`/`error` in the URL). The pending entry and the provider's parameters are removed first, so a
 * failure leaves neither behind; the code is redeemed at most once. A callback without a pending entry was not started
 * here and is refused.
 */
export async function finishLogin(): Promise<{ returnTo: string } | null> {
  const config = oidcConfig();
  if (!config) return null;
  // Also when the user came back another way: a stale entry would otherwise stay.
  const pending = takePending();
  const url = new URL(location.href);
  const params = url.searchParams;
  if (!params.has('code') && !params.has('error')) return null;
  const { code, state, error, description, iss } = {
    code: params.get('code'), state: params.get('state'), error: params.get('error'), description: params.get('error_description'),
    iss: params.get('iss'),
  };
  stripProviderParams(params);
  history.replaceState(history.state, '', url.href);

  if (!pending) throw new OidcError('invalid', 'not started here');
  if (state !== pending.state) throw new OidcError('invalid', 'state');
  const { token } = await discover(config.issuer);
  // RFC 9207: a provider that names itself must be the one the sign-in was started with.
  if (iss !== null && !sameIssuer(iss, config.issuer)) throw new OidcError('invalid', 'iss');
  if (error) throw new OidcError('refused', description || error);
  let tokens: Record<string, unknown>;
  try {
    const res = await fetch(token, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code', code: code ?? '', redirect_uri: redirectUri(), client_id: config.clientId,
        code_verifier: pending.verifier,
      }),
    });
    tokens = await res.json().catch(() => ({}));
    if (!res.ok) throw new OidcError('refused', String(tokens.error_description || tokens.error || res.status));
  } catch (e) {
    throw e instanceof OidcError ? e : new OidcError('unreachable');
  }
  if (typeof tokens.access_token !== 'string') throw new OidcError('invalid', 'token');

  // The repository's identity-service subsystem accepts the provider's access token once, for a ticket.
  const bearer = { headers: { Authorization: `Bearer ${tokens.access_token}` } };
  const idOf = async (path: string) => {
    const res = await fetch(`${location.origin}${REPOSITORY}/api/-default-/public${path}`, bearer);
    const id = res.ok ? (await res.json().catch(() => null))?.entry?.id : null;
    if (typeof id !== 'string') throw new OidcError('repository', String(res.status));
    return id;
  };
  const ticket = await idOf('/authentication/versions/1/tickets/-me-');
  const userId = await idOf('/alfresco/versions/1/people/-me-');
  storeSession(ticket, userId);
  resetApi(ticket);
  if (config.logout === 'idp' && typeof tokens.id_token === 'string') {
    try {
      sessionStorage.setItem(ID_TOKEN, tokens.id_token);
    } catch {
      // Without it the provider asks the user to confirm the sign-out.
    }
  }
  return { returnTo: inAppPath(pending.returnTo) };
}

/**
 * After the Alfresco session has ended. With `logout: "idp"` the browser goes on to the provider's sign-out page;
 * with `local` the provider's session is left alone, since ending it signs the user out of the provider's other apps too.
 */
export async function endProviderSession(): Promise<void> {
  let idToken: string | null = null;
  try {
    idToken = sessionStorage.getItem(ID_TOKEN);
    sessionStorage.removeItem(ID_TOKEN);
  } catch {
    // ignore
  }
  const config = oidcConfig();
  if (config?.logout !== 'idp') return;
  const { endSession } = await discover(config.issuer).catch(() => ({ endSession: null }));
  if (!endSession) return;
  const url = new URL(endSession);
  url.searchParams.set('post_logout_redirect_uri', redirectUri());
  url.searchParams.set('client_id', config.clientId);
  if (idToken) url.searchParams.set('id_token_hint', idToken);
  location.assign(url.href);
}
