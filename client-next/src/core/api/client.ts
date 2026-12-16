import { REPOSITORY } from './repository';
import {
  ActivitiesApi,
  AlfrescoApi,
  AuthenticationApi,
  CommentsApi,
  ContentApi,
  DownloadsApi,
  FavoritesApi,
  GroupsApi,
  NodesApi,
  PeopleApi,
  QueriesApi,
  RenditionsApi,
  SearchApi,
  SitesApi,
  TrashcanApi,
  VersionsApi,
} from '@alfresco/js-api';
import { readStored, removeStored, writeStored } from '../storage';

let api: AlfrescoApi | null = null;
let acceptLanguage = 'en';
let unauthorizedHandler: (() => void) | null = null;

/** The repository rejected the ticket: the session is over, back to the login page. */
function sessionEnded() {
  clearSession();
  unauthorizedHandler?.();
}

function createApi(ticketEcm?: string): AlfrescoApi {
  const instance = new AlfrescoApi({
    hostEcm: window.location.origin,
    // Under the app base path, see REPOSITORY.
    contextRoot: REPOSITORY.slice(1),
    provider: 'ECM',
    authType: 'BASIC',
    ...(ticketEcm ? { ticketEcm } : {}),
  });
  // Localised metadata (e.g. mltext properties) is resolved per request locale.
  const clients = [
    instance.contentClient,
    instance.contentPrivateClient,
    instance.authClient,
    instance.searchClient,
    instance.discoveryClient,
    instance.gsClient,
    instance.processClient,
  ] as (
    | { defaultHeaders?: Record<string, string>; on(event: 'unauthorized', fn: () => void): unknown }
    | undefined
  )[];
  for (const client of clients) {
    if (client) {
      client.defaultHeaders = { ...client.defaultHeaders, 'Accept-Language': acceptLanguage };
      // js-api emits 'unauthorized' on each sub-client, not on the AlfrescoApi object.
      client.on('unauthorized', sessionEnded);
    }
  }
  return instance;
}

export function getApi(): AlfrescoApi {
  if (!api) {
    api = createApi(getStoredTicket() ?? undefined);
  }
  return api;
}

/** Follows the UI language; recreates the api instance because headers are fixed at creation. */
export function setApiLanguage(language: string) {
  acceptLanguage = language;
  if (api) {
    api = createApi(getStoredTicket() ?? undefined);
  }
}

/** The language sent as Accept-Language (the UI language). */
export const apiLanguage = () => acceptLanguage;

/** Register global handling of 401 (e.g. back to the login page). */
export function onUnauthorized(handler: () => void) {
  unauthorizedHandler = handler;
}

export function getStoredTicket(): string | null {
  return readStored('ticket');
}

export function getStoredUsername(): string | null {
  return readStored('user');
}

/** The session ticket as an Authorization header, for requests made outside js-api (`ticketFetch`, pdf.js). */
export const ticketHeaders = (): { Authorization: string } => ({ Authorization: `Basic ${btoa(getStoredTicket() ?? '')}` });

/**
 * `fetch` for calls that bypass js-api (the plugin's webscripts, a content PUT): the session ticket authenticates in the
 * header, never in the URL. A refusal throws an Error with the HTTP `status` and the response text as message, as js-api
 * does, and a 401 ends the session like a 401 from js-api (see `onUnauthorized`).
 */
export async function ticketFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(url, { ...init, headers: { ...init.headers, ...ticketHeaders() } });
  if (res.status === 401) sessionEnded();
  if (!res.ok) throw Object.assign(new Error(await res.text()), { status: res.status });
  return res;
}

export function storeSession(ticket: string, username: string) {
  writeStored('ticket', ticket);
  writeStored('user', username);
}

export function clearSession() {
  removeStored('ticket');
  removeStored('user');
}

/** Replace the api instance (after login/logout) so every API class gets the right ticket. */
export function resetApi(ticketEcm?: string) {
  api = createApi(ticketEcm);
}

export const apis = {
  get auth() {
    return new AuthenticationApi(getApi());
  },
  get people() {
    return new PeopleApi(getApi());
  },
  get nodes() {
    return new NodesApi(getApi());
  },
  get sites() {
    return new SitesApi(getApi());
  },
  get queries() {
    return new QueriesApi(getApi());
  },
  get favorites() {
    return new FavoritesApi(getApi());
  },
  get content() {
    return new ContentApi(getApi());
  },
  get renditions() {
    return new RenditionsApi(getApi());
  },
  get search() {
    return new SearchApi(getApi());
  },
  get trashcan() {
    return new TrashcanApi(getApi());
  },
  get versions() {
    return new VersionsApi(getApi());
  },
  get downloads() {
    return new DownloadsApi(getApi());
  },
  get comments() {
    return new CommentsApi(getApi());
  },
  get groups() {
    return new GroupsApi(getApi());
  },
  get activities() {
    return new ActivitiesApi(getApi());
  },
};

/** HTTP status of a failed js-api call, if it carries one. */
export function httpStatus(error: unknown): number | undefined {
  const e = error as { status?: number; response?: { status?: number } } | null;
  return e?.status ?? e?.response?.status;
}

/** 400, 403 and 404 all mean "not found, or no access" to the user; retrying does not help. */
export const isNotFoundOrForbidden = (error: unknown): boolean => [400, 403, 404].includes(httpStatus(error) ?? 0);

/** The repository's `briefSummary` of a failed js-api call, or ''. */
export function errorSummary(error: unknown): string {
  try {
    return String(JSON.parse((error as { message?: string } | null)?.message ?? '').error?.briefSummary ?? '');
  } catch {
    return '';
  }
}
