import { useMemo, useRef, useState } from 'react';
import { Button, FileTrigger, Label, Tab, TabList, TabPanel, Tabs, TextArea, TextField } from 'react-aria-components';
import { useDebounced } from '../core/hooks/useDebounced';
import builtin from './builtinModels.json';
import { clientWarnings, parseJson, type Parsed } from './check';
import { DEFAULT_APP_TEXT, DEFAULT_FORMS_TEXT } from './defaults';
import { ModelBrowser } from './ModelBrowser';
import { parseModelXml, type ModelFile } from './modelXml';
import { mergeModels, type ModelSet } from './models';
import { APP_FILE, checkReferences, findReferences, FORMS_FILE, type ConfigFile, type Finding } from './references';
import { NoSession, readRepositoryModels } from './repository';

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

/** Everything is held in this component's state: nothing is stored, a reload starts empty. */
export function Configurator() {
  const [texts, setTexts] = useState<Record<ConfigFile, string>>({ [APP_FILE]: '', [FORMS_FILE]: '' });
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

  const setText = (file: ConfigFile, text: string) => setTexts((t) => ({ ...t, [file]: text }));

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
          models. Nothing is stored: everything stays in this page, and a reload starts over.
        </p>
        <p role="status" className="cfg-status">{status}</p>
      </div>

      <section aria-labelledby="cfg-files">
        <h2 id="cfg-files">Configuration files</h2>
        <Tabs className="tabs">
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
                onChange={(text) => setText(file, text)}
                onDefaults={() => { setText(file, defaults); setStatus(`${file}: started from the defaults.`); }}
                onUpload={async (f) => { setText(file, await readText(f)); setStatus(`${file}: loaded ${f.name}.`); }}
              />
            </TabPanel>
          ))}
        </Tabs>
      </section>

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

      <ModelBrowser dict={dict} onStatus={setStatus} />
    </main>
  );
}

interface DocumentProps {
  file: ConfigFile;
  text: string;
  parsed: Parsed | null;
  findings: { client: Finding[]; model: Finding[] };
  onChange: (text: string) => void;
  onDefaults: () => void;
  onUpload: (file: File) => Promise<void>;
}

function Document({ file, text, parsed, findings, onChange, onDefaults, onUpload }: DocumentProps) {
  const [uploadError, setUploadError] = useState('');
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
          <TextArea className="cfg-text" spellCheck={false} />
        </TextField>
        <div className="cfg-check">
          <h3>Checks</h3>
          <p role="status" id={`${file}-summary`}>{summary}</p>
          {parsed && !parsed.ok && <p className="field-error" id={`${file}-error`}>Syntax error: {parsed.error}</p>}
          {list('Client warnings', findings.client)}
          {list('Model references', findings.model)}
        </div>
      </div>
    </>
  );
}
