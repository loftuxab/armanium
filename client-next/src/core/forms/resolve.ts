import { nameProblem, type NameProblem } from '../actions/names';
import type { AppNode } from '../api/nodes';
import type { AssociationDefinition, ClassDefinition, PropertyDefinition } from '../api/model';
import type { Messages } from '../i18n/en';
import type { Language } from '../i18n/languages';
import { PATTERN_FLAGS, type FormsConfig, type LocalText, type PropertyConfig, type ValidatorName } from './formsConfig';

// Pure form logic: node + content model + forms config -> groups of fields; checking and converting values.

/** What the form needs of the content model for one node. */
export interface FormModel {
  /** The node's type first, then its parent types up to the root (as far as the repository knew them). */
  typeChain: string[];
  /** The types of the chain, the node's aspects and any other class read for the form, by id. */
  classes: Record<string, ClassDefinition>;
}

export type FormNode = Pick<AppNode, 'name' | 'nodeType' | 'aspectNames' | 'properties'>;

/** The control for one value. */
export type FieldInput = 'text' | 'textarea' | 'select' | 'integer' | 'number' | 'date' | 'datetime' | 'checkbox';

export type Rule =
  | { kind: 'regex'; expression: string; requiresMatch: boolean; hint: string }
  | { kind: 'length'; min?: number; max?: number }
  | { kind: 'range'; min?: number; max?: number }
  | { kind: 'pattern'; pattern: string; message?: string }
  | { kind: 'validator'; name: ValidatorName };

export interface FormField {
  /** Prefixed property name; `cm:name` is the node's name. */
  name: string;
  label: string;
  /** The repository's description of the property, '' when none. */
  description: string;
  /** e.g. `d:text`; '' for a property the model does not define for this node. */
  dataType: string;
  input: FieldInput;
  multiple: boolean;
  mandatory: boolean;
  readOnly: boolean;
  /** d:mltext: one language version (the request's) is read and written. */
  multilingual: boolean;
  /** LIST constraint values with their labels. */
  options: { value: string; label: string }[];
  rules: Rule[];
}

/** A peer association shown in a group; `label` is its title, else its id; `isProtected` also when the config says read-only. */
export interface FormAssociation extends AssociationDefinition {
  label: string;
}

export interface FormGroup {
  id: string;
  label: string;
  fields: FormField[];
  /** The peer associations of the group's classes, shown after the fields. */
  associations: FormAssociation[];
}

/** A field's value in the form: text of an input, a checkbox, or the items of a multi-valued property. */
export type FormValue = string | boolean | string[];

const INPUT_BY_TYPE: Record<string, FieldInput> = {
  'd:text': 'text', 'd:mltext': 'text', 'd:int': 'integer', 'd:long': 'integer', 'd:float': 'number', 'd:double': 'number',
  'd:date': 'date', 'd:datetime': 'datetime', 'd:boolean': 'checkbox',
};

const local = (text: LocalText | undefined, language: Language): string | undefined => text?.[language];

function makeField(name: string, def: PropertyDefinition | undefined, conf: PropertyConfig | undefined, language: Language): FormField {
  const dataType = def?.dataType ?? '';
  const known = dataType in INPUT_BY_TYPE;
  const constraints = def?.constraints ?? [];
  const list = constraints.find((c) => c.type === 'LIST');
  const options = ((list?.parameters?.allowedValues ?? []) as unknown[]).map(String).map((value) => ({
    value, label: local(conf?.options?.[value], language) ?? value,
  }));
  let input = known ? INPUT_BY_TYPE[dataType] : 'text';
  if (options.length && input === 'text') input = 'select';
  else if (conf?.widget === 'textarea' && input === 'text') input = 'textarea';

  const rules: Rule[] = [];
  for (const c of constraints) {
    const p = (c.parameters ?? {}) as Record<string, unknown>;
    // cm:name's own constraint is checked as New folder does (see validateValue).
    if (c.type === 'REGEX' && typeof p.expression === 'string' && name !== 'cm:name') {
      rules.push({ kind: 'regex', expression: p.expression, requiresMatch: p.requiresMatch !== false, hint: c.description || c.title || '' });
    }
    if (c.type === 'LENGTH') rules.push({ kind: 'length', min: num(p.minLength), max: num(p.maxLength) });
    if (c.type === 'MINMAX') rules.push({ kind: 'range', min: num(p.minValue), max: num(p.maxValue) });
  }
  if (conf?.minLength !== undefined || conf?.maxLength !== undefined) rules.push({ kind: 'length', min: conf.minLength, max: conf.maxLength });
  if (conf?.min !== undefined || conf?.max !== undefined) rules.push({ kind: 'range', min: conf.min, max: conf.max });
  if (conf?.pattern) rules.push({ kind: 'pattern', pattern: conf.pattern, message: local(conf.patternMessage, language) });
  if (conf?.validator) rules.push({ kind: 'validator', name: conf.validator });

  return {
    name,
    label: local(conf?.label, language) || def?.title || name,
    description: def?.description ?? '',
    dataType,
    input,
    multiple: !!def?.isMultiValued,
    mandatory: !!def?.isMandatory,
    // The repository enforces neither protected nor read-only configuration: the client must.
    readOnly: !!conf?.readOnly || !!def?.isProtected || !known,
    multilingual: dataType === 'd:mltext',
    options,
    rules,
  };
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined);

