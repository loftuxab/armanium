import { Button } from 'react-aria-components';
import { ActionDialog } from '../core/actions/dialogs';
import type { ActionDialogProps } from '../core/documentActions';
import { useT } from '../core/i18n';

export function InfoDialog({ node, onClose }: ActionDialogProps) {
  const t = useT();
  return (
    <ActionDialog title={`Info: ${node.name}`} busy={false} onClose={onClose}>
      <p>Version {node.versionLabel ?? 'none'}, last changed by {node.modifiedBy}.</p>
      <div className="dialog-buttons">
        <Button className="btn" onPress={() => onClose()} autoFocus>{t('cancel')}</Button>
      </div>
    </ActionDialog>
  );
}
