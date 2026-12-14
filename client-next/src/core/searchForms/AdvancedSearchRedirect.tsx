import { Navigate, useLocation } from 'react-router-dom';

/** The advanced search is a section of the search page; this address (a link, a bookmark) opens it there. */
export function AdvancedSearchRedirect() {
  const { search, state } = useLocation();
  return <Navigate to={{ pathname: '/search', search }} replace state={{ ...(state as object | null), advanced: true }} />;
}
