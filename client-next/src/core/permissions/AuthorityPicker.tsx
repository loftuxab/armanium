import { useId, useState, type ReactNode } from 'react';
import { Input, Label, SearchField } from 'react-aria-components';
import type { Authority } from '../api/permissions';
import { isSearchTerm } from '../api/sites';
import { ShowMore } from '../browse/ShowMore';
import { GroupIcon, UserIcon } from '../browse/icons';
import { useAuthoritySearch } from '../hooks/queries';
import { useDebounced } from '../hooks/useDebounced';
import { useT } from '../i18n';
import { parseSiteGroup } from './authorities';

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="perm-results" aria-labelledby={id}>
      <h3 id={id} className="picker-heading">{title}</h3>
      {children}
    </section>
  );
}

/**
 * Finds a person or a group by name (both paged, 10 at a time) and offers each hit as a button; `fixed` are
 * choices offered without searching. Site groups are never offered (left out of the query and once more here, whatever
 * the index answers), nor the ids in `without`. `isAdded` marks a choice that cannot be picked again; nothing is
 * picked while `busy`. Without `groups` only people are found.
 */
export function AuthorityPicker({ fixed = [], without = [], groups: withGroups = true, isAdded, busy, onPick }: {
  fixed?: Authority[];
  groups?: boolean;
  without?: string[];
  isAdded: (a: Authority) => boolean;
  busy: boolean;
  onPick: (a: Authority) => void;
}) {
  const t = useT();
  const [text, setText] = useState('');
  const term = useDebounced(text.trim(), 300);
  const searching = isSearchTerm(term);
  const people = useAuthoritySearch('people', term, searching);
  const groups = useAuthoritySearch('groups', term, searching && withGroups);
  const list = (items: Authority[]) => (
    <ul className="perm-picks">
      {items.map((a) => {
        const added = isAdded(a);
        return (
          <li key={a.id}>
            <button type="button" className="perm-pick" aria-disabled={added || busy} onClick={() => !added && !busy && onPick(a)}>
              <span className="perm-icon">{a.id.startsWith('GROUP_') ? <GroupIcon /> : <UserIcon />}</span>
              <span className="perm-name">{a.name}</span>
              {a.detail && <span className="muted perm-detail">{a.detail}</span>}
              {a.more && <span className="muted perm-detail">{a.more}</span>}
              {added && <span className="muted perm-detail">({t('permAlreadyAdded')})</span>}
            </button>
          </li>
        );
      })}
    </ul>
  );
  const results = (kind: 'people' | 'groups', query: typeof people) => {
    const items = (query.data?.pages.flatMap((p) => p.items) ?? []).filter((a) => kind === 'people' || (!parseSiteGroup(a.id) && !without.includes(a.id)));
    const total = query.data?.pages[0]?.totalItems ?? 0;
    return (
      <Section title={t(kind === 'people' ? 'permPeople' : 'permGroups')}>
        {query.isError ? (
          <p className="state-error" role="alert">{t('loadError')}</p>
        ) : query.isPending ? (
          <p className="muted" role="status">{t('loading')}</p>
        ) : items.length === 0 ? (
          <p className="muted" role="status">{t('permNoMatch')}</p>
        ) : (
          <>
            {list(items)}
            <ShowMore shown={items.length} total={total} hasMore={query.hasNextPage} loading={query.isFetchingNextPage} onMore={() => void query.fetchNextPage()} />
          </>
        )}
      </Section>
    );
  };

  return (
    <>
      <SearchField className="field" value={text} onChange={setText} autoFocus>
        <Label>{t(withGroups ? 'permAddSearch' : 'personSearch')}</Label>
        <Input />
      </SearchField>
      <span className="muted" role="status">{busy ? t('permSaving') : ''}</span>
      {fixed.length > 0 && <Section title={t('permSuggested')}>{list(fixed)}</Section>}
      {searching ? (
        <>
          {results('people', people)}
          {withGroups && results('groups', groups)}
        </>
      ) : (
        <p className="muted">{t('permAddHint')}</p>
      )}
    </>
  );
}
