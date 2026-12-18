import { useRef, useState } from 'react';
import { Button } from 'react-aria-components';
import { ActionDialog } from '../actions/dialogs';
import type { WriteError } from '../actions/errors';
import { can } from '../actions/permissions';
import { useAuth } from '../auth/AuthContext';
import { ChevronDownIcon } from '../browse/icons';
import { formatNumber } from '../format';
import { useLanguage, useT } from '../i18n';
import type { Messages } from '../i18n/en';
import type { Language } from '../i18n/languages';
import { CloseIcon, useAutoClose, useRemember, type Notice } from '../notifications';
import { awaitingDecision, batchCounts, batchItems, isActive, isFinished, type ConflictChoice, type UploadItem } from './queue';
import { useUploads } from './UploadProvider';

const ERROR_TEXT: Record<WriteError, keyof Messages> = {
  forbidden: 'uploadErrorForbidden',
  locked: 'uploadErrorLocked',
  duplicate: 'uploadErrorDuplicate',
  notFound: 'uploadErrorNotFound',
  invalidName: 'uploadErrorInvalidName',
  tooLarge: 'uploadErrorTooLarge',
  quota: 'uploadErrorQuota',
  network: 'uploadErrorNetwork',
  failed: 'uploadErrorFailed',
};

const TOGGLE_ID = 'uploads-toggle';
/** Where focus goes when the control that had it goes away after the user's own action. */
const fallbackFocus = () => document.getElementById(TOGGLE_ID) ?? document.querySelector<HTMLElement>('#main h1');
const focusLater = (target: () => HTMLElement | null | undefined) => requestAnimationFrame(() => target()?.focus());

function statusText(t: ReturnType<typeof useT>, item: UploadItem, percent: number, language: Language): string {
  const vars = { name: item.name, folder: item.folderName };
  switch (item.status) {
    case 'queued': return t('uploadWaiting');
    case 'running': return t('uploadRunning', { percent: String(percent) });
    case 'conflict': return t('uploadStatusConflict');
    case 'skipped': return t('uploadSkipped');
    case 'cancelled': return t('uploadCancelled');
    case 'refused': return item.refusal?.reason === 'size' ? t('uploadRefusedSize', { max: formatNumber(item.refusal.maxSizeMb, language) }) : t('uploadRefusedName');
    case 'failed': return t(item.error === 'forbidden' && item.mode === 'version' ? 'uploadErrorForbiddenVersion' : ERROR_TEXT[item.error ?? 'failed'], vars);
    case 'done':
      if (item.mode === 'version') return t('uploadDoneVersion', { version: item.result?.versionLabel ?? '' });
      return item.result && item.result.name !== item.file.name ? t('uploadDoneRenamed', { name: item.result.name }) : t('uploadDone');
  }
}

/**
 * One file: name, progress while it runs, its state, and one button that stays in place while the
 * state changes (Cancel, then Retry or Remove), so a finishing upload never takes the focus away.
 */
function UploadRow({ item }: { item: UploadItem }) {
  const t = useT();
  const { language } = useLanguage();
  const { cancel, retry, remove } = useUploads();
  const row = useRef<HTMLLIElement>(null);
  const nameId = `upload-name-${item.id}`;
  const percent = item.file.size > 0 ? Math.min(100, Math.round((item.loaded / item.file.size) * 100)) : 0;
  const name = { name: item.file.name };
  const action = isActive(item) || item.status === 'conflict'
    ? { text: t('cancel'), label: t('uploadCancelLabel', name), run: () => cancel(item.id) }
    : item.status === 'failed' || item.status === 'cancelled'
      ? { text: t('uploadRetry'), label: t('uploadRetryLabel', name), run: () => retry(item.id) }
      : {
          text: t('uploadRemove'),
          label: t('uploadRemoveLabel', name),
          run: () => {
            const li = row.current;
            const next = (li?.nextElementSibling ?? li?.previousElementSibling) as HTMLElement | null;
            remove(item.id);
            focusLater(() => next?.querySelector('button') ?? fallbackFocus());
          },
        };
  return (
    <li ref={row} className={`upload-item upload-${item.status}`}>
      <span className="upload-name" id={nameId}>{item.file.name}</span>
      <span className="upload-status">{statusText(t, item, percent, language)}</span>
      <button type="button" className="btn upload-action" aria-label={action.label} onClick={action.run}>{action.text}</button>
      {item.status === 'running' && (
        <div className="upload-bar" role="progressbar" aria-labelledby={nameId} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
          <span style={{ width: `${percent}%` }} />
        </div>
      )}
    </li>
  );
}

