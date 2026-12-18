import type { Person } from '@alfresco/js-api';
import { apis } from './client';

/** What the repository stores about a user (`GET /people/{id}`); 404 for one that no longer exists. */
export async function getPerson(id: string): Promise<Person> {
  return (await apis.people.getPerson(id)).entry;
}
