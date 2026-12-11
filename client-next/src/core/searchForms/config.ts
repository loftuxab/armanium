import type { LocalText } from '../forms/formsConfig';

/** How a filled field becomes an AFTS clause. */
export type SearchFormOp = 'contains' | 'range';

/** Built-in widgets for the MVP search form. */
export type SearchFormWidget = 'text' | 'dateRange';

export interface SearchFormField {
  /** Stable id used in the URL (`sf.<id>`). */
  id: string;
  /** Prefixed property, e.g. `cm:name`. */
  property: string;
  op: SearchFormOp;
  widget: SearchFormWidget;
  label: LocalText;
}

/**
 * A named search form. `appliesTo` restricts hits with TYPE (and later ASPECT) filters,
 * mirroring Properties groups that target types/aspects.
 */
export interface SearchFormProfile {
  id: string;
  title: LocalText;
  appliesTo: string[];
  fields: SearchFormField[];
}

/** Default advanced search shipped in core: locate `cm:content` by common metadata. */
export const DEFAULT_CONTENT_SEARCH_FORM: SearchFormProfile = {
  id: 'content',
  title: {
    en: 'Advanced search',
    sv: 'Avancerad sökning',
    'pt-BR': 'Busca avançada',
  },
  appliesTo: ['cm:content'],
  fields: [
    {
      id: 'name',
      property: 'cm:name',
      op: 'contains',
      widget: 'text',
      label: { en: 'Name', sv: 'Namn', 'pt-BR': 'Nome' },
    },
    {
      id: 'title',
      property: 'cm:title',
      op: 'contains',
      widget: 'text',
      label: { en: 'Title', sv: 'Titel', 'pt-BR': 'Título' },
    },
    {
      id: 'description',
      property: 'cm:description',
      op: 'contains',
      widget: 'text',
      label: { en: 'Description', sv: 'Beskrivning', 'pt-BR': 'Descrição' },
    },
    {
      id: 'created',
      property: 'cm:created',
      op: 'range',
      widget: 'dateRange',
      label: { en: 'Created', sv: 'Skapad', 'pt-BR': 'Criação' },
    },
    {
      id: 'modified',
      property: 'cm:modified',
      op: 'range',
      widget: 'dateRange',
      label: { en: 'Modified', sv: 'Ändrad', 'pt-BR': 'Modificação' },
    },
  ],
};

/** Profiles available in the client. MVP: the built-in content form only. */
export function getSearchForms(): SearchFormProfile[] {
  return [DEFAULT_CONTENT_SEARCH_FORM];
}

export function getSearchForm(id: string): SearchFormProfile | undefined {
  return getSearchForms().find((p) => p.id === id);
}