/** Asks once for all name conflicts of one batch. A new version is offered only when every existing item is a document the user may change. */
function ConflictDialog({ batch }: { batch: number }) {
  const t = useT();
  const userId = useAuth().user?.id ?? null;
  const { state, decide, setDeciding } = useUploads();
  const items = batchItems(state, batch).filter((i) => i.status === 'conflict');
  if (items.length === 0) return null;
  const canVersion = items.every((i) => !!i.existing && i.existing.isFile && can(i.existing, 'update', userId));
  const folder = items[0].folderName;
  const close = () => {
    setDeciding(null);
    // The Choose button that opened the dialog is gone once the batch is decided.
    setTimeout(() => focusLater(() => (document.activeElement === document.body ? fallbackFocus() : null)));
  };
  const choose = (choice: ConflictChoice) => {
    decide(batch, choice);
    close();
  };
  return (
    <ActionDialog
      title={items.length === 1 ? t('conflictTitleOne', { name: items[0].file.name, folder }) : t('conflictTitleMany', { count: String(items.length), folder })}
      busy={false}
      onClose={close}
    >
      {items.length > 1 && (
        <ul className="conflict-names">
          {items.map((i) => <li key={i.id}>{i.file.name}</li>)}
        </ul>
      )}
      <p>{t(canVersion ? 'conflictText' : 'conflictTextNoVersion')}</p>
      <div className="dialog-buttons conflict-buttons">
        <Button className="btn" onPress={() => choose('skip')}>{t('conflictSkip')}</Button>
        <Button className="btn" onPress={() => choose('rename')} autoFocus={!canVersion}>{t('conflictKeepBoth')}</Button>
        {canVersion && <Button className="btn btn-primary" onPress={() => choose('version')} autoFocus>{t('conflictVersion')}</Button>}
      </div>
    </ActionDialog>
  );
}

type Counts = ReturnType<typeof batchCounts>;

/** "1 uploaded, 1 failed, 2 skipped": only what there is; a skipped or cancelled file is not counted as uploaded. */
function countsText(t: ReturnType<typeof useT>, c: Counts, withDone: boolean): string {
  const part = (count: number, one: keyof Messages, many: keyof Messages) => (count > 0 ? [t(count === 1 ? one : many, { count: String(count) })] : []);
  return [
    ...(withDone ? part(c.done, 'uploadsIdleOne', 'uploadsIdle') : []),
    ...part(c.failed, 'uploadsIdleFailed', 'uploadsIdleFailed'),
    ...part(c.skipped, 'uploadsIdleSkippedOne', 'uploadsIdleSkipped'),
    ...part(c.cancelled, 'uploadsIdleCancelledOne', 'uploadsIdleCancelled'),
    ...part(c.refused, 'uploadsIdleRefusedOne', 'uploadsIdleRefused'),
  ].join(', ');
}

/** What a finished batch says: "“a.txt” was uploaded to “Alpha”.", "… finished: 3 of 3 uploaded." or "Upload to “Alpha”: 1 of 3 uploaded, 1 failed, 1 skipped." */
function batchResult(t: ReturnType<typeof useT>, items: UploadItem[]): Notice {
  const counts = batchCounts(items);
  const { total, done, failed, refused } = counts;
  const vars = { done: String(done), total: String(total), folder: items[0].folderName };
  const text = total === 1 && done === 1
    ? t('uploadedOne', { name: items[0].result!.name, folder: vars.folder })
    : done === total
      ? t('uploadFinished', vars)
      : t('uploadPartial', { ...vars, rest: countsText(t, counts, false) });
  return { kind: failed > 0 || refused > 0 ? 'error' : 'success', text };
}

/** Says once that the newest batch started, in a live region that is there before the first upload (the queue is not). */
export function UploadStarted() {
  const t = useT();
  const { state } = useUploads();
  const last = state.items.at(-1);
  // Refused files are not uploaded: the batch's result tells about them.
  const batch = last ? batchItems(state, last.batch).filter((i) => i.status !== 'refused') : [];
  return (
    <p className="visually-hidden" role="status">
      {!batch.some(isActive) ? '' : batch.length === 1
        ? t('uploadStartedOne', { name: batch[0].file.name, folder: batch[0].folderName })
        : t('uploadStartedMany', { count: String(batch.length), folder: batch[0].folderName })}
    </p>
  );
}

