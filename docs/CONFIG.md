# Configuration reference

Two JSON files configure the client at run time. Neither needs a rebuild.

- `app.config.json`: every key is listed below.
- `forms.config.json`: the property groups of the Properties tab. Its top-level keys are listed at the end; the details are in `client-next/README.md`, "Properties and forms configuration".

The rules for both files are in code: `parseConfig` in `client-next/src/core/config/config.ts` and
`parseFormsConfig` in `client-next/src/core/forms/formsConfig.ts`. How to customise a fork: [FORK-GUIDE.md](FORK-GUIDE.md).

General rules for `app.config.json`:

- Every key is optional. A missing key gets its default, with no warning.
- A key that is present but unusable gets its default, with a `console.warn` in the browser. Other keys are not affected.
- A key the client does not know is ignored without a warning.
- Names are case-sensitive. Strings are trimmed where noted.

## General

| Key | Type | Default | Allowed values | What it does | Example |
|-----|------|---------|----------------|--------------|---------|
| `appName` | string | `"Armanium"` | A non-empty string (trimmed) | Name in the header, the login heading and the browser tab title (`<page> – <appName>`) | `"appName": "Archive"` |
| `logoText` | string | `"A"` | A non-empty string (trimmed) | Text in the logo box in the header and on the login page, when `logoUrl` is not set | `"logoText": "AR"` |
| `logoUrl` | string or `null` | `null` | A non-empty string (trimmed), or `null` | Image in the logo box, instead of `logoText`. Relative to the app base path, or absolute. The URL is not checked. | `"logoUrl": "logo.svg"` |

## Languages

| Key | Type | Default | Allowed values | What it does | Example |
|-----|------|---------|----------------|--------------|---------|
| `languages` | array of strings | `["en", "sv", "pt-BR"]` | `"en"`, `"sv"`, `"pt-BR"`. Entries that are not supported, and repeated entries, are dropped with a warning. If nothing valid is left, the default is used. | The languages users can choose, in this order. The header shows no switcher for one, the two side by side for two, a dropdown for more. | `"languages": ["sv", "en", "pt-BR"]` |
| `defaultLanguage` | string | `"en"`; if `"en"` is not in `languages`, the first of `languages` | One of the configured `languages` | The language used until the user picks one when none of the browser's preferred languages is configured. Otherwise a first visit takes the browser's first preference that is offered: the same tag, else the same main language (`pt-PT` gets `pt-BR`, `en-GB` gets `en`); that match is not stored. The user's own choice is kept in the browser (`localStorage`), and wins while it is in `languages`. | `"defaultLanguage": "sv"` |

A new language needs a change in core: see [FORK-GUIDE.md](FORK-GUIDE.md).

## Theme

| Key | Type | Default | Allowed values | What it does | Example |
|-----|------|---------|----------------|--------------|---------|
| `theme` | object, string to string | `{}` | Keys are CSS custom property names starting with `--`; values are strings. Any other entry is dropped with a warning. | Sets each property on `<html>`. It overrides the same token in `theme.css` and in the core styles. Token names: [FORK-GUIDE.md](FORK-GUIDE.md), "Theming". | `"theme": { "--header-bg": "#003300" }` |

The value of a token is not checked. An invalid colour is ignored by the browser.

## Search

| Key | Type | Default | Allowed values | What it does | Example |
|-----|------|---------|----------------|--------------|---------|
| `searchFacets` | array of objects | The five built-in facets: `site`, `fileType`, `modified`, `creator`, `tags`, each with `size` 5 | An array, which may be empty (`[]`: no facets). Not an array: the default is used, with a warning. | The facets in the Refine panel of the search page, in this order. An invalid entry is dropped with a warning; the others stay. | `"searchFacets": [{ "type": "creator", "size": 3 }]` |
| `searchFacets[].type` | string | none (required) | `"site"`, `"fileType"`, `"modified"`, `"creator"`, `"tags"` (built in), or `"field"` | Which facet. Each built-in type may be listed once. | `{ "type": "tags" }` |
| `searchFacets[].size` | integer | `5` | A whole number from 1 to 25 | How many values show before "Show more". At most 25 values are fetched. Another value is ignored with a warning. | `{ "type": "site", "size": 10 }` |
| `searchFacets[].field` | string | none | Only for `type: "field"`, where it is required. A property name as the search writes it: letters, digits, `_`, `.`, `-`, with at most one `prefix:` | The indexed property the facet counts and filters on. Also the facet's id (it must be unique). Ignored for built-in types. | `"field": "cm:author"` |
| `searchFacets[].label` | object, language to string | none | Only for `type: "field"`, where it is required: at least one of `en`, `sv`, `pt-BR` with a non-empty text. Other languages and empty texts are dropped. | The facet's heading per language. Ignored for built-in types. | `"label": { "en": "Author", "sv": "Författare", "pt-BR": "Autor" }` |

A field facet in full:

```json
{ "type": "field", "field": "cm:author", "label": { "en": "Author", "sv": "Författare" }, "size": 10 }
```

### Advanced search forms

