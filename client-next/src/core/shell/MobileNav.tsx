import { useState, type ReactNode } from 'react';
import { Button } from 'react-aria-components';
import { Link, useLocation } from 'react-router-dom';
import { FolderIcon, HomeIcon, MenuIcon, SearchIcon, StarIcon } from '../browse/icons';
import { getConfig } from '../config/config';
import { useT } from '../i18n';
import { NavPanel } from '../nav/NavPanel';
import { searchOrigin } from '../search/common';
import { Sheet } from './Sheet';

/** The hamburger button and the drawer it opens: `top`, the navigation panel, `bottom`. */
export function MenuDrawer({ top, bottom }: { top: ReactNode; bottom: ReactNode }) {
  const t = useT();
  const { key } = useLocation();
  // Open for the location it was opened at: any navigation (a site, folder, favourite, search) closes it.
  const [openAt, setOpenAt] = useState<string | null>(null);
  const open = openAt === key;
  return (
    <>
      <Button className="header-icon-btn menu-btn" aria-label={t('menu')} aria-expanded={open} onPress={() => setOpenAt(key)}>
        <MenuIcon />
      </Button>
      <Sheet side="left" isOpen={open} onClose={() => setOpenAt(null)} title={t('menu')}>
        <div className="drawer-bar">{top}</div>
        <div className="drawer-nav">
          <NavPanel />
        </div>
        <div className="drawer-bar">{bottom}</div>
      </Sheet>
    </>
  );
}

// Browse leads back to the folder browsed last; kept while the document page shows its own bar instead.
let lastFolder = '/';

/** The mobile layout's main destinations, at the bottom of the screen. */
export function BottomNav() {
  const t = useT();
  const location = useLocation();
  const { pathname } = location;
  if (pathname.startsWith('/browse/')) lastFolder = pathname;
  const items = [
    ...(getConfig().home.enabled ? [{ id: 'home', to: '/home', label: t('navHome'), icon: <HomeIcon />, current: pathname === '/home' }] : []),
    { id: 'browse', to: lastFolder, label: t('navBrowse'), icon: <FolderIcon />, current: pathname === '/' || /^\/(browse|site)\//.test(pathname) },
    {
      id: 'search',
      to: pathname === '/search' ? `/search${location.search}` : '/search',
      state: searchOrigin(location),
      label: t('navSearch'),
      icon: <SearchIcon />,
      current: pathname === '/search',
    },
    { id: 'favourites', to: '/favourites', label: t('navFavourites'), icon: <StarIcon filled={false} />, current: pathname === '/favourites' },
  ];
  return (
    <nav className="bottom-nav" aria-label={t('mainNavigation')}>
      <ul>
        {items.map((i) => (
          <li key={i.id}>
            <Link to={i.to} state={i.state} aria-current={i.current ? 'page' : undefined}>
              {i.icon}
              <span>{i.label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
