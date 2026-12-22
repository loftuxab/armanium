# Armanium – project plan

Status: draft, 2026-12-02. Requirements: `CLAUDE.md`. UI spec: `design/README.md`.

## Decisions

| Area | Decision | Why |
|------|----------|-----|
| Stack | React (current stable), Vite, TypeScript, `@alfresco/js-api`, TanStack Query, react-router | Small, widely used, no framework lock-in |
| UI primitives | React Aria Components, styled with our own CSS variables | WCAG 2.1 keyboard/focus/ARIA behaviour for dialogs, menus, tabs, tree, combobox comes from the library |
| Styling | Plain CSS + the tokens in `design/README.md` | No CSS framework; accent and all colours overridable per customer |
| i18n | Typed TS dictionaries (`en.ts`, `sv.ts`, `pt-BR.ts`) + `Intl` for dates/numbers | Few languages need no i18n library; adding a language = adding one file |
| Forms | Property definitions from the public REST API (types/aspects), layout from JSON config | Works against a stock repository, no AMP required |
| Config | One runtime `app.config.json` (+ `forms/*.json`) fetched at start, validated | Change per installation without rebuilding; mounted into the container |
| Auth | Ticket login via js-api behind one `AuthContext` | OpenID Connect later replaces the provider, not the callers |
| Deployment | nginx image serving the build and proxying `/repository` to the repository; service in `docker/docker-compose.yml`; built by a Gradle task | Same origin, so no CORS setup |
| Location | `client-next/` (exists, empty) | |
| First release extras | Permissions, check-out (lock only or with a working copy) | Share links, workflows/tasks and Edit in Office are deferred |

## Extension model (core vs customer)

Customers fork this repository and merge upstream updates. To keep merges conflict-free:

- `client-next/src/core/` – the product. Customers never edit it.
- `client-next/src/custom/` – upstream ships it nearly empty (`index.ts` with empty
  registrations). Customers only edit this folder and their config files.
- Extension points are the fields of `CustomExtensions` (`src/core/extensions.ts`) that `custom/index.ts` sets; core
  reads them only inside functions, never at module load. They exist for: text overrides and the fork's own message
  keys (`messages`); document actions (`documentActions`), offered by a repository call through `useAvailable`;
  advanced search forms (`searchForms`); pages (`routes`) and navigation entries (`navItems`, `navTitle`); banners above
  a folder's listing (`folderBanners`); and details panel tabs (`panelTabs`). Fork pages, banners and tab contents each
  render behind an error boundary, and the fork functions core calls while rendering (`isAvailable`, labels) are
  guarded. Configuration adds theme tokens, list columns and status indicators (by property value or by aspect, in the
  listings and in the details panel), and the forms. Guide: `docs/FORK-GUIDE.md`.
- Planned, not in the code: form field widgets and form validators of a fork's own (see "Not available yet" in the guide).
- Sample extensions in `client-next/src/extension-samples/`: one per extension point, the how-to and the test fixture
  (`npm run dev:samples`, the test project `samples` of `npm test` and `npm run e2e`); never in `dist/`.
- An extension point is added when a core feature first needs it, not in advance.
- No third-party integrations in the core. The core talks to a stock repository through its public REST API; the one
  exception is document editing (online editing through the OnlyOffice repository plugin). Integrations with other
  products (AI and search platforms, workflow extensions, anything that needs its own server or something installed in
  the repository) live in forks, in `src/custom/`. Each one would mean following a third party's API and releases and
  testing against a stack the core does not run. A fork that lacks a hook can ask for an extension point.

## Configuration

`app.config.json` covers: repository base path, auth mode, languages and default
language, theme (accent etc.), feature switches, list columns, search facets and quick
filters, and which form to use per node type.

Form config (`forms/<name>.json`), per type and/or aspect:

- groups (the Egenskaper tab groups) with ordered properties
- per property: label key, read-only, hidden, widget name, validator names
- anything not configured falls back to a default group built from the model
  (data type → default widget; mandatory and constraints from the model)

Widgets and validators are looked up by name: the built-in ones today (`textarea`; `email`, `digits`). Registries that
a fork adds its own to from `src/custom/` are planned.