`searchForms` adds forms for the repository's own types to the **Advanced search** section of the search page, after the
built-in **Documents** (`cm:content`) and **Folders** (`cm:folder`) forms. It is read at runtime: no rebuild is needed. A form
that cannot work is dropped with a warning in the browser console and the others stay. Forms can also be added in code from
`src/custom/` (see `docs/FORK-GUIDE.md`); an id used twice keeps the first. Every form starts with a **Text** field, the words
of the search (`q`, the same as the header's search field, searched in name, title, description, content and tags): it is not
configured. With words alone the form's `appliesTo` types still restrict the hits.

| Key | Type | Default | Allowed values | What it does | Example |
|-----|------|---------|----------------|--------------|---------|
| `searchForms` | array of objects | `[]` | An array. Not an array: `[]`, with a warning. | The extra forms, in this order | `"searchForms": [ ... ]` |
| `searchForms[].id` | string | none (required) | Letters, digits, `_` and `-`; not used by another form (`content` and `folder` are taken). | The form's id, in the URL as `form=<id>` | `"id": "case"` |
| `searchForms[].label` | object, language to string | none (required) | As a `listings` label | The form's name in the **Search for** list | `"label": { "en": "Case folders" }` |
| `searchForms[].title` | object, language to string | the `label` | As `label` | The heading of the form | `"title": { "en": "Find cases" }` |
| `searchForms[].lead` | object, language to string | none | As `label` | The text above the fields; without it there is none | |
| `searchForms[].kind` | string | `"documents"` | `"documents"`, `"folders"` | What the hits are: a form of folders finds only folders | `"kind": "folders"` |
| `searchForms[].appliesTo` | array of strings | none (required) | Prefixed type names, at least one. A name that is not prefixed drops the whole form (it would widen the search). | The types searched (`TYPE:`), subtypes included | `"appliesTo": ["acme:caseFolder"]` |
| `searchForms[].fields` | array of objects | none (required) | At least one valid field | The fields, in this order | see below |
| `searchForms[].fields[].id` | string | none (required) | Letters, digits, `_` and `-`; unique in the form | In the URL as `sf.<id>`. Switching forms keeps the values of fields with the same `id`. | `"id": "name"` |
| `searchForms[].fields[].property` | string | none (required) | A prefixed property name; it must be indexed | The property searched | `"property": "acme:caseNumber"` |
| `searchForms[].fields[].label` | object, language to string | none (required) | As `label` | The field's label | `"label": { "en": "Case number" }` |
| `searchForms[].fields[].widget` | string | `"text"` | `"text"` (contains: the value with `*` around it unless the user typed `*` or `?`), `"dateRange"` (a from and to day, inclusive), `"select"` (one of `options`) | How the field is filled and searched | `"widget": "select"` |
| `searchForms[].fields[].options` | array of objects, or `"mimetypes"` | none | Required for `select`. Each: `value` (in the URL), `label`, and `terms`, the property values the option matches (any of them). `"mimetypes"`: the file formats of the built-in file type field. | The choices | `[{ "value": "open", "label": { "en": "Open" }, "terms": ["Open", "OnHold"] }]` |
| `searchForms[].columns` | array of objects | none: the `listings.columns` | As `listings.columns` | The property columns of the table view of this form's hits, instead of `listings.columns`. A column's `views` is not used there. | `"columns": [{ "property": "acme:caseNumber", "label": { "en": "Case number" } }]` |

```json
{
  "searchForms": [
    {
      "id": "case",
      "label": { "en": "Case folders", "pt-BR": "Pastas de caso" },
      "kind": "folders",
      "appliesTo": ["acme:caseFolder"],
      "fields": [
        { "id": "name", "property": "cm:name", "label": { "en": "Name", "pt-BR": "Nome" } },
        { "id": "caseNumber", "property": "acme:caseNumber", "label": { "en": "Case number" } },
        { "id": "created", "property": "cm:created", "widget": "dateRange", "label": { "en": "Created" } },
        {
          "id": "status", "property": "acme:caseStatus", "widget": "select", "label": { "en": "Status" },
          "options": [
            { "value": "active", "label": { "en": "Open or on hold" }, "terms": ["Open", "OnHold"] },
            { "value": "closed", "label": { "en": "Closed" }, "terms": ["Closed"] }
          ]
        }
      ],
      "columns": [
        { "property": "acme:caseNumber", "label": { "en": "Case number" } },
        { "property": "acme:caseStatus", "label": { "en": "Status" } }
      ]
    }
  ]
}
```

## Forms

| Key | Type | Default | Allowed values | What it does | Example |
|-----|------|---------|----------------|--------------|---------|
| `formsConfig` | string | `"forms.config.json"` | A path to a `.json` file, relative to the app base. Letters, digits, `_`, `-`, with `.` or `/` between parts, ending in `.json`. A URL, an absolute path or `..` is refused with a warning. | The forms config file to load after this one | `"formsConfig": "forms.config.sample.json"` |

## Features

| Key | Type | Default | Allowed values | What it does | Example |
|-----|------|---------|----------------|--------------|---------|
| `classification` | object | `{ "tags": true, "categories": true }` | An object. Anything else is refused with a warning. | The **Tags** and **Categories** parts of the Properties tab | `"classification": { "categories": false }` |
| `classification.tags` | boolean | `true` | `true`, `false`. Another type: the default, with a warning. | Show, add and remove the node's tags; each tag links to a search for it; the Filter section's *Tag* field. Off: tags are never requested, and `tag` in a search URL is ignored. | `"tags": false` |
| `classification.categories` | boolean | `true` | `true`, `false`. Another type: the default, with a warning. | Show, add (category tree) and remove the node's categories; the category tree in the Filter section and in the search's Refine panel. Off: categories are never requested, and `category` in a search URL is ignored. A repository older than ACS 7.4 shows none either way. | `"categories": false` |
| `onlineEdit` | object | `{ "enabled": false }` | An object with a boolean `enabled`. Anything else (also `{}`) is refused with a warning. | Online editing with the repository's OnlyOffice plugin. | `"onlineEdit": { "enabled": true }` |
| `onlineEdit.enabled` | boolean | `false` | `true`, `false` | On: Edit online, Convert format, Download as and Create > Document, Spreadsheet, Presentation, PDF form are offered when the plugin knows the format. Off: the plugin is never called. The plugin itself is installed in the repository, not by the client. | `"enabled": true` |
| `rules` | object | `{ "enabled": true }` | An object with a boolean `enabled`. Anything else (also `{}`) is refused with a warning. | Folder rules | `"rules": { "enabled": false }` |
| `rules.enabled` | boolean | `true` | `true`, `false` | On: the folder panel's **Rules** tab (also on a site's document library, Shared Files and My Files; with `updatePermissions` rules are created, edited, disabled and deleted there) and the rules indicator of folders in the browse listing. Off: neither (roots show no tabs), and the rule web scripts are never called. | `"enabled": false` |
| `sites` | object | `{ "createGroup": "GROUP_ALFRESCO_ADMINISTRATORS" }` | An object. `{}` keeps the default. Anything else is refused with a warning. | Site administration settings | `"sites": { "createGroup": "GROUP_SITE_CREATORS" }` |
| `sites.createGroup` | string or `null` | `"GROUP_ALFRESCO_ADMINISTRATORS"` | A group id; `GROUP_` is added when left out. `""`, blank or `null`: nobody gets Create site. Another type: refused with a warning. | The members of this group are offered **Create site**. A repository administrator is offered it too, unless the value is empty or `null`. The repository itself lets anyone create a site; this is the client's choice. | `"createGroup": "site_creators"` |
| `roots` | object | `{ "sharedFiles": true, "myFiles": true }` | An object. Anything else is refused with a warning. | The **Shared Files** and **My Files** rows above the sites list | `"roots": { "myFiles": false }` |
| `roots.sharedFiles` | boolean | `true` | `true`, `false`. Another type: the default, with a warning. | The repository's Shared folder: browse, search scope, destination of Copy, Move and Restore. Off: it is never requested. | `"sharedFiles": false` |
| `roots.myFiles` | boolean | `true` | `true`, `false`. Another type: the default, with a warning. | The user's home folder, used like `sharedFiles` | `"myFiles": false` |
| `upload` | object | `{ "exclude": [], "maxSizeMb": null }` | An object. Anything else is refused with a warning. | Files refused before they are uploaded | `"upload": { "exclude": [".exe"], "maxSizeMb": 100 }` |
| `upload.exclude` | array of strings | `[]` | Non-empty strings. Not an array, or entries that are not strings: dropped with a warning. | A new file whose name matches an entry is not uploaded. Matching ignores letter case: an entry starting with `.` matches a name that ends with it (`.exe`, `.ini`, also `.DS_Store`); any other entry matches the whole name (`thumbs.db`; `ini` without the dot matches only a file called `ini`). Not applied to **Upload new version**: the new version keeps the document's name. No patterns or wildcards. | `"exclude": [".exe", "thumbs.db"]` |
| `upload.maxSizeMb` | number or `null` | `null` (no limit) | A positive number (decimals allowed). `0`, a negative number or another type: no limit, with a warning. | A file larger than this many megabytes (1 MB = 1024 × 1024 bytes) is not uploaded: new files (picked, dropped, mobile sheet, command palette), **Upload new version** and **Check in** with a new file. One limit for every type. The repository and a proxy in front of it may have lower limits of their own. | `"maxSizeMb": 100` |

