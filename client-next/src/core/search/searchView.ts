/** Document view of search results: list (with the hit highlights), table (the columns), grid, large preview. */
export type SearchResultsView = 'list' | 'table' | 'grid' | 'preview';

export const SEARCH_VIEW_KEY = 'search.view';

export const parseSearchView = (raw: string | null): SearchResultsView =>
  raw === 'table' || raw === 'grid' || raw === 'preview' ? raw : 'list';
