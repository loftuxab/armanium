import type { Dictionary } from './models';

export const APP_FILE = 'app.config.json';
export const FORMS_FILE = 'forms.config.json';
export type ConfigFile = typeof APP_FILE | typeof FORMS_FILE;

/** `class`: a type or an aspect; `association`: a peer association; `member`: a property or an association; `prefix`: a namespace prefix. */
export type RefKind = 'type' | 'aspect' | 'class' | 'property' | 'association' | 'member' | 'prefix';

export interface Reference {
  file: ConfigFile;
  /** Where in the file, e.g. `listings.columns[2].property`. */
  path: string;
  kind: RefKind;
  name: string;
}

export interface Finding {
  file: ConfigFile;
  path: string;
  message: string;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
// The search's sub-fields of a content property (cm:content.mimetype): the reference is to the property.
const CONTENT_FIELD = /\.(mimetype|size|encoding|locale)$/;

/**
 * Every name of a type, aspect, property, association or namespace prefix in the two raw (unparsed) files, with where it
 * is. Values the parsers would refuse anyway (not strings, no prefix) are left to their warnings.
 */
export function findReferences(app: unknown, forms: unknown): Reference[] {
  const refs: Reference[] = [];
  const add = (file: ConfigFile, path: string, kind: RefKind, name: unknown) => {
    if (typeof name !== 'string') return;
    if (kind === 'prefix' ? name !== '' : name.includes(':')) refs.push({ file, path, kind, name: kind === 'property' ? name.replace(CONTENT_FIELD, '') : name });
  };
  const each = (file: ConfigFile, at: string, v: unknown, kind: RefKind) => list(v).forEach((n, i) => add(file, `${at}[${i}]`, kind, n));
  // A listing column or indicator, also a search form's column.
  const entry = (at: string, e: unknown) => {
    if (!isObject(e)) return;
    add(APP_FILE, `${at}.property`, 'property', e.property);
    each(APP_FILE, `${at}.appliesTo`, e.appliesTo, 'class');
  };

  if (isObject(app)) {
    list(app.searchFacets).forEach((f, i) => isObject(f) && f.type === 'field' && add(APP_FILE, `searchFacets[${i}].field`, 'property', f.field));
    const listings = isObject(app.listings) ? app.listings : {};
    for (const key of ['columns', 'indicators']) list(listings[key]).forEach((e, i) => entry(`listings.${key}[${i}]`, e));
    list(listings.indicators).forEach((e, i) => isObject(e) && add(APP_FILE, `listings.indicators[${i}].aspect`, 'aspect', e.aspect));
    const exclude = isObject(listings.exclude) ? listings.exclude : {};
    each(APP_FILE, 'listings.exclude.types', exclude.types, 'type');
    each(APP_FILE, 'listings.exclude.aspects', exclude.aspects, 'aspect');
    list(app.searchForms).forEach((form, i) => {
      if (!isObject(form)) return;
      each(APP_FILE, `searchForms[${i}].appliesTo`, form.appliesTo, 'type');
      list(form.fields).forEach((f, j) => isObject(f) && add(APP_FILE, `searchForms[${i}].fields[${j}].property`, 'property', f.property));
      list(form.columns).forEach((c, j) => entry(`searchForms[${i}].columns[${j}]`, c));
    });
  }
  if (isObject(forms)) {
    list(forms.groups).forEach((g, i) => {
      if (!isObject(g)) return;
      each(FORMS_FILE, `groups[${i}].appliesTo`, g.appliesTo, 'class');
      list(g.properties).forEach((p, j) => isObject(p) && add(FORMS_FILE, `groups[${i}].properties[${j}].name`, 'property', p.name));
    });
    each(FORMS_FILE, 'hidden', forms.hidden, 'member');
    each(FORMS_FILE, 'readOnlyAssociations', forms.readOnlyAssociations, 'association');
    each(FORMS_FILE, 'autoGroups.excludePrefixes', isObject(forms.autoGroups) ? forms.autoGroups.excludePrefixes : undefined, 'prefix');
    each(FORMS_FILE, 'aspects.addable', isObject(forms.aspects) ? forms.aspects.addable : undefined, 'aspect');
  }
  return refs;
}

const WHAT: Record<RefKind, string> = {
  type: 'type', aspect: 'aspect', class: 'type or aspect', property: 'property', association: 'peer association', member: 'property or association', prefix: 'namespace prefix',
};

/** What is wrong with a reference in `dict`, or null when it names what it should. */
function problem(ref: Reference, dict: Dictionary, withClasses: Set<string>): string | null {
  if (ref.kind === 'prefix') return dict.namespaces.has(ref.name) ? null : `no model with prefix "${ref.name}" is loaded`;
  const cls = dict.classes.get(ref.name);
  const association = dict.associations.get(ref.name);
  const found =
    ref.kind === 'property' ? dict.properties.has(ref.name)
      : ref.kind === 'association' ? association?.child === false
        : ref.kind === 'member' ? dict.properties.has(ref.name) || !!association
          : ref.kind === 'class' ? !!cls : cls?.kind === ref.kind;
  if (found) return null;
  const prefix = ref.name.split(':')[0];
  if (!dict.namespaces.has(prefix)) return `"${ref.name}": no model with prefix "${prefix}" is loaded`;
  // A namespace known without its classes (the repository's lists leave out the system model): the name cannot be checked.
  if (!withClasses.has(prefix)) return null;
  const actually = cls ? cls.kind : dict.properties.has(ref.name) ? 'property' : association ? (association.child ? 'child association' : 'association') : null;
  const an = (word: string) => `${/^[aeiou]/.test(word) ? 'an' : 'a'} ${word}`;
  return actually ? `"${ref.name}" is ${an(actually)}, not ${an(WHAT[ref.kind])}` : `"${ref.name}" is not ${an(WHAT[ref.kind])} of the loaded models`;
}

export function checkReferences(refs: Reference[], dict: Dictionary): Finding[] {
  const withClasses = new Set([...dict.classes.keys()].map((name) => name.split(':')[0]));
  return refs.flatMap((ref) => {
    const message = problem(ref, dict, withClasses);
    return message ? [{ file: ref.file, path: ref.path, message }] : [];
  });
}
