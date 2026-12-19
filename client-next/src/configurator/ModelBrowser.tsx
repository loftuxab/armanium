import { useMemo, useState } from 'react';
import { Button, Input, Label, ListBox, ListBoxItem, SearchField } from 'react-aria-components';
import { lineage, type Dictionary } from './models';

/** Stage-2 help for typing names: find a class, copy the names of its properties and associations. */
export function ModelBrowser({ dict, onStatus }: { dict: Dictionary; onStatus: (text: string) => void }) {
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

  return (
    <section aria-labelledby="cfg-browser">
      <h2 id="cfg-browser">Model browser</h2>
      <div className="cfg-browser">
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
              {copyButton(cls.name)}
              {!!cls.mandatoryAspects?.length && <p>Mandatory aspects: <span className="mono">{cls.mandatoryAspects.join(', ')}</span></p>}
              <table className="cfg-table">
                <caption>Properties, the inherited ones included</caption>
                <thead><tr><th scope="col">Name</th><th scope="col">Title</th><th scope="col">Data type</th><th scope="col">Multiple</th><th scope="col">Defined by</th><th scope="col"><span className="visually-hidden">Copy</span></th></tr></thead>
                <tbody>
                  {chain.flatMap((c) => c.properties.map((p) => (
                    <tr key={p.name}>
                      <td className="mono">{p.name}</td><td>{p.title}</td><td className="mono">{p.dataType}</td><td>{p.multiple ? 'Yes' : 'No'}</td>
                      <td className="mono">{c.name}</td><td>{copyButton(p.name)}</td>
                    </tr>
                  )))}
                </tbody>
              </table>
              <table className="cfg-table">
                <caption>Associations, the inherited ones included</caption>
                <thead><tr><th scope="col">Name</th><th scope="col">Title</th><th scope="col">Target</th><th scope="col">Kind</th><th scope="col">Defined by</th><th scope="col"><span className="visually-hidden">Copy</span></th></tr></thead>
                <tbody>
                  {chain.flatMap((c) => c.associations.map((a) => (
                    <tr key={a.name}>
                      <td className="mono">{a.name}</td><td>{a.title}</td><td className="mono">{a.target}</td><td>{a.child ? 'Child' : 'Peer'}</td>
                      <td className="mono">{c.name}</td><td>{copyButton(a.name)}</td>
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