## Milestones

Each milestone ends runnable against the docker stack, with `tsc`, unit tests and an
axe-core check (Playwright, mocked backend) of the views it touched.

| # | Milestone | Content |
|---|-----------|---------|
| M0 | Scaffold | Vite app in `client-next/`; api client, auth, config loader, theme; en/sv; login; app shell (header, resizable/hideable panels with persisted widths); nginx image, compose service, Gradle task |
| M1 | Browse and view | Sites, folder tree, breadcrumb, list/grid, sort, favourites, right panel Details, document view with preview (PDF rendition via pdf.js, images), download |
| M2 | Search | Global search, results view, facets, left-panel filters and quick filters |
| M3 | Write operations | Upload (drop zone, multi-file queue), new folder, rename, copy/move/delete, selection bar, zip download, versions (new major/minor version, revert, download), comments, locked indication, check-out (lock only, or a working copy with check-in and cancel), working-copy badge and links |
| M4 | Configurable forms | Model fetch + cache (types, aspects, parent types), forms config file (`forms.config.json`, sample with every key), Properties tab with groups and auto groups, widgets per data type, validation (model constraints and config checks), edit properties, multilingual (mltext) fields, manage aspects (add/remove from a configured list), markdown descriptions (page heading, list tooltips), edit site name and description |
| M5 | Permissions | Permissions tab on folders and documents for every reader: inheritance, local and inherited entries with user/group names (site groups and Everyone named without a request), roles en/sv, Denied marked; with `updatePermissions`: change role, remove, inheritance toggle (off asks first), add user or group (people query, group search without site groups, Everyone and the current site's groups offered); each change re-reads and writes at once |
| M6 | Mobile | Done. Layouts below 768px per `design/README.md` (see `client-next/README.md`, Mobile layout): shell (header, drawer, bottom nav Browse/Search/Favourites), browse (compact list, two-column grid, details sheet, selection), upload FAB and sheet, Favourites page; document page (full-width preview on a dark backdrop, Back, a bar with Download, Favourite, Details and More in place of the bottom nav, details sheet); search page (own field with scope chips, hit cards, Filter sheet, details sheet). Recent and Share are not included |
| M7 | Hardening | Done (audited by code reading and automated browser checks; no real screen reader, Windows, Firefox or Safari). Full WCAG 2.1 AA pass (keyboard, screen reader, contrast), customer-fork guide, config reference, command palette (Cmd/Ctrl+K) |

Order rationale: read-only first, forms after write
operations so save/error handling already exists, mobile after the desktop components
are stable.

## Before M7 (in this order)

Hardening is better done once these are in, so they come before M7.

1. ~~**Online editing (OnlyOffice/Euroffice).**~~ Done: the repository's OnlyOffice plugin, switched by `onlineEdit.enabled` in
   `app.config.json` (off by default, on in the local stack); "Edit online" opens `/edit/<id>` in a new tab; a document
   open in the editor reads "Being edited online" with no Unlock (see `client-next/README.md`, Online editing). Also "Convert format" (new version or new document), "Download as" (any format the plugin writes to, saved on the user's machine) and Create > Document, Spreadsheet, Presentation, PDF form. The plugin itself is not shipped: installing it is part of the installation.
2. ~~**Trashcan.**~~ Done: the last section of the left panel (and the mobile drawer) explains and links to `/trashcan`, which lists
   the user's deleted items (newest first, paged, with a name filter over the loaded items) with Restore, Restore to… (the
   Copy/Move destination picker) and Delete permanently (see `client-next/README.md`, Trashcan). Not included: emptying the
   trashcan, restoring or deleting several items at once, previewing a deleted item.
3. ~~**Site administration.**~~ Done: a plus next to the Sites heading (members of `sites.createGroup`, default the
   administrators; an administrator always) creates a site with a short name, description and Public or Private; a site
   manager gets a members icon next to the pen (users and groups, add, change role, remove, confirmation when it is oneself)
   and Public or Private in the edit dialog; Moderated is skipped (see `client-next/README.md`, Site administration). Not
   included: delete site, site templates, moderated sites and join requests, invitations by e-mail.
4. ~~**Delete version.**~~ Done: a Delete button on every version but the current one in the Versions tab (also in the
   mobile details sheet), after a confirmation; it needs the delete permission on the document (`allowableOperations`
   has `delete`), the same as deleting the document (see `client-next/README.md`, Versions). Not included: deleting
   the current version (the repository would revert the document to the one before).
5. ~~**Shared Files and My Files.**~~ Done: two rows above the sites list, on by default and switched by `roots` in
   `app.config.json`; the repository's Shared folder and the user's home folder, browsed like a site's folders, search scopes
   (`root=shared|my`; "All sites" still means the sites only) and destinations of Copy to…, Move to… and Restore to…. They are
   identified by node id (the folder names are repository data), never by name (see `client-next/README.md`, Shared Files and
   My Files). Not included: other users' homes, the rest of Company Home, a combined "everywhere" search scope.
6. ~~**Login with OpenID Connect / OAuth2.**~~ Done: `auth.type: "oidc"` in `app.config.json` (password login stays the
   default) signs in with any standard provider (Keycloak, Entra ID, Authentik…) as a public client, Authorization Code with
   PKCE, full-page redirect, no library; the access token is exchanged once for an ordinary Alfresco ticket through the
   repository's identity-service subsystem, so the rest of the client is unchanged. Logout ends the Alfresco session, and with
   `logout: "idp"` the provider's too (see `client-next/README.md`, Login with OpenID Connect). Not included: silent renew
   (an expired ticket means signing in again with the button), refresh tokens, a popup, both login forms at once, the
   js-api OAuth mode (implicit flow only).
7. ~~**Large preview view.**~~ Done: a third view of the Documents section, after list and grid, showing one document at a
   time as its `imgpreview` rendition with Previous and Next, a counter over the folder's total (Next fetches the next page),
   Left and Right keys, and the current document (`?sel=`) shared with the details panel (see `client-next/README.md`,
   Large preview). Not included: multi-selection in this view, zoom, swipe, preloading neighbours, the search page.
8. ~~**Listing columns and status indicators.**~~ Done: `listings` in `app.config.json` adds property columns and status
   indicators (an icon or a text chip chosen by a property value, in one of five tones) to the browse page's folder and
   document listings, per view (list, grid, large preview), for the nodes whose type or aspect is in `appliesTo` (see
   `docs/CONFIG.md`, Listings). Not included: the search page, Favourites, the trashcan, sorting by or hiding columns,
   subtype matching (names are exact), labels from the content model, custom icons.

9. ~~**Tags and categories.**~~ Done: a section in the Properties tab shows a node's tags and categories as chips; with
   update permission they are added and removed at once (tags by typing, with suggestions; categories from a tree dialog).
   A tag or category chip opens the search filtered on it; the left panel's Filter section has a Tag field and a category
   tree, and the search page a category tree with "Include subcategories". Property groups are collapsible. Switched by
   `classification` in `app.config.json`; the category parts need ACS 7.4 or later (see `client-next/README.md`, Tags and
   categories). Not included: renaming or deleting tags, creating or managing categories, tags in listings, category
   counts, choosing several categories at once in a search.

10. **Folder rules** (issue 2). Done: a Rules tab on folders and on the browse roots (own or linked rules, inherited
    ones with their folder, conditions and actions in words), the "Inherit rules from parent folders" switch, a listing
    indicator for own and inherited rules (one request per folder listing), and with `updatePermissions` New rule, Edit,
    Disable/Enable and Delete, in a rule dialog with parameter fields from the definitions; an edit sends back what it
    does not show. Through the repository's web scripts (Community has no v1 rule-sets); `rules.enabled` in
    `app.config.json` (see `client-next/README.md`, Folder rules). Not done: linking to another folder's rules, "run
    rules now", reordering, editing a compensating action.

11. **Associations and user information** (tickets 16 and 17). Done: peer associations of a node's type and aspects in
    the Properties tab, as links (people as their names), with "Linked from" for the nodes that link to it; with `update`
    Add (a dialog that searches or browses, people by search only) and Remove, written at once; a single association
    offers Add only while it has none. `readOnlyAssociations` in the forms config shows one without both (ticket 26). Every user name (created, modified, versions, comments, permissions, search hits,
    listings, trashcan, lock owner) opens a pop-up with what is stored about the user (see `client-next/README.md`,
    Associations). Not done: child associations, associations to groups, mandatory associations in the edit form,
    association search facets, avatars and profile editing.

12. **Exclusions for upload and listings** (issue 15). Done: `upload` in `app.config.json` refuses files by name
    (case-insensitive; `.ext` matches the end of the name, anything else the whole name) and by size (`maxSizeMb`, also
    for Upload new version) before anything is sent; a refused file is listed with its reason, without Retry, and counted
    in the batch's result. `listings.exclude` leaves nodes of exact types or with given aspects out of folder listings,
    the folder tree and pickers (filtered in the client, per page) and every search (in the query) (see
    `docs/CONFIG.md`). A display filter, not access control. Not done: patterns, per-type size limits, exact counts of
    folder children while pages are still unloaded.

13. **Configurator** (issue 13), stages 1 and 2. Done: `parseConfig` and `parseFormsConfig` take an optional collector
    for their warnings (the console output is unchanged without one). A development page, `configurator.html` (code in
    `src/configurator/`, never in the production build), edits both files as JSON text (defaults, upload, download),
    lists the client's warnings and every name the models do not have, with its path, and has a small model browser. Models
    from a built-in snapshot (`scripts/builtin-models.mjs`), uploaded model XML files and the repository (with the
    client's session). English only; nothing is stored (see `docs/CONFIG.md`, Configurator). A live preview: the real
    client in a frame on the draft texts (handed over in the tab's session storage, read only by a framed client in the
    development server), and colour pickers for the theme's colour tokens. Not done: form editors and pickers (stage 3).

## Ideas (nice to have, to be decided later)

- Drag and drop in the UI: move files and folders.
- Image management: resize, crop, view EXIF metadata.
- Dashboard: a front page for the user with widgets.

## Testing

- Vitest for logic: config validation, form-config resolution, model-to-widget mapping.
- Playwright + axe-core with a mocked backend: one smoke path per view. Real-stack checks
  are done by hand per milestone.
- No snapshot or per-component tests unless a bug calls for one.

## Design gaps to close before the milestone that needs them

- M3: dialogs for Skapa, Flytta/Kopiera till, multi-file upload queue.
- ~~M5: permissions editor~~ closed in M5: the editor follows the drawn read tab (see `client-next/README.md`, Permissions).
- ~~M6: Favoriter and Senaste views; desktop pages are not responsive in the mockups~~ closed in M6: Favourites is
  a page with the navigation panel's paged list; desktop pages keep their layout from 768px up. Senaste (Recent) is
  not included: the client has no such list. Dela (Share) in the bottom navigation and the document action bar waits
  for share links (Deferred). No swipe gestures; the mobile Versions tab offers what the desktop one does.

## Deferred (not in first release)

Share links (Dela), workflows and tasks, Edit in Office, more languages,
bulk property update (selection bar), create with type. OpenID Connect and online editing are now
planned, see Before M7.

Todo:

- Moderated sites: non-members should see that the site exists and be able to ask to
  join. Until then a moderated site is treated as private (shown only to its members).

## Open questions

- The `share/` and `share-docker/` modules come from the SDK template. The client does
  not need Share; keep them only if a customer feature does.
- Minimum supported ACS version. The model endpoints used for forms require ACS 7.0+;
  development targets 26.1.
- Session handling for the ticket (kept in localStorage until OIDC).

## How the work is run (fable-foreman)

The lead session plans, writes tickets and accepts; workers implement.

| Job | Seat |
|-----|------|
| Standard implementation tickets | Claude Sonnet |
| Hard tickets (forms engine, upload queue) | Claude Opus |
| Blind verification of each behaviour-changing change | Claude Opus (foreman-verifier) |
| Off-family review | none available – Codex and Grok are not installed |

Until a non-Claude provider is installed, acceptances are made without an off-family
review and are labelled as such in the ledger. The routing card's price data is stale, which
changes nothing while only Claude seats exist.
