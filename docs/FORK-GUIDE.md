# Customer fork guide

For a developer who forks this repository for one installation and wants to keep merging
upstream updates. Every key of the config files is in [CONFIG.md](CONFIG.md).

## The rule

| Path | Whose | You may |
|------|-------|---------|
| `client-next/src/core/` | Upstream: the product | Read it. Never edit it. |
| `client-next/src/custom/` | The fork | Edit and add files. |
| `client-next/e2e/custom/` | The fork (not in upstream) | Add your own e2e tests (see "Your own tests"). |
| `client-next/src/extension-samples/` | Upstream: sample fork code (see "Sample extensions") | Read it and copy from it. Never edit it. |
| `app.config.json`, `forms.config.json`, `theme.css` | The fork | Edit. |
| `client-next/public/*.json`, `public/theme.css` | Upstream ships defaults; the fork may change them | Edit, or keep your files elsewhere and mount them (see "Build and deploy"). |
| `client-next/src/configurator/shipped/` | Upstream: the product's own copies of its shipped `public/*.json` and `public/theme.css`, read by core's tests | Read and compare. Never edit. |

Core's tests do not depend on your fork: they run without what `src/custom/` registers and do not read your config
files. One product check does read them: `client-next/src/custom/shipped-config.test.ts`
fails as soon as a file in `public/` differs from its copy in `src/configurator/shipped/`. Delete that file when your
fork changes a config file (it is in your folder, so that is not a change to core). The e2e suites (`npm run e2e`)
serve the client these shipped copies, not your files in `public/`, so your configuration does not change what core's
e2e tests see. What you add you test yourself: see "Your own tests".

If the fork never touches `src/core/`, a merge from upstream cannot conflict there.
If you need something that only a change in core can give, see "When something needs a change in core".

## Start a fork

Plain git. `<upstream-url>` is where this repository lives; `<fork-url>` is your own empty repository.

```sh
git clone <upstream-url> alf-client-acme
cd alf-client-acme
git remote rename origin upstream
git remote add origin <fork-url>
git push -u origin main
```

Then, in `client-next/`:

```sh
npm install
npm run dev      # http://localhost:5173, proxies /repository to http://localhost:8080/alfresco
```

Keep your changes inside `client-next/src/custom/`, your config files and your deployment files.

## Merge upstream

```sh
git fetch upstream
git merge upstream/main
```

If git reports a conflict, it is in a file you changed. Resolve it and commit. Tips:

- `git config rerere.enabled true` makes git remember how you resolved a conflict.
- Keep `src/custom/index.ts` short: only imports and the `custom` object. Put your code in other files in `src/custom/`. A conflict in `index.ts` is then a few lines.
- A conflict in `public/app.config.json` or `public/forms.config.json` means upstream added a key and you changed the same lines. Keep both.
- A modify/delete conflict in `src/custom/shipped-config.test.ts` means upstream changed the check you deleted. Keep it deleted: `git rm client-next/src/custom/shipped-config.test.ts`.

After the merge, run the checks in "Before merging upstream" (the list is meant to be used on the merge result too).

## Extension points that exist today

There are seven code extension points, all in `src/custom/index.ts`, typed by `CustomExtensions` in
`src/core/extensions.ts`:

```ts
export interface CustomExtensions {
  messages: Partial<Record<Language, Partial<Messages> & Partial<CustomMessages>>>;
  documentActions?: DocumentAction[];
  searchForms?: SearchFormProfile[];
  routes?: ForkRoute[];
  navItems?: ForkNavItem[];
  navTitle?: MessageKey | ((t: Translate) => string);
  folderBanners?: ComponentType<{ node: AppNode }>[];
  panelTabs?: ForkPanelTab[];
}
```

Everything else is configuration: `app.config.json`, `forms.config.json` and `theme.css`.

### 1. Document actions

`documentActions` adds actions on documents and folders after the core ones. `DocumentAction` is defined in
`src/core/documentActions.ts`.

| Field | Type | Meaning |
|-------|------|---------|
| `id` | `string` | Unique. Do not reuse an id in `coreDocumentActions`. |
| `label` | `MessageKey` or `(t, node) => string` | A message key, core's or your own (see "Texts: overrides and your own keys"), or a function. |
| `placements` | `ActionPlacement[]` | Where it is offered: `'create'` (Create menu, for the folder shown), `'row'` (the row or card menu), `'panel'` (details panel; the default), `'versions'` (Versions tab), `'selection'` (selection bar, all checked items). |
| `requires` | `'create' \| 'update' \| 'delete'` | The permission the user needs on the node. Locks are included in the check. |
| `needsDestination` | `boolean` | Offer it only to users who may add items somewhere (copy and move do this). |
| `isAvailable` | `(node, user) => boolean` | Required. Any other condition. `user` has `id` and `isAdmin`, among others. |
| `useAvailable` | `(node, user) => boolean \| undefined` | Optional. A React hook, for a condition only a repository call can tell. See "Availability from a repository call". |
| `href` | `(node) => string` | A link. An app route starts with `/`; an absolute URL leaves the app in the same tab. With `newTab: true` it must be an app route and opens in a new tab. |
| `run` | `(node) => void` | A function. |
| `dialog` | `ComponentType<ActionDialogProps>` | A modal component. Props: `node`, `nodes`, `onClose`, `onDone`. |

Give exactly one of `href`, `run` or `dialog`. Actions the user may not do are not shown.

A link and a function, in `src/custom/index.ts`:

