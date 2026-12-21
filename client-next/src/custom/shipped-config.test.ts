// Product check, not a test of core: the configuration files in public/ are the product's shipped ones, byte for byte
// the reference copies in src/configurator/shipped/ that core's tests read. Upstream changes both together.
// A fork that changes the configuration files deletes this file (it is in the fork's folder, so that is not a change to core).
import { describe, expect, it } from 'vitest';

// Read from disk, as colours.test.ts does: through import.meta.glob a CSS file comes in empty (Vitest leaves CSS out).
type Fs = { existsSync(path: URL): boolean; readdirSync(path: URL): string[]; readFileSync(path: URL, encoding: 'utf8'): string };
const fs = (globalThis as unknown as { process: { getBuiltinModule(id: 'node:fs'): Fs } }).process.getBuiltinModule('node:fs');
// Not imports: a file the fork removed from public/ fails with the message below, not with an unresolved import.
const read = (url: URL) => (fs.existsSync(url) ? fs.readFileSync(url, 'utf8') : undefined);
const SHIPPED = new URL('../configurator/shipped/', import.meta.url);
const PUBLIC = new URL('../../public/', import.meta.url);

describe('the configuration files in public/', () => {
  it('are the shipped ones (src/configurator/shipped/)', () => {
    const files = fs.readdirSync(SHIPPED);
    expect(files).toEqual(expect.arrayContaining(['app.config.json', 'forms.config.json', 'theme.css']));
    for (const file of files) {
      expect(read(new URL(file, PUBLIC)), `public/${file} is not the shipped src/configurator/shipped/${file}. ` +
        'A fork that changes the configuration files deletes this file, src/custom/shipped-config.test.ts ' +
        '(it is in the fork\'s folder, so that is not a change to core).').toBe(read(new URL(file, SHIPPED)));
    }
  });
});
