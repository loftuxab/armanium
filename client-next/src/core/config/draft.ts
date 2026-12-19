/** The configurator's live preview: the draft of a config file, by its file name. Development only. */
export const DRAFT_KEY = 'armanium-preview-draft:';

/**
 * The draft text of `file` when the client runs framed by the configurator's preview in the development server, else
 * null (fetch the file as always). The production build has no draft path: `import.meta.env.DEV` is false there.
 */
export function draftText(file: 'app.config.json' | 'forms.config.json'): string | null {
  // A same-origin iframe shares its top page's sessionStorage: that is how the configurator hands over its texts.
  if (import.meta.env.DEV && typeof window !== 'undefined' && window.self !== window.top) {
    try {
      return sessionStorage.getItem(DRAFT_KEY + file)?.replace(/^\uFEFF/, '') ?? null;
    } catch {
      return null; // Storage blocked: fetch the file as always.
    }
  }
  return null;
}