/** The raw value of a field on the node (`cm:name` is the node's name). */
export const rawValue = (node: FormNode, name: string): unknown => (name === 'cm:name' ? node.name : node.properties[name]);

export const hasValue = (v: unknown) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && v.length === 0);

/**
 * The groups to show for the node: the config's groups that apply (by type, its parent types included,
 * or by aspect), in config order; then one automatic group per type or aspect of the node that no
 * group names, unless its namespace is excluded. `hidden` properties never show; each property shows once.
 * A class's peer associations go to the group that shows the class, after its properties; `hidden` hides them too,
 * `readOnlyAssociations` makes them protected.
 */
export function resolveForm(node: FormNode, model: FormModel, config: FormsConfig, language: Language): FormGroup[] {
  const defs = new Map<string, PropertyDefinition>();
  const classIds = [...model.typeChain, ...node.aspectNames, ...Object.keys(model.classes)];
  for (const id of classIds) for (const p of model.classes[id]?.properties ?? []) if (!defs.has(p.id)) defs.set(p.id, p);

  const hidden = new Set(config.hidden);
  const readOnly = new Set(config.readOnlyAssociations);
  const shown = new Set<string>();
  const applies = (id: string) => model.typeChain.includes(id) || node.aspectNames.includes(id);
  const groups: FormGroup[] = [];
  // A class's own associations: a type lists its parents' too.
  const associationsOf = (id: string): FormAssociation[] => {
    const def = model.classes[id];
    const inherited = new Set(model.typeChain.includes(id) && def?.parentId ? (model.classes[def.parentId]?.associations ?? []).map((a) => a.id) : []);
    return (def?.associations ?? [])
      .filter((a) => !inherited.has(a.id) && !hidden.has(a.id) && !shown.has(a.id))
      .map((a) => (shown.add(a.id), { ...a, label: a.title || a.id, isProtected: a.isProtected || readOnly.has(a.id) }));
  };

  const matched = config.groups.filter((g) => g.appliesTo.some(applies));
  for (const g of matched) {
    const fields: FormField[] = [];
    for (const conf of g.properties) {
      const def = defs.get(conf.name);
      if (hidden.has(conf.name) || shown.has(conf.name)) continue;
      // Not in the model for this node (e.g. written by code): shown read-only when it has a value.
      if (!def && !hasValue(rawValue(node, conf.name))) continue;
      shown.add(conf.name);
      fields.push(makeField(conf.name, def, conf, language));
    }
    const associations = g.appliesTo.filter(applies).flatMap(associationsOf);
    if (fields.length || associations.length) {
      groups.push({ id: g.id, label: local(g.label, language) ?? Object.values(g.label ?? {})[0] ?? g.id, fields, associations });
    }
  }

  const covered = new Set(matched.flatMap((g) => g.appliesTo));
  const excluded = new Set(config.autoGroups.excludePrefixes);
  for (const id of [...model.typeChain, ...node.aspectNames]) {
    const def = model.classes[id];
    if (!def || covered.has(id) || excluded.has(id.split(':')[0])) continue;
    // A type lists its parents' properties too; its group shows only its own.
    const inherited = new Set(model.typeChain.includes(id) && def.parentId ? (model.classes[def.parentId]?.properties ?? []).map((p) => p.id) : []);
    const fields = def.properties
      .filter((p) => !inherited.has(p.id) && !hidden.has(p.id) && !shown.has(p.id))
      .map((p) => (shown.add(p.id), makeField(p.id, p, undefined, language)));
    const associations = associationsOf(id);
    if (fields.length || associations.length) groups.push({ id, label: def.title || id, fields, associations });
  }
  return groups;
}

