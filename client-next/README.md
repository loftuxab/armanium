# Armanium web client (`client-next/`)

Web client for the Alfresco repository (React, Vite, TypeScript). Milestone M0: config,
English/Swedish/Portuguese (Brazil) UI, login and the app shell. See `../docs/PLAN.md` and `../design/README.md`.

## Commands

| Command | What it does |
|---------|--------------|
| `npm install` | Install dependencies |
| `npm run dev` | Dev server on http://localhost:5173, proxies `/repository` to `http://localhost:8080/alfresco` |
| `npm run dev:samples` | The same on http://localhost:5174, with `src/extension-samples/` in place of `src/custom/` (see `../docs/FORK-GUIDE.md`, "Sample extensions") |
| `npm run build` | Type-checks the client, then the extension samples separately (`tsconfig.samples.json`), and builds to `dist/`; also writes `dist/THIRD-PARTY-NOTICES.txt` (licences of the bundled packages) |
| `npm run dev:product` | The same on http://localhost:5175, with nothing registered in place of `src/custom/`: what core's e2e tests run against |
| `npm test` | Vitest unit tests (pure logic): core's with nothing registered and again with the extension samples, then the ones in `src/custom/`. One file: `npm test -- <file>` |
| `npm run e2e` | Playwright + axe-core against the `dev:product` server, backend mocked; project `samples` (`e2e/samples/`) against the `dev:samples` server. A fork's own tests: `e2e/custom/`, see `../docs/FORK-GUIDE.md`, "Your own tests". First run: `npx playwright install chromium` |

The configurator, a development page that writes and checks `app.config.json` and `forms.config.json` against the content
models, is at http://localhost:5173/configurator.html while `npm run dev` runs; it is never in `dist/`. See `../docs/CONFIG.md`, Configurator.

## Configuration

`public/app.config.json` is fetched (no cache) before the first render and validated by
`parseConfig` in `src/core/config/config.ts`. Invalid or missing fields fall back to defaults
and are reported with `console.warn`.

| Field | Meaning |
|-------|---------|
| `appName` | Name in the header, login page and browser title |
| `logoText`, `logoUrl` | Header logo: image if `logoUrl` is set, else the text |
| `languages` | Languages offered (`en`, `sv`, `pt-BR`) |
| `defaultLanguage` | Used until the user picks one (stored in localStorage) |
| `theme` | CSS custom properties (`--name`: value) applied to `<html>` |
| `searchFacets` | Facets in the Refine panel of the search page, see below |
| `formsConfig` | The forms config file, relative to the app base (default `forms.config.json`), see "Properties and forms configuration" |
| `sites` | `{ "createGroup": "GROUP_ALFRESCO_ADMINISTRATORS" }`: the group whose members are offered **Create site**, see "Site administration". `""` or `null`: nobody (an administrator included); a name without the `GROUP_` prefix gets it |
| `roots` | `{ "sharedFiles": true, "myFiles": true }`: the **Shared Files** and **My Files** rows above the Sites, see "Shared Files and My Files". A value that is not `true` or `false` is the default (on) |
| `classification` | `{ "tags": true, "categories": true }`: the **Tags** and **Categories** parts of the Properties tab, see "Tags and categories". A value that is not `true` or `false` is the default (on) |
| `onlineEdit` | `{ "enabled": false }`: edit documents in the browser with the repository's OnlyOffice plugin, see "Online editing" (off in the shipped file; on in the local stack's `docker/client/app.config.json`) |
| `upload` | `{ "exclude": [".exe", "thumbs.db"], "maxSizeMb": 100 }`: files refused before upload, by name (case-insensitive; `.ext` matches the end) and by size; `listings.exclude` (`types`, `aspects`) leaves nodes out of listings, the tree and search. See `docs/CONFIG.md` |
| `auth` | `{ "type": "basic" }` (default): the username and password form. `{ "type": "oidc", "oidc": { ... } }`: single sign-on, see "Login with OpenID Connect". An unusable `oidc` block is reported and password login is used |

`public/theme.css` is an optional per-customer stylesheet. The core styles are in a CSS cascade layer (`@layer core`), so unlayered rules in `theme.css` override them regardless of load order.

Theme precedence, lowest to highest: core defaults, then `theme.css`, then `theme` in `app.config.json`. The config values are set as inline custom properties on `<html>`, so they override the same token in `theme.css`; `theme.css` overrides the core defaults and can also style elements directly.

`nginx.conf.template` refuses the Solr tracking API (including Tomcat path-parameter tricks); `sh nginx-block-check.sh [base-url]` probes a running client (default `http://localhost:8082`) and exits non-zero on any mismatch.

## Login with OpenID Connect

```json
{ "auth": { "type": "oidc", "oidc": {
  "issuer": "https://idp.example.com/realms/acme", "clientId": "<client-id>",
  "scope": "openid profile email", "logout": "local" } } }
```

`issuer` must be an https URL (http only on `localhost`/`127.0.0.1`), written without a trailing slash; `clientId` is
required; `scope` defaults to `openid profile email`; `logout` is `local` (default) or `idp`. Any standard provider works
(Keycloak, Entra ID, Authentik…); the client is public (no secret) and uses Authorization Code with PKCE (S256),
hand-written in `src/core/auth/oidc.ts` (no library). The login page then has one button, **Sign in with single
sign-on**, and no password form.

The flow:

1. The button reads `<issuer>/.well-known/openid-configuration` (the authorization and token endpoints must be https) and
   sends the browser to the provider with a fresh PKCE verifier and state, kept in sessionStorage (`armanium.oidc.pending`).
2. The provider sends the browser back to the app root with a code; the app removes the code from the address bar and
   checks the state, and the provider's `issuer` (discovery document and the `iss` parameter) against the configured one.
   A code or error in the address bar without a sign-in started in this tab is removed too and refused with an alert.
3. The code and verifier are posted to the token endpoint.
4. The access token is used once: `GET …/authentication/versions/1/tickets/-me-` and `GET …/people/-me-` with
   `Authorization: Bearer`, which give an ordinary Alfresco ticket and the user id.
5. From then on the session is the same as after a password login (the ticket, its 401 handling), and the page the user
   opened (a deep link) is shown. The access and refresh tokens are not kept.

The repository must accept the provider's tokens: its identity-service subsystem (an `identity-service` entry in
`authentication.chain`) configured with the provider's issuer, the audience the access tokens carry, and the claim that
holds the Alfresco user id (the property names differ between repository versions; see its documentation). Without it
the exchange answers 401 and the login page says the repository did not accept the sign-in.

Register the app with the provider as a single-page application / public client with the redirect URI = the app root,
with the trailing slash (`https://<host>/` or `https://<host>/<base path>/`), and the same URI as post-logout redirect
URI when `logout` is `idp`. The token endpoint is called from the browser, so the provider must allow the app's origin
(a single-page-app registration does that; with Keycloak, *Web origins*).

Entra ID: the issuer is `https://login.microsoftonline.com/<tenant>/v2.0` (no trailing slash; a tenant id, since
`common` and `organizations` publish a templated issuer that does not match). Expose an API scope on the
app registration (e.g. `api://<client-id>/access`) and add it to `scope` (`openid profile email api://<client-id>/access`),
since a token for Microsoft Graph cannot be validated by the repository; set the access token version to 2
(`accessTokenAcceptedVersion`, or `requestedAccessTokenVersion`, `2` in the app manifest) so the token's issuer is the
`v2.0` one.

Logout always deletes the Alfresco ticket. `local` returns to the login page and leaves the provider's session alone:
ending it would sign the user out of the provider's other applications too, and the next **Sign in with single sign-on**
usually passes without a prompt. `idp` then goes to the provider's `end_session_endpoint` (if its discovery document has
one) with `post_logout_redirect_uri` = the app root, `client_id` and `id_token_hint` (the id token is kept in
sessionStorage, `armanium.oidc.idToken`, for this only).

Limits: no silent renew — when the ticket expires (401) the login page is shown, as for password login, and the user signs
in again with the button; no password form in oidc mode; full-page redirect only (no popup).

The web server and the dev proxy remove `WWW-Authenticate` from the repository's responses: a Basic or Bearer challenge on a
401 would make the browser open its own login dialog and hold the request.

The browser reaches the repository only through that proxy, at `repository/` under the app's base path (`/repository/...`,
or `/client/repository/...` when served under `/client/`): `REPOSITORY` in `src/core/api/repository.ts`. The proxy maps it
to the repository's own `/alfresco/...`, which is how the API paths in this file are written.

## Properties and forms configuration

The details panel's **Properties** tab (document and folder, also on the document page) shows a read-only
**Summary** (modified, created, type, size, location), then the node's properties in groups. **Edit properties**
is offered when the user may change the node (`update` in `allowableOperations`, same lock rules as the other changes) and
some shown property is editable; it turns the groups into one form, saved with one `PUT /nodes/{id}`.

In view mode each group's heading (and those of Tags and Categories) is a disclosure button: groups are open by
default, and the ones the user closes stay closed for every item and after a reload (one stored value,
`armanium.propertyGroups.closed`). In edit mode every property group is open, without the toggle.

Where things come from:

- **Definitions** (data type, title, description, mandatory, multi-valued, protected, constraints) from the
  repository: `GET /types/{id}` for the node type and its parent types, `GET /aspects/{id}` for each aspect of
  the node, plus `cm:titled` (title and description are editable on every node; writing them applies the aspect).
  Each class is read once per UI language (`src/core/hooks/queries.ts`, `useFormModel`). `include=definition`
  on the node is not used: it names neither the aspect a property belongs to nor the parent types.
- **Groups** from the forms config file below; the resolution is pure code in `src/core/forms/resolve.ts`.
- **Values** from the node's `properties` (`AppNode.properties`, `nodeType`, `aspectNames`).

The repository enforces neither `isProtected` nor `isMandatory` nor anything a config marks read-only, so the
client does: read-only values are never sent, mandatory fields cannot be saved empty, and every constraint is
checked before saving. A refusal (422/400/409/403) keeps the form and its values; no answer (network, 5xx) says
the change may or may not have been saved and refreshes the node. A refetched node keeps the open form, its values
and its message, also when its aspects changed (the form keeps the model it had while the new one loads). If the
node was locked meanwhile (409), the form says so and offers no Save; the typed values stay to copy until Cancel.
Save reads the node again first (one `GET`, as Manage aspects does before its `PUT`) and sends only what differs
from that read. If an aspect is no longer on the node (removed by someone else, or by a revert), its fields leave
the form, but typed values for them are listed in an alert (label and value, to copy) until Cancel or a save of the
rest; they are never sent (that would add the aspect back), and the saved notice names them. When that read fails,
gone (404) and forbidden (403) are said as for a save; no answer says nothing was sent and keeps the form. A
d:float/d:double value beyond a double (`1e400`) is refused at the field.

Multilingual values (d:mltext, also a site's name and description) are read and written in the UI language; the
label names the version ("Title (English version)"). The repository answers the request language's text, else the
`en` one, else another language's (checked on ACS 26.1; a text cleared with `null` in a language reads as no value
there and is no fallback), and does not say which, so a shown value may be another language's text. An unchanged
value is never sent.

Unsaved changes are never lost without a question (`src/core/forms/leaveGuard.ts`): another selection or page,
browser Back/Forward (the step is undone at once and taken again only after Discard; staying leaves the URL and
the history as they were; Back/Forward pressed while the question is open are only undone), hiding the panel, switching the language (asked rather than carried over: a value typed
for one language version must not be saved into another) and Log out ask first; reloading or closing the tab gets
the browser's own question. Switching to the Versions or Comments tab asks nothing: the form stays (hidden) with
its values and its guard. Nothing stays patched once the form is closed; one inert `popstate` listener is added
at start, because it must run before React Router's. A session that ends (a 401) takes unsaved values with it,
unasked: the next sign-in, maybe another user's, starts at `/` with no form open. Crossing the mobile breakpoint
carries them to the form in the new layout (the details sheet or panel opens for it, on the Properties tab); nothing else carries them over. While a save runs it carries nothing: the new layout shows
the item read-only and the save's outcome comes as a notice (a save that fails with the form still open keeps them).

### The file

`public/forms.config.json` is fetched (no cache) at start, after `app.config.json`, and validated by
`parseFormsConfig` in `src/core/forms/formsConfig.ts`: a bad entry is dropped with `console.warn`, a missing key
gets its default, a missing file means the built-in default (the same as the shipped file).

