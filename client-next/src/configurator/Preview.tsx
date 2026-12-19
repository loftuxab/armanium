import { useEffect, useRef, useState } from 'react';
import { Button, ToggleButton } from 'react-aria-components';
import { DRAFT_KEY } from '../core/config/draft';
import { useDebounced } from '../core/hooks/useDebounced';
import { parseJson } from './check';
import { APP_FILE, FORMS_FILE, type ConfigFile } from './references';

const FILES: ConfigFile[] = [APP_FILE, FORMS_FILE];
const NONE: Record<ConfigFile, string | null> = { [APP_FILE]: null, [FORMS_FILE]: null };
// Storage can throw (blocked site data): nothing in the preview may take the page down.
const clear = () => { try { FILES.forEach((f) => sessionStorage.removeItem(DRAFT_KEY + f)); } catch { /* nothing to remove */ } };

/** A text that is not valid JSON: the preview keeps its last valid text, or the client's defaults when it had none. */
interface Kept { file: ConfigFile; defaults: boolean }

/**
 * The real client in a frame, on the texts being edited. The client reads them from this tab's sessionStorage, only in
 * the development server and only when framed; they are removed when the preview is hidden or the page is left.
 */
export function Preview({ texts }: { texts: Record<ConfigFile, string> }) {
  const [shown, setShown] = useState(false);
  const [phone, setPhone] = useState(false);
  const [kept, setKept] = useState<Kept[]>([]);
  const [failure, setFailure] = useState('');
  const frame = useRef<HTMLIFrameElement>(null);
  // The draft written per file; storage is only where the frame reads it.
  const written = useRef({ ...NONE });
  const settled = useDebounced(texts, 500);

  /**
   * Writes each file's draft (all with `force`, else the changed ones): an empty text is `{}` (the client's defaults); a
   * text that is not valid JSON keeps the draft it had. Returns whether a draft changed.
   */
  const write = (from: Record<ConfigFile, string>, force = false) => {
    const keep: Kept[] = [];
    let changed = false;
    try {
      for (const file of FILES) {
        const text = from[file].trim() ? from[file] : '{}';
        const valid = parseJson(text).ok;
        const before = written.current[file];
        if (!valid) keep.push({ file, defaults: before === null || before === '{}' });
        const draft = valid ? text : (before ?? '{}');
        if (!force && draft === before) continue;
        sessionStorage.setItem(DRAFT_KEY + file, draft);
        written.current[file] = draft;
        changed = true;
      }
      setFailure('');
    } catch (error) {
      setFailure((error as Error).message);
    }
    setKept(keep);
    return changed;
  };
  // At the frame's current location, so the page the user went to stays. A frame that went to another origin (a
  // sign-in page, a link) cannot be reloaded from here: it goes back to the client.
  const reload = () => {
    const el = frame.current;
    if (!el) return;
    try {
      el.contentWindow?.location.reload();
    } catch {
      el.src = './';
    }
  };
  // Back from the back-forward cache: pagehide removed the drafts the frame still shows.
  const restore = useRef(() => {});
  restore.current = () => { if (shown) write(texts, true); };

  // A reload of the configurator starts over: no draft from before, and none left behind.
  useEffect(() => {
    const show = (e: PageTransitionEvent) => { if (e.persisted) restore.current(); };
    clear();
    window.addEventListener('pagehide', clear);
    window.addEventListener('pageshow', show);
    return () => { window.removeEventListener('pagehide', clear); window.removeEventListener('pageshow', show); };
  }, []);
  useEffect(() => {
    if (shown && write(settled)) reload();
    // Only when the texts settle: showing writes the drafts itself, before the frame loads.
  }, [settled]);

  const toggle = () => {
    if (shown) {
      clear();
      written.current = { ...NONE };
      setKept([]);
      setFailure('');
    } else {
      write(texts, true);
    }
    setShown(!shown);
  };

  return (
    <section aria-labelledby="cfg-preview">
      <h2 id="cfg-preview">Preview</h2>
      <p className="muted">
        The real client, running on the two texts above, updated a moment after each change. Sign in inside it (or in the
        client in another tab) to see the repository. <code>theme.css</code> and everything else come from the development
        server. The texts are handed over in this tab's session storage while the preview is shown, and removed when it is
        hidden or the page is left.
      </p>
      <div className="cfg-actions">
        <Button className="btn" aria-expanded={shown} onPress={toggle}>{shown ? 'Hide preview' : 'Show preview'}</Button>
        {shown && (
          <>
            <Button className="btn" onPress={reload}>Reload preview</Button>
            <div role="group" aria-label="Preview width" className="view-switch">
              <ToggleButton isSelected={!phone} onChange={() => setPhone(false)}>Desktop</ToggleButton>
              <ToggleButton isSelected={phone} onChange={() => setPhone(true)}>Phone</ToggleButton>
            </div>
          </>
        )}
      </div>
      {shown && (
        <>
          {failure && <p className="state-error">Preview could not be updated: {failure}</p>}
          {kept.map(({ file, defaults }) => (
            <p key={file} className="field-warning">
              Preview shows {defaults ? <>the client's defaults for {file}</> : <>the last valid text of {file}</>}: this text is not valid JSON.
            </p>
          ))}
          <iframe ref={frame} title="Preview of the client" src="./" className={`cfg-preview${phone ? ' cfg-preview-phone' : ''}`} />
        </>
      )}
    </section>
  );
}
