import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Input, Label, ListBox, ListBoxItem, SearchField } from 'react-aria-components';
import { placeFor, type Place, type Row } from './inserts';
import { parseTree, pathText } from './jsonText';
import { lineage, type Dictionary } from './models';
import type { ConfigFile, RefKind } from './references';

const KINDS: Record<RefKind, string> = {
  type: 'types', aspect: 'aspects', class: 'types and aspects', property: 'properties', association: 'peer associations', member: 'properties and associations', prefix: 'namespace prefixes',
};

interface Props {
  dict: Dictionary;
  onStatus: (text: string) => void;
  /** The file of the visible tab, its text, and where names can go at its cursor. */
  file: ConfigFile;
  text: string;
  places: Place[];
  /** The items of a list in the text. */
  listed: (place: Place) => unknown[];
  onInsert: (place: Place, row: Row) => void;
}

/**
 * Find a class, copy the names of its properties and associations, or insert them where the cursor of the visible file
 * is: the nearest place that takes that kind of name.
 */
export function ModelBrowser({ dict, onStatus, file, text, places, listed, onInsert }: Props) {
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const classes = useMemo(() => {
    const words = filter.trim().toLowerCase();
    return [...dict.classes.values()]
      .filter((c) => !words || c.name.toLowerCase().includes(words) || c.title.toLowerCase().includes(words))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [dict, filter]);
  const chain = selected ? lineage(dict, selected) : [];
  const cls = chain[0];

  const copy = (name: string) =>
    navigator.clipboard.writeText(name).then(
      () => onStatus(`Copied ${name}.`),
      () => onStatus(`Could not copy ${name}: select it and copy it yourself.`),
    );
  const copyButton = (name: string) => <Button className="btn" aria-label={`Copy name ${name}`} onPress={() => void copy(name)}>Copy name</Button>;

  // A name appended to a list is then "Already in the list": the focus goes to the row's Copy name button.
  const pressed = useRef<string | null>(null);
  const area = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const name = pressed.current;
    pressed.current = null;
    if (name && (!document.activeElement || document.activeElement === document.body)) {
      [...(area.current?.querySelectorAll<HTMLButtonElement>('button[aria-label]') ?? [])].find((b) => b.getAttribute('aria-label') === `Copy name ${name}`)?.focus();
    }
  });
  const insertButton = (row: Row) => {
    const place = placeFor(places, row);
    if (!place) return null;
    const value = place.expect === 'prefix' ? row.name.split(':')[0] : row.name;
    if (place.mode === 'append' && listed(place).includes(value)) return <span className="muted">Already in the list</span>;
    return (
      <Button className="btn" aria-label={`${place.label} ${value}`} onPress={() => { pressed.current = row.name; onInsert(place, row); }}>
        {place.label}
      </Button>
    );
  };
  const where = !text.trim() ? `Start ${file} from the defaults or upload it to insert names into it.`
    : parseTree(text).error !== null ? `Fix the syntax error in ${file} to insert names into it.`
      : places.length ? `Inserts into ${places.map((p) => `${pathText(p.path) || file} (${KINDS[p.expect]})`).join(' and ')} of ${file}.`
        : `The place at the cursor in ${file} takes no model names: put the cursor in a setting that does.`;

  return (
    <section aria-labelledby="cfg-browser">
      <h2 id="cfg-browser">Model browser</h2>
      <p className="cfg-where">{where}</p>
      <div className="cfg-browser" ref={area}>
        <div className="cfg-classes">
          <SearchField className="field" value={filter} onChange={setFilter}>
            <Label>Filter types and aspects</Label>
            <Input />
          </SearchField>
          <p className="muted" role="status">{`${classes.length} of ${dict.classes.size}`}</p>
          <ListBox
            aria-label="Types and aspects"
            className="cfg-class-list"
            items={classes}
            selectionMode="single"
            selectedKeys={selected ? [selected] : []}
            onSelectionChange={(keys) => keys !== 'all' && setSelected([...keys][0] as string ?? null)}
          >
            {(c) => (
              <ListBoxItem id={c.name} textValue={c.name} className="cfg-class">
                <span className="mono">{c.name}</span> <span className="muted">{c.kind}{c.title && ` · ${c.title}`}</span>
              </ListBoxItem>
            )}
          </ListBox>
        </div>
        <div className="cfg-class-details">
          {!cls ? <p className="muted">Choose a type or aspect to see its properties and associations.</p> : (
            <>
              <h3 className="mono">{cls.name}</h3>
              <p>
                {cls.kind === 'type' ? 'Type' : 'Aspect'}{cls.title && ` “${cls.title}”`}, from {cls.source}
                {cls.parent && <>; parent <span className="mono">{cls.parent}</span></>}
                {dict.classes.get(cls.name)?.uri && <>; namespace <span className="mono">{dict.classes.get(cls.name)?.uri}</span></>}
              </p>
              <div className="cfg-actions">
                {copyButton(cls.name)}
                {insertButton({ kind: cls.kind, name: cls.name, title: cls.title, definedBy: cls.name, selected: cls.name })}
              </div>
              {!!cls.mandatoryAspects?.length && <p>Mandatory aspects: <span className="mono">{cls.mandatoryAspects.join(', ')}</span></p>}
              <table className="cfg-table">
                <caption>Properties, the inherited ones included</caption>
                <thead><tr><th scope="col">Name</th><th scope="col">Title</th><th scope="col">Data type</th><th scope="col">Multiple</th><th scope="col">Defined by</th><th scope="col"><span className="visually-hidden">Copy and insert</span></th></tr></thead>
                <tbody>
                  {chain.flatMap((c) => c.properties.map((p) => (
                    <tr key={p.name}>
                      <td className="mono">{p.name}</td><td>{p.title}</td><td className="mono">{p.dataType}</td><td>{p.multiple ? 'Yes' : 'No'}</td>
                      <td className="mono">{c.name}</td>
                      <td><div className="cfg-row-actions">{copyButton(p.name)}{insertButton({ kind: 'property', name: p.name, title: p.title, dataType: p.dataType, definedBy: c.name, selected: cls.name })}</div></td>
                    </tr>
                  )))}
                </tbody>
              </table>
              <table className="cfg-table">
                <caption>Associations, the inherited ones included</caption>
                <thead><tr><th scope="col">Name</th><th scope="col">Title</th><th scope="col">Target</th><th scope="col">Kind</th><th scope="col">Defined by</th><th scope="col"><span className="visually-hidden">Copy and insert</span></th></tr></thead>
                <tbody>
                  {chain.flatMap((c) => c.associations.map((a) => (
                    <tr key={a.name}>
                      <td className="mono">{a.name}</td><td>{a.title}</td><td className="mono">{a.target}</td><td>{a.child ? 'Child' : 'Peer'}</td>
                      <td className="mono">{c.name}</td>
                      <td><div className="cfg-row-actions">{copyButton(a.name)}{!a.child && insertButton({ kind: 'association', name: a.name, title: a.title, definedBy: c.name, selected: cls.name })}</div></td>
                    </tr>
                  )))}
                </tbody>
              </table>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
