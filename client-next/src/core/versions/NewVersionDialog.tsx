import { useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState, type FormEvent } from 'react';
import { Button } from 'react-aria-components';
import { ActionDialog, useRefused, type ActionDialogProps } from '../actions/dialogs';
import { uploadError } from '../actions/errors';
import { refreshVersions } from '../actions/mutations';
import { uploadNewVersion, type UploadRequest } from '../api/upload';
import type { VersionInput } from '../api/versions';
import { useTooLarge } from '../upload/useTooLarge';
import { useT } from '../i18n';
import { useNotify } from '../notifications';
import { VersionFields } from './VersionFields';
import { isOtherType } from './versionRules';

const isAbort = (error: unknown) => (error as { name?: string } | null)?.name === 'AbortError';

/**
 * Upload new version: a file, major or minor, a comment. While it uploads the dialog shows its progress
 * and stays open (Escape does nothing); Cancel stops the upload. A file of another type is warned about
 * before uploading: the document keeps its name and mimetype (checked on ACS 26.1).
 */
export function NewVersionDialog({ node, onClose }: ActionDialogProps) {
  const t = useT();
  const notify = useNotify();
  const refused = useRefused();
  const qc = useQueryClient();
  const id = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const request = useRef<UploadRequest | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [missing, setMissing] = useState(false);
  const [input, setInput] = useState<VersionInput>({ major: false, comment: '' });
  const [loaded, setLoaded] = useState<number | null>(null);
  const otherType = !!file && isOtherType(node.name, file.name);
  const tooLarge = useTooLarge(file);
  const percent = file && loaded !== null && file.size > 0 ? Math.min(100, Math.round((loaded / file.size) * 100)) : 0;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (request.current) return;
    if (!file || tooLarge !== null) {
      setMissing(!file);
      fileInput.current?.focus();
      return;
    }
    setLoaded(0);
    const upload = uploadNewVersion(node, file, input, setLoaded);
    request.current = upload;
    try {
      const result = await upload.done;
      notify({ kind: 'success', text: t('newVersionDone', { version: result.versionLabel ?? '', name: node.name }) });
      onClose();
      void refreshVersions(qc, node);
    } catch (error) {
      request.current = null;
      // Cancelled: the dialog is already closed. Making the document versionable may have happened.
      if (isAbort(error)) return void refreshVersions(qc, node);
      onClose();
      refused(error, node, uploadError(error, 'version'));
    }
  };

  const cancel = () => {
    request.current?.abort();
    onClose();
  };

  const invalid = (missing && !file) || tooLarge !== null;
  const described = [invalid && `${id}-error`, otherType && `${id}-warning`].filter(Boolean).join(' ') || undefined;
  return (
    <ActionDialog title={t('newVersionTitle', { name: node.name })} busy={loaded !== null} onClose={onClose}>
      <form className="dialog-form" onSubmit={(e) => void submit(e)} noValidate>
        <div className="field">
          <label htmlFor={`${id}-file`}>{t('fieldFile')}</label>
          <input
            ref={fileInput}
            id={`${id}-file`}
            type="file"
            required
            autoFocus
            aria-invalid={invalid ? true : undefined}
            aria-describedby={described}
            onChange={(e) => setFile(e.currentTarget.files?.[0] ?? null)}
          />
          {missing && !file && <p id={`${id}-error`} className="field-error">{t('fileRequired')}</p>}
          {/* Exists before the warning, so the warning is announced when a file of another type is chosen. */}
          <div role="status">
            {tooLarge !== null && <p id={`${id}-error`} className="field-error">{tooLarge}</p>}
            {otherType && <p id={`${id}-warning`} className="field-warning">{t('otherTypeWarning', { file: file.name, name: node.name })}</p>}
          </div>
        </div>
        <VersionFields current={node.versionLabel} value={input} onChange={setInput} />
        {loaded !== null && file && (
          <div className="field">
            <span id={`${id}-progress`}>{t('newVersionProgress', { file: file.name })}</span>
            <div className="upload-bar" role="progressbar" aria-labelledby={`${id}-progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
              <span style={{ width: `${percent}%` }} />
            </div>
          </div>
        )}
        <div className="dialog-buttons">
          <Button className="btn" onPress={cancel}>{t('cancel')}</Button>
          <Button type="submit" className="btn btn-primary">{t('actionUpload')}</Button>
        </div>
      </form>
    </ActionDialog>
  );
}
