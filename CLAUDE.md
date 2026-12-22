# Armanium

A new client for Alfresco repository.

Use English in comments and code.
This file is to be updated after work started.

- Use Alfresco JS API klient API
 - Use existing APIs im Alfresco repository to execute operations.
- Authentication regulars forms login, later to add support for OpenID
- Multi language support, English, Swedish and Portuguese (Brazil), support for later adding more
- A client with all the basic functionality for browsing, search, edit, versioning and more.
 . A design that can be extended for customer needs, design pattern that the core basic client (this one) when updated can be merged to customized versions.
 - Build with support for Web Content Accessibility Guidelines (WCAG) 2.1
 - Make it configurable, such as https://docs.hyland.com/r/Alfresco/Alfresco-Digital-Workspace/9.0/Alfresco-Digital-Workspace/Configure/Configure-Digital-Workspace. Does not have to follow that pattern for condiguration, use what is best suited for this app.
 - Configurable forms. With custom metadata created for each implementation of alfrescco, support needs to be in place to show them, and if they are editable or not. Alfresco Share uses the forms engine, but that handles lots of rendering, but also connects custom validators and other stuff.

## Plan

Decisions, extension model and milestones: `docs/PLAN.md`. The client lives in `client-next/`
(done: M0 scaffold, M1 browse and view — sites with pin/filter, folder tree, list/grid,
details, document preview; M2 search — scope All sites/site, facets, browse Filter section; M3 write operations — upload,
new folder, rename, copy/move/delete, selection bar, zip download, versions (new, revert, delete), comments, lock badge;
M4 forms — Properties tab from model + `forms.config.json`, edit properties, manage aspects, markdown descriptions, site info edit;
M5 permissions — Permissions tab (local/inherited, names, site groups), change role, remove, inheritance toggle, add user or group);
  M6 mobile layout; Shared Files and My Files — `roots` in `app.config.json`: browse, search scopes, destinations; online editing — "Edit online" through the OnlyOffice repository plugin, switch `onlineEdit.enabled` in `app.config.json`; trashcan — left-panel section and `/trashcan`: restore, restore to…, delete permanently; site administration — create site, manage members, Public/Private; login with OpenID Connect — `auth` in `app.config.json`, PKCE, the access token exchanged once for a ticket; large preview view; M7 hardening — WCAG 2.1 AA audit and fixes, command palette (Cmd/Ctrl+K), `docs/FORK-GUIDE.md`, `docs/CONFIG.md`;
associations in the Properties tab (add by search or browse, people by search, remove, "Linked from") and the user pop-up on every user name;
exclusions — `upload` (refused names, size limit) and `listings.exclude` (types, aspects) in `app.config.json`;
configurator — dev-only page `client-next/configurator.html` (`src/configurator/`, never in `dist/`): setting panel at the cursor,
checks against content models, model browser inserts, "Not in this file" for older config files, live preview, theme colour pickers;
extensibility — a fork's own message keys, action availability from a repository call (`useAvailable`), indicators by aspect and in the details panel,
pages (`routes`) and navigation entries (`navItems`), folder banners and details-panel tabs, each behind an error boundary;
sample extensions in `client-next/src/extension-samples/` (`npm run dev:samples`, e2e project `samples`, never in `dist/`)).
- Actions are offered from the repository's `allowableOperations` per node and user; the e2e mock
  must only return what the real API returns for the same `include` (it once hid a bug).

- In `client-next/`: `npm run dev` (proxies `/repository` to the repository on localhost:8080), `npm run build`,
  `npm test` (Vitest) and `npm run e2e` (Playwright + axe, mocked backend). Core's tests must never depend on what a fork owns
  (`src/custom/`, `public/`): both run them with nothing registered and with the extension samples, see `client-next/vite.config.ts`.
- Image and container: `./gradlew buildClientImage` / `reloadClient`; served at http://localhost:8082.
  After changing `nginx.conf.template`, run `sh client-next/nginx-block-check.sh`.
- Local stack has non-admin test users for permission checks; never log the admin session out
  from scripts. Site and other repository lists must page and filter (installations have hundreds of sites).
- Product code goes in `client-next/src/core/`; `src/custom/` is reserved for customer forks.

## Design

UI design and behaviour spec: `design/README.md` (views, terminology, panel sizes, mobile layout, theme tokens). The `design/*.dc.html` files are clickable mockups, not production code. Live canvas: https://claude.ai/code/artifact/eb601aa3-00ca-4d75-92ed-11e8de7c4678
- Full-text search across languages needs Solr cross-locale indexing (enabled for the local stack in
  `docker/docker-compose.yml`); without it hits depend on the request language.
