import { BUILT_IN_FIELDS, DEFAULT_CONFIG, DEFAULT_FACET_SIZE, INDICATOR_ICONS, INDICATOR_TONES, INDICATOR_VIEWS, LISTING_VIEWS, MAX_FACET_SIZE } from '../core/config/config';
import { DEFAULT_EXCLUDE_PREFIXES, DEFAULT_FORMS_CONFIG, VALIDATORS, WIDGETS } from '../core/forms/formsConfig';
import { SUPPORTED_LANGUAGES } from '../core/i18n/languages';
import { KINDS, OP } from '../core/searchForms/parse';
import type { Path } from './jsonText';
import { APP_FILE, type ConfigFile, type RefKind } from './references';

/** The kind of a setting's value, which decides its input in the setting panel. */
export type Kind =
  | { type: 'text' | 'url'; nullable?: true }
  | { type: 'number'; nullable?: true; integer?: true; min?: number; max?: number }
  | { type: 'boolean' }
  /** One of `values`. */
  | { type: 'enum'; values: readonly string[] }
  /** Several of `values`. */
  | { type: 'enums'; values: readonly string[] }
  | { type: 'texts' }
  /** A text per language (`LocalText`). */
  | { type: 'localText' }
  | { type: 'model'; expect: RefKind }
  | { type: 'models'; expect: RefKind }
  /** An object with the settings under it; `objects`: a list of them (the item is the pattern with `[]`). */
  | { type: 'object' | 'objects' }
  /** An object with keys of your own; each entry is the pattern with `.*`. */
  | { type: 'map' };

export interface Setting {
  kind: Kind;
  /** What it does in the client, its constraints; plain English for the panel. */
  help: string;
  /** In the file's form, what the client uses when the key is absent; undefined: nothing (or required). */
  default?: unknown;
  /** Needed in its object or item: the parser drops or refuses it without the key. */
  required?: true;
  /** Optional, but nearly always set: a new item's draft asks for it too. */
  featured?: true;
  /** One of: each value once among the items of its list (a new item gets the first one not used yet). */
  unique?: true;
  /** A value the client accepts without a warning (the tests write it into the default document). */
  example: unknown;
  /**
   * An object that comes in one of several shapes: by name, the keys only that shape has, the one that marks it first
   * (`required` holds within its shape). A new one starts in the first shape.
   */
  shapes?: Record<string, string[]>;
}

export type Catalogue = Record<string, Setting>;

const LANGS = 'a text per language: one or more of ' + SUPPORTED_LANGUAGES.join(', ');
const label = (what: string, example: unknown = { en: 'Author', sv: 'Författare' }): Setting =>
  ({ kind: { type: 'localText' }, help: `${what}; ${LANGS}. A language without a text uses another language's.`, example });

/** `property`, `label`, `appliesTo`, `views` and `format` of a listing column (also a search form's columns). */
function columns(at: string, where: string): Catalogue {
  return {
    [at]: { kind: { type: 'objects' }, default: [], help: `${where}, in this order. An invalid entry, or a second one for the same property, is dropped with a warning.`, example: [{ property: 'cm:author' }] },
    [`${at}[]`]: { kind: { type: 'object' }, help: 'One property column.', example: { property: 'cm:creator', label: { en: 'Creator' } } },
    [`${at}[].property`]: { kind: { type: 'model', expect: 'property' }, required: true, help: 'The property shown, as a prefixed name (prefix:name). cm:name, cm:created, cm:creator, cm:modified and cm:modifier come from the node itself; any other must be in the node\'s properties of a folder listing, else the cell stays empty.', example: 'cm:title' },
    [`${at}[].label`]: { ...label('The column heading, or the label before the value on a card. Without it: the property name'), featured: true, example: { en: 'Title', sv: 'Titel' } },
    [`${at}[].appliesTo`]: { kind: { type: 'models', expect: 'class' }, help: 'Types and aspects by exact name (a subtype does not match its parent). A node it does not apply to gets an empty cell. Without it: every node. Invalid names are dropped with a warning; with none left the whole entry is dropped.', example: ['cm:content', 'cm:titled'] },
    [`${at}[].views`]: { kind: { type: 'enums', values: LISTING_VIEWS }, default: ['list'], featured: true, help: 'Where it shows: list (a column, on a phone a line under the name), grid (a line on the card), preview (a line in the large preview\'s caption). Not used in a search form\'s columns. Unknown names are dropped with a warning.', example: ['list', 'grid'] },
    [`${at}[].format`]: { kind: { type: 'enum', values: ['date'] }, help: '"date": a date-time value shows as the day only, as the repository stores it. Without it: date and time in the viewer\'s time zone, Yes/No, numbers in the language\'s format, lists joined with ", ".', example: 'date' },
  };
}

