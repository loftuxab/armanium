import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { axe, login, mockBackend } from './helpers';

const MODEL_XML = { name: 'acme-model.xml', mimeType: 'text/xml', buffer: readFileSync(new URL('./fixtures/acme-model.xml', import.meta.url)) };
const PAGE = '/configurator.html';

const tab = (page: Page, file: string) => page.getByRole('tab', { name: file });
const text = (page: Page, file: string) => page.getByRole('textbox', { name: `Text of ${file}` });
const checks = (page: Page) => page.getByRole('tabpanel').locator('.cfg-check');

async function choose(page: Page, button: string, files: { name: string; mimeType: string; buffer: Buffer }[]) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: button }).click();
  await (await chooser).setFiles(files);
}

async function download(page: Page): Promise<Buffer> {
  const started = page.waitForEvent('download');
  await page.getByRole('tabpanel').getByRole('button', { name: 'Download' }).click();
  const file = await started;
  return readFileSync((await file.path())!);
}

/** Everything the page could keep: web storage, cookies and IndexedDB databases. */
const stored = (page: Page) => page.evaluate(async () => ({
  local: { ...localStorage }, session: { ...sessionStorage }, cookies: document.cookie,
  databases: (await indexedDB.databases()).map((d) => d.name),
}));

test('a config made from the defaults and downloaded is accepted by the client without warnings', async ({ page, context }) => {
  await page.goto(PAGE);
  const downloaded: Record<string, Buffer> = {};
  for (const file of ['app.config.json', 'forms.config.json']) {
    await tab(page, file).click();
    await expect(page.getByRole('tabpanel').getByRole('button', { name: 'Download' })).toBeDisabled();
    await page.getByRole('button', { name: 'Start from defaults' }).click();
    await expect(checks(page).getByRole('status')).toHaveText('No warnings.');
    downloaded[file] = await download(page);
    expect(downloaded[file].toString()).toBe(await text(page, file).inputValue());
  }

  const client = await context.newPage();
  const warnings: string[] = [];
  client.on('console', (m) => m.type() === 'warning' && warnings.push(m.text()));
  const served: string[] = [];
  await mockBackend(client);
  for (const file of ['app.config.json', 'forms.config.json']) {
    await client.route(`**/${file}`, (route) => (served.push(file), route.fulfill({ contentType: 'application/json', body: downloaded[file] })));
  }
  await client.goto('/');
  await expect(client.getByRole('heading', { level: 1 })).toBeVisible();
  expect(served).toEqual(['app.config.json', 'forms.config.json']);
  expect(warnings.filter((w) => /app\.config\.json|forms config/.test(w))).toEqual([]);
});

test('an uploaded config downloaded without changes is the same file, byte for byte', async ({ page }) => {
  await page.goto(PAGE);
  // A byte order mark, CRLF line ends, tabs, non-ASCII text and no newline at the end.
  const original = Buffer.from('\uFEFF{\r\n\t"appName": "Arkiv åäö",\r\n\t"languages": ["sv"]\r\n}', 'utf8');
  await choose(page, 'Upload…', [{ name: 'app.config.json', mimeType: 'application/json', buffer: original }]);
  await expect(page.getByRole('status').first()).toHaveText('app.config.json: loaded app.config.json.');
  await expect(checks(page).getByRole('status')).toHaveText('No warnings.');
  expect((await download(page)).equals(original)).toBe(true);
});

test('a broken JSON text shows the syntax error', async ({ page }) => {
  await page.goto(PAGE);
  await text(page, 'app.config.json').fill('{ "appName": ');
  await expect(checks(page).getByRole('status')).toHaveText('Not valid JSON: nothing else is checked.');
  await expect(checks(page).locator('.field-error')).toContainText(/^Syntax error: .*JSON/);
  await text(page, 'app.config.json').fill('{ "appName": 7 }');
  await expect(checks(page).getByRole('status')).toHaveText('1 warning.');
  await expect(checks(page).getByRole('listitem')).toHaveText(['appName expected a non-empty string']);
});

