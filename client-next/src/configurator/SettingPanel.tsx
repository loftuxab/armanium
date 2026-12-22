import { useEffect, useId, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { Button, ComboBox, FieldError, Input, Label, ListBox, ListBoxItem, NumberField, Popover, TextArea, TextField } from 'react-aria-components';
import { LANGUAGE_NAMES } from '../core/i18n/languages';
import { COLOURS, colourToken, toHex, type ColourToken } from './colours';
import { addedKey, draftFields, draftProblems, editProblems, insertDraft, insertedPath, keyDraft, newItem, noneChoice, reshape, type Change, type Draft } from './inserts';
import { appendItem, locate, nodeAt, parseTree, pathText, remove, setValue, valueOf, type Edit, type Path } from './jsonText';
import type { Dictionary } from './models';
import type { ConfigFile, RefKind } from './references';
import { CATALOGUES, children, initial, lookup, otherShapes, shapeOf, type Catalogue, type Kind } from './settings';

interface PanelProps {
  file: ConfigFile;
  text: string;
  /** Where the text cursor is, and a path the panel's own buttons moved to (it wins). */
  cursor: number;
  pinned: Path | null;
  /** A new value being made, shown instead of the setting until Insert or Cancel; `draftKey` changes with each new one. */
  draft: Draft | null;
  draftKey: number;
  dict: Dictionary;
  /** The languages of a text per language: the app's `languages`. */
  languages: readonly string[];
  /** The new text (the same one to move only) and the path to select in it; `inserted` when it is the draft's Insert. */
  onApply: (text: string, select: Path, inserted?: boolean) => void;
  /** Opens a new draft, or closes it (null). */
  onDraft: (draft: Draft | null) => void;
  onDraftChange: (draft: Draft) => void;
  onStatus: (text: string) => void;
}

/**
 * Edits relative to a value's path. In the text each one is first read by the client's parser: one that would add a
 * warning is not made, and its reason is returned instead. In a draft they change the draft and return null.
 */
interface Ops {
  set: (sub: Path, value: unknown) => string | null;
  add: (sub: Path, value: unknown) => string | null;
  drop: (sub: Path) => string | null;
  /** Typed text that was refused and is now gone from its field: said once. */
  lost: (sub: Path, reason: string) => void;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === 'string' ? v : v === undefined || v === null ? '' : JSON.stringify(v));
const show = (v: unknown) => JSON.stringify(v);
// What names an item in a list: the key a reader looks for first.
const summary = (item: unknown) => (isObject(item) ? str(item.id ?? item.property ?? item.aspect ?? item.name ?? item.type ?? item.value) : str(item));

function setIn(value: unknown, path: Path, v: unknown): unknown {
  if (!path.length) return v;
  const [head, ...rest] = path;
  const copy = (Array.isArray(value) ? [...value] : { ...(isObject(value) ? value : {}) }) as Record<string | number, unknown>;
  copy[head] = setIn(copy[head], rest, v);
  return copy;
}
function dropIn(value: unknown, path: Path): unknown {
  const [head, ...rest] = path;
  if (rest.length) return setIn(value, [head], dropIn((value as Record<string | number, unknown>)[head], rest));
  if (Array.isArray(value)) return value.filter((_, i) => i !== head);
  const { [head]: _, ...others } = value as Record<string, unknown>;
  return others;
}
const getIn = (value: unknown, path: Path): unknown => path.reduce<unknown>((v, k) => (v as Record<string | number, unknown> | undefined)?.[k], value);

/** Ops on a draft's value. */
const draftOps = (value: unknown, change: (value: unknown) => void, at: Path = []): Ops => ({
  set: (sub, v) => (change(setIn(value, [...at, ...sub], v)), null),
  add: (sub, v) => (change(setIn(value, [...at, ...sub], [...((getIn(value, [...at, ...sub]) as unknown[]) ?? []), v])), null),
  drop: (sub) => (change(dropIn(value, [...at, ...sub])), null),
  lost: () => {},
});

/**
 * Typed text the client refused, kept in its field until `reset` (what the text says) changes or the field goes; then
 * it is dropped and `lost` says so once.
 */
function usePending<T extends { reason: string }>(reset: string, lost: (reason: string) => void) {
  const [pending, setPending] = useState<T | null>(null);
  const current = useRef(pending);
  const report = useRef(lost);
  // Read by the cleanup below, which runs before any effect of the next render: set here, not in an effect.
  current.current = pending;
  report.current = lost;
  useEffect(() => {
    setPending(null);
    return () => { if (current.current) report.current(current.current.reason); };
  }, [reset]);
  return [pending, setPending] as const;
}

/**
 * The setting at the text cursor: its explanation and an input for its value, or the settings an object holds. Every
 * change is an edit of the text, which stays the one source of truth. No live region: it changes as the cursor moves.
 */
export function SettingPanel({ file, text, cursor, pinned, draft, draftKey, dict, languages, onApply, onDraft, onDraftChange, onStatus }: PanelProps) {
  const catalogue = CATALOGUES[file];
  const tree = useMemo(() => parseTree(text), [text]);
  const valid = tree.error === null && !!tree.root;
  const located = locate(tree, cursor);
  const found = lookup(catalogue, pinned ?? located.path);
  const path = found?.path ?? pinned ?? located.path;
  const pattern = found?.pattern;
  const setting = pattern === undefined ? undefined : catalogue[pattern];
  const node = nodeAt(tree, path);
  const value = valueOf(text, node);
  const last = path[path.length - 1];
  const name = typeof last === 'number' ? `item ${last + 1}` : last ?? file;
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const acted = useRef(false);
  const where = pathText(path) || file;
  // A failed change belongs to the setting it was made on.
  const [problem, setProblem] = useState<{ at: string; text: string } | null>(null);

  // A button that moved or removed something is gone after the change: focus goes to the heading, never to the page.
  useEffect(() => {
    if (acted.current && (!document.activeElement || document.activeElement === document.body)) heading.current?.focus();
    acted.current = false;
  });
  // A new draft, also one opened from the model browser: its heading takes the focus, so the form is next.
  useEffect(() => {
    if (!draftKey || !draft) return;
    heading.current?.focus();
    heading.current?.scrollIntoView?.({ block: 'nearest' });
    // Only when a new draft opens, not on each change of it.
  }, [draftKey]);

  const goTo = (to: Path) => {
    acted.current = true;
    setProblem(null);
    onApply(text, to);
  };
  /** Every write: made only when the guard takes it, else the client's reason is returned and nothing is written. */
  const guarded = (edit: () => Edit, change: Change, select: Path = path): string | null => {
    try {
      const next = edit().text;
      const problems = editProblems(file, text, next, change);
      if (problems.length) return problems.join('; ');
      onApply(next, select);
      return null;
    } catch (error) {
      return (error as Error).message;
    }
  };
  const length = (at: Path) => nodeAt(tree, at)?.items?.length ?? 0;
  const ops: Ops = {
    set: (sub, v) => guarded(() => setValue(text, [...path, ...sub], v), { op: 'set', path: [...path, ...sub] }),
    add: (sub, v) => guarded(() => appendItem(text, [...path, ...sub], v), { op: 'set', path: [...path, ...sub, length([...path, ...sub])] }),
    drop: (sub) => guarded(() => remove(text, [...path, ...sub]), { op: 'remove', path: [...path, ...sub] }),
    lost: (sub, reason) => onStatus(`Not written to ${pathText([...path, ...sub])}: ${reason}.`),
  };
  /** A key that is not set: written at once when the client takes its default, else made in a draft first. */
  const addKey = (to: Path, p: string) => {
    acted.current = true;
    const next = addedKey(file, text, to, p);
    if (next !== null) onApply(next, to);
    else onDraft(keyDraft(file, to, p));
  };
  const disabled = !valid;
  const up = path.slice(0, -1);
  // A key of another form than its object's (an indicator's `label` beside `property`): the client ignores it.
  const owner = typeof last === 'string' && pattern?.endsWith(`.${last}`) ? pattern.slice(0, -last.length - 1) : undefined;
  const unused = owner !== undefined && otherShapes(catalogue, owner, valueOf(text, nodeAt(tree, up))).includes(last as string);

  if (draft) {
    const title = draft.mode === 'key' ? `New value for ${pathText(draft.into)}` : `New ${draft.mode} in ${pathText(draft.into) || file}`;
    return (
      <section className="cfg-setting" aria-labelledby={`${id}-title`}>
        <h3 id={`${id}-title`}>Setting</h3>
        <h4 ref={heading} tabIndex={-1} className="mono">{title}</h4>
        <p>{catalogue[draft.pattern].help}</p>
        <DraftForm key={draftKey} draft={draft} text={text} catalogue={catalogue} dict={dict} languages={languages} onChange={onDraftChange}
          onInsert={() => {
            const edit = insertDraft(text, draft);
            const at = insertedPath(edit.text, draft);
            acted.current = true;
            onApply(edit.text, at, true);
            onStatus(`Inserted ${pathText(at)} into ${file}.`);
          }}
          onCancel={() => { acted.current = true; onDraft(null); }} />
      </section>
    );
  }

  let body: ReactNode = null;
  if (unused) {
    body = <p><code>{last}</code> is not used in this form ({shapeOf(catalogue, owner!, valueOf(text, nodeAt(tree, up)))}): the client ignores it.</p>;
  } else if (!setting) {
    body = <p>{typeof last === 'string' ? <><code>{last}</code> is not a setting the client knows: the client ignores it.</> : 'Not a setting the client knows.'}</p>;
  } else if (!node) {
    const state = setting.required ? 'required' : setting.default !== undefined ? <>default: <code>{show(setting.default)}</code></> : 'no default';
    body = (
      <>
        <p>Not set ({state}).</p>
        <Button className="btn" isDisabled={disabled} onPress={() => addKey(path, pattern!)}>Add {name}</Button>
      </>
    );
  } else if (setting.kind.type === 'object') {
    body = <Members catalogue={catalogue} pattern={pattern!} value={value} name={name} disabled={disabled}
      onGo={(k) => goTo([...path, k])} onAdd={(k, p) => addKey([...path, k], p)}
      onRemove={(k) => {
        acted.current = true;
        setProblem(null);
        const why = guarded(() => remove(text, [...path, k]), { op: 'remove', path: [...path, k] });
        if (why) setProblem({ at: where, text: why });
      }} />;
  } else if (setting.kind.type === 'objects') {
    body = Array.isArray(value) ? (
      <>
        {value.length > 0 && (
          <ul className="cfg-children" aria-label={`Items of ${name}`}>
            {value.map((item, i) => (
              <li key={i}>
                <span>{i + 1}. <code>{summary(item)}</code></span>
                <Button className="btn" aria-label={`Go to item ${i + 1}`} isDisabled={disabled} onPress={() => goTo([...path, i])}>Go to</Button>
              </li>
            ))}
          </ul>
        )}
        <Button className="btn" isDisabled={disabled}
          onPress={() => { acted.current = true; onDraft({ file, mode: 'item', into: path, pattern: `${pattern}[]`, value: newItem(file, text, path), key: '' }); }}>
          Add item
        </Button>
      </>
    ) : <p>The text has <code>{show(value)}</code> here, not a list.</p>;
  } else if (setting.kind.type === 'map') {
    body = isObject(value) ? (
      <>
        {pattern === 'theme' && <ThemeColours value={value} ops={ops} disabled={disabled} />}
        {Object.keys(value).length > 0 && (
          <ul className="cfg-children" aria-label="Entries">
            {Object.keys(value).map((k) => (
              <li key={k}><code>{k}</code><Button className="btn" aria-label={`Go to ${k}`} isDisabled={disabled} onPress={() => goTo([...path, k])}>Go to</Button></li>
            ))}
          </ul>
        )}
        <Button className="btn" isDisabled={disabled}
          onPress={() => { acted.current = true; onDraft({ file, mode: 'entry', into: path, pattern: `${pattern}.*`, value: initial(catalogue, `${pattern}.*`), key: '' }); }}>
          Add entry
        </Button>
      </>
    ) : <p>The text has <code>{show(value)}</code> here, not an object.</p>;
  } else {
    body = <ValueEditor key={where} kind={setting.kind} value={value} label={name} ops={ops} disabled={disabled} dict={dict} languages={languages} optional={noneChoice(setting)} />;
    // A theme entry that is a colour: a picker beside its text, starting from the token's default when the value is not hex.
    const token = pattern === 'theme.*' ? colourToken(name) : undefined;
    if (pattern === 'theme.*' && (toHex(value) || token)) {
      body = (
        <div className="cfg-add">
          {body}
          <ColourInput label={`Colour picker for ${name}`} value={toHex(value) ?? token!.default} disabled={disabled}
            write={(hex) => ops.set([], hex)} lost={(why) => ops.lost([], why)} />
        </div>
      );
    }
  }

  // Optional keys and items; an unknown key too. A required key goes with its object.
  const removable = node && path.length > 0 && (!setting?.required || typeof last === 'number' || unused);
  return (
    <section className="cfg-setting" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>Setting</h3>
      <h4 ref={heading} tabIndex={-1} className="mono">{where}</h4>
      {!pinned && located.duplicate && (
        <p className="field-warning">The cursor is on a key its object has again further on: the client reads only the last one and ignores this one. The inputs show the last one.</p>
      )}
      {setting && !unused && <p>{setting.help}</p>}
      {disabled && <p className="field-warning">The text is {text.trim() ? 'not valid JSON: fix the syntax error first' : 'empty: start from the defaults or upload a file'}. The inputs are off until then.</p>}
      {body}
      {/* Only after a button press that failed: an alert added then is announced, and none waits in the page. */}
      {problem?.at === where && <p role="alert" id={`${id}-problem`} className="state-error">Not changed: {problem.text}.</p>}
      <div className="cfg-actions">
        {path.length > 0 && <Button className="btn" isDisabled={disabled} onPress={() => goTo(up)}>Up to {pathText(up) || file}</Button>}
        {removable && (
          <Button className="btn" isDisabled={disabled} aria-describedby={problem?.at === where ? `${id}-problem` : undefined}
            onPress={() => {
              acted.current = true;
              setProblem(null);
              const why = guarded(() => remove(text, path), { op: 'remove', path }, typeof last === 'number' || !setting ? up : path);
              if (why) setProblem({ at: where, text: why });
            }}>
            Remove {name}
          </Button>
        )}
      </div>
    </section>
  );
}

/**
 * A native colour picker. It writes on each `input` event, as the browser fires them while the picker is dragged: a
 * write is one small text edit, and the checks and the preview wait until the text settles.
 */
function ColourInput({ label, value, disabled, write, lost, inputRef }: {
  label: string; value: string; disabled: boolean; write: (hex: string) => string | null; lost: (reason: string) => void;
  inputRef?: Ref<HTMLInputElement>;
}) {
  return <input ref={inputRef} type="color" aria-label={label} value={value} disabled={disabled}
    onChange={(e) => { const why = write(e.target.value.toLowerCase()); if (why) lost(why); }} />;
}

/** The colour tokens of the core styles, each with a picker: the common ones, then the others under "More colours". */
function ThemeColours({ value, ops, disabled }: { value: Record<string, unknown>; ops: Ops; disabled: boolean }) {
  const row = (t: ColourToken) => <ColourRow key={t.name} token={t} value={value[t.name]} set={Object.hasOwn(value, t.name)} ops={ops} disabled={disabled} />;
  return (
    <fieldset className="field field-set cfg-fields cfg-colours" disabled={disabled}>
      <legend>Colours</legend>
      <p className="muted">
        These are the client's colour tokens (CSS custom properties), not any CSS: other CSS goes in <code>theme.css</code>
        (FORK-GUIDE.md, "Theming"). Remove sets a token back to its default.
      </p>
      {COLOURS.common.map(row)}
      <details>
        <summary>More colours</summary>
        <div className="cfg-fields">{COLOURS.more.map(row)}</div>
      </details>
    </fieldset>
  );
}

function ColourRow({ token, value, set, ops, disabled }: { token: ColourToken; value: unknown; set: boolean; ops: Ops; disabled: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="cfg-colour">
      <code>{token.name}</code>
      <ColourInput inputRef={input} label={token.name} value={toHex(value) ?? token.default} disabled={disabled}
        write={(hex) => ops.set([token.name], hex)} lost={(why) => ops.lost([token.name], why)} />
      <span className="muted">{set ? str(value) : `default ${token.default}`}</span>
      {set ? (
        <Button className="btn" aria-label={`Remove ${token.name}`} isDisabled={disabled}
          onPress={() => { const why = ops.drop([token.name]); if (why) ops.lost([token.name], why); else input.current?.focus(); }}>
          Remove
        </Button>
      ) : <span />}
    </div>
  );
}

/** A new item, entry or value: nothing goes into the text until Insert, which the client's parser must take first. */
function DraftForm({ draft, text, catalogue, dict, languages, onChange, onInsert, onCancel }: {
  draft: Draft; text: string; catalogue: Catalogue; dict: Dictionary; languages: readonly string[];
  onChange: (draft: Draft) => void; onInsert: () => void; onCancel: () => void;
}) {
  const id = useId();
  const fields = draftFields(catalogue, draft.pattern, draft.value);
  const problems = draftProblems(text, draft);
  const change = (value: unknown) => onChange({ ...draft, value });
  const object = isObject(draft.value) ? draft.value : {};
  const shapes = catalogue[draft.pattern].shapes;
  return (
    <div className="cfg-fields">
      {draft.mode === 'entry' && (
        <TextField className="field" value={draft.key} onChange={(key) => onChange({ ...draft, key })}><Label>Key</Label><Input /></TextField>
      )}
      {shapes && (
        <div className="field">
          <label htmlFor={`${id}-shape`}>Form</label>
          <select id={`${id}-shape`} value={shapeOf(catalogue, draft.pattern, draft.value)}
            onChange={(e) => change(reshape(catalogue, draft.pattern, draft.value, e.target.value))}>
            {Object.keys(shapes).map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
      )}
      {fields.length
        ? fields.map(([k, p]) => (
          <Field key={k} kind={catalogue[p].kind} label={`${k}${catalogue[p].required ? ' (required)' : ''}`} value={object[k]}
            ops={draftOps(draft.value, change, [k])} dict={dict} languages={languages} optional={noneChoice(catalogue[p])} />
        ))
        : <Field kind={catalogue[draft.pattern].kind} label="Value" value={draft.value} ops={draftOps(draft.value, change)} dict={dict} languages={languages} />}
      <div className="cfg-actions">
        <Button className="btn btn-primary" isDisabled={problems.length > 0} onPress={onInsert}>Insert</Button>
        <Button className="btn" onPress={onCancel}>Cancel</Button>
      </div>
      {problems.length > 0 && (
        <div id={`${id}-problems`}>
          <p>Insert is off until the client takes it:</p>
          <ul className="cfg-findings">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

/** An input in a draft: nested objects and lists are written as JSON there, and edited with the panel once inserted. */
function Field(props: Omit<EditorProps, 'disabled'>) {
  const t = props.kind.type;
  return t === 'object' || t === 'objects' || t === 'map' ? <JsonField label={props.label} value={props.value} ops={props.ops} /> : <ValueEditor {...props} disabled={false} />;
}

function JsonField({ label, value, ops }: { label: string; value: unknown; ops: Ops }) {
  const [typed, setTyped] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  return (
    <TextField className="field" value={typed ?? JSON.stringify(value ?? null, null, 2)} isInvalid={bad}
      onChange={(t) => {
        setTyped(t);
        try {
          ops.set([], JSON.parse(t));
          setBad(false);
        } catch {
          setBad(true);
        }
      }}>
      <Label>{label} (JSON)</Label>
      <TextArea className="cfg-json" spellCheck={false} />
      <FieldError className="field-error">Not valid JSON.</FieldError>
    </TextField>
  );
}

/** The settings of an object, set or not, each with a button to it; keys the client does not know are listed too. */
function Members({ catalogue, pattern, value, name, disabled, onGo, onAdd, onRemove }: {
  catalogue: Catalogue; pattern: string; value: unknown; name: string; disabled: boolean;
  onGo: (key: string) => void; onAdd: (key: string, pattern: string) => void; onRemove: (key: string) => void;
}) {
  if (!isObject(value)) return <p>The text has <code>{show(value)}</code> here, not an object.</p>;
  // An object of one form (an indicator by property value or by aspect) lists its own form's settings and the shared ones.
  const others = otherShapes(catalogue, pattern, value);
  const members = children(catalogue, pattern).filter(([k]) => !others.includes(k));
  const unused = Object.keys(value).filter((k) => others.includes(k));
  const unknown = Object.keys(value).filter((k) => !members.some(([m]) => m === k) && !unused.includes(k));
  const go = (k: string) => <Button className="btn" aria-label={`Go to ${k}`} isDisabled={disabled} onPress={() => onGo(k)}>Go to</Button>;
  return (
    <ul className="cfg-children" aria-label={`Settings of ${name}`}>
      {members.map(([k, p]) => {
        const set = Object.hasOwn(value, k);
        return (
          <li key={k}>
            <span><code>{k}</code> <span className="muted">{set ? 'set' : catalogue[p].required ? 'not set, required' : 'not set'}</span></span>
            {set ? go(k) : <Button className="btn" aria-label={`Add ${k}`} isDisabled={disabled} onPress={() => onAdd(k, p)}>Add</Button>}
          </li>
        );
      })}
      {unused.map((k) => (
        <li key={`-${k}`}>
          <span><code>{k}</code> <span className="muted">not used in this form</span></span>
          <Button className="btn" aria-label={`Remove ${k}`} isDisabled={disabled} onPress={() => onRemove(k)}>Remove</Button>
        </li>
      ))}
      {unknown.map((k) => <li key={`?${k}`}><span><code>{k}</code> <span className="muted">not a setting</span></span>{go(k)}</li>)}
    </ul>
  );
}

interface EditorProps {
  kind: Kind;
  /** An optional choice without a default: "(none)" leaves the key out. */
  optional?: boolean;
  value: unknown;
  label: string;
  ops: Ops;
  disabled: boolean;
  dict: Dictionary;
  languages: readonly string[];
}

/**
 * A text input that shows what the text says. What the client would refuse is not written: the typing stays in the
 * field, marked invalid with the client's reason, until it is a value the client takes.
 */
function GuardedText({ label, value, write, lost, reset = value, disabled, type = 'text', model }: {
  label: string; value: string; write: (v: string) => string | null; lost: (reason: string) => void;
  /** What the text says that this field depends on: when it changes, refused typing is dropped. */
  reset?: string;
  disabled: boolean; type?: string;
  model?: { expect: RefKind; dict: Dictionary };
}) {
  const [typed, setTyped] = usePending<{ value: string; reason: string }>(reset, lost);
  const onChange = (v: string) => {
    if (v === (typed?.value ?? value)) return;
    const reason = write(v);
    setTyped(reason ? { value: v, reason } : null);
  };
  const shown = typed?.value ?? value;
  const error = <FieldError className="field-error">{typed?.reason}</FieldError>;
  if (model) return <ModelField label={label} value={shown} expect={model.expect} dict={model.dict} disabled={disabled} onChange={onChange} invalid={!!typed} error={error} />;
  return (
    <TextField className="field" type={type} value={shown} isDisabled={disabled} isInvalid={!!typed} onChange={onChange}>
      <Label>{label}</Label><Input />{error}
    </TextField>
  );
}

/** The input of a plain value; it shows what the text says and writes each change into the text. */
function ValueEditor({ kind, value, label, ops, disabled, dict, languages, optional = false }: EditorProps) {
  const fieldId = useId();
  // The client's reason when a switch, select or checkbox change was not made.
  const [reason, setReason] = useState<string | null>(null);
  const [typedNumber, setTypedNumber] = usePending<{ value: number; reason: string }>(str(value), (why) => ops.lost([], why));
  const set = (v: unknown) => ops.set([], v);
  const note = reason && <p id={`${fieldId}-reason`} className="field-error">{reason}</p>;
  const invalid = reason ? { 'aria-invalid': true, 'aria-describedby': `${fieldId}-reason` } : {};
  switch (kind.type) {
    case 'text': case 'url':
      return <GuardedText label={label} type={kind.type} value={str(value)} disabled={disabled} lost={(why) => ops.lost([], why)}
        write={(v) => set(kind.nullable && v === '' ? null : v)} />;
    case 'number':
      return (
        <NumberField className="field" value={typedNumber?.value ?? (typeof value === 'number' ? value : NaN)} isDisabled={disabled} isInvalid={!!typedNumber}
          minValue={kind.min} maxValue={kind.max} formatOptions={{ useGrouping: false, maximumFractionDigits: kind.integer ? 0 : 10 }}
          onChange={(n) => {
            const why = Number.isNaN(n) ? (kind.nullable ? set(null) : 'a number is needed') : set(n);
            setTypedNumber(why ? { value: n, reason: why } : null);
          }}>
          <Label>{label}</Label><Input />
          <FieldError className="field-error">{typedNumber?.reason}</FieldError>
        </NumberField>
      );
    case 'boolean':
      return (
        <div className="field">
          <label className="field-check">
            <input type="checkbox" role="switch" checked={value === true} disabled={disabled} {...invalid} onChange={(e) => setReason(set(e.target.checked))} />{label}
          </label>
          {note}
        </div>
      );
    case 'enum': {
      // "(none)" leaves an optional key out; a value the client does not allow shows as it is until another is chosen.
      const none = optional && value === undefined;
      return (
        <div className="field">
          <label htmlFor={fieldId}>{label}</label>
          <select id={fieldId} value={none ? '' : str(value)} disabled={disabled} {...invalid}
            onChange={(e) => setReason(optional && e.target.value === '' ? (value === undefined ? null : ops.drop([])) : set(e.target.value))}>
            {optional && <option value="">(none)</option>}
            {!none && !kind.values.includes(str(value)) && <option value={str(value)}>{str(value) || '(none)'}{value === undefined ? '' : ' (not allowed)'}</option>}
            {kind.values.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
          {note}
        </div>
      );
    }
    case 'enums': {
      const list = Array.isArray(value) ? value : [];
      return (
        <fieldset className="field field-set" disabled={disabled} {...invalid}>
          <legend>{label}</legend>
          {[...kind.values, ...list.filter((v) => !kind.values.includes(v))].map((v) => {
            const i = list.indexOf(v);
            return (
              <label key={str(v)} className="field-check">
                <input type="checkbox" checked={i >= 0} onChange={(e) => setReason(e.target.checked ? ops.add([], v) : ops.drop([i]))} />{str(v)}
              </label>
            );
          })}
          {note}
        </fieldset>
      );
    }
    case 'localText': {
      const text = isObject(value) ? value : {};
      const all = [...languages, ...Object.keys(text).filter((l) => !languages.includes(l))];
      const first = all.map((l) => text[l]).find((t) => typeof t === 'string' && t);
      return (
        <fieldset className="field field-set cfg-fields" disabled={disabled}>
          <legend>{label}</legend>
          {all.map((l) => (
            <GuardedText key={l} label={`${(LANGUAGE_NAMES as Record<string, string>)[l] ?? l} (${l})`} value={str(text[l])} disabled={disabled}
              reset={JSON.stringify(text)} lost={(why) => ops.lost([l], why)}
              write={(v) => (v ? ops.set([l], v) : Object.hasOwn(text, l) ? ops.drop([l]) : null)} />
          ))}
          {all.length > 1 && (
            <div>
              <Button className="btn" isDisabled={disabled || !first || all.every((l) => text[l])}
                onPress={() => setReason(ops.set([], { ...text, ...Object.fromEntries(all.filter((l) => !text[l]).map((l) => [l, first])) }))}>
                Copy to all languages
              </Button>
            </div>
          )}
          {note}
        </fieldset>
      );
    }
    case 'model':
      return <GuardedText label={label} value={str(value)} disabled={disabled} write={set} lost={(why) => ops.lost([], why)} model={{ expect: kind.expect, dict }} />;
    case 'texts': case 'models':
      return <ListEditor kind={kind} value={value} label={label} ops={ops} disabled={disabled} dict={dict} />;
    default:
      return null;
  }
}

/** A list of texts or model names: each entry in place, removed by its button, and a new entry added at the end. */
function ListEditor({ kind, value, label, ops, disabled, dict }: Omit<EditorProps, 'languages'>) {
  const [draft, setDraft] = useState('');
  const [reason, setReason] = useState<string | null>(null);
  const list = Array.isArray(value) ? value : [];
  const model = kind.type === 'models' ? { expect: kind.expect, dict } : undefined;
  const add = () => {
    if (!draft.trim()) return;
    const why = ops.add([], draft.trim());
    setReason(why);
    if (!why) setDraft('');
  };
  return (
    <fieldset className="field field-set cfg-fields" disabled={disabled}>
      <legend>{label}</legend>
      {list.map((v, i) => (
        <div key={i} className="cfg-add">
          {/* Any change of the list resets every entry to what the text says: an index then names another value. */}
          <GuardedText label={`Entry ${i + 1}`} value={str(v)} reset={JSON.stringify(list)} disabled={disabled} write={(x) => ops.set([i], x)}
            lost={(why) => ops.lost([i], why)} model={model} />
          <Button className="btn" aria-label={`Remove entry ${i + 1}`} isDisabled={disabled} onPress={() => setReason(ops.drop([i]))}>Remove</Button>
        </div>
      ))}
      <div className="cfg-add">
        {model
          ? <ModelField label="New entry" value={draft} expect={model.expect} dict={dict} disabled={disabled} onChange={setDraft} invalid={!!reason}
            error={<FieldError className="field-error">{reason}</FieldError>} />
          : (
            <TextField className="field" value={draft} isDisabled={disabled} isInvalid={!!reason} onChange={(v) => { setDraft(v); setReason(null); }}>
              <Label>New entry</Label><Input /><FieldError className="field-error">{reason}</FieldError>
            </TextField>
          )}
        <Button className="btn" isDisabled={disabled} onPress={add}>Add entry</Button>
      </div>
    </fieldset>
  );
}

const SHOWN = 50;

function candidates(dict: Dictionary, expect: RefKind): { name: string; title: string }[] {
  const classes = [...dict.classes.values()];
  const list = expect === 'prefix' ? [...dict.namespaces].map(([name, title]) => ({ name, title }))
    : expect === 'type' || expect === 'aspect' ? classes.filter((c) => c.kind === expect)
      : expect === 'class' ? classes
        : expect === 'association' ? [...dict.associations.values()].filter((a) => !a.child)
          : [...dict.properties.values(), ...(expect === 'member' ? dict.associations.values() : [])];
  return list.map(({ name, title }) => ({ name, title })).sort((a, b) => a.name.localeCompare(b.name));
}

/** A name from the loaded models, of the kind the setting expects; a name the models do not have can still be typed. */
function ModelField({ label, value, expect, dict, disabled, onChange, invalid = false, error }: {
  label: string; value: string; expect: RefKind; dict: Dictionary; disabled: boolean; onChange: (name: string) => void;
  invalid?: boolean; error?: ReactNode;
}) {
  const all = useMemo(() => candidates(dict, expect), [dict, expect]);
  const term = value.trim().toLowerCase();
  const shown = (term ? all.filter((c) => c.name.toLowerCase().includes(term) || c.title.toLowerCase().includes(term)) : all).slice(0, SHOWN);
  return (
    <ComboBox className="field" items={shown} inputValue={value} onInputChange={onChange} allowsCustomValue allowsEmptyCollection isDisabled={disabled} isInvalid={invalid}
      onSelectionChange={(key) => key !== null && String(key) !== value && onChange(String(key))}>
      <Label>{label}</Label>
      <div className="combo-row">
        <Input />
        <Button className="btn combo-button" aria-label={`Show names for ${label}`}>▾</Button>
      </div>
      {error}
      <Popover className="menu-popover combo-popover">
        <ListBox className="menu" renderEmptyState={() => <p className="muted combo-empty">No loaded name matches.</p>}>
          {(c: { name: string; title: string }) => (
            <ListBoxItem id={c.name} textValue={c.name} className="menu-item">
              {c.name}{c.title && <span className="muted combo-value"> {c.title}</span>}
            </ListBoxItem>
          )}
        </ListBox>
      </Popover>
    </ComboBox>
  );
}
