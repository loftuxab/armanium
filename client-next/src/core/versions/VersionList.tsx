import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type FormEvent } from 'react';
import { Button } from 'react-aria-components';
import { ActionDialog, DialogButtons, useRefused } from '../actions/dialogs';
import { writeError } from '../actions/errors';
import { refreshVersions } from '../actions/mutations';
import { can } from '../actions/permissions';
import { httpStatus } from '../api/client';
import type { AppNode } from '../api/nodes';
import { versionDownloadPath } from '../api/downloads';
import { SaveDialog } from '../actions/DownloadDialog';
import { deleteVersion, listVersions, revertVersion, VERSIONS_PAGE_SIZE, type AppVersion, type VersionInput } from '../api/versions';
import { useAuth } from '../auth/AuthContext';
import { ShowMore } from '../browse/ShowMore';
import { formatDateTime, formatSize } from '../format';
import { queryKeys, useVersions } from '../hooks/queries';
import { useLanguage, useT } from '../i18n';
import { useNotify } from '../notifications';
import { VersionFields } from './VersionFields';
import { currentVersion, uniqueByLabel } from './versionRules';
import { UserInText } from '../people/UserLink';

/** Revert to `version`: major or minor and a comment, as the API takes them. */
function RevertDialog({ node, version, onClose }: { node: AppNode; version: AppVersion; onClose: () => void }) {
  const t = useT();
  const notify = useNotify();
  const refused = useRefused();
  const qc = useQueryClient();
  const [input, setInput] = useState<VersionInput>({ major: false, comment: '' });
  const revert = useMutation({ mutationFn: () => revertVersion(node.id, version.label, input) });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (revert.isPending) return;
    try {
      const label = await revert.mutateAsync();
      notify({ kind: 'success', text: t('reverted', { name: node.name, old: version.label, version: label }) });
      onClose();
      void refreshVersions(qc, node);
    } catch (error) {
      onClose();
      refused(error, node);
      void qc.invalidateQueries({ queryKey: queryKeys.versions(node.id) });
    }
  };

  return (
    <ActionDialog title={t('revertTitle', { name: node.name, version: version.label })} busy={revert.isPending} onClose={onClose}>
      <form className="dialog-form" onSubmit={(e) => void submit(e)}>
        <p>{t('revertText', { version: version.label })}</p>
        <VersionFields current={node.versionLabel} value={input} onChange={setInput} />
        <DialogButtons submit={t('versionRevert')} onCancel={onClose} />
      </form>
    </ActionDialog>
  );
}

/**
 * Delete `version` for good. The repository's answer is told by status, not by its English summary. Closes with
 * whether the row is gone, and the re-read of the list, so the caller can place focus once it is in.
 */
function DeleteVersionDialog({ node, version, onClose }: { node: AppNode; version: AppVersion; onClose: (deleted: boolean, reread?: Promise<unknown>) => void }) {
  const t = useT();
  const notify = useNotify();
  const refused = useRefused();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  // A ref: state is stale for a second activation in the same task.
  const started = useRef(false);
  const vars = { name: node.name, version: version.label };

  const confirm = async () => {
    if (started.current) return;
    started.current = true;
    const reread = () => qc.invalidateQueries({ queryKey: queryKeys.versions(node.id) });
    setBusy(true);
    // The repository deletes the current version when asked and reverts the document, so it is asked right before:
    // the list on screen (or the cache) may be older than another user's delete. A window of milliseconds remains.
    let newest: string | undefined;
    try {
      newest = (await listVersions(node.id, 0, 1)).items[0]?.label;
      // An answer that names no newest version says nothing: the cached label must not stand in for it.
      if (!newest) throw new Error('no newest version');
    } catch {
      notify({ kind: 'error', text: t('versionDeleteFailed', vars) });
      return onClose(false, reread());
    }
    if (currentVersion(version.label, newest, node.versionLabel).guarded) {
      notify({ kind: 'error', text: t('versionDeleteCurrent', vars) });
      return onClose(false, refreshVersions(qc, node));
    }
    let gone = true;
    let nodeRead: Promise<unknown> | undefined;
    try {
      await deleteVersion(node.id, version.label);
      notify({ kind: 'success', text: t('versionDeleted', vars) });
    } catch (error) {
      const status = httpStatus(error);
      const kind = writeError(error);
      gone = false;
      if (kind === 'forbidden' || kind === 'locked') nodeRead = refused(error, node, kind);
      else {
        gone = status === 404;
        notify({ kind: 'error', text: t(status === 404 ? 'versionDeleteGone' : status === 422 ? 'versionDeleteLast' : 'versionDeleteFailed', vars) });
      }
    }
    // Closed first, the list is read again meanwhile (either way; the node is unchanged by deleting an older version).
    // A refusal or failure leaves the row, so focus goes back to its button.
    // After a refusal the node is read again too: it can take the button (and its focus) away a moment later.
    onClose(gone, Promise.all([reread(), nodeRead]));
  };

  return (
    <ActionDialog title={t('versionDeleteTitle', vars)} busy={busy} onClose={() => onClose(false)} alert>
      <p>{t('versionDeleteText', vars)}</p>
      <div className="dialog-buttons">
        <Button className="btn" onPress={() => onClose(false)} isDisabled={busy} autoFocus>{t('cancel')}</Button>
        <Button className="btn btn-danger" onPress={() => void confirm()}>{t('actionDelete')}</Button>
      </div>
    </ActionDialog>
  );
}

