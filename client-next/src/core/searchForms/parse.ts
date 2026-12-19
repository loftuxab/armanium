import { isObject, localText, parseColumn, type ListingColumn, type Warn } from '../config/config';
import { MIMETYPE_OPTIONS, type SearchFormField, type SearchFormOp, type SearchFormOption, type SearchFormProfile, type SearchFormWidget } from './config';

// Ids end up in the URL (`form=<id>`, `sf.<id>=`).
const ID = /^[A-Za-z0-9][\w-]*$/;
// A prefixed property name as AFTS writes it (cm:name, cm:content.mimetype, acme:caseNumber).
const PROPERTY = /^[A-Za-z][\w-]*:[A-Za-z_][\w.-]*$/;
const TYPE_NAME = /^[A-Za-z][\w-]*:[A-Za-z_][\w.-]*$/;

/** What each widget asks of the property: text is searched with "contains", a range of dates, a pick of options. */
export const OP: Record<SearchFormWidget, SearchFormOp> = { text: 'contains', dateRange: 'range', select: 'in' };
export const KINDS = ['documents', 'folders'] as const;

function parseOptions(raw: unknown, at: string, warn: Warn): SearchFormOption[] | undefined {
  // The file formats of the built-in mimetype field, for a field of your own on `cm:content.mimetype`.
  if (raw === 'mimetypes') return MIMETYPE_OPTIONS;
  if (!Array.isArray(raw)) return warn(at, 'expected an array of { "value", "label", "terms" } or "mimetypes"'), undefined;
  const options: SearchFormOption[] = [];
  raw.forEach((o: unknown, i) => {
    const here = `${at}[${i}]`;
    const label = isObject(o) ? localText(o.label, `${here}.label`, warn) : undefined;
    if (!isObject(o) || typeof o.value !== 'string' || !ID.test(o.value) || !label) {
      return warn(here, 'needs "value" (letters, digits, _ and -) and "label" with a text per language');
    }
    if (options.some((x) => x.value === o.value)) return warn(here, `value "${o.value}" is there twice`);
    const terms = Array.isArray(o.terms) ? o.terms.filter((v): v is string => typeof v === 'string' && v.trim() !== '') : [];
    if (terms.length === 0) return warn(`${here}.terms`, 'needs an array of the property values the option matches');
    options.push({ value: o.value, label, terms });
  });
  return options;
}

function parseField(raw: unknown, at: string, warn: Warn): SearchFormField | null {
  if (!isObject(raw)) return warn(at, 'expected an object'), null;
  if (typeof raw.id !== 'string' || !ID.test(raw.id)) return warn(at, '"id" may hold letters, digits, _ and - only'), null;
  if (typeof raw.property !== 'string' || !PROPERTY.test(raw.property)) return warn(at, '"property" must be a prefixed name (prefix:name)'), null;
  const label = localText(raw.label, `${at}.label`, warn);
  if (!label) return warn(at, 'needs "label" with a text per language'), null;
  let widget: SearchFormWidget = 'text';
  if (raw.widget !== undefined) {
    if (raw.widget !== 'text' && raw.widget !== 'dateRange' && raw.widget !== 'select') {
      return warn(`${at}.widget`, 'expected "text", "dateRange" or "select"'), null;
    }
    widget = raw.widget;
  }
  const field: SearchFormField = { id: raw.id, property: raw.property, op: OP[widget], widget, label };
  if (widget === 'select') {
    const options = raw.options === undefined ? undefined : parseOptions(raw.options, `${at}.options`, warn);
    if (!options?.length) return warn(at, 'a "select" field needs "options"'), null;
    field.options = options;
  } else if (raw.options !== undefined) {
    warn(`${at}.options`, 'only a "select" field has options; ignored');
  }
  return field;
}

function parseColumns(raw: unknown, at: string, warn: Warn): ListingColumn[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) return warn(at, 'expected an array of columns, as in "listings.columns"'), undefined;
  const columns: ListingColumn[] = [];
  raw.forEach((e: unknown, i) => {
    const here = `${at}[${i}]`;
    const column = parseColumn(isObject(e) ? e : {}, here, warn);
    if (!column) return;
    if (columns.some((c) => c.property === column.property)) return warn(here, `duplicate property "${column.property}"`);
    columns.push(column);
  });
  return columns;
}

function parseForm(raw: unknown, at: string, warn: Warn): SearchFormProfile | null {
  if (!isObject(raw)) return warn(at, 'expected an object'), null;
  if (typeof raw.id !== 'string' || !ID.test(raw.id)) return warn(at, '"id" may hold letters, digits, _ and - only'), null;
  const label = localText(raw.label, `${at}.label`, warn);
  if (!label) return warn(at, 'needs "label" with a text per language'), null;
  const kind = raw.kind === undefined ? 'documents' : KINDS.find((k) => k === raw.kind);
  if (!kind) return warn(`${at}.kind`, `expected one of ${KINDS.join(', ')}`), null;
  const types = Array.isArray(raw.appliesTo) ? raw.appliesTo.filter((v): v is string => typeof v === 'string' && TYPE_NAME.test(v)) : [];
  // Dropping a bad name must never widen the form to every type.
  if (types.length === 0 || (Array.isArray(raw.appliesTo) && types.length !== raw.appliesTo.length)) {
    return warn(`${at}.appliesTo`, 'needs an array of prefixed type names (prefix:name)'), null;
  }
  if (!Array.isArray(raw.fields)) return warn(`${at}.fields`, 'needs an array of fields'), null;
  const fields: SearchFormField[] = [];
  raw.fields.forEach((f: unknown, i) => {
    const field = parseField(f, `${at}.fields[${i}]`, warn);
    if (!field) return;
    if (fields.some((x) => x.id === field.id)) return warn(`${at}.fields[${i}]`, `field "${field.id}" is there twice`);
    fields.push(field);
  });
  if (fields.length === 0) return warn(`${at}.fields`, 'no usable field'), null;
  const form: SearchFormProfile = {
    id: raw.id,
    title: localText(raw.title, `${at}.title`, warn) ?? label,
    label,
    kind,
    appliesTo: [...new Set(types)],
    fields,
  };
  const lead = localText(raw.lead, `${at}.lead`, warn);
  if (lead) form.lead = lead;
  const columns = parseColumns(raw.columns, `${at}.columns`, warn);
  if (columns) form.columns = columns;
  return form;
}

/**
 * `searchForms` of app.config.json: advanced search forms for the repository's own types.
 * An entry that cannot work is dropped with a warning, the others are used; an id given twice keeps the first.
 */
export function parseSearchForms(raw: unknown, warn: Warn): SearchFormProfile[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return warn('searchForms', 'expected an array of search forms'), [];
  const forms: SearchFormProfile[] = [];
  raw.forEach((e: unknown, i) => {
    const form = parseForm(e, `searchForms[${i}]`, warn);
    if (!form) return;
    if (forms.some((f) => f.id === form.id)) return warn(`searchForms[${i}]`, `id "${form.id}" is there twice`);
    forms.push(form);
  });
  return forms;
}