// ---- Values ----

const pad = (n: number) => String(n).padStart(2, '0');

/** `YYYY-MM-DDTHH:mm` in the viewer's time zone, as `<input type="datetime-local">` takes it. */
export function toLocalDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * A d:date as the repository stores it is midnight UTC of the day (`2026-12-24T00:00:00.000+0000`):
 * the day is its first ten characters, never shifted to the viewer's time zone.
 */
export const toDay = (raw: string): string => (/^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : '');

function scalarToForm(field: FormField, raw: unknown): string {
  if (raw === undefined || raw === null) return '';
  if (field.input === 'date') return toDay(String(raw));
  if (field.input === 'datetime') return toLocalDateTime(String(raw));
  return String(raw);
}

export function toFormValue(field: FormField, raw: unknown): FormValue {
  if (field.input === 'checkbox' && !field.multiple) return raw === true || raw === 'true';
  if (field.multiple) return (Array.isArray(raw) ? raw : hasValue(raw) ? [raw] : []).map((v) => scalarToForm(field, v));
  return scalarToForm(field, raw);
}

function scalarToApi(field: FormField, value: string): unknown {
  if (value.trim() === '') return null;
  switch (field.input) {
    case 'integer': return Number(value.trim());
    case 'number': return Number(value.trim().replace(',', '.'));
    case 'checkbox': return value === 'true';
    // A plain day: a time with an offset would be moved to UTC and can land on the day before.
    case 'date': return value;
    case 'datetime': return new Date(value).toISOString();
    default: return value;
  }
}

/** What to send for the value; `null` clears the property. */
export function toApiValue(field: FormField, value: FormValue): unknown {
  if (typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    const items = value.filter((v) => v.trim() !== '').map((v) => scalarToApi(field, v));
    return items.length ? items : null;
  }
  return scalarToApi(field, value);
}

/**
 * The request body for the edited (`draft`) values that differ from the node now: only editable
 * fields, `cm:name` as `name`; null when nothing changed.
 */
export function changedValues(fields: FormField[], node: FormNode, draft: Record<string, FormValue>): { name?: string; properties?: Record<string, unknown> } | null {
  const body: { name?: string; properties?: Record<string, unknown> } = {};
  for (const field of fields) {
    if (field.readOnly || !(field.name in draft)) continue;
    const next = toApiValue(field, draft[field.name]);
    const now = toApiValue(field, toFormValue(field, rawValue(node, field.name)));
    if (JSON.stringify(next) === JSON.stringify(now)) continue;
    if (field.name === 'cm:name') body.name = String(next ?? '');
    else (body.properties ??= {})[field.name] = next;
  }
  return Object.keys(body).length ? body : null;
}

// ---- Validation ----

export type FormMessageKey = keyof Messages;
/** A message key with its values, or a ready text (a configured pattern message). */
export type FieldProblem = { key: FormMessageKey; vars?: Record<string, string> } | { text: string };

