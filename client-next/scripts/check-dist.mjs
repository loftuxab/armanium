// Fails the build when dist/ holds the configurator (configurator.html, src/configurator/): it is a development tool only.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dist = join(import.meta.dirname, '..', 'dist');
// Strings only the configurator has: its page text, its stylesheet and the content model's XML namespace; and the
// storage key of its preview's drafts (src/core/config/draft.ts), which the client reads in the development server only.
const MARKERS = ['Read from repository', '.cfg-doc', 'http://www.alfresco.org/model/dictionary/1.0', 'armanium-preview-draft:'];
const found = readdirSync(dist, { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile())
  .map((f) => join(f.parentPath, f.name))
  .filter((path) => /configurator/i.test(path) || (/\.(html|js|css)$/.test(path) && MARKERS.some((m) => readFileSync(path, 'utf8').includes(m))));
if (found.length) {
  console.error(`dist/ must not contain the configurator, found:\n  ${found.join('\n  ')}`);
  process.exit(1);
}
console.log('dist/: no configurator');
