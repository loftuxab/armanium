import type { SearchFormField, SearchFormProfile } from './config';

/** A text field value, or a date range (`YYYY-MM-DD`). */
export type SearchFormValue = string | { from: string | null; to: string | null };

export type SearchFormValues = Record<string, SearchFormValue>;

/** Same escaping as `quote` in search.ts (kept local to avoid a circular import). */
const quote = (value: string): string => `"${value.replace(/[\\"]/g, '\\$&')}"`;

/** Local midnight of a `YYYY-MM-DD` day, `days` later (same rule as search.ts date ranges). */
const localDay = (day: string, days = 0) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d + days);
};

const instant = (date: Date) => quote(date.toISOString());

/** True when the form has at least one usable value. */
export function hasFormValues(values: SearchFormValues): boolean {
  for (const v of Object.values(values)) {
    if (typeof v === 'string') {
      if (v.trim()) return true;
    } else if (v.from || v.to) return true;
  }
  return false;
}

/** Drop empty entries so the URL and state stay small. */
export function compactFormValues(values: SearchFormValues): SearchFormValues {
  const out: SearchFormValues = {};
  for (const [id, v] of Object.entries(values)) {
    if (typeof v === 'string') {
      const t = v.trim();
      if (t) out[id] = t;
    } else if (v.from || v.to) {
      out[id] = { from: v.from, to: v.to };
    }
  }
  return out;
}

/**
 * Property contains: wildcards around the term unless the user already typed `*` or `?`.
 * Escapes `"` and `\` inside the phrase (AFTS).
 */
export function containsQuery(property: string, raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  const escaped = value.replace(/[\\"]/g, '\\$&');
  const body = /[*?]/.test(value) ? escaped : `*${escaped}*`;
  return `${property}:"${body}"`;
}

/** Inclusive local-calendar range on a date-time property (created/modified). */
export function dateRangeQuery(property: string, from: string | null, to: string | null): string | null {
  if (!from && !to) return null;
  return `${property}:[${from ? instant(localDay(from)) : 'MIN'} TO ${to ? instant(new Date(localDay(to, 1).getTime() - 1)) : 'MAX'}]`;
}

/** Exact match on any of `terms` (a select option's mimetypes, for example). */
export function inQuery(property: string, terms: string[]): string | null {
  if (!terms.length) return null;
  const clauses = terms.map((term) => `${property}:${quote(term)}`);
  return clauses.length === 1 ? clauses[0] : `(${clauses.join(' OR ')})`;
}

function fieldQuery(field: SearchFormField, value: SearchFormValue | undefined): string | null {
  if (value === undefined) return null;
  if (field.op === 'contains') {
    return typeof value === 'string' ? containsQuery(field.property, value) : null;
  }
  if (field.op === 'in') {
    if (typeof value !== 'string') return null;
    const option = field.options?.find((o) => o.value === value.trim());
    return option ? inQuery(field.property, option.terms) : null;
  }
  if (typeof value === 'string') return null;
  return dateRangeQuery(field.property, value.from, value.to);
}

/**
 * Filter-query strings for a filled search form: TYPE from `appliesTo`, then one clause per field.
 * Empty when nothing is filled (caller should not run a search).
 */
export function compileSearchForm(profile: SearchFormProfile, values: SearchFormValues): string[] {
  if (!hasFormValues(values)) return [];
  const queries: string[] = [];
  if (profile.appliesTo.length) {
    queries.push(profile.appliesTo.map((name) => `TYPE:${quote(name)}`).join(' OR '));
  }
  for (const field of profile.fields) {
    const q = fieldQuery(field, values[field.id]);
    if (q) queries.push(q);
  }
  return queries;
}