const NAME_PROBLEM: Record<NameProblem, FormMessageKey> = { required: 'nameRequired', characters: 'nameCharacters', ending: 'nameEnding' };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** What the repository can store: d:int is a 32-bit integer (larger values wrap), d:long beyond 2^53 loses digits here. */
const INTEGER_RANGE: Record<string, [number, number]> = {
  'd:int': [-(2 ** 31), 2 ** 31 - 1],
  'd:long': [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
};

/**
 * Java's `matches()`: the whole value; null when the expression is not valid in JavaScript (the server checks it).
 * A model REGEX is Java syntax, read without flags; a config `pattern` with the `u` flag, as `parseFormsConfig` checks it.
 */
function fullMatch(expression: string, value: string, flags = ''): boolean | null {
  try {
    return new RegExp(`^(?:${expression})$`, flags).test(value);
  } catch {
    return null;
  }
}

function between(kind: 'range' | 'length', value: number, min?: number, max?: number): FieldProblem | null {
  const [both, low, high] = kind === 'range' ? ['formRange', 'formMin', 'formMax'] as const : ['formLength', 'formMinLength', 'formMaxLength'] as const;
  if ((min === undefined || value >= min) && (max === undefined || value <= max)) return null;
  const vars = { ...(min !== undefined && { min: String(min) }), ...(max !== undefined && { max: String(max) }) };
  return { key: min !== undefined && max !== undefined ? both : min !== undefined ? low : high, vars };
}

function checkScalar(field: FormField, value: string): FieldProblem | null {
  const v = value.trim();
  if (field.input === 'integer' && !/^[-+]?\d+$/.test(v)) return { key: 'formWholeNumber' };
  if (field.input === 'integer' && INTEGER_RANGE[field.dataType]) {
    const [min, max] = INTEGER_RANGE[field.dataType];
    const n = Number(v);
    if (!(n >= min && n <= max)) return { key: 'formRange', vars: { min: String(min), max: String(max) } };
  }
  // A decimal comma or point; an exponent too, as a stored value like 1e-7 is shown that way.
  // Beyond a double (1e400) would be sent as JSON null, clearing the property.
  if (field.input === 'number' && !(/^[-+]?(\d+([.,]\d*)?|[.,]\d+)([eE][-+]?\d+)?$/.test(v) && Number.isFinite(Number(v.replace(',', '.'))))) return { key: 'formNumber' };
  if (field.input === 'date' && !(/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)))) return { key: 'formDate' };
  if (field.input === 'datetime' && Number.isNaN(new Date(v).getTime())) return { key: 'formDate' };
  if (field.input === 'select' && !field.options.some((o) => o.value === value)) return { key: 'formOption' };
  for (const rule of field.rules) {
    let problem: FieldProblem | null = null;
    if (rule.kind === 'range' && (field.input === 'integer' || field.input === 'number')) {
      problem = between('range', Number(v.replace(',', '.')), rule.min, rule.max);
    } else if (rule.kind === 'length') {
      problem = between('length', value.length, rule.min, rule.max);
    } else if (rule.kind === 'regex') {
      const match = fullMatch(rule.expression, value);
      if (match !== null && match !== rule.requiresMatch) problem = rule.hint ? { key: 'formFormatHint', vars: { hint: rule.hint } } : { key: 'formFormat' };
    } else if (rule.kind === 'pattern') {
      if (fullMatch(rule.pattern, value, PATTERN_FLAGS) === false) problem = rule.message ? { text: rule.message } : { key: 'formFormat' };
    } else if (rule.kind === 'validator') {
      if (rule.name === 'email' && !EMAIL.test(v)) problem = { key: 'formEmail' };
      if (rule.name === 'digits' && !/^\d+$/.test(v)) problem = { key: 'formDigits' };
    }
    if (problem) return problem;
  }
  return null;
}

/** Whether the user changed the field: the draft differs from the node's value as the form shows it. */
export const isChanged = (field: FormField, node: FormNode, draft: Record<string, FormValue>): boolean =>
  field.name in draft && JSON.stringify(draft[field.name]) !== JSON.stringify(toFormValue(field, rawValue(node, field.name)));

/**
 * What is wrong with the value, or null; read-only fields are never checked (they are never sent).
 * An unchanged value is only checked for being filled in when mandatory: stored data the model or the
 * config no longer accepts must not block saving other fields.
 */
export function validateValue(field: FormField, value: FormValue, changed = true): FieldProblem | null {
  if (field.readOnly || typeof value === 'boolean') return null;
  if (!changed) {
    const filled = (Array.isArray(value) ? value : [value]).some((v) => v.trim() !== '');
    return field.mandatory && !filled ? { key: 'formRequired' } : null;
  }
  if (field.name === 'cm:name') {
    const problem = nameProblem(String(value));
    return problem ? { key: NAME_PROBLEM[problem] } : null;
  }
  const items = (Array.isArray(value) ? value : [value]).filter((v) => v.trim() !== '');
  if (items.length === 0) return field.mandatory ? { key: 'formRequired' } : null;
  for (const item of items) {
    const problem = checkScalar(field, item);
    if (problem) return problem;
  }
  return null;
}

/** The property a 422 refusal names (`Property: {namespace-uri}localName`), matched by local name; null when unclear. */
export function refusedField(fields: FormField[], summary: string): FormField | null {
  const local = summary.match(/Property: \{[^}]*\}([\w.-]+)/)?.[1];
  const found = local ? fields.filter((f) => f.name.split(':')[1] === local) : [];
  return found.length === 1 ? found[0] : null;
}
