// No runtime imports: scripts/builtin-models.mjs runs this file with Node's type stripping.

export interface ModelProperty {
  name: string;
  title: string;
  dataType: string;
  multiple: boolean;
}

export interface ModelAssociation {
  name: string;
  title: string;
  /** The class of the targets. */
  target: string;
  /** A child association (`child-association` in the model). */
  child: boolean;
}

/** A type or aspect with only the properties and associations it defines itself (not the inherited ones). */
export interface ModelClass {
  name: string;
  kind: 'type' | 'aspect';
  title: string;
  parent: string | null;
  /** From model files only: the repository's lists do not give them. */
  mandatoryAspects?: string[];
  properties: ModelProperty[];
  associations: ModelAssociation[];
}

/** One source of classes: the built-in snapshot, the repository, or an uploaded model file. */
export interface ModelSet {
  /** Prefix to namespace URI. */
  namespaces: Record<string, string>;
  classes: ModelClass[];
}

export type Located<T> = T & { cls: string; source: string };

export interface Dictionary {
  classes: Map<string, ModelClass & { source: string; uri: string }>;
  properties: Map<string, Located<ModelProperty>>;
  associations: Map<string, Located<ModelAssociation>>;
  /** Prefix to namespace URI. */
  namespaces: Map<string, string>;
}

/**
 * One dictionary from sources in rising precedence: a class in a later source replaces the class of the same
 * name in an earlier one, with all its properties and associations.
 */
export function mergeModels(sources: { source: string; set: ModelSet }[]): Dictionary {
  const dict: Dictionary = { classes: new Map(), properties: new Map(), associations: new Map(), namespaces: new Map() };
  for (const { source, set } of sources) {
    for (const [prefix, uri] of Object.entries(set.namespaces)) dict.namespaces.set(prefix, uri);
    for (const c of set.classes) dict.classes.set(c.name, { ...c, source, uri: set.namespaces[c.name.split(':')[0]] ?? '' });
  }
  for (const c of dict.classes.values()) {
    for (const p of c.properties) dict.properties.set(p.name, { ...p, cls: c.name, source: c.source });
    for (const a of c.associations) dict.associations.set(a.name, { ...a, cls: c.name, source: c.source });
  }
  return dict;
}

/** The class and its parents, nearest first; stops at a parent that is not loaded or at a loop. */
export function lineage(dict: Dictionary, name: string): (ModelClass & { source: string })[] {
  const chain: (ModelClass & { source: string })[] = [];
  for (let c = dict.classes.get(name); c && !chain.includes(c); c = c.parent ? dict.classes.get(c.parent) : undefined) chain.push(c);
  return chain;
}

/** An entry of `GET /types` or `GET /aspects` (ACS 26.1) with `include=properties,associations`. */
export interface ApiClass {
  id: string;
  title?: string;
  parentId?: string;
  model?: { namespaceUri: string; namespacePrefix: string };
  properties?: { id: string; title?: string; dataType: string; isMultiValued?: boolean }[];
  associations?: { id: string; title?: string; isChild?: boolean; target?: { cls?: string } }[];
}

const byName = <T extends { name: string }>(a: T, b: T) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/**
 * The classes of the repository's lists, sorted by name. The lists give every class its inherited properties and
 * associations too; only the ones its parent does not have are kept, so each is listed once, under the class that defines it.
 */
export function fromApi(types: ApiClass[], aspects: ApiClass[]): ModelSet {
  const namespaces: Record<string, string> = {};
  const classes: ModelClass[] = [];
  for (const [kind, list] of [['type', types], ['aspect', aspects]] as const) {
    const raw = new Map(list.map((c) => [c.id, c]));
    for (const c of list) {
      if (c.model) namespaces[c.model.namespacePrefix] = c.model.namespaceUri;
      const parent = c.parentId ? raw.get(c.parentId) : undefined;
      const inheritedProps = new Set(parent?.properties?.map((p) => p.id));
      const inheritedAssocs = new Set(parent?.associations?.map((a) => a.id));
      classes.push({
        name: c.id, kind, title: c.title ?? '', parent: c.parentId ?? null,
        properties: (c.properties ?? []).filter((p) => !inheritedProps.has(p.id))
          .map((p) => ({ name: p.id, title: p.title ?? '', dataType: p.dataType, multiple: !!p.isMultiValued })).sort(byName),
        associations: (c.associations ?? []).filter((a) => !inheritedAssocs.has(a.id))
          .map((a) => ({ name: a.id, title: a.title ?? '', target: a.target?.cls ?? '', child: !!a.isChild })).sort(byName),
      });
    }
  }
  return { namespaces: Object.fromEntries(Object.entries(namespaces).sort()), classes: classes.sort(byName) };
}

/** Reads every page of `GET /types` or `GET /aspects`; `get` fetches one address relative to the API's `alfresco/versions/1/`. */
export async function readClasses(get: (path: string) => Promise<{ list: { entries: { entry: ApiClass }[]; pagination: { hasMoreItems: boolean } } }>): Promise<ModelSet> {
  const all = async (kind: 'types' | 'aspects') => {
    const out: ApiClass[] = [];
    for (let skip = 0; ; skip += 100) {
      const { list } = await get(`${kind}?include=properties,associations&skipCount=${skip}&maxItems=100`);
      out.push(...list.entries.map((e) => e.entry));
      if (!list.pagination.hasMoreItems || list.entries.length === 0) return out;
    }
  };
  return fromApi(await all('types'), await all('aspects'));
}
