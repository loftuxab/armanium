import type { AppNode } from '../api/nodes';
import type { IndicatorValue, IndicatorView, ListingColumn, ListingIndicator, ListingView } from '../config/config';
import type { LocalText } from '../forms/formsConfig';
import { toDay } from '../forms/resolve';
import { formatDateTime, formatDay, formatNumber } from '../format';
import type { Language } from '../i18n/languages';

const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

// The REST API sends these as top-level fields of the node, never in `properties`.
const TOP_LEVEL: Record<string, keyof AppNode> = {
  'cm:name': 'name', 'cm:created': 'createdAt', 'cm:creator': 'createdBy', 'cm:modified': 'modifiedAt', 'cm:modifier': 'modifiedBy',
};

/** A property's value as the node has it: the five top-level fields by their property names, else from `properties`. */
export const propertyValue = (node: AppNode, property: string): unknown =>
  Object.hasOwn(TOP_LEVEL, property) ? node[TOP_LEVEL[property]] : node.properties[property];

/** By exact type or aspect name: no model lookup, so a subtype does not match its parent type. */
export const appliesTo = (entry: { appliesTo?: string[] }, node: AppNode): boolean =>
  !entry.appliesTo || entry.appliesTo.includes(node.nodeType) || node.aspectNames.some((a) => entry.appliesTo!.includes(a));

/** The columns a view shows: those listing it that at least one loaded node matches. */
export const columnsFor = (columns: ListingColumn[], view: ListingView, nodes: AppNode[]): ListingColumn[] =>
  columns.filter((c) => c.views.includes(view) && nodes.some((n) => appliesTo(c, n)));

/** A config text in the UI language, else in another one, else the fallback. */
export const localText = (text: LocalText | undefined, language: Language, fallback = ''): string =>
  text?.[language] ?? Object.values(text ?? {})[0] ?? fallback;

/** A column's value of a node as text; empty when the column does not apply or the property is unset. */
export function formatValue(column: ListingColumn, node: AppNode, language: Language, words: { yes: string; no: string }): string {
  if (!appliesTo(column, node)) return '';
  const one = (v: unknown): string => {
    if (v === null || v === undefined) return '';
    if (typeof v === 'boolean') return v ? words.yes : words.no;
    if (typeof v === 'number') return formatNumber(v, language);
    if (typeof v === 'string' && ISO_DATE_TIME.test(v)) return column.format === 'date' ? formatDay(toDay(v), language) : formatDateTime(v, language);
    if (typeof v === 'object') {
      const o = v as { displayName?: string; id?: string };
      return o.displayName ?? o.id ?? JSON.stringify(v);
    }
    return String(v);
  };
  const raw = propertyValue(node, column.property);
  return (Array.isArray(raw) ? raw : [raw]).map(one).filter(Boolean).join(', ');
}

/** "Label: value" for each column of the view that applies to the node and has a value. */
export const propertyLines = (
  columns: ListingColumn[], view: ListingView, node: AppNode, language: Language, words: { yes: string; no: string },
): { property: string; label: string; value: string }[] =>
  columns.filter((c) => c.views.includes(view))
    .map((c) => ({ property: c.property, label: localText(c.label, language, c.property), value: formatValue(c, node, language, words) }))
    .filter((l) => l.value !== '');

/**
 * The node's indicators in a view, in config order: an aspect indicator when the node has the aspect (exact name, no
 * model lookup), a property indicator by its value; for a multi-valued property the first value with an entry.
 */
export function indicatorsFor(indicators: ListingIndicator[], view: IndicatorView, node: AppNode): IndicatorValue[] {
  return indicators.flatMap((ind) => {
    if (!ind.views.includes(view) || !appliesTo(ind, node)) return [];
    if (ind.aspect !== undefined) return node.aspectNames.includes(ind.aspect) ? [ind] : [];
    const raw = propertyValue(node, ind.property);
    const key = (Array.isArray(raw) ? raw : [raw]).filter((v) => v != null).map(String).find((v) => Object.hasOwn(ind.values, v));
    return key === undefined ? [] : [ind.values[key]];
  });
}

/** Whether any of the nodes has an indicator in the view (the list views then get an indicator column). */
export const hasIndicators = (indicators: ListingIndicator[], view: IndicatorView, nodes: AppNode[]): boolean =>
  nodes.some((n) => indicatorsFor(indicators, view, n).length > 0);
