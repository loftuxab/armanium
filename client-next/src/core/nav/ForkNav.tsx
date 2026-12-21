import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { forkNavItems, forkNavTitle, isCurrentNav, resolveNavItems, resolveNavTitle } from '../customPages';
import { useT } from '../i18n';
import { NavSection } from './NavSection';

/** The nav items src/custom registers that this user gets, with their labels (a failing fork function is caught). */
export function useForkNavItems(): { id: string; label: string; to: string }[] {
  const t = useT();
  const { user } = useAuth();
  return resolveNavItems(forkNavItems(), user, t);
}

/** The fork's links, a section after core's (titled `navTitle`, default "More"), rows as Shared Files and My Files; nothing without any. */
export function ForkNavSection() {
  const t = useT();
  const items = useForkNavItems();
  const { pathname } = useLocation();
  if (items.length === 0) return null;
  return (
    <NavSection id="fork" title={resolveNavTitle(forkNavTitle(), t)}>
      <ul className="nav-list">
        {items.map((i) => (
          <li key={i.id} className="nav-site-row">
            <Link to={i.to} className="nav-site" aria-current={isCurrentNav(pathname, i.to) ? 'page' : undefined}>
              <span className="nav-site-title">{i.label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </NavSection>
  );
}
