import type { ModelClass, ModelSet } from './models';

const DICTIONARY = 'http://www.alfresco.org/model/dictionary/1.0';

export interface ModelFile extends ModelSet {
  /** The model's prefixed name, e.g. `acme:contentModel`. */
  model: string;
  /** Namespaces it imports, prefix to URI. */
  imports: Record<string, string>;
}

const kids = (el: Element | undefined, name: string): Element[] => (el ? [...el.children].filter((c) => c.localName === name) : []);
const text = (el: Element | undefined, name: string): string => kids(el, name)[0]?.textContent?.trim() ?? '';
const prefixMap = (el: Element | undefined, name: string) =>
  Object.fromEntries(kids(el, name).map((n) => [n.getAttribute('prefix') ?? '', n.getAttribute('uri') ?? '']));

/** An Alfresco content model file (the repository's `<model>` XML); throws an Error that says what is wrong. */
export function parseModelXml(source: string): ModelFile {
  const doc = new DOMParser().parseFromString(source, 'application/xml');
  const broken = doc.getElementsByTagName('parsererror')[0];
  if (broken) throw new Error(`not well-formed XML: ${broken.textContent?.trim().split('\n')[0] ?? ''}`);
  const root = doc.documentElement;
  if (root.localName !== 'model' || root.namespaceURI !== DICTIONARY) {
    throw new Error(`not an Alfresco content model: the root element must be <model> in ${DICTIONARY}`);
  }
  const namespaces = prefixMap(kids(root, 'namespaces')[0], 'namespace');
  if (Object.keys(namespaces).length === 0) throw new Error('the model defines no namespace');
  const classes = (['type', 'aspect'] as const).flatMap((kind) =>
    kids(kids(root, `${kind}s`)[0], kind).map((el): ModelClass => {
      const assocs = kids(el, 'associations')[0];
      return {
        name: el.getAttribute('name') ?? '',
        kind,
        title: text(el, 'title'),
        parent: text(el, 'parent') || null,
        mandatoryAspects: kids(kids(el, 'mandatory-aspects')[0], 'aspect').map((m) => m.textContent?.trim() ?? ''),
        properties: kids(kids(el, 'properties')[0], 'property').map((p) => ({
          name: p.getAttribute('name') ?? '', title: text(p, 'title'), dataType: text(p, 'type'), multiple: text(p, 'multiple') === 'true',
        })),
        associations: [...kids(assocs, 'association'), ...kids(assocs, 'child-association')].map((a) => ({
          name: a.getAttribute('name') ?? '', title: text(a, 'title'), target: text(kids(a, 'target')[0], 'class'), child: a.localName === 'child-association',
        })),
      };
    }));
  return { model: root.getAttribute('name') ?? '', namespaces, imports: prefixMap(kids(root, 'imports')[0], 'import'), classes };
}