function VersionItem({ node, version, current, canRevert, canDelete, onRevert, onDelete }: {
  node: AppNode;
  version: AppVersion;
  current: boolean;
  canRevert: boolean;
  canDelete: boolean;
  onRevert: () => void;
  onDelete: (from: HTMLElement) => void;
}) {
  const t = useT();
  const { language } = useLanguage();
  const vars = { version: version.label };
  const [saving, setSaving] = useState(false);
  const about = (user: string) =>
    [t('dateBy', { date: formatDateTime(version.modifiedAt, language), user }), formatSize(version.sizeInBytes, language)].filter(Boolean).join(' · ');
  return (
    <li className={current ? 'version current' : 'version'} tabIndex={-1} data-version={version.label}>
      <div className="version-head">
        <span className="mono version-label">{version.label}</span>
        <span className="version-kind">{t(version.major ? 'versionMajor' : 'versionMinor')}</span>
        {current && <span className="version-current">{t('versionCurrent')}</span>}
      </div>
      <span className="muted version-about"><UserInText text={about} id={version.modifiedById} name={version.modifiedBy} /></span>
      {version.comment && <p className="version-comment">{version.comment}</p>}
      <div className="version-actions">
        <Button className="btn" aria-label={t('versionDownloadLabel', vars)} onPress={() => setSaving(true)}>{t('actionDownload')}</Button>
        {saving && (
          <SaveDialog
            title={t('versionDownloadLabel', vars)}
            path={versionDownloadPath(node.id, version.label)}
            fallbackName={node.name}
            onClose={() => setSaving(false)}
          />
        )}
        {canRevert && (
          <Button className="btn" aria-label={t('versionRevertLabel', vars)} onPress={onRevert}>{t('versionRevert')}</Button>
        )}
        {/* Never the current version: the repository would allow it and revert the document. */}
        {canDelete && (
          <Button className="btn" aria-label={t('versionDeleteLabel', vars)} onPress={(e) => onDelete(e.target as HTMLElement)}>{t('actionDelete')}</Button>
        )}
      </div>
    </li>
  );
}

/** The Versions tab: the history newest first, ten at a time, each with Download, Revert (update permission) and Delete (delete permission). */
export function VersionList({ node }: { node: AppNode }) {
  const t = useT();
  const userId = useAuth().user?.id ?? null;
  const versions = useVersions(node.id);
  const [reverting, setReverting] = useState<AppVersion | null>(null);
  const [deleting, setDeleting] = useState<{ version: AppVersion; from: HTMLElement; panel: HTMLElement | null; near: string[] } | null>(null);
  const items = uniqueByLabel(versions.data?.pages.flatMap((p) => p.items) ?? []);
  const total = versions.data?.pages[0]?.totalItems ?? 0;

  if (versions.isPending) return <p className="muted" role="status">{t('loading')}</p>;
  // Focusable: after a delete the list this replaces had focus, and the tab panel itself cannot take it.
  if (versions.isError) return <p className="state-error" role="alert" tabIndex={-1}>{t('loadError')}</p>;
  if (items.length === 0) return <p className="muted">{t('versionsNone')}</p>;
  const canRevert = can(node, 'update', userId);
  const canDelete = can(node, 'delete', userId);

  const closeDelete = (deleted: boolean, reread?: Promise<unknown>) => {
    const current = deleting;
    setDeleting(null);
    if (!current) return;
    // The deleted row goes away: focus the next older version (else the newer one), not <body>. Cancel or a refusal: back on the button.
    const { from, panel } = current;
    const place = (onlyIfLost: boolean, tries = 10) => {
      const active = document.activeElement;
      if (onlyIfLost && active && active !== document.body && active.isConnected) return;
      const row = (label: string) => panel?.querySelector<HTMLElement>(`[data-version="${CSS.escape(label)}"]`);
      const near = current.near.map(row);
      const own = row(current.version.label);
      // Last resorts: the tab's load error, then the tab panel.
      const target = [...(deleted ? [...near, own] : [from, own, ...near]), panel?.querySelector<HTMLElement>('.state-error'), panel].find((el) => el?.isConnected);
      target?.focus();
      // The page behind the question can still be hidden from focus for a frame after it closes.
      if (target && document.activeElement !== target && tries > 0) requestAnimationFrame(() => place(onlyIfLost, tries - 1));
    };
    setTimeout(() => requestAnimationFrame(() => place(false)));
    // The re-read can remove what has focus (the button, or the whole list when it fails).
    void reread?.then(() => setTimeout(() => requestAnimationFrame(() => place(true))));
  };

  return (
    <>
      <ol className="version-list" aria-label={t('versionHistory')}>
        {items.map((v) => {
          const { current, guarded } = currentVersion(v.label, items[0]?.label, node.versionLabel);
          return (
            <VersionItem
              key={v.label}
              node={node}
              version={v}
              current={current}
              canRevert={canRevert && !guarded}
              canDelete={canDelete && !guarded}
              onRevert={() => setReverting(v)}
              onDelete={(from) => {
                const i = items.indexOf(v);
                setDeleting({ version: v, from, panel: from.closest<HTMLElement>('.tab-panel'), near: [items[i + 1]?.label, items[i - 1]?.label].filter((l): l is string => !!l) });
              }}
            />
          );
        })}
      </ol>
      {total > VERSIONS_PAGE_SIZE && (
        <ShowMore
          shown={items.length}
          total={total}
          hasMore={versions.hasNextPage}
          loading={versions.isFetchingNextPage}
          onMore={() => void versions.fetchNextPage()}
        />
      )}
      {reverting && <RevertDialog node={node} version={reverting} onClose={() => setReverting(null)} />}
      {deleting && <DeleteVersionDialog node={node} version={deleting.version} onClose={closeDelete} />}
    </>
  );
}