```json
{
  "groups": [
    { "id": "general", "label": { "en": "General", "sv": "Allmänt" }, "appliesTo": ["cm:content", "cm:folder"],
      "properties": [ { "name": "cm:name" }, { "name": "cm:title" }, { "name": "cm:description", "widget": "textarea" } ] }
  ],
  "hidden": [],
  "readOnlyAssociations": [],
  "autoGroups": { "excludePrefixes": ["sys", "cm", "app", "rn", "exif", "..."] },
  "aspects": { "addable": [] }
}
```

| Key | Meaning |
|-----|---------|
| `groups[]` | Groups in this order. A group shows for a node that has any type in `appliesTo` (its subtypes too: a `cm:content` group applies to `loftux:document`) or any aspect in it (exact name). |
| `groups[].id` | Unique; also the heading when there is no `label` |
| `groups[].label` | Heading per language, `{ "en": "…", "sv": "…" }` |
| `groups[].appliesTo` | Types and aspects, prefixed (`cm:content`, `loftux:identification`) |
| `groups[].properties[]` | The properties in this order, see below. Each property shows once: in the first group that lists it. |
| `hidden` | Properties and peer associations never shown |
| `readOnlyAssociations` | Peer associations shown without **Add…** and **Remove** (links written by code or workflows). `isProtected` in the model is read-only too. |
| `autoGroups.excludePrefixes` | Each type or aspect of the node that no applying group names in `appliesTo` gets a group of its own properties, headed by its repository title, unless its namespace prefix is listed here. The default lists the repository's own namespaces (`sys`, `cm`, `app`, `rn`, `exif`, `audio`, `webdav`, `usr`, `st`, `smf`, `fm`, `imap`, `ver2`, `bpm`, `rule`, `dl`, `lnk`, `ia`, `blg`, `trx`, `srft`, `qshare`, `emailserver`, `act`, `cmis`, `cmisext`), so stock nodes show no technical groups. |
| `aspects.addable` | Aspects users may add and remove with **Manage aspects…** (see below); `[]` (the shipped default) hides the action |

A property entry:

| Key | Meaning |
|-----|---------|
| `name` | Required, prefixed (`loftux:refNumber`) |
| `label` | Label per language; else the repository's title in the UI language, else the name |
| `readOnly` | `true`: shown, never editable or sent (values written by code or workflows). `isProtected` in the model is read-only too. |
| `widget` | `"textarea"` for a multi-line text field |
| `options` | Labels of LIST constraint values (the API has none): `{ "Draft": { "en": "Draft", "sv": "Utkast" } }`; without one the raw value shows |
| `pattern` | A regular expression (JavaScript) the whole value must match, e.g. `"D-[0-9]+"` |
| `patternMessage` | The message when `pattern` fails, per language; else a general one |
| `min`, `max` | Number range (numeric data types) |
| `minLength`, `maxLength` | Text length |
| `validator` | A built-in check: `email` (name@example.com) or `digits` (digits only) |

A property listed in a group but not defined for the node (no type or aspect of it defines it, e.g. written by
code) shows read-only as text when the node has a value, else not at all.

Example: case data with value labels, a read-only property, an e-mail and a pattern:

```json
{
  "id": "case", "label": { "en": "Case data", "sv": "Ärendedata" }, "appliesTo": ["loftux:identification"],
  "properties": [
    { "name": "loftux:refNumber" },
    { "name": "loftux:docStatus", "options": { "InReview": { "en": "In review", "sv": "Under granskning" } } },
    { "name": "loftux:contactEmail", "label": { "en": "E-mail", "sv": "E-post" }, "validator": "email" },
    { "name": "loftux:documentNumber", "pattern": "D-[0-9]+", "maxLength": 8,
      "patternMessage": { "en": "Use D- and digits, like D-12.", "sv": "Använd D- och siffror, till exempel D-12." } },
    { "name": "loftux:pageCount", "min": 1, "max": 9999 },
    { "name": "loftux:systemId", "readOnly": true }
  ]
}
```

### The sample file

`public/forms.config.sample.json` uses every key above: the shipped groups, a Dublin Core group, groups for the
`loftux` aspects (with value labels, a pattern with its message, lengths, a number range, an e-mail validator,
read-only and textarea fields), a hidden property, a read-only association, the default `excludePrefixes` and seven addable aspects. A unit
test (`src/core/forms/formsConfig.test.ts`) parses it with `parseFormsConfig` and fails on any warning or
dropped entry. To use it, point `formsConfig` in `app.config.json` at it:

```json
{ "formsConfig": "forms.config.sample.json" }
```

In the image, mount an `app.config.json` with that line over `/usr/share/nginx/html/app.config.json` (the sample
file is in the image already), or mount your own forms config over `/usr/share/nginx/html/forms.config.json`.
The local stack (`docker/docker-compose.yml`) does this with `docker/client/app.config.json`, so there the sample
groups and **Manage aspects…** are on, unlike the shipped default (`public/forms.config.json`, no addable aspects).
With `npm run dev`, get the same by setting `"formsConfig": "forms.config.sample.json"` in `public/app.config.json`
locally (do not commit it), or copy `docker/client/app.config.json` over it.

### Manage aspects

**Manage aspects…** (row menu, details panel, document page; documents and folders, one node at a time) is
offered when `aspects.addable` is not empty, the user has `update` and the node is not locked against them. It
lists one checkbox per configured aspect, titled from the repository in the UI language; an aspect the repository
does not know is left out with `console.warn`. An aspect the node's type requires (`mandatoryAspects`) is shown
checked and disabled. Removing an aspect first asks once more inside the dialog and names the values that will be
deleted: the repository deletes the values of every property the aspect's definition lists, inherited ones
included (removing `cm:dublincore` deletes the title and description, although `cm:titled` stays).

Saving re-reads the node's `aspectNames` and sends one `PUT /nodes/{id}` with `{ "aspectNames": [...] }`: that
fresh list plus the added aspects, minus the removed ones, so an aspect someone else added meanwhile is kept.
A refusal is reported and the node refreshed; no answer says the change may or may not have been saved.

### Descriptions are markdown

`cm:description` (folders and documents) and a site's description are shown as basic markdown (`react-markdown`,
CommonMark only: no tables, strikethrough or task lists; `src/core/markdown/`): no raw HTML (it shows as text), links only for `http:`, `https:` and `mailto:` and with
`rel="noopener noreferrer"`, images as their alt text, headings as bold paragraphs (they do not join the page's
heading outline). Where a description is edited it is a plain text area with a "Markdown can be used" hint.

- **Folder and site page**: the heading is `name (title)` when the title is set and differs from the name; the
  description follows it and collapses after about five lines (Show more / Show less). The browser tab title
  stays the name.
- **Lists**: a folder card, a document row and a grid card show the description as markdown (links as their text,
  since a tooltip cannot be entered; about ten lines, the rest cut off) in a tooltip on hover and on keyboard focus
  (Escape closes it, the pointer may move onto it). The item's accessible description is the plain text
  (`plainText`, truncated). It uses the description the list already has: no request per row.
- **Properties tab**: the description is rendered markdown in view mode.
- **Search results**: a description snippet is shown as plain text (`plainText`), with its match marks.

### Site information

On a site's page, a site manager (role `SiteManager`) or a repository administrator gets a pen next to the
heading, **Edit site information**. It edits the site's name (its title, required, up to 256 characters),
description (markdown, up to 512), both in the UI language's version, and **Visibility** (Public or Private, radios
with a line each of what it means). It saves with `PUT /sites/{id}` sending only the fields that changed (the
repository changes only the fields sent). A moderated site says so and has neither radio chosen; its visibility is
sent only if one is picked. A refusal keeps the dialog open with the reason; no answer says the change may or may not
have been saved and refreshes the site. The site's short name (id) is never shown.

### Fields

| Data type | Field |
|-----------|-------|
| `d:text` | Text field; a LIST constraint gives a select (multi-valued: checkboxes); multi-valued: a list with Add value / Remove |
| `d:mltext` | Text field (or `textarea`); the label says which language version is edited, e.g. "Title (English version)": the UI language's version is read and written (the client sends it as `Accept-Language` on GET and PUT) |
| `d:int`, `d:long` | Whole numbers only |
| `d:float`, `d:double` | Numbers (`.` or `,` as decimal separator) |
| `d:date` | Date field, sent as plain `YYYY-MM-DD`, shown without time and without a time zone shift |
| `d:datetime` | Date and time in the viewer's time zone, sent as an ISO instant |
| `d:boolean` | Checkbox |
| other (`d:noderef`, `d:category`, …) | Read-only text |

Checked before saving, with the message at the field (`aria-invalid`, `aria-describedby`; focus moves to the first
invalid field): mandatory, for every editable field; and, for the fields the user changed only, the numeric data
types; the model's LIST, REGEX (whole value; `requiresMatch: false` means the value must not match), LENGTH and
MINMAX constraints; the config's `pattern`, `min`/`max`, `minLength`/`maxLength` and `validator`; the name as
New folder checks it (`src/core/actions/names.ts`). So a stored value the rules no longer accept does not block saving another field. Only changed,
editable values are sent (the name as `name`; an emptied field as `null`).

Numbers: `d:int` takes whole numbers from -2147483648 to 2147483647 (the repository would wrap a larger one),
`d:long` whole numbers within ±9007199254740991 (beyond that a browser loses digits); neither takes `12,5` or
`12.5`. `d:float` and `d:double` take a decimal comma or point (`3,5` and `3.5`) and an exponent (`1e-7`, as a
stored value may show). A config `pattern` is a JavaScript expression with the `u` flag (so `\\p{Lu}` works), both
when the file is read and when a value is checked; a model REGEX is read without flags.

## Associations

Peer associations defined by a node's type and aspects (the model is read with `include=associations`; child
associations are skipped) show as rows of their class's group in the Properties tab, after its properties: the label is
the association's title (its id when it has none), the value the linked nodes as links that open them, `–` for none. A
target that is a person (`cm:person`) shows the full name from `cm:firstName`/`cm:lastName`, which opens the user pop-up.
A read-only group **Linked from** lists the nodes that link to this one (`GET /nodes/{id}/sources`), by association.
`hidden` and `autoGroups.excludePrefixes` of the forms config apply to associations as to properties.

With `update` in `allowableOperations` and an association that is neither protected in the model nor listed in the forms
config's `readOnlyAssociations`, each target has a Remove button and the
association an **Add…** button (for a single association only while it has no target); both write at once
(`POST /nodes/{id}/targets`, `DELETE /nodes/{id}/targets/{targetId}?assocType=`) and read the node again (the repository
adds the aspect that defines the association). Add opens a dialog: **Search** (the search API over the sites' libraries
and the enabled roots) or **Browse** (the Copy to… picker, read access is enough; the chosen folder's children are listed).
The target class narrows what can be picked: `cm:content` documents, `cm:folder` folders, `cm:cmobject` or `sys:base`
both, any other class its nodes and subtypes (`nodeType='<class> INCLUDESUBTYPES'`, `TYPE:"<class>"` in search). The node
itself and nodes already linked are shown as "already added". A "many" association's dialog stays open for more; a single
one closes after the pick. For people the dialog only searches (the people query, as the Permissions tab: full name, user
name, e-mail, job title, organisation, location); the person's node is found with `TYPE:"cm:person" AND =cm:userName:"<id>"`.

**User pop-up.** A user's name (created and modified by, versions, comments, Permissions tab users, search hits, listing
rows, trashcan, lock owner) is a button that opens a pop-up with what `GET /people/{id}` returns (read when opened):
full name, user name, e-mail, job title, organisation, location, telephone, mobile, description, status, and "This account
is disabled.". 403 or 404 say that there is no more information. A press outside or Escape closes it. The signed-in
user's own name in the header is not a button.

## Tags and categories

The Properties tab shows **Tags** and **Categories** between the Summary and the property groups, also in edit mode
(they are not part of the form). Each part can be switched off with `classification.tags` / `classification.categories`;
a part that is off is never requested, and its search parameter (`tag`, `category`) is ignored in a URL. The category
endpoints need **ACS 7.4 or later**.

- **Tags** (`src/core/api/tags.ts`): chips from `GET /nodes/{id}/tags` (paged). Each chip links to the search for exactly
  that tag (`/search?tag=<name>`, the filter `TAG:"<name>"`) in the site or root the node is in, or in the scope searched now
  when opened from the search page; the search page shows it as a removable filter chip *Tag: <name>*.
- **Categories** (`src/core/api/categories.ts`): chips from `GET /nodes/{id}/category-links?include=path`, the name as
  the link to the search for that category (same scope rule as a tag), then the parent path without `/categories` in
  smaller muted text, cut with an ellipsis when long (the whole path as its tooltip), read as the link's description
  ("in General / Regions"). A repository without the category endpoints (older than ACS 7.4, answers 404) shows no
  Categories part, without a message.