const app: Catalogue = {
  '': { kind: { type: 'object' }, help: 'app.config.json, read by the client at start. Every key is optional: a missing key gets its default without a warning, an unusable one its default with a warning, and an unknown key is ignored.', example: {} },
  appName: { kind: { type: 'text' }, default: DEFAULT_CONFIG.appName, help: 'The name in the header, the login heading and the browser tab title ("<page> – <appName>"). A non-empty text; trimmed.', example: 'Archive' },
  logoText: { kind: { type: 'text' }, default: DEFAULT_CONFIG.logoText, help: 'The text in the logo box of the header and the login page, when logoUrl is not set. A non-empty text; trimmed.', example: 'AR' },
  logoUrl: { kind: { type: 'url', nullable: true }, default: DEFAULT_CONFIG.logoUrl, help: 'An image in the logo box instead of logoText: relative to the app base path, or absolute. The URL is not checked. Empty: null, the logo text.', example: 'logo.svg' },
  languages: { kind: { type: 'enums', values: SUPPORTED_LANGUAGES }, default: DEFAULT_CONFIG.languages, help: 'The languages users can choose, in this order. One: no switcher; two: both side by side; more: a dropdown. Unsupported or repeated entries are dropped with a warning; nothing valid left: the default.', example: ['sv', 'en'] },
  defaultLanguage: { kind: { type: 'enum', values: SUPPORTED_LANGUAGES }, default: DEFAULT_CONFIG.defaultLanguage, help: 'The language used when none of the browser\'s preferred languages is configured and the user has not picked one. Must be one of languages; else "en" if listed, else the first of languages.', example: 'sv' },
  theme: { kind: { type: 'map' }, default: {}, help: 'CSS custom properties set on <html>, overriding the same tokens of theme.css and the core styles. Keys start with "--", values are texts; any other entry is dropped with a warning. Values are not checked: an invalid colour is ignored by the browser. Token names: FORK-GUIDE.md, "Theming".', example: { '--header-bg': '#003300' } },
  'theme.*': { kind: { type: 'text' }, help: 'The value of this CSS custom property, as CSS writes it (a colour, a length…).', example: '#224466' },
  searchFacets: { kind: { type: 'objects' }, default: DEFAULT_CONFIG.searchFacets.map((f) => ({ type: f.kind })), help: 'The facets of the search page\'s Refine panel, in this order; [] for none. Not an array: the default, with a warning. An invalid entry is dropped with a warning.', example: [{ type: 'creator', size: 3 }] },
  'searchFacets[]': { kind: { type: 'object' }, help: 'One facet: a built-in one by its type, or a field facet on any indexed property.', example: { type: 'field', field: 'cm:author', label: { en: 'Author', sv: 'Författare' }, size: 10 } },
  'searchFacets[].type': { kind: { type: 'enum', values: [...Object.keys(BUILT_IN_FIELDS), 'field'] }, required: true, unique: true, help: 'Which facet: a built-in one (each may be listed once), or "field" with field and label.', example: 'field' },
  'searchFacets[].size': { kind: { type: 'number', integer: true, min: 1, max: MAX_FACET_SIZE }, default: DEFAULT_FACET_SIZE, help: `How many values show before "Show more": a whole number from 1 to ${MAX_FACET_SIZE}.`, example: 7 },
  'searchFacets[].field': { kind: { type: 'model', expect: 'property' }, featured: true, help: 'Only for type "field", where it is required: the indexed property the facet counts and filters on, as the search writes it (letters, digits, _, ., -, at most one prefix:). Also the facet\'s id: it must be unique.', example: 'cm:publisher' },
  'searchFacets[].label': { ...label('Only for type "field", where it is required: the facet\'s heading', { en: 'Publisher' }), featured: true },
  formsConfig: { kind: { type: 'text' }, default: DEFAULT_CONFIG.formsConfig, help: 'The forms config file loaded after this one, relative to the app base: letters, digits, _, -, with . or / between parts, ending in .json. A URL, an absolute path or .. is refused with a warning.', example: 'forms.config.sample.json' },
  onlineEdit: { kind: { type: 'object' }, default: DEFAULT_CONFIG.onlineEdit, help: 'Online editing with the repository\'s OnlyOffice plugin. Needs enabled: anything else (also {}) is refused with a warning.', example: { enabled: true } },
  'onlineEdit.enabled': { kind: { type: 'boolean' }, required: true, default: DEFAULT_CONFIG.onlineEdit.enabled, help: 'On: Edit online, Convert format, Download as and Create > Document, Spreadsheet, Presentation, PDF form, when the plugin knows the format. Off: the plugin is never called.', example: true },
  sites: { kind: { type: 'object' }, default: DEFAULT_CONFIG.sites, help: 'Site administration. {} keeps the default; anything else is refused with a warning.', example: { createGroup: 'GROUP_SITE_CREATORS' } },
  'sites.createGroup': { kind: { type: 'text', nullable: true }, default: DEFAULT_CONFIG.sites.createGroup, help: 'The group whose members are offered Create site (GROUP_ is added when left out); a repository administrator is offered it too. Empty or null: nobody. The repository itself lets anyone create a site: this is the client\'s choice.', example: 'GROUP_SITE_CREATORS' },
  roots: { kind: { type: 'object' }, default: DEFAULT_CONFIG.roots, help: 'The Shared Files and My Files rows above the sites list. Anything but an object is refused with a warning.', example: { myFiles: false } },
  'roots.sharedFiles': { kind: { type: 'boolean' }, default: DEFAULT_CONFIG.roots.sharedFiles, help: 'The repository\'s Shared folder: browse, search scope, destination of Copy, Move and Restore. Off: never requested.', example: false },
  'roots.myFiles': { kind: { type: 'boolean' }, default: DEFAULT_CONFIG.roots.myFiles, help: 'The user\'s home folder, used like Shared Files. Off: never requested.', example: false },
  auth: { kind: { type: 'object' }, default: DEFAULT_CONFIG.auth, help: 'How users sign in. Anything else than { "type": "basic" } or a usable { "type": "oidc", "oidc": {…} } is refused with a warning, and password login is used.', example: { type: 'oidc', oidc: { issuer: 'https://idp.example.com/realms/acme', clientId: 'my-client-id' } } },
  'auth.type': { kind: { type: 'enum', values: ['basic', 'oidc'] }, required: true, default: 'basic', help: '"basic": the username and password form. "oidc": one button, Sign in with single sign-on, and no password form (needs oidc with issuer and clientId).', example: 'oidc' },
  'auth.oidc': { kind: { type: 'object' }, help: 'The OpenID Connect provider, for type "oidc". Without a valid issuer and clientId the whole auth block is refused.', example: { issuer: 'https://login.example.com', clientId: 'client' } },
  'auth.oidc.issuer': { kind: { type: 'url' }, required: true, help: 'The provider\'s issuer: an https URL (http only for localhost and 127.0.0.1), without a trailing slash, exactly as the provider and the repository know it. The client reads <issuer>/.well-known/openid-configuration.', example: 'https://idp.example.com/realms/other' },
  'auth.oidc.clientId': { kind: { type: 'text' }, required: true, help: 'The id of the client registered with the provider (a public client, no secret). Non-empty; trimmed.', example: 'other-client' },
  'auth.oidc.scope': { kind: { type: 'text' }, default: 'openid profile email', help: 'The scopes requested at sign-in. Non-empty; trimmed. Another value: the default, with a warning.', example: 'openid profile' },
  'auth.oidc.logout': { kind: { type: 'enum', values: ['local', 'idp'] }, default: 'local', help: '"local": logout ends the Alfresco session only. "idp": it ends the provider\'s session too.', example: 'idp' },
  listings: { kind: { type: 'object' }, default: DEFAULT_CONFIG.listings, help: 'Property columns and status indicators of the browse listings (and the search page\'s table view), and nodes left out. Anything but an object is refused with a warning.', example: { exclude: { types: ['cm:thumbnail'] } } },
  ...columns('listings.columns', 'Properties shown in the browse listings and the search page\'s table view'),
  'listings.indicators': { kind: { type: 'objects' }, default: [], help: 'Status indicators: an icon or a short text chosen by the value of a property, or shown when a node has an aspect. Give each its own icon or text: colour alone is not enough (WCAG 1.4.1). An invalid entry, or a second one for the same property or the same aspect, is dropped with a warning.', example: [{ property: 'cm:versionLabel', values: { '1.0': { label: { en: 'First' } } } }, { aspect: 'cm:versionable', label: { en: 'Versioned' }, icon: 'clock', tone: 'info' }] },
  'listings.indicators[]': {
    kind: { type: 'object' },
    help: 'One indicator, in one of two forms: by property value (property and values), or by aspect (aspect and label, with icon and tone). An entry with both property and aspect, or neither, is dropped with a warning.',
    example: { property: 'cm:autoVersion', values: { true: { label: { en: 'Versioned' }, icon: 'check', tone: 'success' } } },
    shapes: { 'by property value': ['property', 'values'], 'by aspect': ['aspect', 'label', 'icon', 'tone'] },
  },
  'listings.indicators[].property': { kind: { type: 'model', expect: 'property' }, required: true, help: 'By property value: the property whose value picks the indicator, as a prefixed name (prefix:name).', example: 'cm:initialVersion' },
  'listings.indicators[].appliesTo': { kind: { type: 'models', expect: 'class' }, help: 'Types and aspects by exact name. Without it: every node. Invalid names are dropped with a warning; with none left the whole entry is dropped.', example: ['cm:versionable'] },
  'listings.indicators[].views': { kind: { type: 'enums', values: INDICATOR_VIEWS }, default: ['list'], featured: true, help: 'Where it shows: list (a column right of the type icon), grid (beside the badges on the card), preview (beside the name in the caption), details (under the name in the details panel of the selected node, on the browse, search and document pages). Unknown names are dropped with a warning.', example: ['list', 'details'] },
  'listings.indicators[].values': { kind: { type: 'map' }, required: true, help: 'By property value: what to show per property value, by the value as text (true/false for a boolean). A value without an entry shows nothing; for a multi-valued property, the first value that has one. With no usable entry the indicator is dropped.', example: { false: { label: { en: 'Not versioned' }, icon: 'cross' } } },
  'listings.indicators[].values.*': { kind: { type: 'object' }, help: 'What to show for this value: an entry without label is dropped with a warning.', example: { label: { en: 'Yes' }, icon: 'star' } },
  'listings.indicators[].values.*.label': { ...label('The text of the chip, or the text alternative and tooltip of the icon'), required: true, example: { en: 'Approved', sv: 'Godkänd' } },
  'listings.indicators[].values.*.icon': { kind: { type: 'enum', values: INDICATOR_ICONS }, featured: true, help: 'An icon instead of the text chip. Another value is ignored with a warning.', example: 'flag' },
  'listings.indicators[].values.*.tone': { kind: { type: 'enum', values: INDICATOR_TONES }, default: 'neutral', featured: true, help: 'The colour pair, from the theme tokens --indicator-<tone>-text and --indicator-<tone>-bg.', example: 'warning' },
  'listings.indicators[].aspect': { kind: { type: 'model', expect: 'aspect' }, required: true, help: 'By aspect: the indicator shows for a node that has this aspect, as a prefixed name (prefix:name). Exact: there is no model lookup, so an aspect that inherits from it does not count. Needs label.', example: 'cm:titled' },
  'listings.indicators[].label': { ...label('By aspect: the text of the chip, or the text alternative and tooltip of the icon'), required: true, example: { en: 'Shared externally', sv: 'Delad externt' } },
  'listings.indicators[].icon': { kind: { type: 'enum', values: INDICATOR_ICONS }, featured: true, help: 'By aspect: an icon instead of the text chip. Another value is ignored with a warning.', example: 'flag' },
  'listings.indicators[].tone': { kind: { type: 'enum', values: INDICATOR_TONES }, default: 'neutral', featured: true, help: 'By aspect: the colour pair, from the theme tokens --indicator-<tone>-text and --indicator-<tone>-bg.', example: 'warning' },
  'listings.exclude': { kind: { type: 'object' }, default: DEFAULT_CONFIG.listings.exclude, help: 'Nodes left out of the browse listings, the folder trees, the association picker and every search. A display filter, not access control. Anything but an object is ignored with a warning.', example: { aspects: ['cm:workingcopy'] } },
  'listings.exclude.types': { kind: { type: 'models', expect: 'type' }, default: [], help: 'A node whose type is exactly one of these is not listed (a subtype is not: list it too). Prefixed names; others are dropped with a warning.', example: ['cm:thumbnail'] },
  'listings.exclude.aspects': { kind: { type: 'models', expect: 'aspect' }, default: [], help: 'A node that has one of these aspects is not listed. Prefixed names; others are dropped with a warning.', example: ['cm:workingcopy'] },
  classification: { kind: { type: 'object' }, default: DEFAULT_CONFIG.classification, help: 'The Tags and Categories parts of the Properties tab. Anything but an object is refused with a warning.', example: { categories: false } },
  'classification.tags': { kind: { type: 'boolean' }, default: DEFAULT_CONFIG.classification.tags, help: 'Show, add and remove the node\'s tags; each tag links to a search for it; the Filter section\'s Tag field. Off: tags are never requested, and tag in a search URL is ignored.', example: false },
  'classification.categories': { kind: { type: 'boolean' }, default: DEFAULT_CONFIG.classification.categories, help: 'Show, add and remove the node\'s categories; the category tree in the Filter section and the search\'s Refine panel. Off: categories are never requested, and category in a search URL is ignored.', example: false },
  rules: { kind: { type: 'object' }, default: DEFAULT_CONFIG.rules, help: 'Folder rules. Needs enabled: anything else (also {}) is refused with a warning.', example: { enabled: false } },
  'rules.enabled': { kind: { type: 'boolean' }, required: true, default: DEFAULT_CONFIG.rules.enabled, help: 'On: the folder panel\'s Rules tab and the rules indicator of folders in the browse listing. Off: neither, and the rule web scripts are never called.', example: false },
  upload: { kind: { type: 'object' }, default: { exclude: [], maxSizeMb: null }, help: 'Files refused before they are uploaded, a convenience in the client and not a security control. Anything but an object is refused with a warning.', example: { maxSizeMb: 50 } },
  'upload.exclude': { kind: { type: 'texts' }, default: [], help: 'A new file whose name matches an entry is not uploaded, ignoring letter case: an entry starting with "." matches a name ending with it (.exe), any other the whole name (thumbs.db). No patterns or wildcards. Not applied to Upload new version.', example: ['.exe', 'thumbs.db'] },
  'upload.maxSizeMb': { kind: { type: 'number', nullable: true, min: 0 }, default: null, help: 'A file larger than this many megabytes (1 MB = 1024 × 1024 bytes) is not uploaded: new files, Upload new version and Check in. A positive number; empty: null, no limit. The repository may have a lower limit of its own.', example: 100 },
  searchForms: { kind: { type: 'objects' }, default: [], help: 'Advanced search forms for the repository\'s own types, after the built-in Documents and Folders forms. A form that cannot work is dropped with a warning; an id used twice keeps the first.', example: [] },
  'searchForms[]': { kind: { type: 'object' }, help: 'One search form. Every form starts with a Text field (the words of the search), which is not configured.', example: { id: 'case', label: { en: 'Case folders' }, kind: 'folders', appliesTo: ['cm:folder'], fields: [{ id: 'name', property: 'cm:name', label: { en: 'Name' } }] } },
  'searchForms[].id': { kind: { type: 'text' }, required: true, help: 'The form\'s id, in the URL as form=<id>: letters, digits, _ and -. Not used by another form (content and folder are taken).', example: 'contracts' },
  'searchForms[].label': { ...label('The form\'s name in the Search for list'), required: true, example: { en: 'Contracts' } },
  'searchForms[].title': { ...label('The heading of the form. Without it: the label'), example: { en: 'Find contracts' } },
  'searchForms[].lead': { ...label('The text above the fields. Without it: none'), example: { en: 'Search by any field.' } },
  'searchForms[].kind': { kind: { type: 'enum', values: KINDS }, default: 'documents', featured: true, help: 'What the hits are: a form of folders finds only folders.', example: 'documents' },
  'searchForms[].appliesTo': { kind: { type: 'models', expect: 'type' }, required: true, help: 'The types searched (TYPE:), subtypes included: prefixed type names, at least one. A name that is not prefixed drops the whole form (it would widen the search).', example: ['cm:content'] },
  'searchForms[].fields': { kind: { type: 'objects' }, required: true, help: 'The fields, in this order; at least one valid field.', example: [{ id: 'title', property: 'cm:title', label: { en: 'Title' } }] },
  'searchForms[].fields[]': { kind: { type: 'object' }, help: 'One field of the form.', example: { id: 'status', property: 'cm:name', widget: 'select', label: { en: 'Status' }, options: [{ value: 'open', label: { en: 'Open' }, terms: ['Open'] }] } },
  'searchForms[].fields[].id': { kind: { type: 'text' }, required: true, help: 'In the URL as sf.<id>: letters, digits, _ and -; unique in the form. Switching forms keeps the values of fields with the same id.', example: 'state' },
  'searchForms[].fields[].property': { kind: { type: 'model', expect: 'property' }, required: true, help: 'The property searched, as a prefixed name; it must be indexed.', example: 'cm:description' },
  'searchForms[].fields[].label': { ...label('The field\'s label'), required: true, example: { en: 'State' } },
  'searchForms[].fields[].widget': { kind: { type: 'enum', values: Object.keys(OP) }, default: 'text', featured: true, help: '"text": contains (the value with * around it unless the user typed * or ?); "dateRange": a from and to day, inclusive; "select": one of options.', example: 'select' },
  'searchForms[].fields[].options': { kind: { type: 'objects' }, help: 'The choices of a "select" field, where they are required (only a select field has options). The text "mimetypes" instead of a list: the file formats of the built-in file type field.', example: [{ value: 'closed', label: { en: 'Closed' }, terms: ['Closed', 'Archived'] }] },
  'searchForms[].fields[].options[]': { kind: { type: 'object' }, help: 'One choice.', example: { value: 'held', label: { en: 'On hold' }, terms: ['OnHold'] } },
  'searchForms[].fields[].options[].value': { kind: { type: 'text' }, required: true, help: 'What the URL keeps: letters, digits, _ and -; unique in the field.', example: 'draft' },
  'searchForms[].fields[].options[].label': { ...label('The choice as shown'), required: true, example: { en: 'Draft' } },
  'searchForms[].fields[].options[].terms': { kind: { type: 'texts' }, required: true, help: 'The property values the choice matches (any of them); at least one.', example: ['Draft', 'New'] },
  ...columns('searchForms[].columns', 'The property columns of the table view of this form\'s hits, instead of listings.columns'),
};
// A form's columns have no default of their own: absent, the listings.columns apply.
delete app['searchForms[].columns'].default;

