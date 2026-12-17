# Customer fork guide

For a developer who forks this repository for one installation and wants to keep merging
upstream updates. Every key of the config files is in [CONFIG.md](CONFIG.md).

## The rule

| Path | Whose | You may |
|------|-------|---------|
| `client-next/src/core/` | Upstream: the product | Read it. Never edit it. |
| `client-next/src/custom/` | The fork | Edit and add files. |
| `app.config.json`, `forms.config.json`, `theme.css` | The fork | Edit. |
| `client-next/public/*.json`, `public/theme.css` | Upstream ships defaults; the fork may change them | Edit, or keep your files elsewhere and mount them (see "Build and deploy"). |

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

After the merge, run the checks in "Before merging upstream" (the list is meant to be used on the merge result too).

## Extension points that exist today

There are three code extension points, all in `src/custom/index.ts`, typed by `CustomExtensions` in
`src/core/extensions.ts`:

```ts
export interface CustomExtensions {
  messages: Partial<Record<Language, Partial<Messages>>>;
  documentActions?: DocumentAction[];
  searchForms?: SearchFormProfile[];
}
```

Everything else is configuration: `app.config.json`, `forms.config.json` and `theme.css`.

### 1. Document actions

`documentActions` adds actions on documents and folders after the core ones. `DocumentAction` is defined in
`src/core/documentActions.ts`.

| Field | Type | Meaning |
|-------|------|---------|
| `id` | `string` | Unique. Do not reuse an id in `coreDocumentActions`. |
| `label` | `keyof Messages` or `(t, node) => string` | A core message key, or a function for your own text. |
| `placements` | `ActionPlacement[]` | Where it is offered: `'create'` (Create menu, for the folder shown), `'row'` (the row or card menu), `'panel'` (details panel; the default), `'versions'` (Versions tab), `'selection'` (selection bar, all checked items). |
| `requires` | `'create' \| 'update' \| 'delete'` | The permission the user needs on the node. Locks are included in the check. |
| `needsDestination` | `boolean` | Offer it only to users who may add items somewhere (copy and move do this). |
| `isAvailable` | `(node, user) => boolean` | Required. Any other condition. `user` has `id` and `isAdmin`, among others. |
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

A dialog. Put it in its own file, `src/custom/InfoDialog.tsx`. `ActionDialog` is the modal the core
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

### 2. Text overrides

`messages` overrides core UI texts per language. Keys are the keys of `src/core/i18n/en.ts` (type `Messages`).
`{name}`-style placeholders in the core text are filled in as before, so keep them.

```ts
export const custom: CustomExtensions = {
  messages: {
    en: { loginSubtitle: 'Sign in to the archive' },
    sv: { loginSubtitle: 'Logga in i arkivet' },
  },
};
```

A key that is not in `Messages` is a type error. A language you leave out keeps the core texts.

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

### 4. Configuration files

| File | What it does | Reference |
|------|--------------|-----------|
| `app.config.json` | Name, logo, languages, theme tokens, search facets, switches, login | [CONFIG.md](CONFIG.md) |
| `forms.config.json` (any name set by `formsConfig`) | Property groups of the Properties tab, hidden properties, addable aspects | [CONFIG.md](CONFIG.md), then `client-next/README.md` |
| `theme.css` | Extra CSS | "Theming" below |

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

Override texts: see "Text overrides" above. That works for `en`, `sv` and `pt-BR`.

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

- Custom routes (pages)
- Custom tabs in the right panel
- Custom form field widgets (only the built-in `textarea` exists)
- Custom form validators (only the built-in `email` and `digits`, and the `pattern`, `min`, `max`, `minLength`, `maxLength` keys)
- New languages from `src/custom/`
- Configurable list columns
- Configurable quick filters (the search page's are fixed)
- Choosing the repository address in `app.config.json` (it is `ALFRESCO_UPSTREAM` in the container)

## Before merging upstream

Run these on your fork before and after the merge.

1. The fork has no change in core. This must print nothing:
   ```sh
   git diff --stat $(git merge-base HEAD upstream/main) HEAD -- client-next/src/core
   ```
2. Your work is committed or stashed: `git status`.
3. `git fetch upstream`, then read what comes: `git log --oneline HEAD..upstream/main` and `git diff --stat HEAD...upstream/main`.
4. Merge: `git merge upstream/main`. Resolve conflicts in your own files only.
5. Compare your `app.config.json` with upstream's `client-next/public/app.config.json` and [CONFIG.md](CONFIG.md). A key you do not set gets its default, so a missing key is safe, but a new default may change what users see.
6. In `client-next/`: `npm install`, then `npm run build` (this type-checks your `src/custom/` against the new core), `npm test`, and `npm run e2e` (first run: `npx playwright install chromium`).
7. Build the image and start it with your mounted config files. Open the browser console: a config problem is reported there with `console.warn`.
8. Click through what your fork changes: your document actions in each placement, your texts, the theme, the Properties tab for your content model, login.