A refused file is never sent to the repository. It is listed in the upload popup with the reason ("Not uploaded: files of
this name or type are not allowed." or "… larger than 100 MB."), without Retry, and counted in the batch's result
("1 of 3 uploaded, 2 not allowed"), which is announced at once like a failure; the other files of the batch upload as usual.
**Upload new version** and **Check in** say so under the file field and send nothing. This is a convenience in the client, not a
security control: the repository accepts what other clients send.

## Listings

Extra property columns and status indicators in the browse page's folder and document listings, and the columns of the search page's table view
(unless the form searched has its own `columns`, see "Advanced search forms"). Not on the other lists of the search page,
Favourites or the trashcan. Indicators with the view `details` also show in the details panel; columns never do. Left out, nothing changes. `listings.exclude` (below) hides nodes from more places.

| Key | Type | Default | Allowed values | What it does | Example |
|-----|------|---------|----------------|--------------|---------|
| `listings` | object | `{ "columns": [], "indicators": [], "exclude": { "types": [], "aspects": [] } }` | An object. Anything else is refused with a warning. | Property columns, status indicators and nodes left out | `"listings": { "columns": [ ... ] }` |
| `listings.columns` | array of objects | `[]` | An array. Not an array: `[]`, with a warning. An invalid entry, or a second entry for the same `property`, is dropped with a warning. | Properties shown in the listings, in this order | see below |
| `listings.columns[].property` | string | none (required) | A prefixed property name (`prefix:name`) | The property shown | `"property": "cm:author"` |
| `listings.columns[].label` | object, language to string | none: the property name | At least one of `en`, `sv`, `pt-BR` with a non-empty text. Other languages and empty texts are dropped with a warning. | The column heading, or the label before the value on a card. A language without a text uses another language's. | `"label": { "en": "Author", "sv": "Författare", "pt-BR": "Autor" }` |
| `listings.columns[].appliesTo` | array of strings | none: every node | Prefixed type or aspect names. Invalid names are dropped with a warning; if none is left, the whole entry is dropped. | The column applies to a node whose type is in the list or that has one of the aspects. Exact names: there is no model lookup, so a subtype does not match its parent type. A node it does not apply to gets an empty cell, even when it has the property. | `"appliesTo": ["cm:content", "my:reviewable"]` |
| `listings.columns[].views` | array of strings | `["list"]` | `"list"`, `"grid"`, `"preview"`. Unknown names are dropped with a warning; nothing left: the default. | Where it shows (see below) | `"views": ["list", "grid"]` |
| `listings.columns[].format` | string | none | `"date"`. Another value is ignored with a warning. | `date`: a date-time value shows as the day only, as the repository stores it (no time zone shift). Without it: a date-time shows as date and time in the viewer's time zone, `true`/`false` as Yes/No, a number in the language's format, a list as its values joined with ", ", anything else as text. An unset property is empty. | `"format": "date"` |
| `listings.indicators` | array of objects | `[]` | An array. Not an array: `[]`, with a warning. An invalid entry, a second entry for the same `property`, or a second one for the same `aspect`, is dropped with a warning. An aspect entry and a property entry never count as the same. | Status indicators: an icon or a short text chosen by the value of a property, or shown when a node has an aspect | see below |
| `listings.indicators[].property`, `.appliesTo` | | | As for columns. An entry has either `property` (with `values`) or `aspect` (with `label`): both, or neither, and it is dropped with a warning. | | |
| `listings.indicators[].views` | array of strings | `["list"]` | `"list"`, `"grid"`, `"preview"`, `"details"`. Unknown names are dropped with a warning; nothing left: the default. `"details"` is for indicators only: in a column it is an unknown name. | Where it shows (see below) | `"views": ["list", "details"]` |
| `listings.indicators[].values` | object | none (required with `property`) | Keys are property values as text (`true`/`false` for a boolean). An entry without `label` is dropped with a warning; with no entry left, the indicator is dropped. | What to show per value. A value without an entry, or an unset property, shows nothing. For a multi-valued property, the first value that has an entry. | `"values": { "approved": { ... } }` |
| `listings.indicators[].values.<value>.label` | object, language to string | none (required) | As a column `label` | The text of the chip, or the text alternative and tooltip of the icon | `"label": { "en": "Approved", "sv": "Godkänd" }` |
| `listings.indicators[].values.<value>.icon` | string | none: a text chip | `check`, `cross`, `clock`, `warning`, `info`, `star`, `flag`, `lock`, `dot`. Another value is ignored with a warning. | An icon instead of the text chip | `"icon": "check"` |
| `listings.indicators[].values.<value>.tone` | string | `"neutral"` | `neutral`, `info`, `success`, `warning`, `danger`. Another value: `neutral`, with a warning. | The colour pair, from the theme tokens `--indicator-<tone>-text` and `--indicator-<tone>-bg` | `"tone": "success"` |
| `listings.indicators[].aspect` | string | none (instead of `property`) | A prefixed aspect name (`prefix:name`); anything else drops the entry with a warning | The indicator shows for a node whose `aspectNames` has this aspect. Exact name: there is no model lookup, so an aspect that inherits from it does not count. For a state marked by an aspect without properties, which a property indicator cannot show. | `"aspect": "acme:sharedFolder"` |
| `listings.indicators[].label` | object, language to string | none (required with `aspect`) | As a column `label`; without a usable text the entry is dropped with a warning | With `aspect`: the text of the chip, or the text alternative and tooltip of the icon | `"label": { "en": "Shared externally", "sv": "Delad externt" }` |
| `listings.indicators[].icon` | string | none: a text chip | As `values.<value>.icon` | With `aspect`: an icon instead of the text chip | `"icon": "flag"` |
| `listings.indicators[].tone` | string | `"neutral"` | As `values.<value>.tone` | With `aspect`: the colour pair | `"tone": "warning"` |
| `listings.exclude` | object | `{ "types": [], "aspects": [] }` | An object. Anything else is ignored with a warning. | Nodes that are not listed | `"exclude": { "types": ["my:internal"], "aspects": ["my:archived"] }` |
| `listings.exclude.types` | array of strings | `[]` | Prefixed type names. Other entries are dropped with a warning. | A node whose type is exactly one of these is not listed. Exact: a subtype is not excluded with its parent type (list it too). | `"types": ["my:internal"]` |
| `listings.exclude.aspects` | array of strings | `[]` | Prefixed aspect names. Other entries are dropped with a warning. | A node that has one of these aspects is not listed | `"aspects": ["my:archived"]` |

Where they show, by view:

| View | Columns | Indicators |
|------|---------|------------|
| `list` | Desktop: a column each after Size (documents) or Modified (folders), headed by the label. Phone: a line "Label: value" under the name. | Desktop: one column right of the type icon, without a visible heading. Phone: beside the name. |
| `grid` | A line "Label: value" on the document card and the compact folder card | Beside the badges on the card |
| `preview` | A line under the name in the large preview's caption | Beside the name in the caption |
| `details` | (not for columns) | Under the name in the details panel of the selected node (or the current folder) on the browse and search pages, and in the document page's panel (on a phone: its Details sheet) |

A column shows in a listing only when at least one loaded node in it matches its `appliesTo`; the indicator column only when
at least one loaded node has an indicator. Values and labels are shown as plain text. Indicators show in config order,
aspect and property ones alike, with the same icon, chip, text alternative and tooltip. The listings already ask the
repository for each node's `aspectNames`, so an aspect indicator costs no extra request.

`cm:name`, `cm:created`, `cm:creator`, `cm:modified` and `cm:modifier` are read from the node itself (the repository sends
them outside `properties`); `cm:creator` and `cm:modifier` are the user's display name, else the user id. Any other
`property` must be one the repository returns in the node's `properties` for a folder listing, or the cell stays empty.

### Excluded nodes

`listings.exclude` leaves nodes out of the browse page's folder and document listings, the folder tree (left panel and
the Copy/Move/Restore destination picker), the association picker's folder browsing and search, and every search
(header search, search page, its facets and counts). Searches send the exclusions to the repository
(`-EXACTTYPE:"…"` and `-ASPECT:"…"`), so their hits, totals and facet counts are exact. A folder's children cannot be
filtered that way (the repository's children API can neither negate nor filter by aspect), so the client drops them from
each page it loads: a page may show fewer than 50 entries (a page whose entries are all excluded is skipped, and the next one read in its place), and the count in the **Folders** and **Documents** headings
(and the tree's set size) leaves out only what was dropped from the pages loaded so far, so it can be too high while
more pages wait behind **Show more**.

Not affected: the trashcan, Favourites and pinned sites, "Linked from" and the associations a node already has, and
opening a node by its URL or a link. This is a display filter, not access control: an excluded node still opens, and
anyone who may read it can reach it through the repository's API. Use permissions to keep nodes from users.

On a phone, folders are always the compact cards, so they show the `grid` entries, never the `list` ones.

Give each value of an indicator its own icon, or use text. The same icon for several values with only the tone different
makes colour the only difference a sighted user sees, which WCAG 2.1 does not allow (1.4.1 Use of Color).

In full:

```json
"listings": {
  "columns": [
    { "property": "cm:author", "label": { "en": "Author", "sv": "Författare" },
      "appliesTo": ["cm:content"], "views": ["list", "grid"] },
    { "property": "my:dueDate", "label": { "en": "Due", "sv": "Förfaller" }, "format": "date" }
  ],
  "indicators": [
    { "property": "my:status", "appliesTo": ["my:reviewable"], "views": ["list", "grid", "preview"],
      "values": {
        "approved": { "label": { "en": "Approved", "sv": "Godkänd" }, "icon": "check", "tone": "success" },
        "draft": { "label": { "en": "Draft", "sv": "Utkast" } }
      } },
    { "aspect": "acme:sharedFolder", "label": { "en": "Shared externally", "sv": "Delad externt" },
      "icon": "flag", "tone": "warning", "views": ["list", "grid", "details"] }
  ]
}
```

## Login

| Key | Type | Default | Allowed values | What it does | Example |
|-----|------|---------|----------------|--------------|---------|
| `auth` | object | `{ "type": "basic" }` | `{ "type": "basic" }` or `{ "type": "oidc", "oidc": { ... } }`. Anything else, or an unusable `oidc` block, is refused with a warning and password login is used. | How users sign in | `"auth": { "type": "basic" }` |
| `auth.type` | string | `"basic"` | `"basic"`, `"oidc"` | `basic`: the username and password form. `oidc`: one button, **Sign in with single sign-on**, and no password form. | `"type": "oidc"` |
| `auth.oidc.issuer` | string | none (required for `oidc`) | An `https` URL. `http` only for `localhost` and `127.0.0.1`. Write it without a trailing slash, exactly as the provider and the repository know it. | The provider's issuer. The client reads `<issuer>/.well-known/openid-configuration`. | `"issuer": "https://idp.example.com/realms/acme"` |
| `auth.oidc.clientId` | string | none (required for `oidc`) | A non-empty string (trimmed) | The id of the client (a public client, no secret) registered with the provider | `"clientId": "my-client-id"` |
| `auth.oidc.scope` | string | `"openid profile email"` | A non-empty string (trimmed). Another value: the default, with a warning. | The scopes requested at sign-in | `"scope": "openid profile email"` |
| `auth.oidc.logout` | string | `"local"` | `"local"`, `"idp"`. Another value: the default, with a warning. | `local`: logout ends the Alfresco session only. `idp`: it ends the provider's session too. | `"logout": "idp"` |

If `issuer` or `clientId` is missing or invalid, the whole `auth` block is refused and password login is used.
The flow, the provider setup and the repository setup are in `client-next/README.md`, "Login with OpenID Connect".

OpenID Connect in full:

```json
{
  "auth": {
    "type": "oidc",
    "oidc": {
      "issuer": "https://idp.example.com/realms/acme",
      "clientId": "my-client-id",
      "scope": "openid profile email",
      "logout": "local"
    }
  }
}
```

## Complete example

This is the shipped `client-next/public/app.config.json` with `listings`, `searchForms`, `classification` and `rules` added at their defaults (the shipped file leaves them out).
Its `upload.exclude` lists the system files macOS and Windows leave in folders.
It lists the defaults, except for `auth`, which is left out (password login). A `listings` block in use is shown under "Listings".

```json
{
  "appName": "Armanium",
  "logoText": "A",
  "logoUrl": null,
  "languages": ["en", "sv", "pt-BR"],
  "defaultLanguage": "en",
  "theme": {},
  "searchFacets": [
    { "type": "site" },
    { "type": "fileType" },
    { "type": "modified" },
    { "type": "creator" },
    { "type": "tags" }
  ],
  "formsConfig": "forms.config.json",
  "sites": { "createGroup": "GROUP_ALFRESCO_ADMINISTRATORS" },
  "roots": { "sharedFiles": true, "myFiles": true },
  "classification": { "tags": true, "categories": true },
  "rules": { "enabled": true },
  "onlineEdit": { "enabled": false },
  "upload": { "exclude": [".DS_Store", "desktop.ini", "thumbs.db"], "maxSizeMb": null },
  "listings": { "columns": [], "indicators": [], "exclude": { "types": [], "aspects": [] } },
  "searchForms": []
}
```

The local stack's `docker/client/app.config.json` differs in two keys: `formsConfig` is `"forms.config.sample.json"` and `onlineEdit.enabled` is `true`.

## forms.config.json

The forms config sets which properties the Properties tab shows, in which groups, with which labels and checks,
and which aspects users may add. A group shows for a node whose type or aspect is in its `appliesTo`.
Types and aspects of your own content model that no group names get an automatic group.

| Key | Type | Default | What it does |
|-----|------|---------|--------------|
| `groups` | array of groups | One group `general` for `cm:content` and `cm:folder` with `cm:name`, `cm:title` and `cm:description` (textarea) | The groups, in this order. A group needs `id`, a non-empty `appliesTo` (prefixed type or aspect names) and `properties` (an array). A group that lacks one is dropped with a warning. `[]` means no configured groups. |
| `hidden` | array of strings | `[]` | Properties and peer associations (prefixed names) that are never shown |
| `readOnlyAssociations` | array of strings | `[]` | Peer associations (prefixed names) shown without **Add…** and **Remove**, for links written by code or workflows |
| `autoGroups.excludePrefixes` | array of strings | The repository's own namespaces (`sys`, `cm`, `app`, `rn`, `exif`, `audio`, `webdav`, `usr`, `st`, `smf`, `fm`, `imap`, `ver2`, `bpm`, `rule`, `dl`, `lnk`, `ia`, `blg`, `trx`, `srft`, `qshare`, `emailserver`, `act`, `cmis`, `cmisext`) | Namespace prefixes that get no automatic group |
| `aspects.addable` | array of strings | `[]` | Aspects users may add and remove with **Manage aspects**. `[]` hides the action. |

A property entry in a group has `name` (required), `label`, `readOnly`, `widget` (`textarea`), `options`,
`pattern`, `patternMessage`, `min`, `max`, `minLength`, `maxLength` and `validator` (`email` or `digits`).
Peer associations (for example `loftux:relatedDocuments`) show in the group of the type or aspect that defines them,
after its properties, and follow the same rules: an id in `hidden` hides it (also from "Linked from"), an id in
`readOnlyAssociations` shows it without **Add…** and **Remove** (this client only: the repository still lets others change it, and removing
the aspect that defines it removes its links, so leave that aspect out of `aspects.addable`), and an association
of a class in an `excludePrefixes` namespace is not shown. A group with only associations shows in view mode only.

All keys, the way groups are resolved and the validation are in `client-next/README.md`,
section "Properties and forms configuration". A file that uses every key is `client-next/public/forms.config.sample.json`.

Validation is as for `app.config.json`: a missing key gets its default; an invalid entry is dropped with
a `console.warn` (`forms config: ignoring "<path>" (<reason>)`); nothing throws.

## Configurator

The configurator is a page for developers and consultants that helps write `app.config.json` and `forms.config.json`
against the repository's content models. It is a development tool: English only, and not part of the production build
(`npm run build` builds `index.html` only, and `scripts/check-dist.mjs`, run at the end of the build, fails it when
`dist/` holds the configurator).

Start it with `npm run dev` in `client-next/` and open http://localhost:5173/configurator.html.

- **Configuration files**: one tab per file. Start from the defaults (every key of `app.config.json` at its default; the
  built-in forms config, which equals the shipped `forms.config.json`), or upload a file, then edit the JSON text and
  download it. The download is the text as it stands: a file uploaded and downloaded unchanged is the same file.
- **Checks**, beside the text, a moment after each change: a syntax error with its message (nothing else is checked
  then); the warnings the client would write to the console (`parseConfig`, `parseFormsConfig`), each with its key path;
  and every name of a type, aspect, property, association or namespace prefix that is not in the loaded models, with
  where it is used, or "no model with prefix x is loaded" when no model has its prefix.
- **Setting**, under the checks: the setting at the text cursor, a moment after the cursor stops (click, arrow keys,
  selection). The heading is its path (`listings.columns[2].property`); then what it does, its default and constraints,
  and an input for its value: a text field, a number field, a switch, a select, checkboxes (several of a list), one field
  per language for a text per language (the languages of `app.config.json`'s `languages`), an editable list, or a combo
  box of the loaded models' names of the kind it needs (type, aspect, property…; a name the models do not have can still
  be typed). Changing the input changes that value in the text and nothing else: the formatting, key order, line ends
  (LF or CRLF), indentation (spaces or tabs) and byte order mark stay as they are, and the checks run again. The text
  stays the only source: the input shows what the text says.
  - A change the client would warn about is not written: the client's own parser reads the changed text first. The input
    keeps what you typed, marked invalid with the client's reason (an `upload.maxSizeMb` of 0, an empty `appName`, an
    empty entry of a list, a required label without any language), and the value is written as soon as it is one the
    client takes. To leave out an optional key, use **Remove**. Typed text that was not written and is then dropped (the
    cursor moves on, the tab changes, the list it was in changes) is named once in the status line: "Not written to
    `path`: reason". After any change of a list, its entries show what the text says.
  - The same check guards every write of the panel and the model browser, Remove included (removing a field facet's
    `field` or `auth.oidc` is refused with the reason at the button). At the changed place (the value, what holds it and
    what is in it) the client's warnings must be gone after the change, or fewer, so a broken item can be repaired one key
    at a time, its missing required key first; a change that leaves a broken place as broken says "Fix this first: …".
    Warnings elsewhere must stay as they were, so a warning in another part of the file does not stop a good change.
    Removing an item of a list counts the warnings of the items after it at their new positions. Only what the client's
    parser warns about is refused: the forms parser refuses a second group with the same `id`, but not a property listed
    twice in a group.
  - The cursor in a key or its value shows that setting; between entries, or on an object's braces, the object. An
    object (also the whole file, and an item of a list) lists its settings, each set or not set, with **Go to** or
    **Add**: Add writes the setting with its default at the end of its object, in the object's layout, adding the
    objects on the way. A list of objects has **Add item** and **Go to** per item; a map of your own keys (`theme`,
    `options`, an indicator's `values`) has **Add entry**.
  - **Add item**, **Add entry**, and Add of a key whose empty value the client would refuse open a draft in the panel
    first: the required settings and the few nearly always set (a column's label and views, a facet's field and label…),
    with the same inputs. Nothing is written until **Insert**, which is on only when the client's parser reads the file
    with the new value without a new warning; until then its reasons are listed beside it (a second `site` facet, a
    column without `property`, a `theme` key without `--`). A setting that must be unique starts at the first value not
    used yet. Settings left empty or at their default are left out. **Cancel** writes nothing. Nested lists and objects
    of a draft are typed as JSON; once inserted, the panel edits them.
  - A draft belongs to the text it was made on: any change of that file's text other than its own Insert (typing,
    **Start from defaults**, an upload, an insert from the model browser) discards it, and the status line says "Draft
    discarded: the text changed". Each file keeps its own draft when you switch tabs.
  - A key that its object has again further on: the client reads only the last one. With the cursor on an earlier one
    the panel says so and its inputs edit the last. **Remove** takes out every occurrence, so the ignored one does not
    come back.
  - A key that is not set says so, with its default and **Add**. **Remove** takes out an optional key (the client then
    uses the default) or an item. **Up to** goes to the enclosing object or list. A key the client does not know says so.
  - Go to, Add, Add item and Up select the value in the text and scroll to it without taking the focus from the panel.
    When the pressed button goes away with the change, the focus goes to the panel's heading.
  - With a syntax error (or no text) the panel still shows where the cursor is and its explanation when it can (the text
    is read up to the error); the inputs are off until the syntax is fixed.
  - Keyboard: **Tab** from the text goes to the panel's first control, **Shift+Tab** back. The panel announces nothing
    while you type or move the cursor (no live region); only a change that could not be made is announced.

- **Not in this file**, under the Setting panel (so Tab from the text still goes to the panel first): every setting the
  client knows that the file does not have, for an older file made before the client gained them. An absent object is
  listed alone, not what is under it; settings inside list items and map entries are not listed, nor an optional one
  without a default (`auth.oidc` with password login). A file from **Start from defaults** has none. It is not a
  warning: the client uses its default for each. Each entry shows its default, or "needs your input" for a required
  setting without one (`auth.oidc.issuer`) or a default the client would not take there, with **Go to** (the panel shows
  its object) and **Add**: a default is written as the panel's Add writes it, else Add opens a draft. **Add all with defaults** writes every default the client takes, each checked
  against the text as the ones before it left it, as one change, and the status line names what was added and what is
  left for you. A default written into the file no longer follows a later change of the client's default. After an
  upload the status line says how many settings the file does not have; the upload itself changes nothing.

  The settings and their explanations are in `src/configurator/settings.ts`; tests check that every key in the default,
  shipped and documented files is one of them, that every key the parsers read is one, and that each setting written
  into the default file is read by the client without a warning.
- **Models**: the repository's own models are built in (`src/configurator/builtinModels.json`). Upload your content model
  files (`.xml`, several at once; a file that is not a content model says so and the others load), or **Read from
  repository**, which reads every type and aspect with the session of the client signed in on the same address (sign in to
  the client first; the configurator has no login of its own). The same class in two sources is taken from an uploaded
  file first, then the repository, then the built-in models.
- **Model browser**: filter the loaded types and aspects, choose one to see its properties and associations, the
  inherited ones included, and copy their names, or insert them where the text cursor is in the file of the open tab.
  A line above the browser says where that is ("Inserts into listings.columns (properties) of app.config.json"), or
  that the place takes no model names. Each type, aspect, property and peer association gets an insert button for the
  nearest place around the cursor that takes that kind of name, named for its target; a kind the place does not take
  gets none.
  - A setting of one name (a column's `property`, a facet's `field`, a group property's `name`…): **Use here** sets it.
  - A list of names (`hidden`, `aspects.addable`, `listings.exclude.types` and `.aspects`, every `appliesTo`;
    `autoGroups.excludePrefixes` takes the class's prefix): **Add to …** appends it; a name already in the list shows
    "Already in the list".
  - A list of objects that each name a property: **Add as column** (`listings.columns`), **Add as indicator**
    (`listings.indicators`; on an aspect too, see below),
    **Add as facet** (`searchFacets`, a field facet), **Add as search field** and **Add as result column** (a search
    form's `fields` and `columns`), **Add to this group** (a forms group's `properties`). They open the draft, filled in:
    the name; in `app.config.json` a label in English from the model's title (the local name when it has none), the other
    languages empty with **Copy to all languages**; `appliesTo` with the aspect that defines the property, else the type
    chosen in the browser; `format: "date"` for a date column, the date range widget for a date search field, a check
    icon for a yes/no indicator; a search field's `id` from the local name. A property added to a forms group gets no
    label on purpose: without one the client shows the repository's own title of the property, in the user's language
    (then its name); a `label` there is only to override that title.
  - `listings.indicators` takes a property or an aspect: on an aspect (never a type), **Add as indicator** opens a draft
    of an indicator by aspect, with the aspect and its title as English label. An indicator has two forms, by property
    value (`property`, `values`) and by aspect (`aspect`, `label`, `icon`, `tone`): the draft of a new one (**Add item**)
    has a **Form** choice that switches between them, keeping `appliesTo` and `views`. The model check warns about an
    `aspect` that is not an aspect of the loaded models (a type there too).
  - The forms config with the cursor in `groups`: a type or aspect gives **Add as group**, a draft of a new group with
    the class's local name as `id`, its title as English label, `appliesTo` the class and its own properties.
  - The cursor anywhere in an item counts for the item's one list of names: in a group, outside its `properties`, a
    property goes into that group's `properties` and a class makes a new group. A search form has two lists (`fields` and
    `columns`), so put the cursor in the one you mean.
  - After an insert the inserted value is selected in the text, the status line says what went where, and the focus
    stays on the pressed button, or goes to the row's **Copy name** when the button is gone. A draft takes the focus to
    its heading.

Names checked: `searchFacets[].field` (field facets), `listings.columns[]` and `listings.indicators[]` (`property`,
`appliesTo`), `listings.exclude.types` and `.aspects`, `searchForms[]` (`appliesTo`, `fields[].property`, `columns[]`
`property` and `appliesTo`); in the forms config `groups[]` (`appliesTo`, `properties[].name`), `hidden`, `readOnlyAssociations`,
`autoGroups.excludePrefixes` (against the loaded namespace prefixes) and `aspects.addable`. Names without a prefix are
left to the client's own warnings. A name whose prefix is known but whose namespace has no loaded class cannot be checked
and gives no warning: the repository's lists leave out the system model, so `sys:hidden` or `sys:locale` pass unchecked.

- **Preview**, between the files and the models: **Show preview** opens the real client in a frame, running on the two
  texts as they are in the configurator, not on the files of the development server. It follows each change a moment
  after the typing stops (about half a second): the frame reloads at the page it shows, so a folder you went to stays.
  An empty text is `{}`, the client's defaults. While a text is not valid JSON the preview keeps its last valid text and
  says so ("Preview shows the last valid text of …"). **Reload preview** reloads it by hand; **Desktop** and **Phone**
  (390 pixels wide) switch its width, for the client's phone layout. The client in the frame starts at its login page:
  sign in inside it, or in the client in another tab, to see the repository. `theme.css` and every other file come from
  the development server as always: the preview cannot show a file the texts only name (a `logoUrl` the development
  server does not serve), nor anything of the production container (nginx).
  The texts are handed over in this tab's session storage (keys `armanium-preview-draft:app.config.json` and
  `…forms.config.json`): the client reads them only in the development server and only when it is framed, so the
  client opened on its own, and every production build, ignores them (`scripts/check-dist.mjs` fails a build that
  contains the key). They are removed when the preview is hidden, when the page is left, and when the configurator
  starts.
- **Theme colours**: with the cursor on `theme`, the Setting panel has **Colours**, a colour picker per colour token of
  the core styles (read from `:root` in `src/core/styles/app.css` when the configurator is built, so a new token shows
  up by itself): the common ones (`--header-bg`, `--header-text`, `--primary`, `--primary-text`, `--primary-soft`,
  `--bg`, `--surface`, `--text`, `--muted`, `--border`), the others under **More colours**. Each row shows the value in
  the text, or "default #1565c0" when the token is not set; picking a colour writes it into `theme` as lower-case
  `#rrggbb` through the same check as every other write, and **Remove** takes the key out (back to the default). The
  picker writes while it is dragged; the checks and the preview wait until the text settles. With the cursor on one
  entry (`theme.--x`) a picker sits beside its text field when the value is a hex colour or the token is a known colour
  token. A value such as `rgb(…)`, a colour name or `var(…)` stays as it is in the text field; for a known token the
  picker beside it starts from the token's default, and picking writes `#rrggbb` over the value. An unknown token with
  such a value has the text field only. These are tokens (CSS custom properties), not arbitrary CSS: other CSS belongs in `theme.css`
  (FORK-GUIDE.md, "Theming").

Nothing is stored: no browser storage other than the preview's drafts while it is shown (in this tab only, see
Preview), no cookies or address changes; a reload starts with empty files and the built-in models only.