- **Changing** (with `update` in `allowableOperations`, same lock rules as other changes): a remove button per chip, an
  *Add tag* field (Enter adds what was typed, trimmed; a tag the node has, compared without letter case, is not sent) with
  up to five existing tags as suggestions (`GET /tags?where=(tag MATCHES ('<prefix>*'))`, from the search index, so a tag
  just made may be missing), and *Add category*, a dialog with the category tree (`GET /categories/{id}/subcategories`,
  25 at a time, *Show more*), where several can be chosen and the linked ones are shown chosen and cannot be chosen again.
  Each change is one request at once (`POST /nodes/{id}/tags` with `[{ "tag" }]`, `DELETE /nodes/{id}/tags/{tagId}`,
  `POST /nodes/{id}/category-links?include=path` with `[{ "categoryId" }, …]`, `DELETE /nodes/{id}/category-links/{categoryId}`),
  announced as a notice; the repository's refusal is shown with its reason. The repository lower-cases tags, and refuses
  (422) a tag with a character a node name may not have (`* ? : / \ " < > |`): that is said in a short sentence, and the
  typed text stays in the field.
- **Focus**: after a removal the next chip's remove button, else the Add control; after adding a tag, the Add tag field.
- **Left panel, Filter section** (in a site or root, also in the mobile drawer): a *Tag* field with the same suggestions,
  which opens the search for that tag, and a *Categories* disclosure, closed by default (nothing is requested until it is
  opened; its state is not kept; a repository without the category endpoints gets the line "Categories are not available
  in this repository" there), with the category tree (`src/core/classification/CategoryTree.tsx`, also used by the
  Add category dialog): one level or page per action, each category a link to its search in the section's scope, with
  the text typed in the section's field.
- **Search by category**: `category=<id>` lists what is linked to that category or to any category below it
  (`ANCESTOR:"workspace://SpacesStore/<id>"`); with `subcats=0` only what is linked to it directly
  (`cm:categories:"workspace://SpacesStore/<id>"`). ANCESTOR also matches the category nodes themselves; the scope filter
  (site libraries or a root) and the documents-and-folders filter every search has leave them out. An id with other
  characters than a node id has (letters, digits, `-`, `_`) is ignored. The chip *Category: <name>* has the full path as
  its tooltip and description (`GET /categories/{id}?include=path`; *unknown category* when it does not exist), and the
  heading says e.g. "5 results in the category General / Regions". The Refine panel (and the mobile Filter sheet) has the
  same tree, opened along the path to the current category (walking `parentId` up, one request per level) with it marked
  current, also when it is beyond the first page of its branch (shown after the loaded ones until *Show more* brings it). It
  opens again whenever the category changes (for example from a chip in the details panel); closed by hand, it stays closed.
  Picking another category changes the results like moving between folders, and *Include subcategories* switches `subcats`.
  On a repository without the category endpoints a `category` in the URL still filters (the search needs no category
  endpoint); its chip reads *unknown category* and can be removed.

## Search

`/search` runs the Search API (AFTS) through `src/core/api/search.ts`; the whole state is in the URL
(`q`, `site` or `root`, `type`, `sort`, `f.<facet id>`, `modified`, `from`, `to`, `mine`, `locked`, `tag`, `category`, `subcats`, `sel`,
and when an advanced form is used: `form` with `sf.<field>` or `sf.<field>.from` / `sf.<field>.to`). It searches the
document libraries of all sites, or of one site, or Shared Files or My Files. **"All sites" means the sites only**: the two
folders are never part of it (the scope is the sites' document libraries), so a document in My Files is found only by
searching My Files. `root=shared` or `root=my` is the scope of Shared Files or My Files; it is never combined with `site` (the
site wins), and an unknown value, a root that is switched off in the config or one the user cannot read (403, 404) is no scope: the
search is over all sites, without an error. A search opened with a root waits for the roots to be resolved before it asks the
repository. A root whose request *failed* (server error, network) is unknown, not absent: the search page shows its error state, with
no request sent (another scope would answer a question nobody asked), the header's scope list and the mobile scope chips keep that root
as the scope (so searching again does not widen it), and the root is asked for again on the next load. Words are optional when a filter is set (e.g. only
`mine=1`: what the signed-in user created or last modified; `locked=1`: locked or checked-out documents; `tag` and
`category`, see "Tags and categories"). A tag filter matches the tag exactly: `*` and `?` in its name are escaped.

### Advanced search

The advanced search is a collapsible section at the top of `/search`, not a page of its own: a form search is a search like any
other, so it has the words, scope, facets (Refine), sort and the right panel (Details) of the page, and the same four views of
the hits: **list** (with the hit highlights), **table** (the property columns; not on a phone), **grid** and **large preview**.
Everything that defines the search is in the address, so it can be shared as a link: the form is `form=<id>` with `sf.<field>` or
`sf.<field>.from` / `sf.<field>.to`, next to `q`, `site`, `f.<facet>` and the rest. Every form starts with a **Text** field bound to
`q`, the header field's words (searched the same way), so words typed in either show in the other; the header's advanced search
button and the palette entry take along words typed but not yet searched. A form applies whenever `form=` is in the address and there
is a search, also with words alone (**Folders** and `project`: only folders); `form=` with neither words nor values is no search.
A form search finds its form's kind of hits only (the document/folder chips are left out); the form is a chip (its label) that
leaves the form when removed (all types again, words, scope and facets kept), and each filled field is a chip that can be removed.
Picking another form in **Search for** shows it at once; with a form search shown, the values of fields both forms have are kept
and the others dropped from the search.

The core ships two forms (`CORE_SEARCH_FORMS` in `src/core/searchForms/config.ts`): `content` for documents (`cm:content`: name,
title and description (contains), file type, and creation and modification date ranges) and `folder` for folders (`cm:folder`:
name, title and description). An installation adds forms for its own types in `app.config.json` (`searchForms`, read at runtime,
validated like `listings`; see `docs/CONFIG.md`), each with its own table `columns` if it wants; a fork can also register them
from `src/custom/` (`searchForms`, see `docs/FORK-GUIDE.md`). `getSearchForms` in `src/core/searchForms/registry.ts` offers
core's first, then the configured ones, then those. Empty fields are ignored. Submitting keeps the user on the page with the
form filled so the criteria can be refined; results load below (paged with Show more). The section opens from the header's
advanced search button, the command palette, the **Advanced search** button of the page, or a form search in the address; the old
`/search/advanced` address redirects there. On a phone it does not open for a form search in the address, and closes on Search
(focus goes to the heading), so the hits are in view; it is open there only when the user opens it. Only core's two forms have a
lead text by default; a configured form shows its `lead`, or none. **Close search** leaves the page as on any search (back to where the search started).

In the search text `*` and `?` are wildcards (`Lor*`, `pr?ject`), also inside a "quoted phrase". The operators `AND`, `OR` and `NOT`
must be in upper case: words are joined with AND by default, `a OR b` finds either, `NOT b` leaves out what has `b`, and AND is
evaluated before OR. Put an operator in quotes (`"AND"`) to search for the word itself. Parentheses for grouping are not supported.

Inside a site, or inside Shared Files or My Files, the browse panel's Filter section (titled "Search in the site",
"Search in Shared Files" or "Search in My Files") opens this search scoped there, with its text or a
quick filter (My documents, Modified last week, Checked out); the results page has the same quick
filters in its Refine panel, and widening the scope in the header keeps all filters. The header's scope list offers
All sites and the site or root the user is in (on the search page: the one searched); the search page says "in Shared Files"
beside the count, hides the Site facet as for a site, and shows a hit's place as the root's name and the folders below
it (also the Location row of a folder's details). Closing a search that started nowhere known goes back to the root.

`searchFacets` lists the Refine panel's facets in order:

| Entry | Facet |
|-------|-------|
| `{ "type": "site" }` | Site (by title); hidden when the search is limited to one site or to Shared Files or My Files |
| `{ "type": "fileType" }` | Mimetype, with the server's readable name |
| `{ "type": "modified" }` | Last week, 3 months, year, or a from/to range |
| `{ "type": "creator" }` | Creator |
| `{ "type": "tags" }` | Tags; not shown while no result has tags |
| `{ "type": "field", "field": "cm:author", "label": { "en": "Author", "sv": "Författare" } }` | Any indexed property |

Each entry may set `"size"` (1–25, default 5): the values shown before "Show more"; at most 25 values are
fetched. Without `searchFacets` the five built-in facets are used; `[]` shows none. Invalid entries are
dropped with a warning.

## Folder views

The Folders section has two views, a switch of two icon buttons to the left of the document view switch ("Folder view":
"Folder list" and "Compact folders"; `browse.folderView` = `list` or `compact`, default `compact`). Compact is the cards;
list is a table (`src/core/browse/FolderTable.tsx`) styled as the document table, with checkbox, folder icon, name (with
the title under it), modified (with who) and the ⋯ menu. Both keep the checkboxes, the current folder (`?sel=`),
the description tooltip and "Show more". The columns between the icon and the menu are the `COLUMNS` list in `FolderTable.tsx`.
On a phone there is no switch: folders are always the one-column cards.

## Listing columns and status indicators

`listings` in `app.config.json` (all keys: `docs/CONFIG.md`, Listings) adds property columns and status indicators to the
browse page's folder and document listings. Each entry names a `property`, the `views` it shows in (`list`, `grid`,
`preview`; default `list`) and optionally `appliesTo`: exact type or aspect names (no subtypes), matched against the
`nodeType` and `aspectNames` the children listing already returns; a node it does not apply to gets nothing, even with the property.

- Columns: in the desktop list, one per entry after Size (documents) or Modified (folders), only when a loaded node matches;
  on cards, in the large preview's caption and in the phone list, a line "Label: value" per column that has a value.
  Values are formatted by what they are (date-time, Yes/No, number, list), or as the day only with `format: "date"`.
- Indicators: by the property's value (`String(value)`; the first matching value of a multi-valued property), an icon
  with the label as its text alternative and tooltip, or a text chip. In the desktop list they get a column right of the
  type icon with a visually hidden heading ("Status"), only when a loaded node has one; elsewhere they sit beside the
  name or badges, and on a grid card they are part of what is read with the card.
- Tones (`neutral`, `info`, `success`, `warning`, `danger`) are the theme tokens `--indicator-<tone>-text` and
  `--indicator-<tone>-bg` (5.7:1 or more). The logic is `src/core/browse/listings.ts`, the rendering `Indicator.tsx`.

## Document preview

`/document/:id` previews the document; `previewPlan` in `src/core/preview/previewPlan.ts` picks the viewer.
PDFs open in pdf.js (`pdfjs-dist`, loaded lazily in its own chunk); browser-native images
(png, jpeg, gif, webp, svg, bmp) in `<img>`; other images through the `imgpreview` rendition;
everything else through the `pdf` rendition. A missing rendition is requested and polled for
about 30 s ("Preparing preview…"), then the page offers a download instead.

The session ticket is never in an address. js-api's `getContentUrl` and `getRenditionUrl` add it as `alf_ticket`,
and an address with the ticket ends up in server and proxy logs, the browser's download list and copied links, so
the client builds its own (`contentPath`, `renditionPath`, `thumbnailPath` in `src/core/api/content.ts`) and sends
the ticket in the `Authorization` header: images (thumbnails, `imgpreview`, image content) are read by
`ContentImage` and shown from an object URL, thumbnails only once their card comes near the viewport; pdf.js gets
the header through `httpHeaders` on every request, range requests included. The e2e mock answers 400 to any address
with `alf_ticket`.

The build copies pdf.js cMaps, standard fonts, wasm decoders and ICC profiles to
`assets/pdfjs-<version>/` and names the worker `.js` (nginx serves `.mjs` without a JavaScript
type); both resolve against `<base href>`, so a sub-path works. In dev they come from `node_modules`.
The e2e fixtures in `e2e/fixtures/` are generated by `node e2e/fixtures/make-fixtures.mjs`.

### Large preview

