import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Button, FileTrigger, Label, Tab, TabList, TabPanel, Tabs, TextArea, TextField } from 'react-aria-components';
import { parseConfig } from '../core/config/config';
import { useDebounced } from '../core/hooks/useDebounced';
import builtin from './builtinModels.json';
import { clientWarnings, parseJson, type Parsed } from './check';
import { addDefaults, addedKey, editProblems, fillDraft, insertPlaces, keyDraft, missing, prefill, type Draft, type Place, type Row } from './inserts';
import { appendItem, locate, nodeAt, parseTree, pathText, setValue, type Path } from './jsonText';
import { DEFAULT_APP_TEXT, DEFAULT_FORMS_TEXT } from './defaults';
import { ModelBrowser } from './ModelBrowser';
import { parseModelXml, type ModelFile } from './modelXml';
import { mergeModels, type Dictionary, type ModelSet } from './models';
import { APP_FILE, checkReferences, findReferences, FORMS_FILE, type ConfigFile, type Finding } from './references';
import { NoSession, readRepositoryModels } from './repository';
import { CATALOGUES } from './settings';
import { Preview } from './Preview';
import { SettingPanel } from './SettingPanel';

const FILES: { file: ConfigFile; defaults: string }[] = [
  { file: APP_FILE, defaults: DEFAULT_APP_TEXT },
  { file: FORMS_FILE, defaults: DEFAULT_FORMS_TEXT },
];
const BUILT_IN = builtin as ModelSet;
// Blob.text() drops a byte order mark and replaces bytes that are not UTF-8; this keeps the mark (a file downloaded
// unchanged is the file uploaded) and refuses such a file instead of altering it.
async function readText(f: File): Promise<string> {
  try {
    return new TextDecoder('utf-8', { ignoreBOM: true, fatal: true }).decode(await f.arrayBuffer());
  } catch {
    throw new Error('not UTF-8 text');
  }
}
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const counts = (set: ModelSet) =>
  `${count(set.classes.filter((c) => c.kind === 'type').length, 'type')}, ${count(set.classes.filter((c) => c.kind === 'aspect').length, 'aspect')}`;

/**
 * Per file: where the text cursor is (`cursor`, followed a moment after it stops), the path the panel or the model browser
 * moved to (`pinned`, it wins until the cursor moves; `moves` counts the moves, to select it in the text), and a draft.
 */
interface View { cursor: number; pinned: Path | null; moves: number; draft: Draft | null; draftKey: number; edited: boolean }
const START: View = { cursor: 0, pinned: null, moves: 0, draft: null, draftKey: 0, edited: false };