test('a config that names a property missing from the uploaded models warns with the name and where it is used', async ({ page }) => {
  await page.goto(PAGE);
  await text(page, 'app.config.json').fill(JSON.stringify({
    listings: { columns: [{ property: 'acme:caseNumber' }, { property: 'acme:missing' }], exclude: { aspects: ['acme:reviewable'] } },
  }));
  const items = checks(page).getByRole('listitem');
  await expect(items).toHaveText([
    'listings.columns[0].property "acme:caseNumber": no model with prefix "acme" is loaded',
    'listings.columns[1].property "acme:missing": no model with prefix "acme" is loaded',
    'listings.exclude.aspects[0] "acme:reviewable": no model with prefix "acme" is loaded',
  ]);

  // One content model and one file that is not: the model loads, the other file says why it did not.
  await choose(page, 'Upload model files…', [
    MODEL_XML,
    { name: 'notes.xml', mimeType: 'text/xml', buffer: Buffer.from('<notes><note/></notes>') },
  ]);
  await expect(page.getByRole('region', { name: 'Models' }).getByRole('alert')).toHaveText('notes.xml: not an Alfresco content model: the root element must be <model> in http://www.alfresco.org/model/dictionary/1.0');
  const loaded = page.getByRole('region', { name: 'Models' }).getByRole('listitem');
  await expect(loaded).toHaveText([/^Built-in models: \d+ types, \d+ aspects$/, 'acme-model.xml: model acme:contentModel, 1 type, 1 aspectRemove']);
  await expect(items).toHaveText(['listings.columns[1].property "acme:missing" is not a property of the loaded models']);

  await page.getByRole('button', { name: 'Remove acme-model.xml' }).click();
  await expect(loaded).toHaveCount(1);
  await expect(items).toHaveCount(3);
});

test('read from repository adds the repository classes; without a session it says so', async ({ page }) => {
  await mockBackend(page);
  await page.goto(PAGE);
  await page.getByRole('button', { name: 'Read from repository' }).click();
  await expect(page.getByRole('region', { name: 'Models' }).getByRole('alert')).toHaveText('Not signed in to the repository. Sign in to the client (opens in a new tab), then read again.');
  await expect(page.getByRole('link', { name: 'Sign in to the client' })).toHaveAttribute('href', './');

  await login(page);
  await page.goto(PAGE);
  await tab(page, 'forms.config.json').click();
  await text(page, 'forms.config.json').fill('{ "aspects": { "addable": ["loftux:dates", "loftux:nope"] } }');
  await expect(checks(page).getByRole('listitem')).toHaveText([
    'aspects.addable[0] "loftux:dates": no model with prefix "loftux" is loaded',
    'aspects.addable[1] "loftux:nope": no model with prefix "loftux" is loaded',
  ]);
  await page.getByRole('button', { name: 'Read from repository' }).click();
  await expect(page.getByRole('status').first()).toHaveText(/^Read \d+ types, \d+ aspects from the repository\.$/);
  await expect(page.getByRole('region', { name: 'Models' }).getByRole('listitem').nth(1)).toHaveText(/^From the repository: /);
  await expect(checks(page).getByRole('listitem')).toHaveText(['aspects.addable[1] "loftux:nope" is not an aspect of the loaded models']);

  // The model browser lists them with their properties.
  await page.getByRole('searchbox', { name: 'Filter types and aspects' }).fill('loftux:dates');
  await page.getByRole('option', { name: /^loftux:dates/ }).click();
  await expect(page.getByRole('button', { name: 'Copy name loftux:effectiveDate' })).toBeVisible();
});

