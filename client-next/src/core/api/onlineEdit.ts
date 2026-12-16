import { REPOSITORY } from './repository';
import { CONVERT_MIME, type ConvertTarget, type DocEditorConfig, type OnlineEditSettings } from '../onlineEdit/rules';
import { ticketFetch } from './client';

// The OnlyOffice plugin's webscripts (https://github.com/ONLYOFFICE/onlyoffice-alfresco), same origin like the
// REST API. Checked on plugin 8.4.0, see README "Online editing".
const SCRIPTS = `${REPOSITORY}/s`;
const PLUGIN = `${SCRIPTS}/parashift/onlyoffice`;

const pluginGet = async <T>(path: string): Promise<T> => JSON.parse(await (await ticketFetch(`${PLUGIN}/${path}`)).text()) as T;

const nodeRef = (nodeId: string) => `workspace://SpacesStore/${nodeId}`;

/** The formats the plugin supports. 404 when the plugin is not installed. */
export const getOnlineEditSettings = () => pluginGet<OnlineEditSettings>('onlyoffice-settings');

export interface PrepareResult {
  /** The document server's script (api.js). */
  documentServerApiUrl: string;
  /** For `new DocsAPI.DocEditor`, signed by the plugin. `document.title` is the file name. */
  editorConfig: DocEditorConfig & { document?: { title?: string } };
}

/**
 * Asks the plugin for the editor's configuration of a document. For a free document the user may update this
 * also locks it (see README "Online editing"). 404: no such node; 403: no read access; 500 with "File type is
 * not supported".
 */
export const prepareEditor = (nodeId: string) =>
  pluginGet<PrepareResult>(`prepare?nodeRef=${encodeURIComponent(nodeRef(nodeId))}`);

export type PrepareFailure = 'notFound' | 'noAccess' | 'unsupported' | 'failed';

/** What a failed `prepareEditor` tells the user. */
export function prepareFailure(error: unknown): PrepareFailure {
  const { status, message } = (error ?? {}) as { status?: number; message?: string };
  if (status === 404) return 'notFound';
  if (status === 403) return 'noAccess';
  if (status === 500 && /File type is not supported/.test(message ?? '')) return 'unsupported';
  return 'failed';
}

/**
 * Creates a blank document of `mime` in a folder and resolves to its node id. The plugin names it itself ("Document.docx",
 * numbered when taken; checked on plugin 8.4.0) and needs `create` on the folder (else 500, an HTML page). It is a GET
 * that creates: callers must never repeat it by themselves (see NewDocumentPage).
 */
export async function createDocument(folderId: string, mime: string): Promise<string> {
  const res = await pluginGet<{ nodeRef?: string }>(`prepare?parentNodeRef=${encodeURIComponent(nodeRef(folderId))}&new=${encodeURIComponent(mime)}`);
  return res.nodeRef?.split('/').pop() ?? '';
}

const CONTENT = `${SCRIPTS}/slingshot/node/content/`;
const badConversion = (why: string) => Object.assign(new Error(why), { status: 500 });