The Documents section of a folder has a third view after list and grid ("Large preview", `browse.view` = `preview`,
`src/core/browse/DocumentPreviewView.tsx`): one document at a time as its `imgpreview` rendition (for every type: a
PDF or an office document gives its first page) on a dark panel, letterboxed and never larger than the image, with
Previous and Next at the panel's edges. The name, title, badges and the ⋯ menu (the details button on a phone) are
below it, with "2 / 7" (position over the folder's document count). The shown document is the current one (`?sel=`,
so the details panel follows); without a selected document the first one in the folder is shown and the URL is left
alone, so a new document that sorts first becomes the one shown; once a document is selected (any move does that) it
stays shown. When the shown document is deleted or moved away, the one that takes its place (the new last one for the last) is
shown and selected. Only the shown document's rendition is asked for (as the preview does: requested when missing, polled for about
30 s); without one the file-type chip and "No preview available" are shown. Activating the image opens the document.
Next on the last loaded document fetches the next page and moves on when it arrives (the view has no "Show more").
Quick presses of Next, Previous or the arrow keys add up. Documents cannot be ticked in this view; folders can, and
"Select all" in the selection bar covers the folders only.
Left and Right move too while focus is in the view and no menu is open; the position is announced as "Document 2 of 7".
Not included: checking documents, zoom, swipe, preloading neighbours.

## Actions and permissions

The details panel of a document and of a folder (not a site's document library: sites are pinned) has the
favourite star (`POST /people/-me-/favorites` with `target.file` or `target.folder`); the navigation's Favourites
list shows both, folders with a folder icon, opening in browse.

Actions on documents and folders are entries of one registry, `coreDocumentActions` in
`src/core/documentActions.ts` (customer forks add theirs as `documentActions` in `src/custom/index.ts`).
Each declares where it is offered (`placements`: the toolbar's Create menu, a row's ⋯ menu, the details
panel, the Versions tab, the `selection` bar) and the repository permission it `requires`; it is either a link
(`href`), a function (`run`) or a `dialog` component (it gets `node`, all `nodes` acted on, `onClose`, `onDone`).
Core actions, in the registry's order (which is the order of the row menu and of the panel's More menu, related actions
together): View, Download, Download as zip, Download as…, Edit online, Check out, Check in, Cancel check-out, Unlock,
Upload new version, Convert format, Copy to…, Move to…, Manage aspects…, Delete; the Create menu has New folder first.
The details panel keeps only View, Download and Download as zip as buttons; every other action it offers (the customer's
too) is in one **More** menu after them (an `ActionMenu` with no `aria-label`, so its name is its visible text, "More…" / "Mer…", WCAG 2.5.3; the row buttons are "More actions for <name>"), which is left out when it
would be empty. The Versions tab's actions stay plain buttons. There is no Rename action: the name is changed with the other
properties (Properties tab, Edit properties). `isAvailable(node, user)` gets the user too (id, `isAdmin`, and
the other half of a check-out when it has been read), for actions that depend on who it is. A customer action that only a
repository call can decide on has a `useAvailable` hook, called by `useActions`: offered only when it returns `true`, never in
the selection bar (docs/FORK-GUIDE.md, "Availability from a repository call").
`needsDestination` (Copy, Move) offers an action only to users with a site role above consumer
(`GET /people/-me-/sites`), since they would have nowhere to put the items.

What may be done is decided by `can(node, operation, userId)` in `src/core/actions/permissions.ts`, from
the `allowableOperations` the repository sends with every node, list and search hit (no extra requests).
An action the user may not perform is not shown; a menu with nothing in it is not shown either.
Checked on ACS 26.1:

- `create` (folders only) adds children, `update` renames and edits properties, `delete` moves to the trashcan. A consumer gets
  none; a collaborator gets `update` (+ `create` on folders) on others' nodes and everything on their own.
- `allowableOperations` ignore locks. A locked node offers no change unless it is the user's own write
  lock; a read-only lock (checked-out original) refuses even its owner. The server answers a lock with 409.
  A working copy is changed only by checking it in (see Check out, locks and working copies).
- A locked document says by whom wherever it shows the lock badge ("Locked by Carl Creator", "Locked by you";
  "Checked out by …" for the original of a working copy): visibly in the details panel and on the document page,
  to assistive technology beside the short badge in list and grid, search hits included. The name is
  `cm:lockOwner.displayName`, sent with lists and search hits too. Unlock, Check in and Cancel check-out are
  offered to the lock owner, a site manager or an administrator (see below).
- A site's `documentLibrary` is never renamed or deleted from the client.
- Names: `" * \ < > ? / :` and `|`, or a dot or space at the end, are refused (422); duplicates in any
  letter case are refused (409). No length limit was found.
- Delete goes to the trashcan; Undo is `POST /deleted-nodes/{id}/restore` without a body (409 when the
  name is taken again, 404 when the node or its folder is gone). See Trashcan below for the page that lists what was deleted.

### Selection

Rows (list and grid) and folder cards have checkboxes; the table header checks all loaded documents. Keyboard as
react-aria gives it: Space checks, Shift+arrows extend, Ctrl/Cmd+A checks all. **Checked** and **current** are
separate: the current item (`?sel=`, shown in the details panel) follows a click or the arrow keys while nothing is
checked; once something is checked, a click checks or unchecks (react-aria's toggle behaviour). Enter and
double-click open. `aria-selected` means checked; the current row carries `aria-current` (and `data-current` for styling).

With at least one item checked the toolbar is replaced by the selection bar (`src/core/actions/SelectionBar.tsx`):
the count (also announced), the registry's `selection` actions, "Select all", Clear. It comes right after the lists
in keyboard order (CSS puts it on top). An action is offered only if every checked item allows it
(`getSelectionActions`); otherwise the bar names it and for how many items it is not possible. The selection clears
on folder change and after an action. Batches run three requests at a time and report "n done, m failed" with a
reason per item (`src/core/actions/batch.ts`); the repository has no transaction, so a batch can partly succeed.
Delete asks once (folders with their content) and Undo restores all.

### Copy and move

Copy to… / Move to… (`src/core/actions/DestinationDialog.tsx`) pick a site (the user's memberships above consumer,
filtered, ten at a time) and a folder in it (a lazily loaded tree). Folders without `create` are shown but not
selectable, with the reason; Copy and Move both exclude the items' current folder (copying there is a name conflict),
and Move also excludes the items themselves and everything below a moved folder (the
tree's own ancestry decides "below"). Move needs `delete` on the item, Copy nothing beyond read. After a move, Undo moves the items back.
Checked on ACS 26.1:

- `POST /nodes/{id}/copy|move {targetParentId}`: copy 201, move 200. A name taken in the target is 409; there is
  no auto-rename (`autoRename=true` is ignored), and copying into the item's own folder is 409 too.
- Moving a folder into itself or below it is 400 "pasted into its own tree", and the client does not offer it;
  copying it there is allowed (201) and offered. Moving to the current folder is a 200 no-op. A document as target is 400.
- Without `create` on the target, or `delete` on a moved item, the answer is 403; a lock 409.

### Download

Download of one document reads its content with the ticket in the `Authorization` header (`fetchFile` in
`src/core/api/downloads.ts`) and saves it from an object URL under the name in Content-Disposition (`saveFile`): never an
address with the ticket (see Document preview). A read that takes more than 0.4 s shows a dialog with its progress
(bytes, against the length when the answer gives one) and Cancel; a failed one says why. The whole file is held in
memory until it is saved. Several checked items, or any folder ("Download as zip" in its ⋯ menu and panel), become a
zip (`src/core/actions/DownloadDialog.tsx`): a dialog shows the repository's progress (files and bytes added,
announced) and Cancel (or Escape) cancels it; when it is ready the zip is read and saved the same way, its progress in
the same dialog. Available to readers. Checked on ACS 26.1:

- `POST /downloads {nodeIds}` is 202 PENDING; `GET /downloads/{id}` gives IN_PROGRESS with `filesAdded`,
  `totalFiles`, `bytesAdded`, `totalBytes`, then DONE; the zip is `GET /nodes/{downloadId}/content`
  (`archive.zip`; files at the root by name, folders as `name/…`).
- `DELETE /downloads/{id}` is 202 and the status becomes CANCELLED (the content is then 404). No ids, or the same
  id twice, is 400; an unknown id 404; another user's download 403. MAX_CONTENT_SIZE_EXCEEDED could not be provoked
  on the local stack; it is tested with the mock.

### Comments

Documents and folders (not a site's document library) have a **Comments** tab with the count on it
(`src/core/comments/`). Comments are listed newest first, ten at a time, with author and date. Comment content is
untrusted and only ever shown as text; HTML written by other clients (`<p>…</p>`) is reduced to its text.
Adding needs `update` on the node (`mayComment`); edit and delete follow each comment's `canEdit` and `canDelete`.
Under a lock none of the three is offered, except to the holder of a write lock (lock only); never on a read-only
lock, a checked-out original or a working copy. That is stricter than the repository on purpose (see below): the
client keeps one rule, "a locked document is changed only under its holder's write lock". Checked on ACS 26.1:

- `GET/POST /nodes/{id}/comments`, `PUT/DELETE /nodes/{id}/comments/{commentId}`: 201, 200 (`edited: true`),
  204; empty content is 400; a deleted comment is 404. The content is stored as sent.
- A consumer reads comments but gets 403 for add, edit and delete (`canEdit`/`canDelete` false); a collaborator
  comments on documents and folders and may edit and delete their own comments.
- A comment on a document locked by another user is 409, also on another user's checked-out original; comments on a
  working copy are 409 for everyone. The holder of a write lock may comment (201). The holder of a read-only
  (`FULL`) lock or of their own checked-out original gets 201 only when the node already has comments, and 409
  when it has none.

Results of every action are shown by the notification region (see Notices and the message centre). Caches are
updated only after the repository accepted a change (`src/core/actions/mutations.ts`); a refusal reloads the node
and the lists that show it. A refused change to a locked document says "… is locked"; "… or something in it is
locked" is for folders.

## Permissions

Folders and documents have a **Permissions** tab after Properties (not a site's document library: its permissions
belong to the site). Everyone who can read the item sees it: whether it inherits from its parent folder, what is
**Set on this item** (`locallySet`) and, while it inherits, what is **Inherited**. Each row has a user or group icon,
the display name and the role; rows are sorted by name, an authority with two roles has two rows, a `DENIED` entry
says "Denied". The data comes with the node (`include=permissions` is part of `NODE_INCLUDE`), so the tab adds no
request of its own except one per user (`GET /people/{id}`) or group (`GET /groups/{id}`) to name it, cached for the
session; while it loads, or for an authority that no longer exists, the id is shown (groups without `GROUP_`).

Names made without a request (`src/core/permissions/authorities.ts`): `GROUP_EVERYONE` is Everyone; a site's groups
are `GROUP_site_<siteId>_Site<Role>` (named "<site> <role>") and `GROUP_site_<siteId>` ("<site> all members"). The
role is read from the end of the name, as site ids may contain `_` and `-`. The site title is used when the item is
in that site, otherwise the site id with a capital. Roles Consumer, Editor, Contributor, Collaborator, Coordinator
and the four Site roles are translated; any other permission name (e.g. `ReadPermissions`) is shown as it is.

Changing is offered only when the item's `allowableOperations` has `updatePermissions` (in a site: its managers;
a collaborator or consumer gets the tab read-only). Each change is written at once, one at a time, with the tab's
controls disabled meanwhile:

- **Role** of a row set on the item: a select with the item's `settable` roles (plus the row's role when it is not
  one of them); not for Denied rows, nor for a group of another site (any site group on an item outside a site).
