import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button, Label, Radio, RadioGroup } from 'react-aria-components';
import { useMatch, useNavigate } from 'react-router-dom';
import { ActionDialog, DialogButtons, useRefused, type ActionDialogProps } from '../actions/dialogs';
import { refreshCheckout, useDeleteNode } from '../actions/mutations';
import { cancelCheckOut, checkIn, checkOut, getLinkedNode, isLostAnswer, lockNode, settleRelease, unlockNode, type CheckInResult, type Settled } from '../api/checkout';
import { httpStatus } from '../api/client';
import { getNode, type AppNode } from '../api/nodes';
import { useRunAction } from '../actions/ActionHost';
import { useAuth } from '../auth/AuthContext';
import type { DocumentAction } from '../documentActions';
import { mayDeleteWorkingCopy } from './checkoutRules';
import type { VersionInput } from '../api/versions';
import { queryKeys, useLinkedNode } from '../hooks/queries';
import { useT } from '../i18n';
import type { Messages } from '../i18n/en';
import { useForget, useNotify } from '../notifications';
import { latestSearchParams, useChangeSearch } from '../routerLocation';
import { useTooLarge } from '../upload/useTooLarge';
import { VersionFields } from '../versions/VersionFields';

/**
 * A refusal: 409 and 422 get the step's own text (`conflict`), anything else the usual one (403, 404,
 * failed). The node, the other half of its check-out and their lists load again either way.
 */
function useCheckoutRefused() {
  const t = useT();
  const notify = useNotify();
  const refused = useRefused();
  const qc = useQueryClient();
  return (error: unknown, node: AppNode, conflict?: keyof Messages, otherId?: string) => {
    const status = httpStatus(error);
    if (conflict && (status === 409 || status === 422)) notify({ kind: 'error', text: t(conflict, { name: node.name }) });
    else refused(error, node);
    void refreshCheckout(qc, node, otherId);
  };
}

/** Only offered from the notice of a lost check-in or cancel answer with no original found (`settleRelease`). */
const deleteWorkingCopyAction: DocumentAction = {
  id: 'deleteWorkingCopy', label: 'actionDeleteWorkingCopy', placements: [], isAvailable: () => true, dialog: DeleteWorkingCopyDialog,
};

/**
 * A lost answer the repository did not settle (`settleRelease` unknown): nothing is claimed and the view
 * loads again. `orphan` (still there, no original found): the notice offers Delete working copy to who
 * may, as a condition. Else, from a working copy whose original is known, it opens the original; once the
 * refresh shows the working copy gone, a selection of it moves to the original (or is cleared).
 */
function useUnknownOutcome() {
  const t = useT();
  const notify = useNotify();
  const forget = useForget();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const change = useChangeSearch();
  const run = useRunAction();
  return (node: AppNode, other?: AppNode | null, orphan?: AppNode) => {
    const original = node.workingCopy ? other : undefined;
    const mayDelete = !!orphan && mayDeleteWorkingCopy(orphan);
    const id = notify({
      kind: 'error',
      text: mayDelete ? `${t('lostAnswerUnknown')} ${t('deleteIfOriginalGone', { name: orphan!.name })}` : t('lostAnswerUnknown'),
      ...(mayDelete
        ? { action: { label: t('actionDeleteWorkingCopy'), onAction: () => run(deleteWorkingCopyAction, orphan!, null, { onDone: () => forget(id) }) } }
        : original && { action: { label: t('openOriginal'), onAction: () => navigate(`/document/${original.id}`) } }),
    });
    void refreshCheckout(qc, node, other?.id).then(() => {
      const read = qc.getQueryState(queryKeys.node(node.id));
      if (read?.status !== 'error' || httpStatus(read.error) !== 404 || latestSearchParams().get('sel') !== node.id) return;
      change((latest) => {
        if (original) latest.set('sel', original.id);
        else latest.delete('sel');
        return latest;
      }, { replace: true });
    });
  };
}

/**
 * Check in or cancel not done. After a lost answer (`settled`) nothing is claimed (`useUnknownOutcome`).
 * CMIS 404: the check-out is over (checked in or cancelled, by anyone: also by this user's own earlier
 * request whose answer was lost); from a working copy the view
 * moves to its original when that is known. `other`: the other half of the check-out, as last read.
 */