Regenerate the built-in models after a repository upgrade, against a repository without extra modules (any user may
read the model; only namespaces under `http://www.alfresco.org/model/` are kept, except optional modules listed in the
script's `OPTIONAL_MODULES`, such as the ONLYOFFICE plugin's `od`):

```sh
cd client-next
ALFRESCO_URL=http://localhost:8080/alfresco ALFRESCO_USER=<user> ALFRESCO_PASSWORD=<password> node scripts/builtin-models.mjs
```

## How the files are loaded

At start, before the first screen is drawn (`loadConfig` in `client-next/src/core/config/config.ts`, called from `client-next/src/main.tsx`):

1. The client fetches `app.config.json` from the app base path, with `cache: 'no-cache'` (the browser asks the server whether the file changed).
2. The answer is validated field by field (`parseConfig`). Then the theme is applied to `<html>` and the browser tab title is set to `appName`.
3. The client fetches the file named by `formsConfig` the same way and validates it (`parseFormsConfig`).
4. The app is drawn.

The files are read once per page load. Reload the page after a change.

| Situation | What happens |
|-----------|--------------|
| `app.config.json` cannot be fetched (network error), is not valid JSON, or the server answers with an error status | `console.warn`; all defaults are used. The app still starts. |
| `app.config.json` is JSON but not an object | `console.warn`; all defaults are used |
| A key is invalid | `console.warn` naming the key; that key gets its default; the others are used |
| A key is missing | Its default, without a warning |
| The forms config file is missing, cannot be read, or is not valid JSON | `console.warn`; the built-in forms config is used (it equals the shipped `forms.config.json`) |
| The forms config is JSON but not an object | `console.warn`; the built-in forms config is used |
| An entry of the forms config is invalid | `console.warn`; the entry is dropped; the rest is used |

