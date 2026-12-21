// Product check, not a test of core: the configuration files in public/ are the product's shipped ones, byte for byte
// the reference copies in src/configurator/shipped/ that core's tests read. Upstream changes both together.
// A fork that changes the configuration files deletes this file (it is in the fork's folder, so that is not a change to core).
import { describe, expect, it } from 'vitest';

const shipped = import.meta.glob('../configurator/shipped/*.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
// A glob, not imports: a file the fork removed from public/ fails with the message below, not with an unresolved import.
const served = import.meta.glob('../../public/*.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

describe('the configuration files in public/', () => {
  it('are the shipped ones (src/configurator/shipped/)', () => {
    const files = Object.keys(shipped).map((path) => path.split('/').pop()!);
    expect(files).toEqual(expect.arrayContaining(['app.config.json', 'forms.config.json']));
    for (const file of files) {
      expect(served[`../../public/${file}`], `public/${file} is not the shipped src/configurator/shipped/${file}. ` +
        'A fork that changes the configuration files deletes this file, src/custom/shipped-config.test.ts ' +
        '(it is in the fork\'s folder, so that is not a change to core).').toBe(shipped[`../configurator/shipped/${file}`]);
    }
  });
});