```ts
import type { CustomExtensions } from '../core/extensions';

export const custom: CustomExtensions = {
  messages: {},
  documentActions: [
    {
      id: 'open-in-registry',
      label: (_t, node) => `Open ${node.name} in the registry`,
      placements: ['row', 'panel'],
      isAvailable: (node) => node.isFile,
      href: (node) => `https://registry.example.com/documents/${node.id}`,
    },
    {
      id: 'log-node',
      label: (_t, node) => `Log ${node.name}`,
      placements: ['row'],
      requires: 'update',
      isAvailable: () => true,
      run: (node) => console.log(node.id),
    },
  ],
};
```

A dialog. Put it in its own file, `src/custom/InfoDialog.tsx` (the same file is `src/extension-samples/InfoDialog.tsx`,
see "Sample extensions"). `ActionDialog` is the modal the core
dialogs use; it is not a documented API, so a later upstream version may change it (a merge would then
show it as a type error in your file).

```tsx
import { Button } from 'react-aria-components';
import { ActionDialog } from '../core/actions/dialogs';
import type { ActionDialogProps } from '../core/documentActions';
import { useT } from '../core/i18n';

export function InfoDialog({ node, onClose }: ActionDialogProps) {
  const t = useT();
  return (
    <ActionDialog title={`Info: ${node.name}`} busy={false} onClose={onClose}>
      <p>Version {node.versionLabel ?? 'none'}, last changed by {node.modifiedBy}.</p>
      <div className="dialog-buttons">
        <Button className="btn" onPress={() => onClose()} autoFocus>{t('cancel')}</Button>
      </div>
    </ActionDialog>
  );
}
```

Register it:

```ts
import { InfoDialog } from './InfoDialog';
// in documentActions:
{ id: 'info', label: (_t, node) => `Info: ${node.name}`, placements: ['panel'], isAvailable: () => true, dialog: InfoDialog },
```

In the details panel, only View, Download and Download as zip are buttons. Your action appears in the **More** menu there.

#### Availability from a repository call

`isAvailable` sees only the node and a few facts about the user. When the answer is in the repository (a product's own
permissions for the user, the status of the folder a document is in), give the action a `useAvailable` hook as well:

- It is a React hook. Core calls it for every node it lists actions for (each row of a listing, the details panel, the
  command palette), every render. Read a cached query (`useQuery` of TanStack Query, as core does) with a key that many
  nodes share: per session for the user's permissions, per folder (`node.parentId`) for the folder's status. A listing of
  50 rows then makes one request of each kind, not 50.
- The action is offered only when the hook returns `true`. `false`, and `undefined` while the answer is not known or
  when the call failed, leave it out: it fails closed. It is checked in addition to `requires`, `needsDestination` and
  `isAvailable`.
- It is never offered in the selection bar: a hook cannot be called for each checked item. `selection` in its
  `placements` is ignored, with a warning in the browser console.

The sample, `src/extension-samples/useSamplePublishAvailable.ts`, asks two webscripts of an invented product through
the repository proxy, with the session ticket (`ticketFetch`):

```ts
import { useQuery } from '@tanstack/react-query';
import { ticketFetch } from '../core/api/client';
import type { AppNode } from '../core/api/nodes';
import { REPOSITORY } from '../core/api/repository';
import type { ActionUser } from '../core/documentActions';

// The webscripts of an invented product in the repository, reached through the client's repository proxy.
const SCRIPTS = `${REPOSITORY}/s/sample`;
const get = async <T>(path: string): Promise<T> => (await ticketFetch(`${SCRIPTS}/${path}`)).json() as Promise<T>;

// Kept for the session; a failed call is not repeated for each row (no retry, none on mount).
const cached = { staleTime: Infinity, retry: false, retryOnMount: false } as const;

/**
 * `useAvailable` of the sample Publish action: the product lets this user publish, and the document's folder is open
 * for publishing. Undefined until both are known, or when a call failed: the action is then not offered.
 */
export function useSamplePublishAvailable(node: AppNode, user: ActionUser): boolean | undefined {
  // One request per session: the same key for every node.
  const permissions = useQuery({
    queryKey: ['sample', 'permissions', user.id],
    queryFn: () => get<{ actions: string[] }>('permissions'),
    ...cached,
  });
  // One request per folder: every document in it has the same key. Folders are not asked about (Publish is for documents).
  const folderId = node.isFile ? node.parentId : null;
  const folder = useQuery({
    queryKey: ['sample', 'folder-status', folderId],
    queryFn: () => get<{ publishable: boolean }>(`folders/${folderId}/status`),
    enabled: !!folderId,
    ...cached,
  });
  if (!permissions.data || !folder.data) return undefined;
  return permissions.data.actions.includes('publish') && folder.data.publishable;
}
```

Register it:

```ts
import { PublishDialog } from './PublishDialog';
import { useSamplePublishAvailable } from './useSamplePublishAvailable';
// in documentActions:
{
  id: 'publish',
  label: 'samplePublishAction',
  placements: ['row', 'panel'],
  requires: 'update',
  isAvailable: (node) => node.isFile,
  useAvailable: useSamplePublishAvailable,
  dialog: PublishDialog,
},
```

The label and `PublishDialog` (`src/extension-samples/PublishDialog.tsx`) use the sample's own texts: see
"Texts: overrides and your own keys".

Rules for the hook:

- Like every hook, it must call the same hooks on every call: use `enabled` to skip a request, never an early `return`
  before a `useQuery`.
- A hook that throws while rendering takes the page down, as an `isAvailable` that throws does. Return `undefined` on
  anything unexpected (an answer of another shape, a missing field) rather than reading it unchecked.
- `ticketFetch` treats HTTP 401 as an ended session and signs the user out. A product webscript must answer 403, not
  401, for "not allowed"; better still, 200 with the answer, as the sample's permissions call does.
- The answers are asked again after a change of language (the client resets its queries then), after sign-out and after a
  reload of the page, and otherwise not while `staleTime` lasts (`Infinity` in the sample). A folder whose status
  changes is not asked again unless the fork invalidates its query, for example after its own action changed it:
  `queryClient.invalidateQueries({ queryKey: ['sample', 'folder-status', folderId] })` (`useQueryClient()` gives the client).

### 2. Texts: overrides and your own keys

`messages` holds, per language, overrides of core UI texts (the keys of `src/core/i18n/en.ts`, type `Messages`) and
texts of your own. `{name}`-style placeholders are filled in for both, so keep them in a core text you override.

Your own keys are declared in `CustomMessages` (`src/core/extensions.ts`, empty in core) by declaration merging, in a
file of your own. They are then message keys like core's: `t('acmePublishTitle', { name })` in your components, and
`label: 'acmePublishAction'` on an action, in every language and following the language switcher. A key that is in
neither `Messages` nor `CustomMessages` stays a type error.

The sample, `src/extension-samples/messages.ts`:

```ts
import type { CustomExtensions } from '../core/extensions';