const forms: Catalogue = {
  '': { kind: { type: 'object' }, help: 'forms.config.json: the property groups of the Properties tab, hidden properties, read-only associations, automatic groups and addable aspects. A missing key gets its default; an invalid entry is dropped with a warning.', example: {} },
  groups: { kind: { type: 'objects' }, default: DEFAULT_FORMS_CONFIG.groups, help: 'The groups, in this order; [] for no configured groups. A group shows for a node with any type (subtypes included) or aspect in its appliesTo.', example: [] },
  'groups[]': { kind: { type: 'object' }, help: 'One group of properties. Without id, a non-empty appliesTo or properties it is dropped with a warning.', example: { id: 'dublin', label: { en: 'Dublin Core' }, appliesTo: ['cm:dublincore'], properties: [{ name: 'cm:publisher' }] } },
  'groups[].id': { kind: { type: 'text' }, required: true, help: 'Unique; also the heading when there is no label.', example: 'extra' },
  'groups[].label': { ...label('The heading', { en: 'General', sv: 'Allmänt' }), featured: true },
  'groups[].appliesTo': { kind: { type: 'models', expect: 'class' }, required: true, help: 'Types (subtypes included) and aspects (exact name), prefixed; at least one.', example: ['cm:content'] },
  'groups[].properties': { kind: { type: 'objects' }, required: true, help: 'The properties, in this order. Each property shows once: in the first group that lists it.', example: [{ name: 'cm:author' }] },
  'groups[].properties[]': { kind: { type: 'object' }, help: 'One property of the group.', example: { name: 'cm:author', label: { en: 'Author' } } },
  'groups[].properties[].name': { kind: { type: 'model', expect: 'property' }, required: true, help: 'The property, as a prefixed name (prefix:name).', example: 'cm:creator' },
  'groups[].properties[].label': { ...label('The label. Without it: the repository\'s title in the UI language, else the name', { en: 'Writer' }), featured: true },
  'groups[].properties[].readOnly': { kind: { type: 'boolean' }, default: false, help: 'true: shown, never editable or sent (values written by code or workflows).', example: true },
  'groups[].properties[].widget': { kind: { type: 'enum', values: WIDGETS }, help: '"textarea": a multi-line text field.', example: 'textarea' },
  'groups[].properties[].options': { kind: { type: 'map' }, help: 'Labels of the values of a LIST constraint (the API has none), per value. Without one the raw value shows.', example: { Draft: { en: 'Draft', sv: 'Utkast' } } },
  'groups[].properties[].options.*': label('The label of this value'),
  'groups[].properties[].pattern': { kind: { type: 'text' }, help: 'A regular expression (JavaScript) the whole value must match, like D-[0-9]+.', example: 'D-[0-9]+' },
  'groups[].properties[].patternMessage': label('The message when pattern fails. Without it: a general one', { en: 'Use D- and digits.' }),
  'groups[].properties[].min': { kind: { type: 'number' }, help: 'The smallest number allowed (numeric data types).', example: 1 },
  'groups[].properties[].max': { kind: { type: 'number' }, help: 'The largest number allowed (numeric data types).', example: 99 },
  'groups[].properties[].minLength': { kind: { type: 'number', integer: true, min: 0 }, help: 'The shortest text allowed: a whole number of 0 or more.', example: 3 },
  'groups[].properties[].maxLength': { kind: { type: 'number', integer: true, min: 0 }, help: 'The longest text allowed: a whole number of 0 or more.', example: 12 },
  'groups[].properties[].validator': { kind: { type: 'enum', values: VALIDATORS }, help: 'A built-in check: "email" (name@example.com) or "digits" (digits only).', example: 'digits' },
  hidden: { kind: { type: 'models', expect: 'member' }, default: DEFAULT_FORMS_CONFIG.hidden, help: 'Properties and peer associations (prefixed names) that are never shown, associations also not in "Linked from".', example: ['cm:author'] },
  readOnlyAssociations: { kind: { type: 'models', expect: 'association' }, default: DEFAULT_FORMS_CONFIG.readOnlyAssociations, help: 'Peer associations (prefixed names) shown without Add and Remove (written by code or workflows). One the model marks protected is read-only without it.', example: ['cm:references'] },
  autoGroups: { kind: { type: 'object' }, default: DEFAULT_FORMS_CONFIG.autoGroups, help: 'Each type or aspect of a node that no applying group names gets a group of its own properties, headed by its repository title.', example: { excludePrefixes: ['sys'] } },
  'autoGroups.excludePrefixes': { kind: { type: 'models', expect: 'prefix' }, default: DEFAULT_EXCLUDE_PREFIXES, help: 'Namespace prefixes that get no automatic group. The default lists the repository\'s own namespaces, so stock nodes show no technical groups.', example: ['sys', 'cm'] },
  aspects: { kind: { type: 'object' }, default: DEFAULT_FORMS_CONFIG.aspects, help: 'Aspects users may add and remove.', example: { addable: ['cm:dublincore'] } },
  'aspects.addable': { kind: { type: 'models', expect: 'aspect' }, default: DEFAULT_FORMS_CONFIG.aspects.addable, help: 'Aspects users may add and remove with Manage aspects; [] hides the action.', example: ['cm:dublincore', 'cm:effectivity'] },
};

