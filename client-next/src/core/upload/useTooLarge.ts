import { getConfig } from '../config/config';
import { formatNumber } from '../format';
import { useLanguage, useT } from '../i18n';
import { uploadRefusal } from './rules';

/**
 * Why `file` may not become the new content of a document (new version, check-in), or null. Only the size counts:
 * the document keeps its own name.
 */
export function useTooLarge(file: File | null): string | null {
  const t = useT();
  const { language } = useLanguage();
  const refusal = file ? uploadRefusal(file, getConfig().upload, false) : undefined;
  return refusal?.reason === 'size' ? t('fileTooLarge', { max: formatNumber(refusal.maxSizeMb, language) }) : null;
}