declare module '../core/extensions' {
  interface CustomMessages {
    samplePublishAction: string;
    samplePublishTitle: string;
    samplePublishBody: string;
    samplePublishDone: string;
  }
}

export const messages: CustomExtensions['messages'] = {
  en: {
    loginSubtitle: 'Sign in to the sample archive', // an override of a core text
    samplePublishAction: 'Publish',
    samplePublishTitle: 'Publish “{name}”',
    // …
  },
  sv: { samplePublishAction: 'Publicera', /* … */ },
  'pt-BR': { samplePublishAction: 'Publicar', /* … samplePublishBody left out: Portuguese shows the English text */ },
};
```

In `src/custom/index.ts`: `import { messages } from './messages';` and `messages,` in `custom`.
`src/extension-samples/PublishDialog.tsx` shows the texts in a dialog and a notice (`useT` and `useNotify` work in a
component; a `run` function cannot use them). In a `run` function and other code outside components, use `translateNow`
from `src/core/i18n`: it translates into the language in use at the moment it is called. The key type, core's keys and
yours, is `MessageKey`, also from `src/core/i18n`.

- **Fallback:** a text missing in the language in use shows the English text; missing in English too, the key itself.
  The development server warns in the browser console once for each language and key. Core's own languages are complete,
  so this only concerns your keys. An empty text (`''`) counts as present: it is shown as it is, with no fallback.
- **Prefix your keys** (`acme…`; the samples use `sample…`). A key of yours that a later core version also adds would
  silently become an override of the core text.
- Give every key an English text. `src/extension-samples/samples.test.ts` has a test for that you can copy.
- A language you leave out keeps the core texts and shows your keys in English.
- Write the texts of a language inline in `messages` (or in a variable typed `CustomExtensions['messages']`, as the
  sample does). A language object first put in an untyped variable is not checked for misspelled keys: the misspelled
  key is accepted and the real one is simply missing.

### 3. Advanced search forms

The advanced search is a section of the search page (`/search`) and offers core's two forms, **Documents** (`cm:content`)
and **Folders** (`cm:folder`), in its **Search for** list. Most installations add forms for their own types in
`app.config.json` (`searchForms`, no rebuild; see `docs/CONFIG.md`, "Advanced search forms"). A fork can also register them in
code, as below, when a form needs more than the configuration says. They come after the configured ones.
`SearchFormProfile` is defined in `src/core/searchForms/config.ts`.

| Field | Type | Meaning |
|-------|------|---------|
| `id` | `string` | Unique; letters, digits, `_` and `-`. In the URL as `form=<id>`. Do not reuse `content` or `folder`. |
| `label` | `LocalText` | The form's name in the **Search for** list. |
| `title` | `LocalText` | The page heading. |
| `lead` | `LocalText` | Optional. The text above the fields; without it there is none (only core's two forms have their own). |
| `kind` | `'documents' \| 'folders'` | What the hits are listed as. |
| `appliesTo` | `string[]` | Types, prefixed. A hit has one of them or a subtype (`TYPE:` in the query). |
| `fields` | `SearchFormField[]` | The fields, in this order, after the **Text** field every form starts with (the words, `q`; not a field of the profile). |
| `columns` | `ListingColumn[]` | Optional. The property columns of the table view of this form's hits; default `listings.columns` of `app.config.json`. |

A field:

| Field | Type | Meaning |
|-------|------|---------|
| `id` | `string` | Unique in the form; in the URL as `sf.<id>`. Switching forms keeps the values of fields with the same `id`: use `name` for `cm:name` as core does. |
| `property` | `string` | Prefixed (`cm:name`, `cm:content.mimetype`). It must be indexed. |
| `op` and `widget` | `'contains'` and `'text'`, `'range'` and `'dateRange'`, or `'in'` and `'select'` | Contains: the value with `*` around it unless the user typed `*` or `?`. Range: a from/to pair of local days, inclusive. In: one of `options`. |
| `label` | `LocalText` | The field's label. |
| `options` | `SearchFormOption[]` | `in` only: `value` (in the URL), `label`, and `terms`, the property values it matches (any of them). |

`LocalText` is a text per language, `{ 'pt-BR': '…', en: '…' }`; a language that is missing shows the first one given.
A form whose id is taken, or that has no type, no field, a field id twice or an `in` field without options, is left out
with a warning in the browser console. A `contains` on a property indexed as one whole value (`tokenised` `false`)
matches its case exactly.

Put the forms in their own file, `src/custom/searchForms.ts`:

```ts
import type { SearchFormProfile } from '../core/searchForms/config';

