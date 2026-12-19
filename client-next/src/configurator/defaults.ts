import { DEFAULT_CONFIG } from '../core/config/config';
import { DEFAULT_FORMS_CONFIG } from '../core/forms/formsConfig';

/**
 * Every key of app.config.json at its default, in the file's form (facets by `type`). `upload.exclude` is the shipped
 * file's: the system files macOS and Windows leave in folders.
 */
export const DEFAULT_APP_TEXT = JSON.stringify({
  ...DEFAULT_CONFIG,
  searchFacets: DEFAULT_CONFIG.searchFacets.map((f) => ({ type: f.kind })),
  upload: { ...DEFAULT_CONFIG.upload, exclude: ['.DS_Store', 'desktop.ini', 'thumbs.db'] },
}, null, 2) + '\n';

/** The built-in forms config, which equals the shipped forms.config.json. */
export const DEFAULT_FORMS_TEXT = JSON.stringify(DEFAULT_FORMS_CONFIG, null, 2) + '\n';
