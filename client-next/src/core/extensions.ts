import type { DocumentAction } from './documentActions';
import type { Messages } from './i18n/en';
import type { Language } from './i18n/languages';
import type { SearchFormProfile } from './searchForms/config';

/** Everything a customer fork can register from src/custom/index.ts. */
export interface CustomExtensions {
  /** Overrides for core UI strings, per language. */
  messages: Partial<Record<Language, Partial<Messages>>>;
  /**
   * Extra actions on documents and folders, after the core ones. Each says where it is offered
   * (`placements`: Create menu, row ⋯ menu, details panel) and which repository permission it
   * `requires`; see DocumentAction in core/documentActions.ts.
   */
  documentActions?: DocumentAction[];
  /**
   * Extra advanced search forms, offered after the core Documents (`cm:content`) and Folders
   * (`cm:folder`) forms in the "Search for" list; see SearchFormProfile in core/searchForms/config.ts.
   */
  searchForms?: SearchFormProfile[];
}