function useReleaseRefused() {
  const t = useT();
  const notify = useNotify();
  const qc = useQueryClient();
  const refused = useCheckoutRefused();
  const follow = useFollow();
  const unknown = useUnknownOutcome();
  return (error: unknown, node: AppNode, other: AppNode | null | undefined, conflict?: keyof Messages, settled?: Settled) => {
    const original = node.workingCopy ? other : node;
    if (settled?.state === 'unknown') unknown(node, other, settled.orphan);
    else if (httpStatus(error) === 404) {
      notify({ kind: 'error', text: t('noLongerCheckedOut', { name: original?.name ?? node.name }) });
      if (node.workingCopy && original) follow(node, original.id);
      void refreshCheckout(qc, node, other?.id);
    } else refused(error, node, conflict, other?.id);
  };
}

/**
 * Moves the document page or the selection (`?sel=`) from a node that is gone to the one that replaces it;
 * without one, the page goes to the node's folder and the selection is cleared.
 */
function useFollow() {
  const navigate = useNavigate();
  const change = useChangeSearch();
  const documentId = useMatch('/document/:id')?.params.id;
  return (from: AppNode, toId?: string) => {
    if (documentId === from.id) {
      if (toId) navigate(`/document/${toId}`, { replace: true });
      else if (from.parentId) navigate(`/browse/${from.parentId}`, { replace: true });
    } else if (latestSearchParams().get('sel') === from.id) {
      change((latest) => {
        if (toId) latest.set('sel', toId);
        else latest.delete('sel');
        return latest;
      }, { replace: true });
    }
  };
}

const rowOf = (id: string) => () => document.querySelector<HTMLElement>(`[data-key="${CSS.escape(id)}"], [data-node-id="${CSS.escape(id)}"]`);

/**
 * Check out: lock only (a write lock, new versions go on the document itself) or lock and create a
 * working copy (CMIS check-out). The choice is required; the working copy is preselected.
 */
export function CheckOutDialog({ node, onClose }: ActionDialogProps) {
  const t = useT();
  const notify = useNotify();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const refused = useCheckoutRefused();
  const [mode, setMode] = useState<'lock' | 'workingCopy'>('workingCopy');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      if (mode === 'lock') {
        await lockNode(node.id);
        notify({ kind: 'success', text: t('lockedDone', { name: node.name }) });
      } else {
        const copy = await checkOut(node.id);
        notify(copy ? {
          kind: 'success',
          text: t('checkedOutDone', { name: node.name, copy: copy.name }),
          action: { label: t('openWorkingCopy'), onAction: () => navigate(`/document/${copy.id}`) },
        } : { kind: 'success', text: t('checkedOutNoCopy', { name: node.name }) });
      }
      onClose();
      void refreshCheckout(qc, node);
    } catch (error) {
      onClose();
      refused(error, node, 'checkOutConflict');
    }
  };

  const option = (value: typeof mode, label: keyof Messages, help: keyof Messages) => (
    // The preselected choice gets focus, so the arrow keys change it at once.
    <Radio value={value} className="radio radio-help" autoFocus={value === 'workingCopy'}>
      <span>
        <span className="radio-label">{t(label)}</span>
        <span className="muted">{t(help)}</span>
      </span>
    </Radio>
  );
  return (
    <ActionDialog title={t('checkOutTitle', { name: node.name })} busy={busy} onClose={onClose}>
      <form className="dialog-form" onSubmit={(e) => void submit(e)}>
        <RadioGroup className="field radio-group" value={mode} onChange={(v) => setMode(v as typeof mode)} isRequired>
          <Label>{t('checkOutMode')}</Label>
          {option('lock', 'checkOutLockOnly', 'checkOutLockOnlyHelp')}
          {option('workingCopy', 'checkOutWorkingCopy', 'checkOutWorkingCopyHelp')}
        </RadioGroup>
        <DialogButtons submit={t('actionCheckOut')} onCancel={() => onClose()} />
      </form>
    </ActionDialog>
  );
}

/** Unlock needs no confirmation: it runs at once and says how it went. */
export function UnlockAction({ node, onClose }: ActionDialogProps) {
  const t = useT();
  const notify = useNotify();
  const qc = useQueryClient();
  const refused = useCheckoutRefused();
  const started = useRef(false);
  useEffect(() => {
    // Once, also when React runs the effect twice in development.
    if (started.current) return;
    started.current = true;
    unlockNode(node.id).then(
      () => {
        notify({ kind: 'success', text: t('unlocked', { name: node.name }) });
        onClose();
        void refreshCheckout(qc, node);
      },
      (error: unknown) => {
        onClose();
        refused(error, node, 'unlockConflict');
      },
    );
  });
  return null;
}

/**
 * Cancel a check-out, from the original or from the working copy, after a warning: the working copy and
 * every change in it are lost. From the working copy, the view moves to the original.
 */