- **Remove** a row set on the item (Denied rows and other sites' groups set elsewhere too).
- **Inherit permissions from the parent folder**: turning it off asks first (everyone with access only through the
  parent folder loses it); turning it on does not. Sent alone (`{ "isInheritanceEnabled": false }`), the local list
  stays. Inside a site the repository then adds the site's manager group to the local list itself and puts it back
  on every write: that row has no controls and says that site managers always keep access. Turning inheritance on
  again leaves it set on the item as an ordinary row that can be removed.
- **Add user or group**: a role (`settable`, Consumer first chosen), then a person (`/queries/people`; a term of
  several words, which that finds nothing for, goes to the search API: each word starts the first name, last name or
  user name of a `cm:person`) or group
  found by name (search API, `cm:authorityContainer`; `GET /groups` has no name filter), at least 2 characters,
  10 per page with Show more. Always offered without searching: Everyone and, inside a site, that site's four role
  groups. Site groups are left out of the group search (in the query and once more in the client), so a group of
  another site is never offered. An authority that already has the chosen role here shows "already added". The
  dialog stays open for more.

Role, remove and add read the local list again first and send it whole with the one change
(`PUT /nodes/{id}` with `{ "permissions": { "locallySet": [...] } }` replaces the list), so a change someone else made
meanwhile is kept. When the row being changed or removed is no longer there as shown, or the authority already holds
the new role in another row (allowed or denied: the repository refuses that list with 400 "Duplicate node permissions"),
nothing is written: the tab says someone else changed the permissions meanwhile and shows them as they are now. A
row's role select does not offer a role the authority already holds in another row. A refusal shows the repository's reason (e.g. "unknown authority") and reloads the item; no answer
says the change may or may not have been made. Items below a changed folder load their permissions and actions again
when shown.

## Folder rules

`src/core/rules/`, `src/core/api/rules.ts`. ACS Community has no v1 `rule-sets` endpoint (404), so the repository's web
scripts are used, with the ticket in the header like the OnlyOffice calls: `GET /alfresco/s/api/node/
workspace/SpacesStore/{id}/ruleset` (own or linked rules and the inherited ones, in `data`, keys left out when empty),
`…/ruleset/inheritedrules`, `…/ruleset/rules/{ruleId}` (one rule, not wrapped), `/alfresco/s/api/actiondefinitions`
and `actionconditiondefinitions` for the labels (in the UI language) and `/alfresco/s/api/actionConstraints` for the
value lists. Writes: `POST …/ruleset/rules` (answers `{ data: { id, … } }`), `PUT …/ruleset/rules/{ruleId}` with the
whole rule (answers it unwrapped) and `DELETE` (`{ success: true }`). Checked on ACS Community 26.1.

- **Rules tab** of a folder, and of a site's document library, Shared Files and My Files (which then get two tabs,
  Properties with what they showed before, and Rules): its own
  rules, or the rules of the folder it is linked to (with a link to it), and the inherited ones with a link to the
  folder each is set on. Each rule shows its title, description, when it runs, Disabled, and from the rule itself its
  conditions ("Not:" for an inverted one) and actions with their parameter values as stored, whether it applies to
  subfolders and runs in the background. A definition or parameter the repository does not describe shows its name.
- **Inherit rules from parent folders**: a switch, with `update` on the folder, that adds or removes the aspect
  `rule:ignoreInheritedRules`; without `update` a sentence says which.
- **Listing indicator** (browse page, folder list and tiles): "Has rules" (aspect `rule:rules`), "Inherits rules" or
  both. Inherited is one request per folder listing: the inherited rules of the first listed folder that does not
  ignore them; if one is enabled, every listed sibling that does not ignore them inherits. Search, Favourites and the
  trashcan show none.