test('nothing is stored: storage is untouched after use, and a reload starts empty', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await login(page);
  await page.goto(PAGE);
  const before = await stored(page);
  await page.getByRole('button', { name: 'Start from defaults' }).click();
  await text(page, 'app.config.json').fill('{ "appName": "Changed" }');
  await choose(page, 'Upload model files…', [MODEL_XML]);
  await page.getByRole('button', { name: 'Read from repository' }).click();
  await expect(page.getByRole('region', { name: 'Models' }).getByRole('listitem')).toHaveCount(3);
  await page.getByRole('searchbox', { name: 'Filter types and aspects' }).fill('acme');
  await page.getByRole('option', { name: /^acme:caseFolder/ }).click();
  await page.getByRole('button', { name: 'Copy name acme:caseNumber' }).click();
  await expect(page.getByRole('status').first()).toHaveText('Copied acme:caseNumber.');
  expect(await stored(page)).toEqual(before);
  expect(new URL(page.url()).pathname + new URL(page.url()).search + new URL(page.url()).hash).toBe(PAGE);

  await page.reload();
  await expect(text(page, 'app.config.json')).toHaveValue('');
  await expect(checks(page).getByRole('status')).toHaveText('Empty: start from the defaults or upload a file.');
  await expect(page.getByRole('region', { name: 'Models' }).getByRole('listitem')).toHaveCount(1);
  expect(await stored(page)).toEqual(before);
});

test('the configurator has no axe violations, empty and in use', async ({ page }) => {
  await login(page);
  await page.goto(PAGE);
  expect((await axe(page)).violations).toEqual([]);
  await page.getByRole('button', { name: 'Start from defaults' }).click();
  await text(page, 'app.config.json').fill('{ "appName": 7, "listings": { "columns": [{ "property": "x:y" }] } }');
  await expect(checks(page).getByRole('status')).toHaveText('2 warnings.');
  await choose(page, 'Upload model files…', [{ name: 'bad.xml', mimeType: 'text/xml', buffer: Buffer.from('<model') }]);
  await expect(page.getByRole('region', { name: 'Models' }).getByRole('alert')).toContainText('bad.xml: not well-formed XML');
  await page.getByRole('option', { name: /^cm:content / }).click();
  await expect(page.getByRole('table', { name: 'Properties, the inherited ones included' })).toBeVisible();
  expect((await axe(page)).violations).toEqual([]);
});

test('a file that is not UTF-8 is refused with a clear error and changes nothing', async ({ page }) => {
  await page.goto(PAGE);
  await page.getByRole('button', { name: 'Start from defaults' }).click();
  const before = await text(page, 'app.config.json').inputValue();
  // "åäö" in Latin-1: bytes that are not UTF-8.
  await choose(page, 'Upload…', [{ name: 'latin1.json', mimeType: 'application/json', buffer: Buffer.from('{ "appName": "Arkiv åäö" }', 'latin1') }]);
  await expect(page.getByRole('tabpanel').getByRole('alert')).toHaveText('latin1.json: not UTF-8 text; nothing was changed.');
  await expect(text(page, 'app.config.json')).toHaveValue(before);

  await choose(page, 'Upload model files…', [MODEL_XML, { ...MODEL_XML, name: 'latin1.xml', buffer: Buffer.from(MODEL_XML.buffer.toString().replace('Test model', 'Modèle'), 'latin1') }]);
  await expect(page.getByRole('region', { name: 'Models' }).getByRole('alert')).toHaveText('latin1.xml: not UTF-8 text');
  await expect(page.getByRole('region', { name: 'Models' }).getByRole('listitem')).toHaveCount(2);
});

test('removing a model moves focus to the next Remove button, then to Upload model files', async ({ page }) => {
  await page.goto(PAGE);
  await choose(page, 'Upload model files…', [MODEL_XML, { ...MODEL_XML, name: 'second.xml' }]);
  await page.getByRole('button', { name: 'Remove acme-model.xml' }).click();
  await expect(page.getByRole('button', { name: 'Remove second.xml' })).toBeFocused();
  await expect(page.getByRole('status').first()).toHaveText('Removed acme-model.xml.');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Upload model files…' })).toBeFocused();
  await expect(page.getByRole('status').first()).toHaveText('Removed second.xml.');
});