export function CancelCheckOutDialog({ node, onClose }: ActionDialogProps) {
  const t = useT();
  const notify = useNotify();
  const qc = useQueryClient();
  const refused = useReleaseRefused();
  const follow = useFollow();
  const started = useRef(false);
  const [busy, setBusy] = useState(false);

  const confirm = async () => {
    // Busy until the outcome is known: no second request.
    if (started.current) return;
    started.current = true;
    setBusy(true);
    const cached = qc.getQueryData<AppNode | null>(queryKeys.linked(node.id));
    const linked = cached !== undefined ? cached : await getLinkedNode(node).catch(() => undefined);
    const original = node.workingCopy ? linked : node;
    try {
      await cancelCheckOut(node);
    } catch (error) {
      // A lost answer may hide a cancel that went through: the repository is asked first.
      const settled = isLostAnswer(error) ? await settleRelease(node.workingCopy ? node.id : linked?.id) : undefined;
      if (settled?.state !== 'done') {
        onClose();
        refused(error, node, linked, undefined, settled);
        return;
      }
    }
    notify({ kind: 'success', text: t('checkOutCancelled', { name: original?.name ?? node.name }) });
    if (node.workingCopy) follow(node, original?.id);
    onClose(original ? rowOf(original.id) : undefined);
    void refreshCheckout(qc, original ?? node, node.workingCopy ? node.id : linked?.id);
  };

  return (
    <ActionDialog title={t('cancelCheckOutTitle', { name: node.name })} busy={busy} onClose={onClose} alert>
      <p>{t('cancelCheckOutText')}</p>
      <div className="dialog-buttons">
        <Button className="btn" onPress={() => onClose()} isDisabled={busy} autoFocus>{t('keepCheckedOut')}</Button>
        <Button className="btn btn-danger" onPress={() => void confirm()} aria-disabled={busy || undefined}>{t('actionCancelCheckOut')}</Button>
      </div>
    </ActionDialog>
  );
}

/**
 * Check in a working copy: optionally a new file (else its current content), major or minor, a comment,
 * and then release the document or keep it checked out. Keeping it checks it out again after the check-in
 * (the repository has no flag for that); the view follows the original, or the new working copy. Busy
 * from submit until the outcome is known: no Cancel, no Escape, no second request.
 */
