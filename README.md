# Armanium

Armanium is a web client for the Alfresco repository: browse, search, preview and edit documents
in a fast, keyboard-friendly interface that works on desktop and mobile.

It talks to a stock repository through the public REST API, so nothing has to be installed in
Alfresco to use it. It is built to be configured per installation and extended per customer
without editing the product code.

![Browsing a site: folders, documents and the details panel](docs/images/browse.png)

## Screenshots

| | |
|---|---|
| ![Document view with preview and properties](docs/images/document.png) Document view | ![Search results with facets and hit details](docs/images/search.png) Search |
| ![Grid view with thumbnails](docs/images/grid.png) Grid view | ![Large preview of one document at a time](docs/images/large-preview.png) Large preview |
| ![Command palette with places and actions](docs/images/command-palette.png) Command palette | <img src="docs/images/mobile-browse.png" alt="Browsing on a phone" width="48%"> <img src="docs/images/mobile-document.png" alt="Document view on a phone" width="48%"> Mobile |

## Features

- **Browse:** sites with pinning and filtering, a folder tree, list, grid and large preview views,
  Shared Files and My Files, favourites.
- **Search:** full text with wildcards and AND, OR, NOT, scoped to all sites or one, with
  configurable facets.
- **Documents:** preview (office documents and PDF through the PDF rendition, and images), details, versions (upload new, revert, delete),
  comments, check out and lock.
- **Write operations:** upload with a queue, new folder, rename, copy, move, delete, zip download,
  and a trashcan with restore.
- **Properties:** forms built from the repository's content model and a JSON forms file, so custom
  types and aspects show up with the right fields, read-only or editable.
- **Permissions:** who has access and why, change roles, add users and groups, switch inheritance.
- **Sites:** create a site, manage members, public or private.
- **Online editing:** "Edit online", convert and download as another format through the OnlyOffice
  repository plugin (optional).
- **Login:** username and password, or single sign-on with OpenID Connect (Keycloak, Entra ID and
  other standard providers).
- **Command palette:** Cmd/Ctrl+K to go to a place, find a site or run an action.
- **Languages:** English and Swedish.
- **Configurator:** a guided editor for the configuration files, checked against your content
  models (for setup, not part of the deployed client).
- **Accessibility:** built for WCAG 2.1 AA with keyboard and screen reader support. It has been
  audited with automated checks and code review, not yet with a full manual screen reader test.

Not included yet: share links, workflows and tasks, and Edit in Microsoft Office.

## Requirements

- Alfresco Content Services 7.0 or later. Development targets Community 26.1.
- For online editing: the OnlyOffice plugin in the repository and a document server.

## Try it

Run the whole stack locally (repository, search, Share and Armanium) with Docker:

```bash
./gradlew composeUp
```

Then open http://localhost:8082 and sign in with `admin` / `admin`. It takes a few minutes the
first time. Prerequisites and every other way to build and run are in
[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

To work on the client against a repository that already runs on `localhost:8080`:

```bash
cd client-next
npm install
npm run dev
```

## Deploy

Armanium ships as one nginx container that serves the client and proxies `/repository` (under `BASE_PATH`) to the
repository, so the browser sees a single origin. A proxy in front only needs one route, to `BASE_PATH`.

```bash
./gradlew buildClientImage
```

| Setting | Default | Meaning |
|---|---|---|
| `ALFRESCO_UPSTREAM` | `alfresco:8080` | Host and port of the repository |
| `BASE_PATH` | `/` | Path the client is served under, for example `/client/` |

Mount your own `app.config.json` over the default in `/usr/share/nginx/html/` to configure an
installation without rebuilding.

## Configure and customise

- **Configuration:** name, logo, theme, languages, search facets, forms, login and feature
  switches live in `app.config.json`. Every key is listed in [docs/CONFIG.md](docs/CONFIG.md).
- **Configurator:** a page for whoever sets the client up, started with the development server
  and never part of a production build. It explains every setting where the text cursor is and
  changes its value in the JSON text, checks both files against your content models (uploaded
  model files, or read from the repository), inserts types, aspects and properties from a model
  browser with their labels, lists the settings an older file does not have yet, shows the real
  client live on the texts being edited (desktop or phone width), and has colour pickers for the
  theme's colour tokens. See
  [docs/CONFIG.md](docs/CONFIG.md#configurator).

  ![The configurator: an older app.config.json, the explanation of the setting at the cursor, and the settings the file does not have yet](docs/images/configurator.png)

- **Customer versions:** fork the repository, keep your changes in `client-next/src/custom/` and
  merge upstream updates. See [docs/FORK-GUIDE.md](docs/FORK-GUIDE.md).

## Documentation

| Document | Content |
|---|---|
| [client-next/README.md](client-next/README.md) | How each feature behaves, client commands and tests |
| [docs/CONFIG.md](docs/CONFIG.md) | Configuration reference |
| [docs/FORK-GUIDE.md](docs/FORK-GUIDE.md) | Building a customer version |
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) | Building and running the local stack |
| [docs/PLAN.md](docs/PLAN.md) | Decisions, milestones and what is deferred |
| [design/README.md](design/README.md) | UI design and behaviour |

## Built with

React, TypeScript, Vite, the Alfresco JS API, TanStack Query and React Aria Components.

## Trademarks

Alfresco is a trademark of Hyland Software, Inc. and its affiliates. Armanium is an independent
project and is not affiliated with or endorsed by Hyland.

## License

Armanium is developed by [Loftux AB](https://loftux.com) and licensed under the
[Apache License, Version 2.0](LICENSE). Copyright 2026 Loftux AB, see [NOTICE](NOTICE).

The built client includes third-party software and fonts. Their licences are collected at build
time and served next to the client as `THIRD-PARTY-NOTICES.txt`.