/**
 * The upload queue: stays while the user moves around the app. At its bottom, in the notice style,
 * what each batch says: its result, or its name conflicts with the one "Choose what to do" button.
 * Collapsing it hides the list, not the summary or the results. With nothing left to do (nothing
 * running, no choice to make, no failure to retry, no refusal to read) it closes on the user's next click elsewhere, on
 * navigation or after 30 s, and its results go to the message centre. Close dismisses all of it
 * whenever nothing runs; a finished row can be removed on its own, a failed one only retried.
 */
export function UploadPanel() {
  const t = useT();
  const remember = useRemember();
  const { state, clearAll, deciding, setDeciding } = useUploads();
  const [open, setOpen] = useState(true);
  const section = useRef<HTMLElement>(null);
  // Removed rows only count in their batch's result.
  const items = state.items.filter((i) => !i.cleared);
  const active = items.filter(isActive).length;
  const finished = items.filter(isFinished).length;
  const failed = items.filter((i) => i.status === 'failed').length;
  const refused = items.filter((i) => i.status === 'refused').length;
  const undecided = items.filter((i) => i.status === 'conflict').length;
  const waiting = awaitingDecision(state);
  const batches = [...new Set(items.map((i) => i.batch))];
  const results = batches.flatMap((batch) => {
    const all = batchItems(state, batch);
    return all.every(isFinished) ? [{ batch, ...batchResult(t, all) }] : [];
  });
  // A failure waits for Retry, a refusal's reason for being read: only the user closes the popup then.
  const idle = items.length > 0 && finished === items.length && failed === 0 && refused === 0 && deciding === null;
  useAutoClose(section, idle, false, () => {
    for (const { kind, text } of results) remember({ kind, text });
    clearAll();
  });
  if (items.length === 0) return null;
  const close = () => {
    // Explicitly dismissed: nothing goes to the message centre. Focus moves only if it was inside.
    const inside = section.current?.contains(document.activeElement);
    clearAll();
    if (inside) focusLater(() => document.querySelector<HTMLElement>('#main h1'));
  };
  return (
    <section ref={section} className="uploads" aria-labelledby="uploads-title">
      <div className="uploads-head">
        <h2 id="uploads-title" className="uploads-title">{t('uploads')}</h2>
        <span className="uploads-summary">
          {active > 0
            ? t('uploadsActive', { count: String(active), total: String(items.length) })
            : undecided > 0
              ? [t('uploadsDeciding', { count: String(undecided) }), ...(failed > 0 ? [t('uploadsIdleFailed', { count: String(failed) })] : [])].join(', ')
              : countsText(t, batchCounts(items), true)}
        </span>
        <button
          type="button"
          id={TOGGLE_ID}
          className={open ? 'icon-btn uploads-toggle' : 'icon-btn uploads-toggle collapsed'}
          aria-expanded={open}
          aria-controls="uploads-list"
          aria-label={t('uploadsList')}
          onClick={() => setOpen(!open)}
        >
          <ChevronDownIcon />
        </button>
        {active === 0 && (
          <button type="button" className="icon-btn" aria-label={t('uploadsClose')} onClick={close}>
            <CloseIcon />
          </button>
        )}
      </div>
      <ul id="uploads-list" className="uploads-list" hidden={!open}>
        {items.map((item) => <UploadRow key={item.id} item={item} />)}
      </ul>
      {/* Announced as notices were: failures at once, the rest politely. */}
      <div className="uploads-notes">
        {results.filter((r) => r.kind === 'error').map((r) => (
          <div key={r.batch} className="notice notice-error" role="alert"><p>{r.text}</p></div>
        ))}
        {/* Each addition is announced on its own, not the whole region again; leaving is silent. */}
        <div role="status" aria-atomic="false" aria-relevant="additions">
          {waiting.map((batch) => {
            const conflicts = batchItems(state, batch).filter((i) => i.status === 'conflict');
            return (
              <div key={batch} className="notice uploads-decide">
                <p>
                  {conflicts.length === 1
                    ? t('uploadConflictOne', { name: conflicts[0].file.name, folder: conflicts[0].folderName })
                    : t('uploadConflictMany', { count: String(conflicts.length), folder: conflicts[0].folderName })}
                </p>
                <button type="button" className="btn notice-action" onClick={() => setDeciding(batch)}>{t('uploadChoose')}</button>
              </div>
            );
          })}
          {results.filter((r) => r.kind === 'success').map((r) => (
            <div key={r.batch} className="notice"><p>{r.text}</p></div>
          ))}
        </div>
      </div>
      {deciding !== null && <ConflictDialog batch={deciding} />}
    </section>
  );
}