export function CheckInDialog({ node, onClose }: ActionDialogProps) {
  const t = useT();
  const notify = useNotify();
  const qc = useQueryClient();
  const refused = useReleaseRefused();
  const follow = useFollow();
  const userId = useAuth().user?.id;
  const id = useId();
  const original = useLinkedNode(node).data;
  const started = useRef(false);
  const [file, setFile] = useState<File | null>(null);
  const [input, setInput] = useState<VersionInput>({ major: false, comment: '' });
  const [after, setAfter] = useState<'release' | 'keep'>('release');
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const tooLarge = useTooLarge(file);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (started.current) return;
    if (tooLarge !== null) {
      fileInput.current?.focus();
      return;
    }
    started.current = true;
    setBusy(true);
    let result: CheckInResult;
    try {
      result = await checkIn(node.id, input, file);
    } catch (error) {
      // A lost answer may hide a check-in that went through: the repository is asked first.
      const settled = isLostAnswer(error) ? await settleRelease(node.id) : undefined;
      if (settled?.state !== 'done') {
        onClose();
        refused(error, node, original, 'checkInNameConflict', settled);
        return;
      }
      // Done. The original, when known, is read for the new version's label; without it no number is named.
      const read = original && (await getNode(original.id).catch(() => null));
      result = { originalId: original?.id ?? '', name: read?.name ?? original?.name ?? '', versionLabel: read?.versionLabel ?? '' };
    }
    const vars = { version: result.versionLabel, name: result.name || original?.name || node.name };
    const say = (kind: 'success' | 'error', key: 'checkedIn' | 'checkedInKept' | 'keepFailed' | 'keepUnknown') =>
      notify({ kind, text: t(vars.version ? key : `${key}Unnumbered`, vars) });
    let next = result.originalId;
    if (after === 'release') say('success', 'checkedIn');
    else if (!next) say('error', 'keepFailed');
    else {
      try {
        next = (await checkOut(next))?.id ?? next;
        say('success', 'checkedInKept');
      } catch (error) {
        if (!isLostAnswer(error)) say('error', 'keepFailed');
        else {
          // The answer to the second check-out was lost: the original is read once.
          const now = await getNode(next).catch(() => null);
          const copy = now?.checkedOut && (await getLinkedNode(now).catch(() => null));
          if (now && !now.checkedOut) say('error', 'keepFailed');
          // Checked out again, but by this user only if the working copy says so.
          else if (copy && copy.workingCopyOwner === userId) {
            next = copy.id;
            say('success', 'checkedInKept');
          }
          // The check-in is done; only whether it is checked out again is unknown.
          else say('error', 'keepUnknown');
        }
      }
    }
    follow(node, next || undefined);
    onClose(next ? rowOf(next) : undefined);
    // The original keeps its id and folder; the working copy is gone.
    void refreshCheckout(qc, result.originalId ? { ...(original ?? node), id: result.originalId, workingCopy: false } : node, node.id);
  };

  return (
    <ActionDialog title={t('checkInTitle', { name: original?.name ?? node.name })} busy={busy} onClose={onClose}>
      <form className="dialog-form" onSubmit={(e) => void submit(e)} noValidate>
        <div className="field">
          <label htmlFor={`${id}-file`}>{t('fieldFile')}</label>
          <input
            ref={fileInput}
            id={`${id}-file`}
            type="file"
            autoFocus
            aria-invalid={tooLarge !== null || undefined}
            aria-describedby={tooLarge !== null ? `${id}-error ${id}-help` : `${id}-help`}
            onChange={(e) => setFile(e.currentTarget.files?.[0] ?? null)}
          />
          <div role="status">{tooLarge !== null && <p id={`${id}-error`} className="field-error">{tooLarge}</p>}</div>
          <p id={`${id}-help`} className="muted field-help">{t('checkInFileHelp')}</p>
        </div>
        <VersionFields current={original?.versionLabel ?? node.versionLabel} value={input} onChange={setInput} />
        <RadioGroup className="field radio-group" value={after} onChange={(v) => setAfter(v as typeof after)} isRequired>
          <Label>{t('checkInAfter')}</Label>
          <Radio value="release" className="radio">{t('checkInRelease')}</Radio>
          <Radio value="keep" className="radio">{t('checkInKeep')}</Radio>
        </RadioGroup>
        <div role="status">{busy && <p className="muted">{t('checkInProgress')}</p>}</div>
        {/* While busy the pressed button is aria-disabled, not disabled: a disabled button drops focus to the page body. */}
        <div className="dialog-buttons">
          <Button className="btn" onPress={() => onClose()} isDisabled={busy}>{t('cancel')}</Button>
          <Button type="submit" className="btn btn-primary" aria-disabled={busy || undefined}>{t('actionCheckIn')}</Button>
        </div>
      </form>
    </ActionDialog>
  );
}

/**
 * Delete a working copy that could be neither checked in nor cancelled and has no original to be found
 * (see `mayDeleteWorkingCopy`): when the original was deleted, this is the only way out. It does not go to
 * the trashcan (ACS 26.1), so there is no Undo. `onDone` takes away the notice that offered it. A lost
 * answer is settled like a check-in's: the working copy read once, 404 is done, anything else unknown.
 */
export function DeleteWorkingCopyDialog({ node, onClose, onDone }: ActionDialogProps) {
  const t = useT();
  const notify = useNotify();
  const refused = useCheckoutRefused();
  const unknown = useUnknownOutcome();
  const qc = useQueryClient();
  const remove = useDeleteNode();
  const follow = useFollow();
  const started = useRef(false);
  const [busy, setBusy] = useState(false);

  const confirm = async () => {
    if (started.current) return;
    started.current = true;
    setBusy(true);
    try {
      await remove.mutateAsync(node);
    } catch (error) {
      // A lost answer may hide a delete that went through: the working copy is read once; gone is done.
      const gone = isLostAnswer(error) && (await getNode(node.id).then(() => false, (e: unknown) => httpStatus(e) === 404));
      if (!gone) {
        onClose();
        if (isLostAnswer(error)) unknown(node);
        else refused(error, node);
        return;
      }
      void refreshCheckout(qc, node);
    }
    notify({ kind: 'success', text: t('workingCopyDeleted', { name: node.name }) });
    onDone?.();
    follow(node);
    onClose();
  };

  return (
    <ActionDialog title={t('deleteWorkingCopyTitle', { name: node.name })} busy={busy} onClose={onClose} alert>
      <p>{t('deleteWorkingCopyText')}</p>
      <div className="dialog-buttons">
        <Button className="btn" onPress={() => onClose()} isDisabled={busy} autoFocus>{t('cancel')}</Button>
        <Button className="btn btn-danger" onPress={() => void confirm()} aria-disabled={busy || undefined}>{t('actionDeleteWorkingCopy')}</Button>
      </div>
    </ActionDialog>
  );
}