Warnings are written to the browser console only. The app shows nothing about them.

In the container, nginx answers a path it has no file for with `index.html` (the single-page-app fallback in `nginx.conf.template`).
A missing config file therefore comes back as HTML, which is not JSON, so it is handled as "not valid JSON" above.

## How the files are mounted

The image serves `/usr/share/nginx/html`. It contains the shipped defaults from `client-next/public/`:
`app.config.json`, `forms.config.json`, `forms.config.sample.json` and `theme.css`.
Mount your files read-only over them, or add files next to them:

| Mount over | When |
|------------|------|
| `/usr/share/nginx/html/app.config.json` | Always, for your `app.config.json` |
| `/usr/share/nginx/html/forms.config.json` | When `formsConfig` is the default name |
| `/usr/share/nginx/html/<name>.json` | When `formsConfig` names another file (a path with folders needs the folders in the mount path too) |
| `/usr/share/nginx/html/theme.css` | For your `theme.css` |
| `/usr/share/nginx/html/favicon.svg`, `favicon.png` (32 × 32), `apple-touch-icon.png` (180 × 180) | For your own browser tab icon; replace all three |
| `/usr/share/nginx/html/<logo file>` | For `logoUrl` |

```yaml
volumes:
  - ./deploy/app.config.json:/usr/share/nginx/html/app.config.json:ro
  - ./deploy/forms.config.json:/usr/share/nginx/html/forms.config.json:ro
```

nginx sends `Cache-Control: no-cache` for `/app.config.json`, `/forms.config.json` and `/theme.css`.
A forms config with another name has no such header, but the client asks the server whether it changed on every load.

When the app is served under a sub-path (`BASE_PATH`, for example `/client/`), all these files are fetched from under that path.
The mount paths do not change.