export const CATALOGUES: Record<ConfigFile, Catalogue> = { [APP_FILE]: app, 'forms.config.json': forms };

const join = (pattern: string, key: string) => (pattern ? `${pattern}.${key}` : key);

/**
 * The setting for a path of the file: an array index is `[]`, a key of a map `*`. An item of a list of plain values
 * (texts, model names) is its list. Null when some key on the way is not a setting.
 */
export function lookup(catalogue: Catalogue, path: Path): { pattern: string; path: Path } | null {
  let pattern = '';
  for (let i = 0; i < path.length; i++) {
    const segment = path[i];
    const kind = catalogue[pattern].kind.type;
    if (typeof segment === 'number') {
      if (kind === 'objects') pattern += '[]';
      else if (kind === 'texts' || kind === 'models' || kind === 'enums') return { pattern, path: path.slice(0, i) };
      else return null;
    } else if (kind === 'localText') {
      return { pattern, path: path.slice(0, i) };
    } else if (kind === 'map') {
      pattern = join(pattern, '*');
    } else if (kind === 'object' && catalogue[join(pattern, segment)]) {
      pattern = join(pattern, segment);
    } else {
      return null;
    }
  }
  return { pattern, path };
}

/** The settings right under an object (`a.b`), an item (`a[]`) or a map (`a.*`), by key. */
export function children(catalogue: Catalogue, pattern: string): [string, string][] {
  const prefix = pattern ? `${pattern}.` : '';
  return Object.keys(catalogue)
    .filter((p) => p.startsWith(prefix) && p !== pattern && !/[.[]/.test(p.slice(prefix.length)))
    .map((p) => [p.slice(prefix.length), p]);
}

/** The value the panel adds for a setting that is not set: its default, else empty, with the keys an object needs. */
export function initial(catalogue: Catalogue, pattern: string): unknown {
  const s = catalogue[pattern];
  if (s.default !== undefined) return structuredClone(s.default);
  switch (s.kind.type) {
    case 'text': case 'url': return s.kind.nullable ? null : '';
    case 'model': return '';
    case 'number': return s.kind.nullable ? null : 0;
    case 'boolean': return false;
    case 'enum': return s.kind.values[0];
    case 'enums': case 'texts': case 'models': case 'objects': return [];
    case 'localText': case 'map': return {};
    case 'object': {
      const others = otherShapes(catalogue, pattern, undefined);
      return Object.fromEntries(children(catalogue, pattern).filter(([k, p]) => catalogue[p].required && !others.includes(k)).map(([k, p]) => [k, initial(catalogue, p)]));
    }
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The shape of an object of `pattern`, as the client reads it: the first whose marking key it has, else the first with
 * any of its keys, else the first; undefined when it has no shapes.
 */
export function shapeOf(catalogue: Catalogue, pattern: string, value: unknown): string | undefined {
  const shapes = catalogue[pattern].shapes;
  if (!shapes) return undefined;
  const names = Object.keys(shapes);
  const has = (k: string) => isObject(value) && Object.hasOwn(value, k);
  return names.find((n) => has(shapes[n][0])) ?? names.find((n) => shapes[n].some(has)) ?? names[0];
}

/** The keys of the shapes the object is not in: neither asked for nor required. */
export function otherShapes(catalogue: Catalogue, pattern: string, value: unknown): string[] {
  const shape = shapeOf(catalogue, pattern, value);
  return Object.entries(catalogue[pattern].shapes ?? {}).filter(([n]) => n !== shape).flatMap(([, keys]) => keys);
}
