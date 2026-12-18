import type { AppNode } from '../api/nodes';
import { useAuth } from '../auth/AuthContext';
import { checkoutState } from '../checkout/checkoutRules';
import { fileChip } from '../format';
import { useT } from '../i18n';
import { LockIcon } from './icons';
import { UserInText } from '../people/UserLink';

/** File-type chip; the text on it carries the meaning, the colour pair only supports it. */
export function FileChip({ node, large = false, id }: { node: AppNode; large?: boolean; id?: string }) {
  const t = useT();
  const { kind, label } = fileChip(node.mimeType, node.name, { image: t('chipImage'), file: t('chipFile') });
  return <span id={id} className={`chip chip-${kind}${large ? ' chip-large' : ''}`}>{label}</span>;
}

/**
 * Says by whom the document is locked, or checked out when it is the original of a working copy, or being
 * edited online when the OnlyOffice plugin holds the lock ("you" for the signed-in user): visibly with `full`,
 * else only to assistive technology, beside the short visible word.
 */
export function LockBadge({ node, full = false }: { node: AppNode; full?: boolean }) {
  const t = useT();
  const userId = useAuth().user?.id ?? null;
  const [word, by, byYou] = node.checkedOut
    ? (['checkedOut', 'checkedOutBy', 'checkedOutByYou'] as const)
    : checkoutState(node) === 'editingOnline'
      ? (['editedOnline', 'editedOnlineBy', 'editedOnlineByYou'] as const)
      : (['locked', 'lockedBy', 'lockedByYou'] as const);
  const owner = node.lockOwner !== null && node.lockOwner === userId ? t(byYou) : node.lockOwnerName && t(by, { name: node.lockOwnerName });
  const text = owner || t(word);
  return (
    <span className="lock-badge">
      <LockIcon />
      {full && owner && node.lockOwner !== userId ? (
        <UserInText text={(name) => t(by, { name })} id={node.lockOwner ?? ''} name={node.lockOwnerName ?? ''} />
      ) : full || !owner ? text : (
        <>
          <span aria-hidden="true">{t(word)}</span>
          <span className="visually-hidden">{text}</span>
        </>
      )}
    </span>
  );
}

/** The lock badge (decided by `isLocked`, not by the aspect; the aspect only tells which words it uses) and the working-copy badge (by the aspect, never by the name). */
export function NodeBadges({ node, full = false }: { node: AppNode; full?: boolean }) {
  const t = useT();
  return (
    <>
      {node.isLocked && <LockBadge node={node} full={full} />}
      {node.workingCopy && <span className="working-copy-badge">{t('workingCopy')}</span>}
    </>
  );
}
