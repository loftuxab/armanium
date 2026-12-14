import { custom } from '../../custom';
import { getConfig } from '../config/config';
import { CORE_SEARCH_FORMS, type SearchFormProfile } from './config';

// Ids end up in the URL (`form=<id>`, `sf.<id>=`).
const ID = /^[A-Za-z0-9][\w-]*$/;

type Warn = (message: string) => void;

/** Why a form from src/custom cannot be used, or null when it can. */
function problem(form: SearchFormProfile, taken: Set<string>): string | null {
  if (!ID.test(form.id)) return 'the id may hold letters, digits, _ and - only';
  if (taken.has(form.id)) return 'the id is taken';
  if (!form.appliesTo.length) return '"appliesTo" names no type';
  if (!form.fields.length) return 'it has no fields';
  const fieldIds = new Set<string>();
  for (const field of form.fields) {
    if (!ID.test(field.id)) return `field "${field.id}": the id may hold letters, digits, _ and - only`;
    if (fieldIds.has(field.id)) return `field "${field.id}" is there twice`;
    fieldIds.add(field.id);
    if (field.op === 'in' && !field.options?.length) return `field "${field.id}": an "in" field needs options`;
  }
  return null;
}

/**
 * The core forms, then the `extra` ones in their order. A form whose id is taken or that cannot
 * work is left out with a warning; the rest are used.
 */
export function mergeSearchForms(
  core: SearchFormProfile[],
  extra: SearchFormProfile[] = [],
  warn: Warn = (message) => console.warn(message),
): SearchFormProfile[] {
  const forms = [...core];
  const taken = new Set(core.map((f) => f.id));
  for (const form of extra) {
    const why = problem(form, taken);
    if (why) {
      warn(`search forms: ignoring search form "${form.id}" (${why})`);
      continue;
    }
    taken.add(form.id);
    forms.push(form);
  }
  return forms;
}

let all: SearchFormProfile[] | undefined;
let allFor: unknown;

/** The forms offered by the advanced search: core's, then those of app.config.json, then the ones src/custom registers. */
export function getSearchForms(): SearchFormProfile[] {
  const config = getConfig();
  if (!all || allFor !== config) {
    all = mergeSearchForms(CORE_SEARCH_FORMS, [...config.searchForms, ...(custom.searchForms ?? [])]);
    allFor = config;
  }
  return all;
}

export function getSearchForm(id: string): SearchFormProfile | undefined {
  return getSearchForms().find((p) => p.id === id);
}
