/**
 * The repository as the browser reaches it: the web server's proxy, under the app's base path
 * (`<base href>`, which ends with a slash): "/repository" or "/client/repository". Never an address at
 * the host's root: under a sub-path another server answers there, without what the proxy adds.
 */
export const repositoryPath = (baseURI: string): string => new URL('repository', baseURI).pathname;

export const REPOSITORY = repositoryPath(globalThis.document?.baseURI ?? 'http://localhost/');
