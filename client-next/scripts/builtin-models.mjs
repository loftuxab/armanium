// Writes src/configurator/builtinModels.json: the repository's own content model classes (namespaces under
// http://www.alfresco.org/model/), read from GET /types and GET /aspects of a running repository.
//
//   ALFRESCO_URL=http://localhost:8080/alfresco ALFRESCO_USER=<user> ALFRESCO_PASSWORD=<password> node scripts/builtin-models.mjs
//
// Any user may read the model. Only built-in classes are kept, so the file holds nothing of the installation it was read from.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readClasses } from '../src/configurator/models.ts';

const { ALFRESCO_URL, ALFRESCO_USER, ALFRESCO_PASSWORD } = process.env;
if (!ALFRESCO_URL || !ALFRESCO_USER || !ALFRESCO_PASSWORD) {
  console.error('Set ALFRESCO_URL (e.g. http://localhost:8080/alfresco), ALFRESCO_USER and ALFRESCO_PASSWORD.');
  process.exit(1);
}
const BUILT_IN = 'http://www.alfresco.org/model/';
// Optional modules that use the alfresco.org namespace but are not part of a stock repository.
const OPTIONAL_MODULES = ['od'];
const base = `${ALFRESCO_URL.replace(/\/$/, '')}/api/-default-/public/alfresco/versions/1/`;
const headers = { Authorization: `Basic ${btoa(`${ALFRESCO_USER}:${ALFRESCO_PASSWORD}`)}`, 'Accept-Language': 'en' };

const set = await readClasses(async (path) => {
  const res = await fetch(base + path, { headers });
  if (!res.ok) throw new Error(`GET ${path}: HTTP ${res.status}`);
  return res.json();
});
const namespaces = Object.fromEntries(Object.entries(set.namespaces).filter(([prefix, uri]) => uri.startsWith(BUILT_IN) && !OPTIONAL_MODULES.includes(prefix)));
const classes = set.classes.filter((c) => c.name.split(':')[0] in namespaces);

// The lists leave out the system model (sys:) and d:content properties; the ones configs name are added as the
// repository's models define them.
namespaces.sys = 'http://www.alfresco.org/model/system/1.0';
classes.find((c) => c.name === 'cm:content')?.properties.unshift({ name: 'cm:content', title: 'Content', dataType: 'd:content', multiple: false });

const sorted = Object.fromEntries(Object.entries(namespaces).sort());
writeFileSync(join(import.meta.dirname, '../src/configurator/builtinModels.json'), JSON.stringify({ namespaces: sorted, classes }, null, 1) + '\n');
console.log(`builtinModels.json: ${classes.length} classes, ${Object.keys(sorted).length} namespaces`);
