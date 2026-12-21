import { Button } from 'react-aria-components';
import { ActionDialog } from '../core/actions/dialogs';
import type { ActionDialogProps } from '../core/documentActions';
import { useT } from '../core/i18n';
import { useNotify } from '../core/notifications';

/** The sample Publish action: its texts are the sample's own keys (messages.ts), in the language the user chose. */
export function PublishDialog({ node, onClose, onDone }: ActionDialogProps) {
  const t = useT();
  const notify = useNotify();
  const publish = () => {
    // A real integration would call its webscript here, and notify when it has answered.
    notify({ kind: 'success', text: t('samplePublishDone', { name: node.name }) });
    onDone?.();
    onClose();
  };
  return (
    <ActionDialog title={t('samplePublishTitle', { name: node.name })} busy={false} onClose={onClose}>
      <p>{t('samplePublishBody', { name: node.name })}</p>
      <div className="dialog-buttons">
        <Button className="btn" onPress={() => onClose()}>{t('cancel')}</Button>
        <Button className="btn btn-primary" onPress={publish} autoFocus>{t('samplePublishAction')}</Button>
      </div>
    </ActionDialog>
  );
}