export const searchForms: SearchFormProfile[] = [
  {
    id: 'case',
    title: { en: 'Find cases' },
    label: { en: 'Case folders' },
    kind: 'folders',
    appliesTo: ['acme:caseFolder'],
    fields: [
      { id: 'name', property: 'cm:name', op: 'contains', widget: 'text', label: { en: 'Name' } },
      { id: 'caseNumber', property: 'acme:caseNumber', op: 'contains', widget: 'text', label: { en: 'Case number' } },
      {
        id: 'status', property: 'acme:caseStatus', op: 'in', widget: 'select', label: { en: 'Status' },
        options: [
          { value: 'active', label: { en: 'Open or on hold' }, terms: ['Open', 'OnHold'] },
          { value: 'closed', label: { en: 'Closed' }, terms: ['Closed'] },
        ],
      },
      { id: 'created', property: 'cm:created', op: 'range', widget: 'dateRange', label: { en: 'Created' } },
    ],
  },
];
```

Register them:

```ts
import { searchForms } from './searchForms';
// in custom:
searchForms,
```

`MIMETYPE_OPTIONS` in the same core file is the file type list of the Documents form, for a `cm:content.mimetype` field of your own.

### 4. Pages

`routes` adds pages of your own. They are shown inside the app like core's pages: header, left panel, details panel,
and the login form first for a user who is not signed in (who then lands on the page). Their addresses can be sent to a
colleague, and a reload keeps them. `ForkRoute` is defined in `src/core/extensions.ts`.

| Field | Type | Meaning |
|-------|------|---------|
| `path` | `string` | A react-router path relative to the app, no leading `/`; parameters are allowed (`acme/audit/:nodeId`). |
| `component` | `ComponentType` | The page. It takes no props: read the address with `useParams`. |

Two kinds of pages come up:

- A page about one node, reached from a document action: give the action
  `href: (node) => '/acme/audit/' + encodeURIComponent(node.id)`. Sample: `src/extension-samples/AuditPage.tsx` (the
  folder's name and a table from a webscript, with a link back to the folder) and the action `sample-audit` in
  `src/extension-samples/index.ts`.
- A page that lists things across the repository, reached from a navigation entry (next section). Sample:
  `src/extension-samples/SharedFoldersPage.tsx` (a webscript read with `useQuery`, with loading, empty and error states).

Encode every value you put into a path, in a link and in a request:

```ts
const { nodeId } = useParams();
// useParams gives the parameter decoded: "..%2F..%2Fapi" in the address arrives as "../../api", and unencoded it
// would make this request another repository path.
ticketFetch(`${REPOSITORY}/s/acme/audit/${encodeURIComponent(nodeId!)}`);
```

Register the pages:

```ts
import { AuditPage } from './AuditPage';
import { SharedFoldersPage } from './SharedFoldersPage';
// in custom:
routes: [
  { path: 'acme/shared', component: SharedFoldersPage },
  { path: 'acme/audit/:nodeId', component: AuditPage },
],
```

**Put every page under one first segment of your own** (`acme/…`): core's routes and the web server's addresses keep
theirs. A route is left out, with a warning in the browser console naming the path and the reason, when its path is
empty, is `*`, starts with `/`, holds `..`, a `.` segment or an empty segment (`//`), has an optional segment (`:id?`
or `list?`: write two routes instead), has a first segment that does not start with an ASCII letter or digit followed
by ASCII letters, digits, `_` or `-` (so `:id/…`, `_acme`, `acme.v2` and non-ASCII words are refused), starts with a
segment that core uses (`site`, `shared`, `my`, `browse`, `search`, `document`, `favourites`, `trashcan`, `edit`, and any core
adds later) or that the web server serves (`repository`, `assets`), or matches the same addresses as an earlier fork
route (case, a trailing `/` and parameter names do not count: `acme/:id` and `acme/:other` are the same; the warning
names the earlier one). An address under your segment that no route matches goes to the start page, as any unknown address does.

