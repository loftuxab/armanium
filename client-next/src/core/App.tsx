import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth/AuthContext';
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
import { TrashcanPage } from './trashcan/TrashcanPage';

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
      {/* A page of its own, opened in a new tab: no header, panels or navigation. */}
      <Route path="edit/new" element={<NewDocumentPage />} />
      <Route path="edit/:id" element={<EditorPage />} />
      <Route element={<Shell />}>
        <Route index element={<HomePage />} />
        <Route path="site/:siteId" element={<SitePage />} />
        <Route path="shared" element={<RootPage kind="shared" />} />
        <Route path="my" element={<RootPage kind="my" />} />
        <Route path="browse/:folderId" element={<BrowsePage />} />
        <Route path="search/advanced" element={<AdvancedSearchRedirect />} />
        <Route path="search" element={<SearchPage />} />
        <Route path="document/:id" element={<DocumentPage />} />
        <Route path="favourites" element={<FavouritesPage />} />
        <Route path="trashcan" element={<TrashcanPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
