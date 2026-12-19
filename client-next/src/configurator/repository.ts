import { getStoredTicket, ticketHeaders } from '../core/api/client';
import { REPOSITORY } from '../core/api/repository';
import { readClasses, type ModelSet } from './models';

export class NoSession extends Error {}

/**
 * Every type and aspect of the repository, with the client's session (the ticket it keeps in this browser). Plain fetch,
 * not js-api: a rejected ticket is reported here and left for the client to clear, so the configurator writes no storage.
 */
export async function readRepositoryModels(): Promise<ModelSet> {
  if (!getStoredTicket()) throw new NoSession();
  return readClasses(async (path) => {
    const res = await fetch(`${REPOSITORY}/api/-default-/public/alfresco/versions/1/${path}`, {
      headers: { ...ticketHeaders(), 'Accept-Language': 'en' },
    });
    if (res.status === 401) throw new NoSession();
    if (!res.ok) throw new Error(`the repository answered HTTP ${res.status}`);
    return res.json();
  });
}
