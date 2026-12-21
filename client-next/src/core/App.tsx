import type { ComponentType, ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './auth/AuthContext';
import { forkRoutes } from './customPages';
import { ExtensionBoundary } from './ExtensionBoundary';
import { useT } from './i18n';
import { LoginPage } from './pages/LoginPage';
import { BrowsePage } from './pages/BrowsePage';
import { HomePage, RootPage, SitePage } from './pages/HomePage';
import { DocumentPage } from './pages/DocumentPage';
import { EditorPage } from './pages/EditorPage';
import { NewDocumentPage } from './pages/NewDocumentPage';
import { FavouritesPage } from './pages/FavouritesPage';
import { SearchPage } from './search/SearchPage';
import { AdvancedSearchRedirect } from './searchForms/AdvancedSearchRedirect';
import { Shell } from './shell/Shell';
import { useDocumentTitle } from './pages/PageHeading';
import { StateMessage } from './pages/StateMessage';
import { TrashcanPage } from './trashcan/TrashcanPage';

// Core's routes, listed once: the first segment of each is closed to fork routes (core/customPages.ts).
// A page of its own, opened in a new tab: no header, panels or navigation.
const OWN_PAGES: [string, ReactNode][] = [
  ['edit/new', <NewDocumentPage />],
  ['edit/:id', <EditorPage />],
];
const SHELL_PAGES: [string, ReactNode][] = [
  ['site/:siteId', <SitePage />],
  ['shared', <RootPage kind="shared" />],
  ['my', <RootPage kind="my" />],
  ['browse/:folderId', <BrowsePage />],
  ['search/advanced', <AdvancedSearchRedirect />],
  ['search', <SearchPage />],
  ['document/:id', <DocumentPage />],
  ['favourites', <FavouritesPage />],
  ['trashcan', <TrashcanPage />],
];
const CORE_PATHS = [...OWN_PAGES, ...SHELL_PAGES].map(([path]) => path);

/** A fork page that failed while rendering: the message as heading and browser title, and the way home. */
function ForkPageFailed() {
  const t = useT();
  useDocumentTitle(t('extensionError'));
  return <StateMessage role="alert" title={t('extensionError')} home />;
}

/**
 * A fork's page: an error in it shows a message in the main area and the shell stays. Another address or query tries
 * again; a new parameter does not remount the page (as with core's pages).
 */
function ForkPage({ page: Page }: { page: ComponentType }) {
  const { pathname, search } = useLocation();
  return (
    <ExtensionBoundary resetKey={pathname + search} fallback={<ForkPageFailed />}>
      <Page />
    </ExtensionBoundary>
  );
}

export default function App() {
  const t = useT();
  const { status, retryRestore } = useAuth();

  if (status === 'restoring') {
    return <div className="loading-indicator" role="status">{t('loading')}</div>;
  }
  if (status === 'restore-failed') {
    return (
      <main className="state-message">
        <p role="alert">{t('restoreError')}</p>
        <button type="button" className="btn" onClick={retryRestore}>{t('tryAgain')}</button>
      </main>
    );
  }
  if (status === 'anonymous') {
    return <LoginPage />;
  }
  return (
    <Routes>
      {OWN_PAGES.map(([path, element]) => <Route key={path} path={path} element={element} />)}
      <Route element={<Shell />}>
        <Route index element={<HomePage />} />
        {SHELL_PAGES.map(([path, element]) => <Route key={path} path={path} element={element} />)}
        {forkRoutes(CORE_PATHS).map((r) => <Route key={r.path} path={r.path} element={<ForkPage page={r.component} />} />)}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