// The one shape download-as answers with (plugin 8.4.0): the temporary node, then its title as the plugin encodes it
// (not Java's URLEncoder: a space is %20, hex is lower case, and letters, digits and . - _ ~ ! ( ) * stay as they are,
// which also admits a raw ' and + that the plugin does not write but the server reads as themselves; the rest is %xx of its UTF-8).
const DOWNLOAD_URL = /^slingshot\/node\/content\/workspace\/SpacesStore\/[0-9a-fA-F-]{36}\/((?:[A-Za-z0-9._~!()*'+-]|%[0-9a-fA-F]{2})+)$/;
const MAX_DOWNLOAD_URL = 2000;

/**
 * The address `download-as` gave, as a path to read, or null. It is a server's answer that is used as a path, so it is
 * not cleaned but allowed: only that one shape (see DOWNLOAD_URL) passes, and its file name is not `.` or `..` in any
 * encoding (the server strips `;params` from each segment and then resolves `..`, so `..;` and the like are not names).
 * The result is resolved against the scripts path as a second guard: same origin, under the content path.
 */
export function convertedFilePath(downloadUrl: unknown): string | null {
  if (typeof downloadUrl !== 'string' || downloadUrl.length > MAX_DOWNLOAD_URL) return null;
  const name = DOWNLOAD_URL.exec(downloadUrl)?.[1];
  if (!name) return null;
  try {
    // A name that is not valid UTF-8 is not the plugin's; `.` and `..` (also as %2e) are directories, not names; no control characters.
    const decoded = decodeURIComponent(name);
    // `..;x` too: a proxy that decodes %3b hands the server `..;x`, which it reads as `..` after stripping the path parameter.
    if (/^\.{1,2}(;|$)/.test(decoded) || /[\u0000-\u001f\u007f]/.test(decoded)) return null;
    const base = new URL(`${SCRIPTS}/`, globalThis.location?.href ?? 'http://localhost/');
    const url = new URL(downloadUrl, base);
    return url.origin === base.origin && url.pathname.startsWith(CONTENT) && !/%2f|%5c/i.test(url.pathname) ? url.pathname : null;
  } catch {
    return null;
  }
}

/**
 * Asks `download-as` for the document in `outputType` (needs read only) and reads the file it points to (a redirect is
 * not followed). `download-as` answers a conversion the server cannot do with 500 and an HTML page, and a 200 whose body
 * is not a JSON object (an HTML page, `null`, nothing) is a failed conversion too. Anything but the file (an address of
 * another shape, any failure of the read but a 401, an empty body) is a failed conversion (500), and nothing is stored.
 * `signal` stops either request.
 */
async function fetchConverted(nodeId: string, outputType: string, signal?: AbortSignal) {
  const answer = await ticketFetch(`${PLUGIN}/download-as`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify([{ nodeRef: nodeRef(nodeId), outputType }]),
    signal,
  });
  let given: { downloadUrl?: unknown } | null = null;
  try {
    given = JSON.parse(await answer.text());
  } catch {
    // Not JSON: handled below.
  }
  const path = convertedFilePath(given && typeof given === 'object' ? given.downloadUrl : undefined);
  if (!path) throw badConversion('download-as gave no usable downloadUrl');
  try {
    const file = await ticketFetch(path, { signal, redirect: 'error' });
    const blob = await file.blob();
    if (!blob.size) throw badConversion('the converted file is empty');
    return { path, blob, type: file.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() };
  } catch (failure) {
    // The session ended (401) or the user stopped it: as they are. Whatever else the file's address says is no business
    // of the node (not "not allowed", not "gone"): the conversion failed.
    if (signal?.aborted || (failure as { status?: number }).status === 401) throw failure;
    throw (failure as { status?: number }).status === 500 ? failure : badConversion('the converted file could not be read');
  }
}

/** The document converted to `outputType` by the document server, as a Blob with that format's type; the real answer's type is that with ";charset=UTF-8". */
export async function convertedContent(nodeId: string, outputType: ConvertTarget, signal?: AbortSignal): Promise<Blob> {
  const { blob, type } = await fetchConverted(nodeId, outputType, signal);
  if (type !== CONVERT_MIME[outputType]) throw badConversion('the converted file is not the document');
  return new Blob([blob], { type: CONVERT_MIME[outputType] });
}

/**
 * The document in another format, to save on the user's machine (Download as). The plugin decides the file's name and
 * type (an image format comes as a zip of images, pdfa as .pdf), so the name is the one in the address and the type is
 * not compared with the format.
 */
export async function downloadedAs(nodeId: string, outputType: string, signal?: AbortSignal): Promise<{ blob: Blob; name: string }> {
  const { path, blob } = await fetchConverted(nodeId, outputType, signal);
  return { blob, name: decodeURIComponent(path.slice(path.lastIndexOf('/') + 1)) };
}