/** Everything is held in this component's state: nothing is stored (the preview's drafts only while shown), a reload starts empty. */
export function Configurator() {
  const [texts, setTexts] = useState<Record<ConfigFile, string>>({ [APP_FILE]: '', [FORMS_FILE]: '' });
  const [views, setViews] = useState<Record<ConfigFile, View>>({ [APP_FILE]: START, [FORMS_FILE]: START });
  const [active, setActive] = useState<ConfigFile>(APP_FILE);
  const [files, setFiles] = useState<(ModelFile & { fileName: string })[]>([]);
  const [repository, setRepository] = useState<ModelSet | null>(null);
  const [status, setStatus] = useState('');
  const [modelErrors, setModelErrors] = useState<string[]>([]);
  const [noSession, setNoSession] = useState(false);
  const [reading, setReading] = useState(false);
  const loadedList = useRef<HTMLUListElement>(null);
  const uploadButton = useRef<HTMLButtonElement>(null);

  const dict = useMemo(() => mergeModels([
    { source: 'built-in', set: BUILT_IN },
    ...(repository ? [{ source: 'repository', set: repository }] : []),
    ...files.map((f) => ({ source: f.fileName, set: f })),
  ]), [files, repository]);

  const checked = useDebounced(texts, 300);
  const parsed = useMemo(() => Object.fromEntries(FILES.map(({ file }) => [file, checked[file] ? parseJson(checked[file]) : null])) as Record<ConfigFile, Parsed | null>, [checked]);
  const findings = useMemo(() => {
    const value = (file: ConfigFile) => { const p = parsed[file]; return p?.ok ? p.value : undefined; };
    const model = checkReferences(findReferences(value(APP_FILE), value(FORMS_FILE)), dict);
    return Object.fromEntries(FILES.map(({ file }) => {
      const p = parsed[file];
      return [file, { client: p?.ok ? clientWarnings(file, p.value) : [], model: model.filter((f) => f.file === file) }];
    })) as Record<ConfigFile, { client: Finding[]; model: Finding[] }>;
  }, [parsed, dict]);

  // A text per language gets a field for each of the app's languages.
  const languages = useMemo(() => parseConfig(parsed[APP_FILE]?.ok ? parsed[APP_FILE].value : {}, () => {}).languages, [parsed]);

  /**
   * A draft belongs to the text it was made on: any other change of that text than its own Insert discards it (its
   * target is a path, which may now name something else). Returns what to add to the status then.
   */
  const setText = (file: ConfigFile, text: string, inserted = false) => {
    const discard = !inserted && !!views[file].draft && text !== texts[file];
    if (discard || inserted) patch(file, () => ({ draft: null }));
    setTexts((t) => ({ ...t, [file]: text }));
    return discard ? 'Draft discarded: the text changed.' : '';
  };
  const say = (...parts: string[]) => setStatus(parts.filter(Boolean).join(' '));
  const patch = (file: ConfigFile, change: (v: View) => Partial<View>) => setViews((all) => ({ ...all, [file]: { ...all[file], ...change(all[file]) } }));
  const apply = (file: ConfigFile, next: string, select: Path, inserted = false) => {
    patch(file, (v) => ({ pinned: select, moves: v.moves + 1 }));
    return next !== texts[file] || inserted ? setText(file, next, inserted) : '';
  };
  const openDraft = (file: ConfigFile, draft: Draft | null) => patch(file, (v) => ({
    draft: draft && { ...draft, value: fillDraft(CATALOGUES[file], draft.pattern, draft.value) },
    draftKey: draft ? v.draftKey + 1 : v.draftKey,
    edited: false,
  }));

  /** A draft is one at a time: one with something typed in it goes, and the user is told. */
  const newDraft = (file: ConfigFile, draft: Draft, message: string) => {
    const replaced = views[file].draft && views[file].edited ? 'It replaced the draft that was open.' : '';
    openDraft(file, draft);
    say(message, replaced);
  };

  // Where a name from the model browser would go in the file of the visible tab.
  const activeTree = useMemo(() => parseTree(texts[active]), [texts, active]);
  const places = useMemo(() => {
    const view = views[active];
    return insertPlaces(active, texts[active], view.pinned ?? locate(activeTree, view.cursor).path);
  }, [active, activeTree, texts, views]);
  const listed = (place: Place): unknown[] => {
    const node = nodeAt(activeTree, place.path);
    const value = node && JSON.parse(texts[active].slice(node.start, node.end));
    return Array.isArray(value) ? value : [];
  };
  const insert = (place: Place, row: Row) => {
    const file = place.file;
    const text = texts[file];
    const value = prefill(place, row, dict);
    if (place.mode === 'item' || place.mode === 'group') {
      newDraft(file, { file, mode: 'item', into: place.path, pattern: `${place.pattern}[]`, value, key: '' },
        `A new item for ${pathText(place.path)} is in the Setting panel: check it, then Insert.`);
      return;
    }
    const edit = place.mode === 'set' ? setValue(text, place.path, value) : appendItem(text, place.path, value);
    const at = place.mode === 'set' ? place.path : [...place.path, (nodeAt(parseTree(edit.text), place.path)?.items?.length ?? 1) - 1];
    const problems = editProblems(file, text, edit.text, { op: 'set', path: at });
    if (problems.length) {
      setStatus(`Not inserted: ${problems.join('; ')}.`);
      return;
    }
    say(`Inserted ${String(value)} into ${pathText(place.path)} of ${file}.`, apply(file, edit.text, at));
  };

  const uploadModels = async (list: FileList | null) => {
    const loaded: (ModelFile & { fileName: string })[] = [];
    const errors: string[] = [];
    for (const f of list ?? []) {
      try {
        loaded.push({ ...parseModelXml(await readText(f)), fileName: f.name });
      } catch (error) {
        errors.push(`${f.name}: ${(error as Error).message}`);
      }
    }
    // A file of the same name replaces the one loaded before.
    setFiles((old) => [...old.filter((o) => !loaded.some((l) => l.fileName === o.fileName)), ...loaded]);
    setModelErrors(errors);
    setStatus(loaded.length ? `Loaded ${loaded.map((l) => `${l.fileName} (${counts(l)})`).join(', ')}.` : '');
  };

  // The pressed button goes away: focus goes to the next Remove button, else to Upload model files.
  const focusAfterRemove = (pressed: Element) => {
    const buttons = [...(loadedList.current?.querySelectorAll('button') ?? [])];
    (buttons[buttons.indexOf(pressed as HTMLButtonElement) + 1] ?? uploadButton.current)?.focus();
  };

  const readRepository = async () => {
    setReading(true);
    setNoSession(false);
    setModelErrors([]);
    try {
      const set = await readRepositoryModels();
      setRepository(set);
      setStatus(`Read ${counts(set)} from the repository.`);
    } catch (error) {
      if (error instanceof NoSession) setNoSession(true);
      else setModelErrors([`Read from repository: ${(error as Error).message}`]);
    } finally {
      setReading(false);
    }
  };

  return (
    <main className="cfg">
      <div>
        <h1>Configurator</h1>
        <p className="muted">
          Builds the client's <code>app.config.json</code> and <code>forms.config.json</code> and checks them against the content
          models. Put the text cursor on a key: the Setting panel beside the text explains it and changes its value in the text
          (Tab from the text goes to it). Nothing is stored: everything stays in this page, and a reload starts over (the
          preview hands its texts to the client in this tab's session storage while it is shown).
        </p>
        <p role="status" className="cfg-status">{status}</p>
      </div>

      <section aria-labelledby="cfg-files">
        <h2 id="cfg-files">Configuration files</h2>
        <Tabs className="tabs" selectedKey={active} onSelectionChange={(key) => setActive(key as ConfigFile)}>
          <TabList className="tab-list" aria-label="Configuration files">
            {FILES.map(({ file }) => <Tab key={file} id={file} className="tab">{file}</Tab>)}
          </TabList>
          {FILES.map(({ file, defaults }) => (
            <TabPanel key={file} id={file} className="tab-panel">
              <Document
                file={file}
                text={texts[file]}
                parsed={parsed[file]}
                findings={findings[file]}
                dict={dict}
                languages={languages}
                view={views[file]}
                onFollow={(cursor) => patch(file, () => ({ cursor, pinned: null }))}
                onApply={(text, select, inserted, message = '') => { say(message, apply(file, text, select, inserted)); }}
                onDraft={(draft) => openDraft(file, draft)}
                onNewDraft={(draft, message) => newDraft(file, draft, message)}
                onGo={(to) => patch(file, (v) => ({ pinned: to, moves: v.moves + 1 }))}
                onDraftChange={(draft) => patch(file, () => ({ draft, edited: true }))}
                onStatus={setStatus}
                onChange={(text) => { patch(file, () => ({ pinned: null })); const note = setText(file, text); if (note) say(note); }}
                onDefaults={() => say(`${file}: started from the defaults.`, setText(file, defaults))}
                onUpload={async (f) => {
                  const loaded = await readText(f);
                  const n = missing(file, loaded).length;
                  const note = n ? `${count(n, 'setting')} the client knows ${n === 1 ? 'is' : 'are'} not in it: see "Not in this file".` : '';
                  say(`${file}: loaded ${f.name}.`, note, setText(file, loaded));
                }}
              />
            </TabPanel>
          ))}
        </Tabs>
      </section>

      <Preview texts={texts} />

      <section aria-labelledby="cfg-models">
        <h2 id="cfg-models">Models</h2>
        <p className="muted">
          The repository's own models are built in. Add your content model files, or read every model of the repository you are
          signed in to. The same class in two sources is taken from the uploaded file first, then the repository, then the built-in models.
        </p>
        <div className="cfg-actions">
          <FileTrigger acceptedFileTypes={['.xml', 'text/xml', 'application/xml']} allowsMultiple onSelect={(l) => void uploadModels(l)}>
            <Button className="btn" ref={uploadButton}>Upload model files…</Button>
          </FileTrigger>
          <Button className="btn" onPress={() => void readRepository()} isDisabled={reading}>
            {reading ? 'Reading…' : 'Read from repository'}
          </Button>
        </div>
        <div role="alert">
          {noSession && (
            <p className="state-error">
              Not signed in to the repository. <a href="./" target="_blank" rel="noopener">Sign in to the client</a> (opens in
              a new tab), then read again.
            </p>
          )}
          {modelErrors.map((e) => <p key={e} className="state-error">{e}</p>)}
        </div>
        <h3>Loaded models</h3>
        <ul className="cfg-list" ref={loadedList}>
          <li><span>Built-in models: {counts(BUILT_IN)}</span></li>
          {repository && (
            <li>
              <span>From the repository: {counts(repository)}</span>
              <Button className="btn" onPress={(e) => { focusAfterRemove(e.target); setRepository(null); setStatus('Removed the repository models.'); }}>Remove</Button>
            </li>
          )}
          {files.map((f) => (
            <li key={f.fileName}>
              <span>{f.fileName}: model <code>{f.model}</code>, {counts(f)}</span>
              <Button
                className="btn"
                aria-label={`Remove ${f.fileName}`}
                onPress={(e) => { focusAfterRemove(e.target); setFiles((old) => old.filter((o) => o !== f)); setStatus(`Removed ${f.fileName}.`); }}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      </section>

      <ModelBrowser dict={dict} onStatus={setStatus} file={active} text={texts[active]} places={places} listed={listed} onInsert={insert} />
    </main>
  );
}

interface DocumentProps {
  file: ConfigFile;
  text: string;
  parsed: Parsed | null;
  findings: { client: Finding[]; model: Finding[] };
  dict: Dictionary;
  languages: readonly string[];
  view: View;
  onFollow: (cursor: number) => void;
  /** `message`: said before what the change itself says (a discarded draft). */
  onApply: (text: string, select: Path, inserted?: boolean, message?: string) => void;
  onDraft: (draft: Draft | null) => void;
  /** Opens a draft and says `message`, and that it replaced one with typed content. */
  onNewDraft: (draft: Draft, message: string) => void;
  /** Moves the panel to `path`, the status line as it is. */
  onGo: (path: Path) => void;
  onDraftChange: (draft: Draft) => void;
  onStatus: (text: string) => void;
  onChange: (text: string) => void;
  onDefaults: () => void;
  onUpload: (file: File) => Promise<void>;
}

function Document({ file, text, parsed, findings, dict, languages, view, onFollow, onApply, onDraft, onNewDraft, onGo, onDraftChange, onStatus, onChange, onDefaults, onUpload }: DocumentProps) {
  const [uploadError, setUploadError] = useState('');
  const area = useRef<HTMLTextAreaElement>(null);
  const checksHeading = useRef<HTMLHeadingElement>(null);
  const timer = useRef(0);
  // The panel follows the text cursor a moment after it stops, and at once when the focus leaves the text.
  const follow = () => {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { timer.current = 0; onFollow(area.current?.selectionStart ?? 0); }, 250);
  };
  const flush = () => {
    if (!timer.current) return;
    clearTimeout(timer.current);
    timer.current = 0;
    onFollow(area.current?.selectionStart ?? 0);
  };
  // After a move by the panel or the model browser, with the new text in the text area: select the value there and
  // scroll to it, leaving the focus where it is.
  useLayoutEffect(() => {
    clearTimeout(timer.current);
    timer.current = 0;
    const el = area.current;
    // The whole file is not selected: that would only hide where the cursor was.
    const node = el && view.pinned?.length && nodeAt(parseTree(text), view.pinned);
    if (!el || !node) return;
    el.setSelectionRange(node.start, node.end);
    const line = text.slice(0, node.start).split('\n').length - 1;
    el.scrollTop = Math.max(0, line * (parseFloat(getComputedStyle(el).lineHeight) || 18) - el.clientHeight / 3);
    // Only on a move: the text alone changes as the user types.
  }, [view.moves]);

  const upload = (f: File) => {
    setUploadError('');
    onUpload(f).catch((error: Error) => setUploadError(`${f.name}: ${error.message}; nothing was changed.`));
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    Object.assign(document.createElement('a'), { href: url, download: file }).click();
    // Not at once: the browser may still be starting the download.
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  const total = findings.client.length + findings.model.length;
  const summary = !parsed ? 'Empty: start from the defaults or upload a file.'
    : !parsed.ok ? 'Not valid JSON: nothing else is checked.'
      : total ? `${count(total, 'warning')}.` : 'No warnings.';
  const list = (title: string, items: Finding[]) => items.length > 0 && (
    <>
      <h4>{title}</h4>
      <ul className="cfg-findings">
        {items.map((f, i) => <li key={i}><code>{f.path}</code> {f.message}</li>)}
      </ul>
    </>
  );
  return (
    <>
      <div className="cfg-actions">
        <Button className="btn" onPress={onDefaults}>Start from defaults</Button>
        <FileTrigger acceptedFileTypes={['.json', 'application/json']} onSelect={(l) => l?.[0] && upload(l[0])}>
          <Button className="btn">Upload…</Button>
        </FileTrigger>
        <Button className="btn" onPress={download} isDisabled={!text}>Download</Button>
      </div>
      <div role="alert">{uploadError && <p className="state-error">{uploadError}</p>}</div>
      <div className="cfg-doc">
        <TextField className="field" value={text} onChange={onChange} aria-describedby={`${file}-summary ${file}-error`}>
          <Label>Text of {file}</Label>
          {/* Only the user's own moves: the panel's selection of a value happens while the focus is elsewhere. */}
          <TextArea ref={area} className="cfg-text" spellCheck={false} onSelect={(e) => document.activeElement === e.currentTarget && follow()} onBlur={flush} />
        </TextField>
        <div className="cfg-side">
        <div className="cfg-check">
          <h3 ref={checksHeading} tabIndex={-1}>Checks</h3>
          <p role="status" id={`${file}-summary`}>{summary}</p>
          {parsed && !parsed.ok && <p className="field-error" id={`${file}-error`}>Syntax error: {parsed.error}</p>}
          {list('Client warnings', findings.client)}
          {list('Model references', findings.model)}
        </div>
        <SettingPanel file={file} text={text} cursor={view.cursor} pinned={view.pinned} draft={view.draft} draftKey={view.draftKey} dict={dict}
          languages={languages} onApply={onApply} onDraft={onDraft} onDraftChange={onDraftChange} onStatus={onStatus} />
        {/* After the panel, so Tab from the text still goes to the panel first. */}
        <NotInFile file={file} text={text} fallback={checksHeading} onApply={onApply} onNewDraft={onNewDraft} onGo={onGo} />
        </div>
      </div>
    </>
  );
}

const shortJson = (v: unknown) => { const t = JSON.stringify(v); return t.length > 40 ? `${t.slice(0, 39)}…` : t; };

/**
 * The settings the client knows that the text does not have (an older file): each can be added, those with a default
 * the client takes all at once. Not warnings: the client uses its default for each.
 */
function NotInFile({ file, text, fallback, onApply, onNewDraft, onGo }: {
  file: ConfigFile; text: string; fallback: RefObject<HTMLHeadingElement | null>;
  onApply: DocumentProps['onApply']; onNewDraft: DocumentProps['onNewDraft']; onGo: DocumentProps['onGo'];
}) {
  const entries = useMemo(() => missing(file, text), [file, text]);
  const list = useRef<HTMLUListElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  if (!entries.length) return null;
  const catalogue = CATALOGUES[file];
  const writable = entries.filter((m) => m.writable);
  // The pressed entry goes away: focus goes to the next entry's Add, else this heading, else (none left) the Checks heading.
  const focusAfter = (pressed: Element | null, left: number) => {
    const items = [...(list.current?.children ?? [])];
    const next = items[items.findIndex((li) => li.contains(pressed)) + 1]?.querySelectorAll('button')[1];
    (next ?? (left ? heading.current : fallback.current))?.focus();
  };
  const add = (m: (typeof entries)[number], pressed: Element) => {
    const where = pathText(m.path);
    const next = m.writable ? addedKey(file, text, m.path, m.pattern) : null;
    if (next === null) {
      onNewDraft(keyDraft(file, m.path, m.pattern), `A value for ${where} is in the Setting panel: check it, then Insert.`);
      return;
    }
    focusAfter(pressed, entries.length - 1);
    onApply(next, m.path, false, `Added ${where} with its default to ${file}.`);
  };
  const addAll = () => {
    const all = addDefaults(file, text);
    (all.left.length ? heading.current : fallback.current)?.focus();
    // The first writable one always goes in: it is checked against this same text.
    onApply(all.text, writable[0].path, false,
      `Added ${count(all.added.length, 'setting')} with ${all.added.length === 1 ? 'its default' : 'their defaults'} to ${file}: ${all.added.join(', ')}.${all.left.length ? ` Left for you: ${all.left.join(', ')}.` : ''}`);
  };
  return (
    <div className="cfg-missing">
      <h3 ref={heading} tabIndex={-1}>Not in this file ({entries.length})</h3>
      <p className="muted">
        Settings the client knows that this file does not have: the client uses its default for each. Adding one writes that
        default into the file, which then no longer follows a later change of the default.
      </p>
      <ul className="cfg-children" ref={list}>
        {entries.map((m) => {
          const where = pathText(m.path);
          const up = m.path.slice(0, -1);
          return (
            <li key={where}>
              <span><code>{where}</code> <span className="muted">{m.writable ? <>default <code>{shortJson(catalogue[m.pattern].default)}</code></> : 'needs your input'}</span></span>
              <span className="cfg-row-actions">
                <Button className="btn" aria-label={`Go to ${pathText(up) || file}, which ${where} belongs to`} onPress={() => onGo(up)}>Go to</Button>
                <Button className="btn" aria-label={`Add ${where}`} onPress={(e) => add(m, e.target)}>Add</Button>
              </span>
            </li>
          );
        })}
      </ul>
      <div className="cfg-actions">
        <Button className="btn" isDisabled={!writable.length} onPress={addAll}>Add all with defaults</Button>
      </div>
    </div>
  );
}
