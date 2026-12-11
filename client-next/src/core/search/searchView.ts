/** Document view of search results (simple and advanced): list, grid, large preview. */
export type SearchResultsView = 'list' | 'grid' | 'preview';

export const SEARCH_VIEW_KEY = 'search.view';

export const parseSearchView = (raw: string | null): SearchResultsView =>
  raw === 'grid' || raw === 'preview' ? raw : 'list';