An error thrown while the page renders does not take the app down: the main area shows "This part could not be shown
because of an error." (translated, also as the browser title) with a link to the start page, and the header, panels
and command palette keep working. Going to another address, or the same one with another query (`?…`), tries again; a change of the address's parameters does not
remount a page that works (its state stays, as on core's pages). Only errors while rendering are caught: an error in an
event handler (`onClick`) or in asynchronous code is not, so catch it there. Errors in your own requests are yours to
show, as the samples do with `isError`; the message is for what slips through (an answer of an unexpected shape, say).

What a page may import from core, so it looks and behaves like core's pages:

| Import | From | For |
|--------|------|-----|
| `PageHeading`, `useDocumentTitle` | `src/core/pages/PageHeading.tsx` | The page's `h1` (it takes focus after navigation, so screen readers announce the page) and the browser title. Every page has one `PageHeading`. |
| `StateMessage`, `LoadFailed` | `src/core/pages/StateMessage.tsx` | Full-width messages: empty, not found or no access. |
| `useT`, `useLanguage` | `src/core/i18n` | Texts (core's keys and your own) and the UI language, e.g. for `formatDateTime` in `src/core/format.ts`. |
| `useParams`, `Link` | `react-router-dom` | The address's parameters, and links inside the app. |
| `useNode` | `src/core/hooks/queries.ts` | A node by id, as the core pages read it (`data`, `isPending`, `error`). |
| `ticketFetch`, `REPOSITORY` | `src/core/api/client.ts`, `src/core/api/repository.ts` | Requests to the repository (your webscripts under `${REPOSITORY}/s/…`) with the user's session. |
| `useQuery` | `@tanstack/react-query` | Loading, caching and errors of those requests. |

For a table, the core classes `table-wrap` and `doc-table` give it core's look. Anything else from `src/core/` may
change in a later version without notice.

### 5. Navigation entries

`navItems` adds links to the left panel, in a section of their own after core's (in the phone layout they are in the
menu, which holds the left panel), and the same places to the command palette's **Go to** group. The section is marked up
as core's (a region named by its `h3` heading with a toggle, remembered open or closed): its heading is `navTitle`,
a `MessageKey` or `(t) => string` in `CustomExtensions`, by default core's **More** (**Mer**, **Mais**). Without nav
items there is no section. The links look and take focus like core's entries,
and an entry is marked as the current page (`aria-current`) on its address and on any address below it (`/acme/shared`
also on `/acme/shared/123`, not on `/acme/sharedx`). `ForkNavItem` is defined in `src/core/extensions.ts`.

| Field | Type | Meaning |
|-------|------|---------|
| `id` | `string` | Unique among your nav items. |
| `label` | `MessageKey` or `(t) => string` | A message key, core's or your own, or a function. |
| `to` | `string` | An app path starting with `/`: one of your pages or a core one (`/trashcan`), a query allowed. |
| `isAvailable` | `(user) => boolean` | Optional; default shown. `user` is the signed-in user, `SessionUser` in `src/core/api/auth.ts`: `id`, `displayName`, `email`, `isAdmin`. |

```ts
navItems: [
  { id: 'acme-shared', label: 'acmeSharedNav', to: '/acme/shared' },
  { id: 'acme-admin', label: (t) => t('acmeAdminNav'), to: '/acme/admin', isAvailable: (user) => user.isAdmin },
],
```

An item whose `to` is not an app path (an absolute URL, `//host`, a path without the leading `/`), holds whitespace
(ASCII or Unicode, U+FEFF, U+2028 and U+2029 included), a control character (U+0000–U+001F, U+007F–U+009F) or `\` anywhere (a browser drops tabs and line breaks and reads `\` as `/`, so `/\t/host` would lead
to another site), or whose `id` is empty or used by an earlier item, is left out with a warning in the browser console.
Encode a value you put into `to` (`encodeURIComponent`). `isAvailable`, a `label` function and a `navTitle` function run while the left panel and the palette render, so they are guarded: one that
throws hides the item (`isAvailable`) or shows its `id` as the label (a `navTitle` function: **More**), with one warning per item. (A document action's
`isAvailable` and `label` are not guarded: an error there still breaks the view that offers the action.) The sample nav item and `navTitle` are in `src/extension-samples/index.ts`.

### 6. Folder banners

`folderBanners` shows components of your own above the listing of the folder the user browses: a line that says the
folder is shared with outside users and with whom, or that its supplier's files are locked, before the user tries to
edit one. They are shown in their order, after the heading (and description) and before the toolbar, on every page
that lists a folder's children: a site's document library and its folders, Shared Files and My Files and the folders
in them (all `/browse/…`), in the list, grid and large preview views, on a desktop and on a phone. Not on the search
page, Favourites or the trashcan, which are not a folder. A folder the user cannot read shows "not found", without
banners.

Each banner gets `node`, the folder (`AppNode` in `src/core/api/nodes.ts`), as core's node query reads it:
with `path`, `properties`, `isLocked`, `allowableOperations`, `aspectNames`, `permissions` and `isFavorite` included.

```ts
import { SharedBanner } from './SharedBanner';
// in custom:
folderBanners: [SharedBanner],
```

The sample, `src/extension-samples/SampleSharedBanner.tsx`, asks an invented webscript (`useQuery`, the folder's id
encoded into the path) and shows one line, with the class `folder-banner` (core's spacing and colours for a banner),
when the folder is shared; nothing while it loads, on an error, or for a folder that is not shared.

- **Nothing takes no space.** Core puts no element around a banner: one that returns `null` leaves the page as it is
  without banners. The spacing is the banner's own: use `className="folder-banner"`, or your own class in `theme.css`.
- **A new folder mounts the banners again** (each is keyed by the folder): state you keep with `useState` starts afresh
  in every folder, and never shows the folder before. Key your queries by `node.id`.
- **A banner that fails shows nothing.** An error while a banner renders is caught: the banner is left out, React logs
  the error in the browser console, and the listing works as ever. A message above every listing would be worse than
  no banner. As for pages, only errors while rendering are caught; show your own request errors (or nothing).
- Keep a banner to a line or two: it pushes the listing down, and on a phone the screen is small.

### 7. Details panel tabs

`panelTabs` adds tabs to the details panel, after core's, for the documents and folders they apply to: wherever the
panel shows, the selection while browsing (the folder itself when nothing is selected), a search hit, the document
page, and on a phone the Details sheets of the listing and of the document page. They are core's tabs in every way:
the same markup (`role="tab"`, `aria-selected`, `aria-controls` to their `tabpanel`), arrow keys, Home and End, and
focus. `ForkPanelTab` is defined in `src/core/extensions.ts`.

| Field | Type | Meaning |
|-------|------|---------|
| `id` | `string` | Unique among your tabs, and not a core tab's id (`details`, `permissions`, `versions`, `comments`, `rules`). |
| `label` | `MessageKey` or `(t) => string` | A message key, core's or your own, or a function. |
| `isAvailable` | `(node, user) => boolean` | Whether `node` gets the tab; `user` is the signed-in `SessionUser`. |
| `component` | `ComponentType<{ node: AppNode }>` | The tab's content. |

```ts
import { EventsTab } from './EventsTab';
// in custom:
panelTabs: [
  { id: 'acme-events', label: 'acmeEventsTab', isAvailable: (node) => node.aspectNames.includes('acme:tracked'), component: EventsTab },
],
```

The sample, `src/extension-samples/SampleEventsTab.tsx` (registered in `src/extension-samples/index.ts` as
`sample-events`, "Sample: events"), lists the last events an invented webscript reports for the node, with loading,
empty and error states. It is offered for every folder and for documents with the stock aspect `cm:titled`, standing in
for an aspect of your own.

- **`isAvailable` is synchronous and cheap.** It runs each time the panel renders, so it decides from `node` and
  `user` alone (type, aspects, properties, `allowableOperations`) and never calls the repository. When only a request
  can tell, offer the tab more widely (every folder, say) and let the tab's content say there is nothing to show.
- **Mounted only while selected.** The component is mounted when its tab is selected and unmounted when another is,
  so its requests are made only then; and it is mounted again for each node, so no state is left from the node before.
- **An error shows in the tab.** An error while the content renders shows "This part could not be shown because of
  an error." (translated) in the tab's panel; the other tabs and the rest of the panel keep working. Show your own
  request errors with `isError`, as the sample does.
- **Guarded like nav items.** An `isAvailable` that throws hides the tab, a `label` function that throws shows the id,
  with one warning per tab in the browser console. A tab whose `id` is empty, a core tab's, or that of an earlier
  tab is left out with a warning.
- **The open tab is remembered** from one node to the next while the panel stays, as core's are; a node your tab is not
  available for opens on Properties.
- `node` is what core's node query reads (as for banners: `path`, `properties`, `isLocked`, `allowableOperations`,
  `aspectNames`, `permissions`, `isFavorite`).
- The tab row wraps onto a second line when the tabs do not fit the panel's width (or a phone's), as core's do. A
  label wider than the whole row is cut with an ellipsis (`…`) on its own line; the tab's accessible name stays the
  whole label, and there is no tooltip. Keep labels short, in every language.

### 8. Configuration files

| File | What it does | Reference |
|------|--------------|-----------|
| `app.config.json` | Name, logo, languages, theme tokens, search facets and forms, listing columns, indicators and exclusions, switches, login | [CONFIG.md](CONFIG.md) |
| `forms.config.json` (any name set by `formsConfig`) | Property groups of the Properties tab, hidden properties, read-only associations, addable aspects | [CONFIG.md](CONFIG.md), then `client-next/README.md` |
| `theme.css` | Extra CSS | "Theming" below |

## Sample extensions

`client-next/src/extension-samples/` is sample fork code, one sample per extension point, written as a fork's
`src/custom/` would be: its `index.ts` exports `custom` like `src/custom/index.ts`, at the same folder depth. It is both
the how-to and the test fixture of the extension points. Today it has the link and function examples and the
`InfoDialog` of "Document actions", an action that is always offered at every placement (`row`, `panel`, `create`,
`versions`, `selection`: so the test project `samples` fails any core test that assumes `src/custom/` registers
nothing), the Publish action of "Availability from a repository call", the texts of "Texts: overrides and your own
keys", the pages and nav item of "Pages" and "Navigation entries", the banner of "Folder banners" and the tab of
"Details panel tabs".

| Command | What it does |
|---------|--------------|
| `npm run dev:samples` | Dev server on http://localhost:5174 with the samples in place of `src/custom/` (Vite mode `samples`). It can run beside `npm run dev`. |
| `npm test` | Runs core's unit tests twice: with nothing registered (project `product`), and with the samples (project `samples`). Then your own in `src/custom/` (project `custom`). One file: `npm test -- <file>`. |
| `npm run e2e` | Also runs the Playwright project `samples` (tests in `e2e/samples/`) against the `dev:samples` server. |

The samples are type-checked in a program of their own: `tsconfig.json` (core, `src/custom/`) leaves
`src/extension-samples/` out and `tsconfig.samples.json` adds it, and `npm run build` checks both. So the samples' text
keys (`sample…`) are unknown to core and to your `src/custom/`: `t('samplePublishTitle')` there is a type error.
`src/extension-samples/tsconfig.json` gives editors the samples' program for files in that folder.

Keep the folder: it is upstream's, so a merge never conflicts there. Without it `npm run build` still works, but the
project `samples` of `npm test` and of `npm run e2e` fails (it needs the samples).

To use a sample, copy its file into `src/custom/` (it works unchanged) and register it in `src/custom/index.ts` as the
sample's `index.ts` does, with ids, text keys and webscript paths of your own: `npm run build` fails when `dist/` holds
a string starting with `sample-` (the samples' ids), a path with `/s/sample/` (their invented webscripts) or one of
their text keys (`sample…`) as a string. The samples are never in a normal build, so this finds sample code copied
into `src/custom/` unchanged.

## Your own tests

Core's tests say nothing about your extensions. Yours go in two places, and `npm test` and `npm run e2e` run them
beside core's:

- **Unit tests**: `src/custom/**/*.test.ts` (Vitest project `custom`), with your `src/custom/index.ts` as it is.
- **E2E tests**: `e2e/custom/*.spec.ts`. As soon as the folder exists, `npm run e2e` has a project `custom` that runs
  them against `npm run dev` (http://localhost:5173): your extensions, your files in `public/`. Only yours:
  `npm run e2e -- --project=custom`. Take the mocked repository from `e2e/helpers.ts` and add your own webscripts after
  it (the route added last is asked first):

```ts
// client-next/e2e/custom/shared.spec.ts
import { expect, test } from '@playwright/test';
import { mockBackend, signIn } from '../helpers';

test('a shared folder says so above the listing', async ({ page }) => {
  await mockBackend(page);
  await page.route('**/repository/s/acme/folders/*/shared', (route) => route.fulfill({ json: { users: ['Ann'] } }));
  await page.goto('/browse/alpha');
  await signIn(page, 'admin');
  await expect(page.getByText('Shared with Ann')).toBeVisible();
});
```

`test` from `@playwright/test` gives the client your own configuration files; `test` from `../test` gives it the
product's, as in core's tests. `e2e/samples/` has more examples.

## Theming

Three layers, from lowest to highest precedence:

1. The core defaults: the tokens in `:root` in `src/core/styles/app.css`, inside `@layer core`.
2. `theme.css`: loaded by `index.html`. It is unlayered, so it wins over the core layer whatever the load order. It can also style elements.
3. `theme` in `app.config.json`: set as inline custom properties on `<html>`. It wins over `theme.css` for the same token.

The tokens:

| Group | Tokens |
|-------|--------|
| Page | `--bg`, `--surface`, `--surface-2`, `--border`, `--border-strong`, `--radius` |
| Header | `--header-bg`, `--header-text` |
| Text | `--text`, `--muted`, `--faint` |
| Accent | `--primary`, `--primary-soft`, `--primary-text` |
| Chips and folders | `--chip-bg`, `--chip-text`, `--folder-bg`, `--folder-text` |
| Preview | `--preview-bg`, `--stage-bg`, `--stage-text` |
| Marks | `--highlight-bg`, `--working-copy-text`, `--working-copy-bg` |
| Status indicators | `--indicator-<tone>-text`, `--indicator-<tone>-bg` for `neutral`, `info`, `success`, `warning`, `danger` |
| Fonts | `--font-sans`, `--font-mono` |

Default values are in `src/core/styles/app.css`. The design notes are in `design/README.md`.
The client has no dark theme: it asks the browser to stay light.

Keep text contrast at 4.5:1 or more (WCAG 2.1 AA) when you change colours.

In `app.config.json`:

```json
{ "theme": { "--header-bg": "#003300", "--primary": "#005500", "--primary-text": "#003300" } }
```

Only names starting with `--` and string values are accepted.

A complete sample is in `client-next/public/theme.sample.css`: a theme in the colours of the Alfresco logo. Copy it over `theme.css` to try it.

In `theme.css`:

```css
:root {
  --header-bg: #003300;
  --primary: #005500;
}
```

The logo is `logoText` (default) or an image at `logoUrl`. Both are in `app.config.json`.

## Add a language and override texts

Override texts: see "Texts: overrides and your own keys" above. That works for `en`, `sv` and `pt-BR`.

Offer fewer languages, or change the default: `languages` and `defaultLanguage` in `app.config.json`.

Add a new language: **not possible from `src/custom/` today.** The language list is fixed in core:

- `SUPPORTED_LANGUAGES` and `LANGUAGE_NAMES` in `src/core/i18n/languages.ts`
- the `dictionaries` object in `src/core/i18n/index.tsx`
- a new dictionary file next to `en.ts`, `sv.ts` and `pt-BR.ts`

The config validation, the `messages` type and the forms config labels all take their languages from
`SUPPORTED_LANGUAGES`. This is a core change: propose it upstream (next section). When upstream has
the language, a merge brings it, and you can list it in `languages`.

## Forms configuration

Which properties show in the Properties tab, in which groups, with which labels and checks, is set in
`forms.config.json`. The keys are listed in [CONFIG.md](CONFIG.md). The full description, with
examples, is in `client-next/README.md`, section "Properties and forms configuration".

`client-next/public/forms.config.sample.json` uses every key. Point `formsConfig` at it to try it.

## Build and deploy

The image is nginx plus the built client. `src/custom/` is compiled into it, so a change to custom code needs a new image.
A change to a config file does not (see below).

Build with Gradle from the repository root:

| Command | What it does |
|---------|--------------|
| `./gradlew buildClientImage` | Builds the image from `client-next/` (`docker build`; the Node build runs inside `client-next/Dockerfile`) |
| `./gradlew reloadClient` | Builds the image and recreates only the `client` container of the local compose stack |
| `./gradlew generateComposeEnv` | Renders `docker/.env` from `gradle.properties` |
| `./gradlew buildImages` | All custom images, the client included |

The image name and tag come from `clientImage` and `imageTag` in `gradle.properties`. Override them for your registry:

```sh
./gradlew buildClientImage -PclientImage=registry.example.com/acme/alf-client -PimageTag=1.0
```

Without Gradle, the same build:

```sh
docker build -t registry.example.com/acme/alf-client:1.0 client-next
```

### Settings of the container

| Environment variable | Default | Meaning |
|----------------------|---------|---------|
| `ALFRESCO_UPSTREAM` | `alfresco:8080` | Host and port of the repository. nginx proxies `/repository/`, under `BASE_PATH`, to its `/alfresco/`, so the browser sees one origin. A proxy in front only has to route `BASE_PATH` to the container. |
| `BASE_PATH` | `/` | Where the app is served, for example `/client/`. A missing leading or trailing slash is added. |

`client-next/nginx.conf.template` is filled in at start. Do not change it in a fork. If you must (a core change),
run `sh client-next/nginx-block-check.sh` against a running container afterwards; it checks that the Solr
tracking API stays blocked.

### Mount the config files

The image has the upstream defaults. Mount your own files over them, read-only:

| Mount over | Content |
|------------|---------|
| `/usr/share/nginx/html/app.config.json` | Your `app.config.json` |
| `/usr/share/nginx/html/forms.config.json` | Your forms config (when `formsConfig` is the default name) |
| `/usr/share/nginx/html/theme.css` | Your `theme.css` |
| `/usr/share/nginx/html/<file>` | Any other file you name: a logo for `logoUrl`, a forms config with another name |

A compose service (the local stack in `docker/docker-compose.yml` does the same for `app.config.json`):

```yaml
services:
  client:
    image: registry.example.com/acme/alf-client:1.0
    environment:
      ALFRESCO_UPSTREAM: "alfresco:8080"
      BASE_PATH: "/"
    ports:
      - "8082:80"
    volumes:
      - ./deploy/app.config.json:/usr/share/nginx/html/app.config.json:ro
      - ./deploy/forms.config.json:/usr/share/nginx/html/forms.config.json:ro
      - ./deploy/theme.css:/usr/share/nginx/html/theme.css:ro
      - ./deploy/logo.svg:/usr/share/nginx/html/logo.svg:ro
```

Or with `docker run`:

```sh
docker run -d -p 8082:80 -e ALFRESCO_UPSTREAM=alfresco:8080 \
  -v "$PWD/deploy/app.config.json:/usr/share/nginx/html/app.config.json:ro" \
  registry.example.com/acme/alf-client:1.0
```

Keeping your files in a folder of their own (`deploy/` above) and mounting them means you never edit
`client-next/public/*`, so upstream changes to those files do not conflict with yours. The config is read
when the page loads, so a reload of the page shows a changed file.

For a local stack with your own config, copy `docker/client/app.config.json` and change the mount in your compose file.

### Without the image

The build is static files: `npm run build` in `client-next/` writes them to `client-next/dist/`, and any web
server can serve them. The image's web server does five things that yours must then do. Each is in
`client-next/nginx.conf.template`, which is the reference:

| What | Why |
|------|-----|
| Proxy `repository/` under the app's path to the repository's `/alfresco/` (for example `/client/repository/` to `http://alfresco:8080/alfresco/`) | The client reaches the repository only there, on its own origin. Without it nothing works. |
| Remove the `WWW-Authenticate` header from the proxied responses | A challenge on a 401 makes the browser open its own login dialog and hold the request. |
| Refuse the Solr tracking API in the proxy (the two `return 403` rules) | It must not be reachable from outside. Check with `sh client-next/nginx-block-check.sh <address of the app>`. |
| Answer an unknown path with `index.html` | Addresses such as `/browse/…` are routes of the app, not files. |
| Under a sub-path, change `<base href="/">` in `index.html` to that path, with the slash at the end (`<base href="/client/">`) | The app takes its base path from it: its routes, its files and the repository proxy. |

Serve `app.config.json`, `forms.config.json` and `theme.css` with `Cache-Control: no-cache`, so a changed file
shows on the next reload; the files under `assets/` have a hash in the name and can be cached for long.
Uploads go through the proxy: do not limit the request body size there (`client_max_body_size 0` in nginx).
OpenID Connect for the local stack: see the comments in `docker/docker-compose.sso.yml`; the client side is the `auth` key in CONFIG.md.

## When something needs a change in core

Do not patch `src/core/`. A patch makes every later merge a conflict.

1. Check whether config or an extension point above already does it.
2. If not, write down what you need and why: the screen, the behaviour, the permission it involves.
3. Propose it upstream as an issue or a pull request against the upstream repository.
4. Until it is merged, work around it in `src/custom/` (a document action, a text override) or live without it.
5. When upstream has it, merge (see "Merge upstream").

Upstream adds an extension point when a core feature needs one; it does not add them in advance.

## Not available yet

Planned in `docs/PLAN.md`, not in the code:

- Custom form field widgets (only the built-in `textarea` exists)
- Custom form validators (only the built-in `email` and `digits`, and the `pattern`, `min`, `max`, `minLength`, `maxLength` keys)
- New languages from `src/custom/`
- Configurable quick filters (the search page's are fixed)
- Choosing the repository address in `app.config.json` (it is `ALFRESCO_UPSTREAM` in the container)

## Before merging upstream

Run these on your fork before and after the merge.

1. The fork has no change in core or in the samples. This must print nothing:
   ```sh
   git diff --stat $(git merge-base HEAD upstream/main) HEAD -- client-next/src/core client-next/src/extension-samples
   ```
2. Your work is committed or stashed: `git status`.
3. `git fetch upstream`, then read what comes: `git log --oneline HEAD..upstream/main` and `git diff --stat HEAD...upstream/main`.
4. Merge: `git merge upstream/main`. Resolve conflicts in your own files only.
5. Compare your `app.config.json` and `forms.config.json` with the product's copies in `client-next/src/configurator/shipped/` (they come in with the merge, without conflicts) and [CONFIG.md](CONFIG.md); the configurator's "Not in this file" notice lists the settings your file does not have. A key you do not set gets its default, so a missing key is safe, but a new default may change what users see.
6. In `client-next/`: `npm install`, then `npm run build` (this type-checks your `src/custom/` against the new core), `npm test` (core's tests, then yours), and `npm run e2e` (first run: `npx playwright install chromium`; it starts dev servers on ports 5175 and 5174, and on 5173 for your own tests, or uses the ones running there).
7. Build the image and start it with your mounted config files. Open the browser console: a config problem is reported there with `console.warn`.
8. Click through what your fork changes: your document actions in each placement, your texts, your pages and navigation entries, your folder banners and details panel tabs (on a phone too), the theme, the Properties tab for your content model, login.