- **New rule, Edit, Disable/Enable, Delete** for the folder's own rules, offered with `updatePermissions` on the folder
  (the repository refuses others with a 500 "Insufficient permissions to save a rule.", shown as "You do not have
  permission…"). Linked and inherited rules stay read only. Delete asks first. Disable/Enable sends the whole rule as
  read with `disabled` flipped.
- **Rule dialog** (New and Edit): title, description, when it runs (at least one), conditions (none: "all items",
  sent as `no-condition`; each with "Not"), actions (at least one), and the options disabled, applies to subfolders and
  runs in the background. Parameter fields come from the definitions: a parameter with a `constraint` (or named
  `property`: `ac-properties`) is a combo box that filters as you type and lists at most 50 at a time; `d:boolean` a
  checkbox; `destination-folder`, `destination`, `approve-folder`, `reject-folder` the Copy/Move folder picker;
  `category-value` the category tree; anything else text. Multi-valued parameters, `to_many` and `template_model` are not
  shown. An edit starts from the rule as read and sends it back with only the changes (`rules/ruleForm.ts`): ids,
  hidden parameter values, steps of unknown definitions and extra keys (a compensating action) go back untouched.
- `rules.enabled: false` in `app.config.json` removes the tab and the indicator and makes no rule request; roots then
  have no tabs, as before (unless a fork's panel tab applies to them: Properties and that tab).

Not included: linking a folder to another folder's rules, "run rules now", reordering rules, and editing a
compensating (on-error) action (one that is there is kept).

## Shared Files and My Files

The repository's Shared folder (everyone may add to it) and the signed-in user's home folder, browsed like a site's folders.
Two rows above the Sites in the left panel (also in the mobile drawer), **Shared Files** and **My Files** (**Delade filer**,
**Mina filer**), link to `/shared` and `/my`, which open the folder as `/site/:id` opens a site's library. They are also search
scopes (see Search) and destinations of Copy to…, Move to… and Restore to… (see below). Not included: other users' homes, the rest
of Company Home, and a search scope that combines everything.

- **Config**: `roots.sharedFiles` and `roots.myFiles` (both on by default). A root that is off is never asked for, and its route goes to `/`.
- **How they are found**: by node id, never by name (the names are repository data: the home folder is named after the user id, and
  "Shared" and "User Homes" can be renamed). `GET /nodes/-shared-` and `GET /nodes/-my-` are read once per session; a root that
  cannot be read (403, 404) is simply not offered, without an error, and not asked for again this session. Any other failure (5xx,
  network) is not kept: the root is left out for now and asked for again whenever a component that wants the roots mounts (no
  polling), and a search in it shows its error state meanwhile (see Search); `/my` and `/shared` say that loading failed, not "not
  found". While a root has failed its folder cannot be told by id, so it fails closed: any folder outside the sites and outside the
  other, resolved root is treated like a root folder (nothing that changes it is offered) and shows the repository's own folder
  names; documents keep what the repository allows. Folder lists therefore ask for `path` of each row, to tell what a row is. A node inside a site never waits for the roots; a
  node outside the sites waits until both have answered (either way), so that the repository's folder names are never shown for a
  root's folder. A node is in a root when its `path.elements` hold that id; its
  breadcrumb then starts at the root, named by the UI language, not "Company Home / User Homes / <user id>".
- **In a root**: the Folders section is the root's tree (the current folder open and marked), no site is marked current, and the Filter
  section searches the root ("Search in Shared Files", "Search in My Files"). On `/` with no site to land in the client opens My Files, else Shared Files, else says there is no site.
- **On the root itself**: nothing that changes it, though the repository would allow some of it: no rename, move, delete, copy, zip
  download, aspects, favourite, comments or permission editing; the details panel shows the folder's information (as for a site's
  library) without the site's parts. Create and Upload are offered when `allowableOperations` lists `create`. Everything inside follows
  `allowableOperations` as anywhere.
- **What the repository answers** (ACS 26.1, probed with non-admin users): Shared lists `["create"]` for everyone and has the same id for
  all; My Files lists `["delete","update","create","updatePermissions"]` (the reason the client refuses them); anything in another
  user's home is 403. In Shared an item has operations for its creator only: another user's folder lists `["create"]` (anyone may add to
  it), another user's document nothing, and `DELETE` of it is 403, so a folder holding another user's item cannot be deleted.
  `ANCESTOR:"workspace://SpacesStore/<id>"` finds everything below a root at any depth, also for the user's own home
  (another user's home id gives no hits, no error); it is the search scope of a root. A `SITE` facet on such a search buckets
  Shared as `_SHARED_FILES_` and the rest outside the sites (My Files) as `_REPOSITORY_`; neither is a site, and the Site facet
  leaves both out.
- **Search**: the scope filter of a root is `ANCESTOR:"workspace://SpacesStore/<root id>"` (by id, never a path by name), instead of the
  sites' `PATH:…documentLibrary//*`. Hits are placed below the root (`locateNode` with the roots), so their folder path starts
  under it.
- **Destinations**: the destination picker (Copy to…, Move to…, and the trashcan's Restore to…) lists the enabled roots that could be
  resolved above the sites, as a list named "Other places" ("Andra platser", not after its rows: one of them may be off) under the
  column heading "Place" ("Plats", the column holds sites and roots; the hint before a choice says "Choose a place first."); a root shows a folder tree whose first row is the root, named as the root, and is a destination itself
  when the user may add there. It starts in the root the item is in, as it starts in the item's site. Folders are refused by
  `allowableOperations` as everywhere (in Shared every folder lists `create` for its creator and for others' folders too, so any
  folder can take items); the folder the items are in is refused too and, for a move, the folder moved and what is inside it. Copy
  and move between a site and a root, both ways, and within a root, work. A notice naming the root as destination says "Shared Files"
  or "My Files", not "Shared" or the user id. Copy to… and Move to… are offered when the user may add somewhere: a writer role in a
  site, or `create` on a root (read with the root, `include=allowableOperations`), so a user with no site role can still file into
  My Files.

## Site administration

Create a site, manage its members and make it Public or Private. Not included: deleting a site, site templates,
moderated sites and join requests, invitations by e-mail. The repository's rules (ACS 26.1, probed with non-admin users;
`/alfresco/api/-default-/public/alfresco/versions/1`):

- **Create site**: `POST /sites` with `{ id, title, description, visibility }`; any user may create one, the creator
  becomes `SiteManager` and the site becomes the creator's favourite (it may take a moment to show in the favourites, so
  the client pins it at once). A short name in use is 409, one with other characters than letters (capitals too), digits and dashes
  or over 72 characters is 400; the same title as another site is allowed. The dialog suggests the short name from the
  title (å, ä, ö as a, a, o) until it is written in; it is permanent, and says so. Server refusals are shown as field errors
  or a general text, never the repository's own. The document library exists at once, so the client goes straight to it.
- **Who is offered it** (the plus next to the Sites heading, also in the mobile drawer): the members of `sites.createGroup`
  and always a repository administrator, unless the group is empty or `null` (nobody). The repository itself lets anyone
  create a site; this is the client's choice. For the default group `isAdmin` of `/people/-me-` decides and nothing is
  requested. For another group the user's own groups (`GET /people/-me-/groups`, transitive, paged 100 with only the id)
  are read until the group is found or the list ends, once per session; no plus is shown while that is unknown.
- **Members** (the people icon next to the pen; only role `SiteManager`, as a manager is who may change them, `PUT` by
  anyone else is 422): `GET /sites/{id}/members?where=(isMemberOfGroup=false)` lists the people who are members in their own
  right (without the filter a person appears once per way of membership, and people in a member group appear too);
  `GET /sites/{id}/group-members` the groups. Both are paged (50) with Show more and a filter over what is loaded (it says so
  while more remain). People who are members only through a group are not listed one by one.
- **Change** `PUT .../members/{userId}` (`.../group-members/{groupId}`) `{ role }`, **remove** `DELETE` the same address, **add**
  `POST` `{ id, role }` (a group's id is `GROUP_x`; Everyone is 404). The role select saves at once; a row is busy while
  its own request runs and nothing else of that row can be done. Adding uses the same search as the Permissions tab
  (people and groups by name; site groups and Everyone are not offered), a role (Consumer first) and stays open for more.
- **Refusals** are named, in both languages: 409 already a member; 422 "requires at least one site manager" (and 400 on a
  removal, "last manager") the last manager; 404 unknown or no member (any more); no answer: the change may or may not
  have been made. After a failure the lists are read again. The repository's texts are only the precise path (they are
  English): a 422, a removal's 400 that no text explains, any 403 and any 404 make the client read the site again
  (`memberOutcome` in `siteRules.ts`). A user who is no longer a manager (or has no access to the site any more) has the
  dialogs closed with a notice and focus on the page heading, and the pen and the members button go; a manager keeps the
  dialog, with "not allowed" for a 403, "not found" for a 404 and for an unexplained one one text that a site needs a manager.
  A short name accepts capitals; a 400 from `POST /sites` is a short name error only when its text names the site id.
- **Yourself**: changing your own role or removing yourself asks first. Afterwards the dialog closes, the site is read again
  and, if it is private and you are no longer a member (404), the start page opens with a notice.
- The site's creator keeps the right to edit and delete the site after being demoted (owner of the site node); the client
  does not know this and shows the pen by role only.

## Check out, locks and working copies

**Check out** (documents the user may change that are not locked, checked out or a working copy) asks how, with
a required choice (the working copy preselected): **Lock only** (nobody else can change the document; its owner
goes on uploading new versions on the document itself) or **Lock and create a working copy** (the owner edits the
working copy and checks it in). The lock is REST v1 (`src/core/api/checkout.ts`), the working copy CMIS: v1 has no
check-out. The rules are in `src/core/checkout/checkoutRules.ts`, the dialogs in `src/core/checkout/`.

- **Lock only**: badge "Locked by …"; Unlock (no confirmation). Under the own write lock everything stays as
  before, including Upload new version; a read-only lock set by another client allows only Unlock.
- **Checked-out original**: badge "Checked out by …", a link "Working copy: <name>", Cancel check-out; no new
  version, rename, move, lock or unlock (the repository refuses them, 409), no comment (the repository refuses
  others, 409, and lets the one who checked out comment only on a node that already has comments; the client offers it to nobody, see Comments), and no
  delete: the repository allows it, but it leaves the working copy without an original (see below).
- **Working copy**: badge "Working copy" (told by the aspect `cm:workingcopy`, never by the name), a link
  "Original: <name>", Check in and Cancel check-out; only View and Download besides. In the selection bar it makes
  copy, move and delete "not possible".
- **Check in** (the version dialog): an optional file (without one the working copy's content is checked in),
  minor or major, a comment, and "Release the document" or "Keep it checked out". Keeping it is a check-in and a new
  check-out (the repository has no flag for it); if the second step fails the notice says the version was saved but
  the document is no longer checked out. The page or selection follows the original, or the new working copy.
- **Cancel check-out** warns that the working copy and all changes made in it will be lost.
- **No longer checked out**: when the check-out ended meanwhile (checked in or cancelled by someone else, or by the
  user's own earlier request whose answer was lost), Check in or Cancel check-out says so ("… is no longer checked
  out: it has been checked in, or the check-out was cancelled") and the node, the
  lists and the links load again; from a working copy the page or selection moves to its original when it was read.
  A node that answers 404 (or 403) shows the not-found state, without its last data or actions.
- **A lost answer** (5xx or a dropped connection) to Check in or Cancel check-out: the client reads the working copy
  once (`settleRelease`). **404, done**: reported and followed as a success, to the original when its id is known,
  else to the working copy's folder (a check-in then names no version number); a check-in with "keep" checks out
  again. **Anything else**, the working copy still there included (the repository may still be finishing, e.g.
  behind a proxy's 504): "The repository did not answer. The change may not have been made, or it may still
  complete. …"; the node, lists, versions and links load again, and neither success nor failure is claimed. From a
  working copy whose original is known the notice offers **Open the original**; when the refresh shows the working
  copy gone, a selection of it moves to the original. After a lost answer the client never says "failed"; a
  refusal (4xx) is reported as a failure as before. The action stays busy (no Cancel, no Escape, no second
  request; the pressed button keeps focus, `aria-disabled`) until the outcome is known.
- **Keep it checked out**, when the answer to the second check-out is lost: the original is read once. Checked out
  with a working copy owned by the user: success, the view follows the new working copy. Not checked out: the
  version was saved but the document is no longer checked out. Anything else (not readable, someone else's working
  copy, none found): the version was saved (its number when known), but it is not known whether the document is
  still checked out: check the document. A refusal (4xx) of the second step says the version was saved and
  the document is no longer checked out.
- **A working copy without an original** (the original was deleted): Check in and Cancel check-out answer 5xx, the
  working copy is still there and the link lookup finds no original. The lookup finds none also when the user may
  not read the original, so the client never says the original was deleted: for users with `delete` on the working
  copy the "did not answer" notice adds "If the original of “<working copy>” has been deleted, you can delete this
  working copy." and offers **Delete working copy** (with a confirmation; the notice goes once it is deleted). A
  lost answer to that delete is settled the same way: the working copy read once, gone is a success, anything else
  the "did not answer" notice. It is never offered from the lookup alone (an unreadable original makes Check in
  403, with the usual "not allowed" text).
- **Check out** reads the working copy from the answer; when the answer is not a private working copy (ACS 26.1
  once answered with the original's properties, `<id>;1.0`) it is looked up by `cm:workingcopylink`, and if none is
  found the notice says the document is checked out, without "Open working copy".
- **Who**: Unlock, Check in and Cancel check-out are offered to the lock (working-copy) owner, a repository
  administrator (`capabilities.isAdmin` of people/-me-), or whoever has `updatePermissions` on the locked node or on
  the working copy (a site manager; also the node's owner). On a checked-out original that operation on the original
  says nothing: the working copy's, read with the link, decides. So the owner of a file who did not check it out
  cannot check in or cancel someone else's check-out (the repository refuses it, 403), but may unlock a lock-only
  file. A refusal (403, 409, 422) is reported and the view updated.
- Badges and links are in the list, grid, details panel, document page, search hits and search details. Lists, nodes and
  search ask for `aspectNames`. The links are TanStack queries (`queryKeys.linked`), loaded only for nodes with the
  aspects, and in a list only once the row's menu opens (a disabled "Loading…" item meanwhile); every write here refreshes the node, the other half, the folder list, versions and links, and marks search
  results stale (`refreshCheckout`).

Checked on ACS 26.1:

- `POST /nodes/{id}/lock {"type":"ALLOW_OWNER_CHANGES"}` is a WRITE_LOCK: the owner can still upload versions, rename,
  move, comment and delete; `FULL` (READ_ONLY_LOCK) refuses its owner too (a comment only when the node has
  none yet, see Comments). `POST /nodes/{id}/unlock` is 200, 422 when not
  locked or checked out, 403 for someone else. An expired lock keeps `cm:lockable` and its properties with `isLocked`
  false, so the client decides by `isLocked`.
- Check-out, check-in and cancel go to the CMIS 1.1 browser binding, `POST /alfresco/api/-default-/public/cmis/versions/1.1/browser/root`
  as a form (JSON is 400; no CSRF token), the ticket in the Authorization header. `cmisaction=checkOut&objectId=<id>`
  is 201 with the working copy in `alfcmis:nodeRef`; it is named "<name> (Working Copy).<ext>" in the request's
  Accept-Language ("(Arbetskopia)" in Swedish), so the client sends the UI language. A locked or checked-out document
  is 409, a working copy 400, no permission 403. `checkIn` (`objectId` = the working copy, `major`, `checkinComment`,
  optional `content`) is 201 with the original (`cmis:versionSeriesId`, `cmis:versionLabel`); a working copy renamed
  to a name taken in the folder is 409 and stays checked out. `cancelCheckOut` is 200. Both are 404 when the
  document is not checked out (any more): `<originalId>;pwc` of a released document, or a working copy that was
  checked in or cancelled (its GET is 404 too).
- A checked-out original has `cm:checkedOut` and a READ_ONLY_LOCK of whoever checked out; changes to it are 409, also
  for that user (a comment on a node that already has comments excepted, see Comments), and v1 unlock is 422
  (`POST /lock` wrongly succeeds there, so Lock is never offered). DELETE without `?permanent=true` is the
  exception: 204 for whoever has `delete` (site manager, file owner, holder), except that a site manager gets 409
  when a comment was added while the document was checked out (the holder still gets 204). With
  `?permanent=true` it is 403 for a site manager who is not the owner and 409 for the owner or the holder. After a
  successful delete the working copy stays behind without an original: the `cm:original` lookup is empty, CMIS checkIn and cancelCheckOut answer 500, and only DELETE of the
  working copy helps (204; it does not go to the trashcan).
- Deleting a folder that contains a checked-out document is 204: the document and its working copy go to the
  trashcan with it, without the "changes will be lost" warning (the client makes no extra request to find them);
  Undo restores both, still checked out.
- A zip download of a checked-out original, or of a folder or selection containing one, holds the working copy's
  file instead of the original's (repository behaviour). The working copy
  (`cm:workingcopy`, `cm:workingCopyOwner`, `isLocked` false, `cm:lockable` without a lock) takes content and property
  changes; comments are 409; DELETE cancels the check-out; renaming it renames the original at check-in.
- Links: `GET /nodes/{id}/targets?where=(assocType='cm:workingcopylink')` (original → working copy) and
  `(assocType='cm:original')` (working copy → original); consumers can read them. A target the user may not read is
  left out (200 with an empty list), so an empty answer does not mean the other half was deleted.
- Who may (probed in a site): the lock owner unlocks also without `updatePermissions`; a site manager and the node's
  owner (both with `updatePermissions` on the node) unlock another user's lock; a contributor or collaborator who is
  neither gets 403. On a working copy check-in, cancel and DELETE succeed exactly for those with `updatePermissions` on
  the working copy (its owner, a site manager; CMIS `canCheckIn`/`canCancelCheckOut` agree); the original's node owner has
  `updatePermissions` on the original but gets 403. A contributor cannot lock or check out another user's document (403).
- The "Checked out" quick filter (`ASPECT:"cm:lockable" OR ASPECT:"cm:checkedOut"`) also lists working copies and
  documents whose lock expired.

## Online editing

Office documents are edited in the browser with the OnlyOffice plugin of the repository
([onlyoffice-alfresco](https://github.com/ONLYOFFICE/onlyoffice-alfresco), checked on 8.4.0). Installing the plugin and
the OnlyOffice document server is the installation's job; this client only talks to the plugin. The document server's
address is the plugin's own setting: the plugin's `prepare` answer carries the script address, so the client has no
setting for it (and the browser must be able to reach that address).

- **The switch.** `"onlineEdit": { "enabled": true }` in `app.config.json`; off by default. Off: no request to the
  plugin, no action, and `/edit/<id>` shows "Online editing is switched off". On: the client reads
  `GET /alfresco/s/parashift/onlyoffice/onlyoffice-settings` once (kept for an hour) to learn the editable formats; if
  that fails (404: the plugin is not installed) the action is left out and nothing is shown. The requests go through
  the same-origin proxy (`/repository/s/...`) with the session ticket in the `Authorization` header, like the CMIS calls.
- **The action.** "Edit online" in the row menu, the details panel's More menu and the mobile document bar's More menu, for a file
  whose extension has the `edit` action in the plugin's settings (or `lossy-edit`, for txt and csv, when the plugin's
  settings switch it on), when the user has `update` on it and it is either free or already open in the editor
  (co-editing). It is a real link (`target="_blank"`, `rel="noopener noreferrer"`) to `/edit/<id>` under the app's base
  path, so it opens in a new tab; its accessible name ends in "(opens in a new tab)". It is not offered for a plain
  lock, a checked-out original or a working copy (`mayEditOnline` in `src/core/onlineEdit/rules.ts`; `can` is not used
  because it counts the editor's lock as a lock).
- **The editor page.** `/edit/:id` is outside the shell (no header or panels) and needs a signed-in user like the rest.
  It calls `GET .../prepare?nodeRef=workspace://SpacesStore/<id>`, loads the script at `documentServerApiUrl` and
  creates `new DocsAPI.DocEditor(...)` with the answer's `editorConfig`, changed as the plugin's own client changes it
  (`editorConfigFor`): the UI language, `type: 'mobile'` on a phone, no `goback`, `createUrl` or `templates` (they
  point to Alfresco Share), and the Close button (`customization.close`, as the plugin's client enables it) closes the
  tab, or goes to the document page when the browser does not let a script close it. Failures are a message with a
  link back to the document: not found (404), no access (403), file type not supported (500), online editing switched
  off, the document server not reachable, any other failure. If the user has lost write permission meanwhile, the
  plugin answers in view mode and the editor opens in it.
- **The lock.** Preparing an editable, free document locks it at once; while someone has it open the repository
  reports `isLocked` with the aspect `od:editingInOnlyofficeDocs` and a read-only lock held by whoever opened it first.
  That is "Being edited online" (`checkoutState` is `editingOnline`): the badge says so and by whom, there is no
  Unlock for anyone (the plugin releases the lock about ten seconds after the last editor closed), and other changes
  are refused as for any locked document. A lock that ran out leaves the aspect with `isLocked` false: a normal
  document.
- **Freshness.** Refetching on window focus is off. After "Edit online" was started in a tab, for the next ten
  minutes every focus of that window refetches the document, the lists of its folder and the search results. The lock
  goes about ten seconds after the editor closes, so the first focus after closing can still show it; the next focus,
  or any normal refetch, shows the document free.
- **Convert format.** "Convert format" in the row menu and the details panel's More menu, for a file the plugin converts: by the
  format's `type` in the plugin's settings WORD to docx, CELL to xlsx, SLIDE to pptx, when its `convert` list names that
  target (`convertTargets`; so odt, doc, rtf, txt and ods, xls, odp, ppt but not docx, xlsx or pdf). Not offered for a
  document that is locked in any way (also open in the editor), a checked-out original or a working copy. The document
  server converts and the client stores the result: `POST .../download-as` (read permission is enough) answers with a
  temporary file, which is fetched as a Blob; the dialog then stores it one of two ways, each shown only if the user
  may do it (with one left there is no choice, only the explanation):
  - **As a new version of this document** (needs `update`; the default): `PUT /nodes/{id}/content?majorVersion=false&name=<basename>.<target>&comment=Converted from <EXT>`
    with the target's content type. The node is renamed and gets the new format; the version history is kept, the old
    versions keep their name and format. A document that was never versioned is made versionable first, so its old
    content is version 1.0. A name that is taken in the folder is refused (409): the dialog says so and suggests the
    other way.
  - **As a new document in the same folder** (needs `create` in the folder): the ordinary upload with `autoRename`
    (`report.docx`, or `report-1.docx` when taken); the original is left as it is. The folder's permission is its
    `allowableOperations` (`useParentCanCreate`): a folder the view shows is read already, otherwise (the document page)
    the folder is read through the node query once Convert format could be offered for the file (never for each row of a
    list). Unknown is not allowed: while it loads, and when it cannot be read, only the new version way is offered (and
    with no `update` either, no action). A permission that changes meanwhile is a 403 told in the dialog.

  The temporary file's address comes from the server's answer and is used as a path, so it is allowed, not cleaned
  (`convertedFilePath`): only `slingshot/node/content/workspace/SpacesStore/<uuid>/<name>` passes (at most 2000 characters),
  the name being what the plugin writes (a space is `%20`, hex in lower case, letters, digits and `. - _ ~ ! ( ) *` raw, `%XX` of the
  UTF-8 for the rest, so no raw `/ \ ; ? #`; a raw `'` and `+` are also let through, and read by the server as themselves), without
  control characters and not `.` or `..` in any encoding. The address is fetched as given, never decoded or encoded again. Anything else fails the conversion before any request: `..;`
  (the server strips `;params` per segment and then resolves `..`), `..`, absolute and protocol-relative addresses. The
  address is also resolved against `/alfresco/s/` and must stay on this origin under the content path. The file is read
  without following redirects. It must have the target's media type (compared for equality, the plugin adds
  `;charset=UTF-8`) and a body. Any failure of that read but a 401 (403, 404, 5xx, network, redirect) is a failed
  conversion, never "not allowed" or "gone" for the document. The calls to the plugin and the content PUT are made with
  `ticketFetch` (api/client.ts): a 401 ends the session as for js-api (login page, then the app's usual landing page).

  Nothing is written until the conversion has succeeded; Cancel or Escape during the conversion stops it. Conversion
  failures (the document server answers 500 with an HTML page, never shown), a lock or a refused permission meanwhile
  and a lost connection are messages in the dialog. Not converted to PDF, and no batch conversion from the selection bar.
- **Download as.** "Download as…" in the row menu and the details panel, for a file whose format has a non-empty `convert`
  list in the plugin's settings (`downloadAsTargets`, read from the same settings request as the other actions). It needs
  read access only and stores nothing, so a reader gets it too, and a locked document keeps it. The dialog offers that
  list as one choice (formats in upper case, `pdfa` as "PDF/A"; PDF is the default when listed, else the first); an image
  format (bmp, gif, jpg, png) shows that the images come as a zip file, one image per page. Download sends the same
  `POST .../download-as` as Convert format, checks the answered address with `convertedFilePath` (same rules), fetches the
  file with `ticketFetch` without following redirects and saves it through an object URL and a download link under the
  name in that address: the plugin decides it (`.zip` for the images, `.pdf` for PDF/A). The content type is not compared
  with the format (it does not follow from it, e.g. PDF/A is `application/pdf`, an image is `application/zip`), only a
  body is required. Failures are the dialog's messages as for Convert format; Cancel or Escape stops the request. A
  `download-as` answer that is not a JSON object (an HTML page, `null`, nothing) is a failed conversion for both actions,
  not a lost connection.
- **Create.** With online editing on, the toolbar's Create menu has New folder first, then Document, Spreadsheet,
  Presentation and PDF form (each only when the plugin edits that format), for a user with `create` in the folder. Each is a
  link in a new tab to `/edit/new?parent=<folder id>&type=docx|xlsx|pptx|pdf`. That page calls the plugin's
  `GET .../prepare?parentNodeRef=...&new=<mimetype>` once (it creates a blank document with a name of the plugin's
  choice: "Document.docx", numbered when taken), then replaces its address with `/edit/<new id>`, so a reload or Back
  opens the document and never creates another. The call is made once per page life however often the page renders
  (strict-mode effects included); only a reload before the answer came can create twice. An unknown type or no folder
  is the "could not be opened" message and the plugin is not called; a refusal (no permission: 500) is "The document
  could not be created" with a link back to the folder. The original tab refreshes the folder's lists on its next focus.
- **Not included:** the version history inside the editor, Save as, inserting from the
  repository, comparing or mail merge, sharing and favourite from the editor, and a view-only mode for users who
  cannot edit (they have no action).

## Trashcan

The last core section of the left panel (and of the mobile drawer; a fork's `navItems` follow it, see `../docs/FORK-GUIDE.md`) is **Trashcan**: one sentence saying that deleted
documents and folders are kept and can be restored, and the link "Show trashcan" to `/trashcan` (current there,
`aria-current="page"`). It makes no request, so it has no count. The page (`src/core/trashcan/`) lists the signed-in
user's deleted items, newest first, a page of 50 at a time with Show more: a type chip or folder icon, name, original
location (the path of the original folder, from the site's title inside a site; "The original folder no longer exists"
when there is none), when and by whom it was deleted, and the size of a file. The rows are stacked (name, location,
"date · by · size", three columns) on a phone and whenever the page itself is under 600px wide, for example between two open side
panels at a 1024px window; the page never scrolls sideways (the table's wrap is positioned, so the visually hidden header text does
not widen `#main`). The **filter field** (name contains, any letter case) works on the
items loaded so far, because the repository has no filter for this list; while more are left, the line beside Show more says
"50 of 120 loaded; the filter covers the loaded items". After a delete or an Undo the list is marked stale, so the page is
current when opened (`useDeleteNode` and `restoreAndRefresh` invalidate `queryKeys.trash()`).

Each row has a ⋯ menu ("More actions for <name>"), in the order **Restore**, **Restore to…**, **Delete permanently**:

- **Restore** (not offered when the original folder is gone) restores at once, with no body. The item leaves the list, a
  notice says "“x” was restored to <location>" with a link "Open folder" to `/browse/<parentId>` (the id comes from the answer;
  the list entries have no `parentId`), and everything that shows the folder (its lists, the tree, favourites, search) is
  reloaded as Undo does (`restoreAndRefresh`).
- **Restore to…** is the destination picker of Copy to… / Move to… (`DestinationPicker`), folders the user may not add to
  shown but not selectable; "Restore here" sends `{targetParentId, assocType: "cm:contains"}`. A name taken in the folder
  or a chosen folder that is gone is said in the dialog, which stays open; any other failure closes it with an error notice.
- **Delete permanently** asks first (naming the item, saying it cannot be undone, and for a folder that everything in it goes).

Restore to… and Delete permanently are dialogs of the `ActionHost`, which holds one dialog at a time. Restore is not: it runs
at once as its own request per row (`useRestoreNow`), so several rows can restore together and none is held up or closed by
another; while a row's request runs its ⋯ button has `aria-disabled` and `aria-busy` and opens nothing. The items in flight are kept
in one set next to the restore call (`actions/restoring.ts`, read with `useSyncExternalStore`). Everything that restores an item
goes through `restoreAndRefresh`, so a restore from the row, Restore to… or Undo after a delete is the only one for that item:
a second attempt is ignored (Undo does nothing, the row is busy), and the one request says how it went. A row stays busy when a
filter hides it, the list is read again, the language is switched or the page is left and opened again. When the session ends
(sign-out or a 401, in `AuthContext`) the set is cleared and a request that ends later changes and says nothing. The notice at
the end uses the language current then (`translateNow` in `i18n`). After a failed restore nothing watches the focus.
Focus
goes, once the item has left, to the next row, else the previous, else the page heading, unless the user has moved on. The
pages of the list are read by offset on a newest-first list, so an item deleted meanwhile shifts the next page by one: rows
are shown once each (`uniqueById`, first occurrence kept); an item that left meanwhile can be missing until the next read.
After any failure the list is read again so it shows what
the trashcan holds. Messages never carry the repository's text, and a lost connection or a server error names the item ("“x” could not be restored/deleted"): 409 "an item named … already exists in …, use Restore to…" (in the Restore to… dialog: "choose another folder"),
404 "Invalid parent" "the original folder no longer exists, use Restore to…", 404 not found "no longer in the trashcan", 403
"not allowed", a lost connection, anything else "could not be updated" (`trashError` in `rules.ts`).

Checked on ACS 26.1 (as a site manager and a site collaborator), `/alfresco/api/-default-/public/alfresco/versions/1`:

- `GET /deleted-nodes?include=path&maxItems=&skipCount=`: a non-admin gets only what they deleted themselves (an
  administrator is documented to get everything; not probed). Newest deletion first (`archivedAt` descending); `orderBy` is
  accepted but changes nothing, and there is no filter (`where` is 400). A deleted folder is one entry, its content is
  not listed and comes back with it. Entries have `id` (the same as before the deletion), `name`, `isFile`, `isFolder`,
  `nodeType`, `archivedAt`, `archivedByUser`, `content` (files), no `parentId`. With `include=path`, `path` is the original
  parent's path, and it is absent when that parent is itself deleted (in the trashcan or purged).
- `POST /deleted-nodes/{id}/restore`: with no body to the original folder (200, the node with its `parentId`); a body of `{}`
  is 400. `{targetParentId, assocType: "cm:contains"}` restores into another folder (also when the original folder is gone);
  without `assocType` it is 400. A name taken in the target (original or other) is 409; the original folder gone is 404
  "Invalid parent id null" (an unknown target the same, with its id); a target the user may not add to is 403; an item that is
  not in the trashcan any more is 404 "The entity with id … was not found"; another user's item is 403.
- `DELETE /deleted-nodes/{id}`: 204; again 404; another user's item 403.
- **Not included:** emptying the trashcan, restoring or deleting several items at once, previewing a deleted item, a count
  badge, and a retention period (the repository's).

## Notices and the message centre

`src/core/notifications.tsx`: notices are announced as they appear (polite for success, `role="alert"` for errors),
at most three on screen, and never take focus. The polite region announces each new notice on its own
(`aria-atomic="false"`, `aria-relevant="additions"`), not the older ones again, and nothing when one leaves.

- A notice with nothing to decide (no action such as Undo, not an error) closes on the user's next click or
  keyboard activation (Enter, Space) outside the notices and the upload popup, on navigation, or after 30 s.
- A notice with an action, or an error, stays through clicks and navigation and leaves after 30 s. The action is a button
  (`onAction`, e.g. Undo) or a link to an app route (`to`, e.g. the trashcan's "Open folder"); the message centre lists either.
- The 30 s are paused while the pointer is over the notice or focus is inside it. Focus inside a notice that
  closes goes to the main content, never to `<body>`.
- What leaves the screen without an explicit Dismiss (time, a click elsewhere, navigation, pushed out by newer
  notices) goes to the **message centre**: the bell next to the logout button, named with the count ("Messages: 3")
  and showing it as a badge. Its popover lists the messages newest first with their time and their action (Undo)
  while it applies; they can be cleared one at a time or all at once. At most 10 are kept, in memory only: they are
  gone after logout or reload. Moving a notice there is silent. Dismiss deletes a notice without keeping it.
- The same rules close the upload popup (see Upload) once nothing is running, waiting for a choice or failed; its
  batch results go to the message centre. A failed upload waits for Retry: the popup then stays (through clicks,
  navigation and time) until the user closes it. Closing happens once, however many events ask for it.
- The app has no dark theme: `color-scheme: only light` keeps form controls and dialogs light, and keeps browsers
  that darken pages on their own (Chrome's auto dark mode) from darkening it.

## Upload

Where the user may create (`can(folder, 'create')`), the toolbar has **Upload** (a multi-file picker, also the
keyboard alternative) and the folder contents are a drop zone that says, visibly and through a live region,
where the files go or why they cannot. Dropped folders are not uploaded; the message names them.

The queue (`src/core/upload/queue.ts`, a pure state machine run by `UploadProvider`) lives in the shell, so it
keeps running while the user moves around the app; leaving or reloading the page while files are uploading asks
first. At most three files upload at once. Each file shows its progress (`progressbar`) and one button that
changes with its state: Cancel, then Retry (failed, cancelled) or Remove (done, skipped). The files of one pick or
drop are a batch: its start is announced once ("Uploading 3 files to …", a live region in the dock that is there
before the popup); when it is finished, its folder's list is refreshed once and the result is announced once at
the bottom of the upload popup, in the notice style; so is a batch's name conflict, with the one "Choose what to do"
button. Uploads never add separate notices. **Close** (the popup's ×, "Close uploads") dismisses all of it, keeping
nothing in the message centre; it is not offered while a file uploads or waits, and a file waiting for a conflict
choice is given up (as its Cancel would). There is no other bulk dismissal: an uploaded or skipped file can be
removed from the list on its own (Clear), a failed or cancelled one only retried or closed with the whole popup.
A removed file still counts in its batch: the result says what the whole batch did,
and its folder is refreshed when it uploaded anything, also when the popup was closed before the batch ended.
Only uploaded files count as uploaded: the summary and the results name the rest ("1 uploaded, 1 failed, 1 skipped";
"Upload to “Alpha”: 1 of 3 uploaded, 1 failed, 1 skipped."), and only a batch where all were uploaded "finished".
No size or type limit is set by the client.

Upload is a multipart `POST /nodes/{id}/children` (`src/core/api/upload.ts`). Checked on ACS 26.1:

- A name already in the folder, in any letter case, is 409 "`<name>` already exists." (also when it is a folder).
  The client then reads the existing item (`?relativePath=<name>`, one request per conflict) and, once the batch
  has nothing else running, asks once for all its conflicts: upload as a new version (offered only when every
  existing item is a document the user may change), keep both, or skip.
- Keep both sends the form field `autoRename=true` (as a query parameter it is ignored): "a.txt" becomes
  "a-1.txt", then "a-2.txt"; "Image.PNG" next to "image.png" becomes "Image-1.PNG".
- A new version sends `overwrite=true` and `majorVersion=false` under the existing document's name: 1.0 becomes
  1.1 (through `uploadNewVersion`, see Versions). `majorVersion` is never sent for a new document (false would make its first version 0.1).
- Failures are reported per file: 403, a lock (409), 404, an invalid name (422), 413, 507 (quota), a dropped
  connection, and anything else. 413 and 507 could not be provoked on the local stack and are tested with the mock.
- Nothing creates the `doclib` thumbnail of a document uploaded through the REST API (its status stays NOT_CREATED,
  the content 404). The grid view shows the file-type chip until a thumbnail has loaded; when it is missing it asks
  for it (`POST /nodes/{id}/renditions` `{"id":"doclib"}`), at most three at a time, polls as the preview does and
  shows it without a reload. Each document is asked once per page load (a new version asks again); one whose
  mimetype can have none (status 404) or whose thumbnail is not made within about 30 s keeps the chip. Folders are
  never asked for.

## Versions

A document's details (right panel on browse, search and the document page) have the tabs **Details** and
**Versions**. The Versions tab lists the history newest first, ten at a time (Show more): label, major or minor,
date, modifier, size and comment, the current version marked. Each version has a Download button (read permission
is enough; read and saved as Download is), with `can(node, 'update')` Revert and with `can(node, 'delete')` Delete (neither on the current one, which is
the newest entry of the list, also when the cached node is older, and neither on the node's own label; with only one
version there is no Revert or Delete). A version added between two pages is shown once. **Upload new version** is a registry
action (row menu, quick actions, Versions tab), so a lock removes it everywhere (someone else's lock, and also the
user's own read-only lock of a checked-out original), as it removes Revert and Delete and the conflict dialog's "Upload as new version".
A working copy gets Check in instead.

Upload new version asks for a file, minor (default) or major with the label each would get, and a comment; it
shows progress, and Cancel stops it. Revert asks for minor or major and a comment. Delete asks first (the version is removed permanently and cannot be
restored); the question closes when the repository has answered, the history loads again and focus goes to the next
older version (back to the button after a refusal or failure, to the version's row when the re-read takes the button away); the document itself is unchanged. Right before the delete the newest
version is read from the repository (the repository would delete the current version and revert the document); if the
version is the newest by then, nothing is sent, the notice says so and the history and the document load again. If that
read fails or names no version, nothing is sent and the notice says the delete failed. A window of milliseconds remains between the read and
the delete, and the repository has no conditional delete. A second press in the same task sends nothing. A 403 says the user may not, a 404 that the version is
already gone, a 422 that it is the only one left (all decided by status; the list is read again). Afterwards the node, the lists
showing it and the history load again; the preview and thumbnails use URLs stamped with `modifiedAt`, so the new
content shows. Checked on ACS 26.1:

- `GET /nodes/{id}/versions` of a never-versioned document (no `cm:versionable`) is 200 with an empty list.
  `versionComment` is absent when empty; `cm:versionType` (MAJOR/MINOR) needs `include=properties`. Pages with
  `skipCount`/`maxItems` and `totalItems`.
- A new version is the multipart upload with `overwrite=true`, `majorVersion` and `comment` (form fields) under
  the document's name: 1.0 → 1.1 minor, 1.1 → 2.0 major. The document keeps its name and the mimetype the
  name implies whatever is sent (a PDF sent to "doc.txt" stays text/plain), so a file with another extension
  is warned about in the dialog before uploading.
- `overwrite` with a name that does not exist creates a new document (0.1), and on a never-versioned
  document it is 409 "already exists". So the document is read again first (404 when gone, its current name
  when renamed), and a never-versioned one gets `cm:versionable` first, which keeps its content as 1.0.
  `PUT /nodes/{id}/content` is not used: js-api sends a File body as "{}", and on a never-versioned document it
  would start at 0.1 and lose the old content.
- Revert (`POST /nodes/{id}/versions/{label}/revert`, body `majorVersion`, `comment`) puts the old content and
  properties (name and title too) on top as a new version: from 2.0, minor gives 2.1, major 3.0. Nothing is
  removed. An unknown label is 404, a consumer gets 403.
- Delete version (`DELETE /nodes/{id}/versions/{label}`, js-api `deleteVersion`) needs the delete permission on the
  node (`allowableOperations` has `delete`; a collaborator only on documents they own; a lock held by someone else
  also refuses). Without it 403 "Cannot delete version". 204 without a body; the other labels are not renumbered.
  An unknown or deleted label is 404, the only remaining version 422. The API also deletes the current version and
  then reverts the document to the one before (204); the client never offers that.
- A rendition is re-rendered under the same URL with `max-age=31536000` after a new version, which is why preview
  and thumbnail URLs carry the `v=<modifiedAt>` parameter (ignored by the server). Right after the upload its status
  can be NOT_CREATED for a moment, so the preview checks it again; a rendition that still fails to load is tried
  again up to four times, through the same status polling, before the preview says it could not be loaded.

## Command palette

**Cmd+K** on macOS, **Ctrl+K** elsewhere, opens a modal list of commands from anywhere in the app, also while typing in a
field; the same keys close it again (held down, they toggle once), as does Escape, and focus returns to where it was. The keys do nothing while another
dialog or sheet is open, and no other key is captured. On the desktop layout the header has a small button showing the
keys (named "Commands ⌘K" / "Kommandon ⌘K", with "Ctrl K" off macOS); the mobile layout has none, the keys still work there.
The code is `src/core/palette/` (`CommandPalette` in the shell, the header's `PaletteButton`).

- Typing filters the list (case-insensitive "contains" on the label, react-aria's `useFilter`); Up and Down move, Enter runs
  the active command and closes the palette. It is react-aria's `Autocomplete` (a text field over a `ListBox`): the active
  option is `aria-activedescendant`, groups are labelled `group`s, and a status line says how many commands are listed (or
  that none match). After a deleting edit (Backspace, undo) react-aria has no active option; Enter then runs the option
  shown as focused, else the first command listed.
- **Go to**: Shared Files and My Files (each only when switched on under `roots`), Favourites, Trashcan.
- **Sites**: from 2 characters, after a pause in typing, the first page (25) of the same site search the Sites filter uses
  (`GET /queries/sites`); a site opens as from the left panel. All sites are never listed, nor sites found for older text.
  When the sites arrive while only "Search for" matched and the user has not moved with the arrow keys, the first site
  becomes the active option, so typing a site's name and Enter opens it; Enter before they arrive searches. Otherwise the
  active option stays where it was.
- **Actions**: on a folder page, the folder's Create actions (New folder; the online-create ones as "Create: Document" and so
  on) and Upload (when the user may create there), once the page shows the folder and its Create button (not while it
  or the roots load). Then what the details panel shows, with the actions it offers, named
  "<action> – <name>": the item in `?sel=` (on a folder page or the search page; no View for a document there) or the
  document page's document (no View); on a folder page with nothing selected (or a selection that is gone), the folder
  itself, under the name the panel gives it (a site's document library, Shared Files and My Files offer nothing). Like the
  panel, nothing is offered until the roots are known. `/site/…`, `/shared` and `/my` open a folder page; Favourites and the
  trashcan have no current item, so no item actions. They come from `getDocumentActions`
  through `useActions`, with the same checks as the menus, and run through `ActionHost` as the menus do: a dialog opens once the
  palette has closed, and focus goes back to where it was before the palette when that dialog closes.
- **Other**: switch to each other configured language; Log out.
- **Search**: "Search for “<text>”" whenever text is typed, last, so Enter runs the search only when nothing else matches; it
  opens the search page as submitting the header field does (`useSubmitSearch`: on the search page in the scope searched, with
  its filters; elsewhere all sites).
- Every command that leaves the page (navigation, language, Log out) asks first when the Properties form has unsaved changes,
  as other navigation does.

## Mobile layout

One breakpoint: below 768 CSS px wide the mobile layout applies (`useIsMobile` in `src/core/hooks/useIsMobile.ts`
and the `@media (max-width: 767.98px)` block at the end of `app.css` use the same query); from 768px up nothing
changes. What moves where:

- **Header**: a hamburger button (Menu), the current place as title (the site's title, else the app name) and the
  message centre. The search field, the language switch and Log out move into the drawer.
- **Drawer** (hamburger): the search field, the navigation panel (sites with pin, filter and more; folder tree;
  favourites; site filter; the Trashcan section), the language switch and Log out, in a modal from the left. It closes on Escape, the
  close button, a tap on the scrim and any navigation.
- **Bottom navigation**: Browse (back to the folder browsed last), Search (the search page) and Favourites (the
  `/favourites` page: the navigation panel's paged favourites list; it also works on a desktop, unlinked there).
  Recent and Share are not included.
- **Browse**: no side panels. The breadcrumb shows the parent and the current folder; documents are a compact list
  (type, name, modified · size) or a two-column grid. A tap opens a document or folder; each row and card has a
  details button (and the toolbar one for the folder itself) in place of the ⋯ menu, which opens the details panel's
  content (actions, Properties with editing, Permissions, Versions, Comments) in a bottom sheet. Closing the sheet
  with unsaved properties asks first, as hiding the panel does.
- **Upload**: where the user may create in the folder, a floating Upload button opens a sheet naming the folder:
  Take photo (camera), Photos and videos, Choose file, New folder. Files go through the upload queue; its panel and
  the notices stay above the button.
- **Document page**: the preview takes the full width and the height between the document's name and its bar, on a
  dark backdrop; a PDF keeps its pager and zoom in one row, an image fits the width, and "Preparing preview" and
  "No preview available" (with Download) show as on a desktop. Back (to the folder, the document selected) replaces
  the breadcrumb; the name is cut off with an ellipsis (the heading holds all of it). The bottom navigation gives way
  to the document's bar, which leaves the preview the most room: Download, Favourite (a toggle), Details (the right
  panel's content in a bottom sheet: actions, Properties with editing, Permissions, Versions, Comments; the open tab
  is kept as on a desktop) and More: every other action the panel offers this user for the document, plus Edit
  properties (opens the sheet in the form) and Show in folder. A document that cannot be shown keeps the bottom
  navigation.
- **Search page**: its own search field at the top (the header's is in the drawer), with the scope as chips (All
  sites, and the site searched, as the desktop scope list offers; a tap searches). Hits are cards (file type, name
  with the match highlighted, snippet, site and path, modified); a tap opens the hit, Show more loads the next 25.
  Filter opens the facets and quick filters in a bottom sheet; the button counts the filters in use, the sheet has
  Clear all filters and Show results. Each hit's details button opens its details (the right panel) in a sheet.
- Sheets with a properties form ask before unsaved changes are dropped (closing, Escape, the scrim); the page behind
  a sheet (Back, the drawer, the bars) cannot be reached while it is open.
- Controls are at least 44 x 44 px; the bars and sheets leave room for the safe-area insets. Sheets slide in only
  without `prefers-reduced-motion`. There are no swipe gestures.

## Core and custom

- `src/core/` is the product. Customers never edit it.
- `src/custom/index.ts` is the customer extension entry (string overrides in `messages`, extra actions in `documentActions`,
  pages, nav items, banners above a folder's listing in `folderBanners`, details panel tabs in `panelTabs`).
  Customer forks edit only this folder and their config files, so upstream merges stay conflict-free.
- Guide for forks: `docs/FORK-GUIDE.md`. Every config key: `docs/CONFIG.md`.
