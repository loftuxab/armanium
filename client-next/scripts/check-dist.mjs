// Fails the build when dist/ holds the configurator (configurator.html, src/configurator/) or the extension samples
// (src/extension-samples/): both are for development only.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dist = join(import.meta.dirname, '..', 'dist');
// Strings only the configurator has: its page text, its stylesheet and the content model's XML namespace; and the
// storage key of its preview's drafts (src/core/config/draft.ts), which the client reads in the development server only.
const MARKERS = ['Read from repository', '.cfg-doc', 'http://www.alfresco.org/model/dictionary/1.0', 'armanium-preview-draft:'];
// What only the samples in src/extension-samples/ hold (the minifier may quote a string with any of the three quotes):
// a string starting with `sample-`, the prefix of their ids; a path of their invented webscripts (`/s/sample/…`); and
// one of their message keys as a string (`t('sampleEventsTab')`, `label: 'sampleEventsTab'`). Only quoted: a bundled
// library has unquoted property names of that shape (`sampleRate` in the pdf.js worker).
const SAMPLE = [/["'`]sample-/, /\/s\/sample\//, /["'`]sample[A-Z]\w*["'`]/];
const hasMarker = (code) => MARKERS.some((m) => code.includes(m)) || SAMPLE.some((r) => r.test(code));
const found = readdirSync(dist, { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile())
  .map((f) => join(f.parentPath, f.name))
  .filter((path) => /configurator/i.test(path) || (/\.(html|js|css)$/.test(path) && hasMarker(readFileSync(path, 'utf8'))));
if (found.length) {
  console.error(`dist/ must not contain the configurator or the extension samples, found:\n  ${found.join('\n  ')}`);
  process.exit(1);
}
console.log('dist/: no configurator, no extension samples');
