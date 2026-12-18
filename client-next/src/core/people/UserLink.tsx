import { Fragment, type ReactNode } from 'react';
import { Button, Dialog, DialogTrigger, Heading, Popover } from 'react-aria-components';
import { isNotFoundOrForbidden } from '../api/client';
import { usePerson } from '../hooks/queries';
import { useT } from '../i18n';
import type { Messages } from '../i18n/en';

/**
 * A user's name as a button that opens what the repository stores about the user, in a pop-up that a press outside or
 * Escape closes (focus goes back to the name). The user is read only when it opens. Without an id the name is plain text.
 */
export function UserLink({ id, name }: { id: string; name: string }) {
  if (!id) return <>{name}</>;
  return (
    <DialogTrigger>
      <Button className="link-btn user-link">{name || id}</Button>
      <Popover className="menu-popover user-popover" placement="bottom start">
        <Dialog className="user-card">
          <UserCard id={id} name={name || id} />
        </Dialog>
      </Popover>
    </DialogTrigger>
  );
}

// Never typed: marks where the name goes in a translated sentence.
const MARK = '\u{E000}';

/** A translated sentence with the user's name, at its first `{user}`, as the pop-up button (later ones as plain text). */
export function UserInText({ text, id, name }: { text: (user: string) => string; id: string; name: string }) {
  const [first, ...rest] = text(MARK).split(MARK);
  return (
    <>
      {first}
      {rest.map((part, i) => <Fragment key={i}>{i === 0 ? <UserLink id={id} name={name} /> : name || id}{part}</Fragment>)}
    </>
  );
}

function UserCard({ id, name }: { id: string; name: string }) {
  const t = useT();
  const { data: p, error, isPending } = usePerson(id);
  const full = p ? p.displayName || [p.firstName, p.lastName].filter(Boolean).join(' ') || p.id : name;
  const rows: [keyof Messages, ReactNode][] = p
    ? ([
        ['userId', p.id],
        ['userEmail', p.email && <a href={`mailto:${p.email}`}>{p.email}</a>],
        ['userJobTitle', p.jobTitle],
        ['userOrganisation', p.company?.organization],
        ['userLocation', p.location],
        ['userTelephone', p.telephone],
        ['userMobile', p.mobile],
        ['userDescription', p.description],
        ['userStatus', p.userStatus],
      ] as [keyof Messages, ReactNode][]).filter(([, v]) => v)
    : [];
  return (
    <>
      <Heading slot="title" level={2} className="user-card-name">{full}</Heading>
      {isPending ? (
        <p className="muted" role="status">{t('loading')}</p>
      ) : !p ? (
        <p className="muted" role="status">{t(isNotFoundOrForbidden(error) ? 'userNoInfo' : 'loadError')}</p>
      ) : (
        <>
          {p.enabled === false && <p className="user-disabled">{t('userDisabled')}</p>}
          <dl className="detail-list">
            {rows.map(([label, value]) => (
              <Fragment key={label}>
                <dt>{t(label)}</dt>
                <dd>{value}</dd>
              </Fragment>
            ))}
          </dl>
        </>
      )}
    </>
  );
}
