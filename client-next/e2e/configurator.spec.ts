import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { axe, login, mockBackend } from './helpers';

const MODEL_XML = { name: 'acme-model.xml', mimeType: 'text/xml', buffer: readFileSync(new URL('./fixtures/acme-model.xml', import.meta.url)) };
const PAGE = '/configurator.html';

const tab = (page: Page, file: string) => page.getByRole('tab', { name: file });
const text = (page: Page, file: string) => page.getByRole('textbox', { name: `Text of ${file}` });
const checks = (page: Page) => page.getByRole('tabpanel').locator('.cfg-check');
/** The client warnings and model references, not the settings the file does not have. */
const findings = (page: Page) => checks(page).locator('.cfg-findings').getByRole('listitem');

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
  await expect(page.getByRole('status').first()).toHaveText('app.config.json: loaded app.config.json. 15 settings the client knows are not in it: see "Not in this file".');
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
  await expect(findings(page)).toHaveText(['appName expected a non-empty string']);
});

test('a config that names a property missing from the uploaded models warns with the name and where it is used', async ({ page }) => {
  await page.goto(PAGE);
  await text(page, 'app.config.json').fill(JSON.stringify({
    listings: { columns: [{ property: 'acme:caseNumber' }, { property: 'acme:missing' }], exclude: { aspects: ['acme:reviewable'] } },
  }));
  const items = findings(page);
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
  await expect(findings(page)).toHaveText([
    'aspects.addable[0] "loftux:dates": no model with prefix "loftux" is loaded',
    'aspects.addable[1] "loftux:nope": no model with prefix "loftux" is loaded',
  ]);
  await page.getByRole('button', { name: 'Read from repository' }).click();
  await expect(page.getByRole('status').first()).toHaveText(/^Read \d+ types, \d+ aspects from the repository\.$/);
  await expect(page.getByRole('region', { name: 'Models' }).getByRole('listitem').nth(1)).toHaveText(/^From the repository: /);
  await expect(findings(page)).toHaveText(['aspects.addable[1] "loftux:nope" is not an aspect of the loaded models']);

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

// The setting panel: it follows the text cursor and writes into the text.

const panel = (page: Page) => page.getByRole('tabpanel').getByRole('region', { name: 'Setting' });
const settingHeading = (page: Page) => panel(page).getByRole('heading', { level: 4 });

/** Puts the text cursor `delta` characters into the first `needle`, then moves it with the keys as a user would. */
async function cursorAt(page: Page, file: string, needle: string, delta = 1) {
  await text(page, file).evaluate((el: HTMLTextAreaElement, [n, d]) => {
    const i = el.value.indexOf(n as string) + (d as number);
    el.focus();
    el.setSelectionRange(i, i);
  }, [needle, delta] as const);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowLeft');
}

async function startFromDefaults(page: Page, file = 'app.config.json') {
  await page.goto(PAGE);
  if (file !== 'app.config.json') await tab(page, file).click();
  await page.getByRole('button', { name: 'Start from defaults' }).click();
  await expect(checks(page).getByRole('status')).toHaveText('No warnings.');
  return text(page, file).inputValue();
}

test('the cursor in "appName" shows its explanation and its value; typing a name changes only that value', async ({ page }) => {
  const before = await startFromDefaults(page);
  await cursorAt(page, 'app.config.json', '"appName"');
  await expect(settingHeading(page)).toHaveText('appName');
  await expect(panel(page)).toContainText('The name in the header, the login heading and the browser tab title');
  const field = panel(page).getByRole('textbox', { name: 'appName' });
  await expect(field).toHaveValue('Armanium');
  await field.fill('Archive');
  await expect(text(page, 'app.config.json')).toHaveValue(before.replace('"appName": "Armanium"', '"appName": "Archive"'));
  // Typing key by key: the field keeps the focus and the text follows.
  await field.pressSequentially(' 2');
  await expect(field).toBeFocused();
  await expect(text(page, 'app.config.json')).toHaveValue(before.replace('"appName": "Armanium"', '"appName": "Archive 2"'));
  await expect(checks(page).getByRole('status')).toHaveText('No warnings.');
});

test('a setting that is not set is added from its object, where the client reads it; a switch turns it off', async ({ page }) => {
  await page.goto(PAGE);
  await text(page, 'app.config.json').fill('{\n  "appName": "x",\n  "roots": {}\n}');
  await cursorAt(page, 'app.config.json', '{}');
  await expect(settingHeading(page)).toHaveText('roots');
  const settings = panel(page).getByRole('list', { name: 'Settings of roots' }).getByRole('listitem');
  await expect(settings).toHaveText(['sharedFiles not setAdd', 'myFiles not setAdd']);
  await panel(page).getByRole('button', { name: 'Add myFiles' }).click();
  await expect(text(page, 'app.config.json')).toHaveValue('{\n  "appName": "x",\n  "roots": {\n    "myFiles": true\n  }\n}');
  // The panel moves to the new setting; the focus to its heading, as the pressed button is gone.
  await expect(settingHeading(page)).toHaveText('roots.myFiles');
  await expect(settingHeading(page)).toBeFocused();
  await expect(checks(page).getByRole('status')).toHaveText('No warnings.');
  const toggle = panel(page).getByRole('switch', { name: 'myFiles' });
  await expect(toggle).toBeChecked();
  await toggle.uncheck();
  await expect(toggle).toBeFocused();
  await expect(text(page, 'app.config.json')).toHaveValue('{\n  "appName": "x",\n  "roots": {\n    "myFiles": false\n  }\n}');
});

test('a switch: onlineEdit.enabled, reached from its object', async ({ page }) => {
  const before = await startFromDefaults(page);
  await cursorAt(page, 'app.config.json', '"onlineEdit"');
  await expect(settingHeading(page)).toHaveText('onlineEdit');
  await panel(page).getByRole('button', { name: 'Go to enabled' }).click();
  await expect(settingHeading(page)).toHaveText('onlineEdit.enabled');
  await panel(page).getByRole('switch', { name: 'enabled' }).check();
  await expect(text(page, 'app.config.json')).toHaveValue(before.replace('"onlineEdit": {\n    "enabled": false', '"onlineEdit": {\n    "enabled": true'));
  // The text area's selection is the value, and the focus stayed in the panel.
  expect(await text(page, 'app.config.json').evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd))).toBe('true');
  await expect(panel(page).getByRole('switch', { name: 'enabled' })).toBeFocused();
});

test('a text per language: one field per language, an empty one removes its key', async ({ page }) => {
  await startFromDefaults(page, 'forms.config.json');
  await cursorAt(page, 'forms.config.json', '"General"');
  await expect(settingHeading(page)).toHaveText('groups[0].label');
  await expect(panel(page).getByRole('group', { name: 'label' }).getByRole('textbox')).toHaveCount(3);
  await panel(page).getByRole('textbox', { name: 'Svenska (sv)' }).fill('Allmän');
  await panel(page).getByRole('textbox', { name: 'Português (Brasil) (pt-BR)' }).fill('');
  await expect(panel(page).getByRole('textbox', { name: 'Português (Brasil) (pt-BR)' })).toBeFocused();
  const value = JSON.parse(await text(page, 'forms.config.json').inputValue());
  expect(value.groups[0].label).toEqual({ en: 'General', sv: 'Allmän' });
  await expect(checks(page).getByRole('status')).toHaveText('No warnings.');
});

test('a list of texts: upload.exclude, add and remove an entry', async ({ page }) => {
  await startFromDefaults(page);
  await cursorAt(page, 'app.config.json', '"thumbs.db"');
  await expect(settingHeading(page)).toHaveText('upload.exclude');
  await panel(page).getByRole('textbox', { name: 'New entry' }).fill('.exe');
  await panel(page).getByRole('button', { name: 'Add entry' }).click();
  await expect(panel(page).getByRole('textbox', { name: 'Entry 4' })).toHaveValue('.exe');
  await panel(page).getByRole('button', { name: 'Remove entry 1' }).click();
  const upload = () => text(page, 'app.config.json').inputValue().then((t) => JSON.parse(t).upload);
  await expect.poll(upload).toEqual({ exclude: ['desktop.ini', 'thumbs.db', '.exe'], maxSizeMb: null });
  await expect(checks(page).getByRole('status')).toHaveText('No warnings.');
});

test('a list of objects: add a listing column, choose its property from the models, pick its views', async ({ page }) => {
  await startFromDefaults(page);
  await cursorAt(page, 'app.config.json', '"columns"');
  await expect(settingHeading(page)).toHaveText('listings.columns');
  const before = await text(page, 'app.config.json').inputValue();
  // A draft: nothing is written until the client takes it.
  await panel(page).getByRole('button', { name: 'Add item' }).click();
  await expect(settingHeading(page)).toHaveText('New item in listings.columns');
  await expect(settingHeading(page)).toBeFocused();
  await expect(panel(page).getByRole('button', { name: 'Insert' })).toBeDisabled();
  await expect(panel(page)).toContainText('listings.columns[0] needs "property" as a prefixed name (prefix:name)');
  const property = panel(page).getByRole('combobox', { name: 'property (required)' });
  await property.pressSequentially('cm:auth');
  await page.getByRole('option', { name: /^cm:author( |$)/ }).click();
  await expect(property).toHaveValue('cm:author');
  await expect(panel(page).getByRole('checkbox', { name: 'list' })).toBeChecked();
  await panel(page).getByRole('checkbox', { name: 'grid' }).check();
  expect(await text(page, 'app.config.json').inputValue()).toBe(before);
  await panel(page).getByRole('button', { name: 'Insert' }).click();
  await expect(settingHeading(page)).toHaveText('listings.columns[0]');
  await expect(settingHeading(page)).toBeFocused();
  await expect.poll(() => text(page, 'app.config.json').inputValue().then((t) => JSON.parse(t).listings.columns)).toEqual([{ property: 'cm:author', views: ['list', 'grid'] }]);
  await expect(checks(page).getByRole('status')).toHaveText('No warnings.');
  await expect(findings(page)).toHaveCount(0);
});

test('forms file: add a property to a group', async ({ page }) => {
  await startFromDefaults(page, 'forms.config.json');
  await cursorAt(page, 'forms.config.json', '"properties"');
  await expect(settingHeading(page)).toHaveText('groups[0].properties');
  await panel(page).getByRole('button', { name: 'Add item' }).click();
  await panel(page).getByRole('combobox', { name: 'name (required)' }).pressSequentially('cm:publish');
  await page.getByRole('option', { name: /^cm:publisher( |$)/ }).click();
  await panel(page).getByRole('button', { name: 'Insert' }).click();
  await expect(settingHeading(page)).toHaveText('groups[0].properties[3]');
  await expect.poll(() => text(page, 'forms.config.json').inputValue().then((t) => JSON.parse(t).groups[0].properties[3])).toEqual({ name: 'cm:publisher' });
  await expect(checks(page).getByRole('status')).toHaveText('No warnings.');
});

test('Remove takes the key out: the client falls back to the default', async ({ page }) => {
  const before = await startFromDefaults(page);
  await cursorAt(page, 'app.config.json', '"logoText"');
  await panel(page).getByRole('button', { name: 'Remove logoText' }).click();
  await expect(text(page, 'app.config.json')).toHaveValue(before.replace('  "logoText": "A",\n', ''));
  await expect(panel(page)).toContainText('Not set (default: "A").');
  await expect(settingHeading(page)).toBeFocused();
  await expect(checks(page).getByRole('status')).toHaveText('No warnings.');
  await panel(page).getByRole('button', { name: 'Add logoText' }).click();
  await expect(panel(page).getByRole('textbox', { name: 'logoText' })).toHaveValue('A');
});

test('with a syntax error the panel still explains the setting at the cursor, with its inputs off', async ({ page }) => {
  await page.goto(PAGE);
  await text(page, 'app.config.json').fill('{ "appName": "x", "logoText": ');
  await cursorAt(page, 'app.config.json', '"appName"');
  await expect(settingHeading(page)).toHaveText('appName');
  await expect(panel(page)).toContainText('The name in the header');
  await expect(panel(page)).toContainText('The text is not valid JSON: fix the syntax error first. The inputs are off until then.');
  await expect(panel(page).getByRole('textbox', { name: 'appName' })).toBeDisabled();
});

test('keyboard only: from the text to the panel with Tab, and a value changed', async ({ page }) => {
  const before = await startFromDefaults(page);
  await text(page, 'app.config.json').focus();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home');
  await page.keyboard.press('ArrowDown');
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
  await expect(settingHeading(page)).toHaveText('appName');
  await page.keyboard.press('Tab');
  const field = panel(page).getByRole('textbox', { name: 'appName' });
  await expect(field).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Keys');
  await expect(field).toBeFocused();
  await expect(text(page, 'app.config.json')).toHaveValue(before.replace('"appName": "Armanium"', '"appName": "Keys"'));
});

test('an uploaded file edited through the panel keeps every untouched byte, and nothing is stored', async ({ page }) => {
  await page.goto(PAGE);
  const before = await stored(page);
  const original = '\uFEFF{\r\n\t"appName": "Arkiv åäö",\r\n\t"languages": ["sv"]\r\n}';
  await choose(page, 'Upload…', [{ name: 'app.config.json', mimeType: 'application/json', buffer: Buffer.from(original, 'utf8') }]);
  await expect(page.getByRole('status').first()).toHaveText('app.config.json: loaded app.config.json. 15 settings the client knows are not in it: see "Not in this file".');
  await cursorAt(page, 'app.config.json', '"appName"');
  await panel(page).getByRole('textbox', { name: 'appName' }).fill('Nytt');
  await cursorAt(page, 'app.config.json', '{');
  await expect(settingHeading(page)).toHaveText('app.config.json');
  await panel(page).getByRole('button', { name: 'Add logoText' }).click();
  await cursorAt(page, 'app.config.json', '{');
  await panel(page).getByRole('button', { name: 'Add rules' }).click();
  await expect(checks(page).getByRole('status')).toHaveText('No warnings.');
  const expected = '\uFEFF{\r\n\t"appName": "Nytt",\r\n\t"languages": ["sv"],\r\n\t"logoText": "A",\r\n\t"rules": { "enabled": true }\r\n}';
  expect((await download(page)).equals(Buffer.from(expected, 'utf8'))).toBe(true);
  expect(await stored(page)).toEqual(before);
  expect(new URL(page.url()).pathname + new URL(page.url()).search + new URL(page.url()).hash).toBe(PAGE);
});

test('the setting panel has no axe violations in its states', async ({ page }) => {
  // Ten axe runs, the theme one over every colour token: more than the default time on a busy machine.
  test.slow();
  await startFromDefaults(page);
  await cursorAt(page, 'app.config.json', '{', 0);
  await expect(settingHeading(page)).toHaveText('app.config.json');
  expect((await axe(page)).violations).toEqual([]);
  await cursorAt(page, 'app.config.json', '"columns"');
  await panel(page).getByRole('button', { name: 'Add item' }).click();
  // The draft, with the client's reason beside Insert.
  expect((await axe(page)).violations).toEqual([]);
  await panel(page).getByRole('combobox', { name: 'property (required)' }).pressSequentially('cm:ti');
  await expect(page.locator('.combo-popover')).toBeVisible();
  // While the list is open the library hides the rest of the page (aria-hidden); checked once it is closed.
  await page.keyboard.press('Escape');
  await expect(page.locator('.combo-popover')).toHaveCount(0);
  expect((await axe(page)).violations).toEqual([]);
  await panel(page).getByRole('button', { name: 'Cancel' }).click();
  for (const needle of ['"languages"', '"thumbs.db"', '"maxSizeMb"', '"defaultLanguage"', '"theme"']) {
    await cursorAt(page, 'app.config.json', needle);
    await expect(settingHeading(page)).toHaveText(JSON.parse(needle) === 'thumbs.db' ? 'upload.exclude' : JSON.parse(needle) === 'maxSizeMb' ? 'upload.maxSizeMb' : JSON.parse(needle));
    expect((await axe(page)).violations).toEqual([]);
  }
  await tab(page, 'forms.config.json').click();
  await page.getByRole('button', { name: 'Start from defaults' }).click();
  await cursorAt(page, 'forms.config.json', '"General"');
  expect((await axe(page)).violations).toEqual([]);
  await text(page, 'forms.config.json').fill('{ "groups": [ { "id": ');
  await cursorAt(page, 'forms.config.json', '"id"');
  await expect(panel(page)).toContainText('fix the syntax error first');
  expect((await axe(page)).violations).toEqual([]);
});

// Review repairs: the client's parser decides what the panel writes.

test('a new facet is a draft: the first type not used is chosen, a duplicate is refused with the client\'s reason, Cancel writes nothing', async ({ page }) => {
  const before = await startFromDefaults(page);
  await cursorAt(page, 'app.config.json', '"searchFacets"');
  await panel(page).getByRole('button', { name: 'Add item' }).click();
  const type = panel(page).getByRole('combobox', { name: 'type (required)' });
  await expect(type).toHaveValue('field');
  await expect(panel(page).getByRole('button', { name: 'Insert' })).toBeDisabled();
  await expect(panel(page)).toContainText('searchFacets[5] a field facet needs a property name in "field"');
  await type.selectOption('site');
  await expect(panel(page)).toContainText('searchFacets[5] duplicate facet "site"');
  await expect(panel(page).getByRole('button', { name: 'Insert' })).toBeDisabled();
  await panel(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(settingHeading(page)).toHaveText('searchFacets');
  await expect(settingHeading(page)).toBeFocused();
  expect(await text(page, 'app.config.json').inputValue()).toBe(before);
});

test('a theme entry needs a key the client takes', async ({ page }) => {
  await startFromDefaults(page);
  await cursorAt(page, 'app.config.json', '"theme"');
  await panel(page).getByRole('button', { name: 'Add entry' }).click();
  await panel(page).getByRole('textbox', { name: 'Key' }).fill('header-bg');
  await panel(page).getByRole('textbox', { name: 'Value' }).fill('#003300');
  await expect(panel(page)).toContainText('theme.header-bg only CSS custom properties (--name) with string values are accepted');
  await panel(page).getByRole('textbox', { name: 'Key' }).fill('--header-bg');
  await panel(page).getByRole('button', { name: 'Insert' }).click();
  await expect.poll(() => text(page, 'app.config.json').inputValue().then((t) => JSON.parse(t).theme)).toEqual({ '--header-bg': '#003300' });
  await expect(checks(page).getByRole('status')).toHaveText('No warnings.');
});

test('an input the client would refuse is not written: the typing stays, marked with the client\'s reason', async ({ page }) => {
  const before = await startFromDefaults(page);
  await cursorAt(page, 'app.config.json', '"maxSizeMb"');
  const size = panel(page).getByRole('textbox', { name: 'maxSizeMb' });
  await size.fill('0');
  await size.press('Tab');
  await expect(size).toHaveAttribute('aria-invalid', 'true');
  await expect(panel(page)).toContainText('upload.maxSizeMb expected a positive number of megabytes or null');
  expect(await text(page, 'app.config.json').inputValue()).toBe(before);
  await size.fill('5');
  await size.press('Tab');
  await expect.poll(() => text(page, 'app.config.json').inputValue()).toBe(before.replace('"maxSizeMb": null', '"maxSizeMb": 5'));

  await cursorAt(page, 'app.config.json', '"appName"');
  const name = panel(page).getByRole('textbox', { name: 'appName' });
  await name.fill('');
  await expect(name).toHaveValue('');
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(name).toHaveAccessibleDescription('appName expected a non-empty string');
  await expect(text(page, 'app.config.json')).toHaveValue(/"appName": "Armanium"/);
  await name.pressSequentially('A');
  await expect(text(page, 'app.config.json')).toHaveValue(/"appName": "A",/);
  await expect(name).not.toHaveAttribute('aria-invalid', 'true');

  await cursorAt(page, 'app.config.json', '"thumbs.db"');
  const entry = panel(page).getByRole('textbox', { name: 'Entry 3' });
  await entry.fill('');
  await expect(entry).toHaveAttribute('aria-invalid', 'true');
  await expect(text(page, 'app.config.json')).toHaveValue(/"thumbs.db"/);
  await expect(checks(page).getByRole('status')).toHaveText('No warnings.');
});

test('a required label keeps at least one language', async ({ page }) => {
  await page.goto(PAGE);
  const original = '{\n  "searchFacets": [{ "type": "field", "field": "cm:author", "label": { "en": "Author" } }]\n}';
  await text(page, 'app.config.json').fill(original);
  await cursorAt(page, 'app.config.json', '"Author"');
  const english = panel(page).getByRole('textbox', { name: 'English (en)' });
  await english.fill('');
  await expect(english).toHaveAttribute('aria-invalid', 'true');
  await expect(panel(page)).toContainText('searchFacets[0] a field facet needs "label" with a text per language');
  expect(await text(page, 'app.config.json').inputValue()).toBe(original);
});

test('a key the object has twice: the cursor on the first says the client ignores it; the inputs edit the last', async ({ page }) => {
  await page.goto(PAGE);
  await text(page, 'app.config.json').fill('{ "appName": "first", "appName": "second" }');
  await cursorAt(page, 'app.config.json', '"appName"');
  await expect(panel(page)).toContainText('the client reads only the last one and ignores this one');
  await expect(panel(page).getByRole('textbox', { name: 'appName' })).toHaveValue('second');
  await cursorAt(page, 'app.config.json', '"appName": "second"');
  await expect(panel(page)).not.toContainText('ignores this one');
});

// The model browser inserts names where the cursor is.

const browser = (page: Page) => page.getByRole('region', { name: 'Model browser' });
async function chooseClass(page: Page, name: string) {
  await page.getByRole('searchbox', { name: 'Filter types and aspects' }).fill(name);
  await page.getByRole('option', { name: new RegExp(`^${name}`) }).click();
}
async function withModel(page: Page, file = 'app.config.json') {
  await startFromDefaults(page, file);
  await choose(page, 'Upload model files…', [MODEL_XML]);
  await expect(page.getByRole('region', { name: 'Models' }).getByRole('listitem')).toHaveCount(2);
}

test('Add as column: a draft with the name and its English label; inserted, it is clean', async ({ page }) => {
  await withModel(page);
  await cursorAt(page, 'app.config.json', '"columns"');
  await expect(browser(page)).toContainText('Inserts into listings.columns (properties) of app.config.json.');
  await chooseClass(page, 'acme:caseFolder');
  await expect(browser(page).getByRole('button', { name: 'Add as column acme:caseFolder' })).toHaveCount(0);
  await browser(page).getByRole('button', { name: 'Add as column acme:caseNumber' }).click();
  await expect(settingHeading(page)).toHaveText('New item in listings.columns');
  await expect(panel(page).getByRole('combobox', { name: 'property (required)' })).toHaveValue('acme:caseNumber');
  await expect(panel(page).getByRole('textbox', { name: 'English (en)' })).toHaveValue('Case number');
  await expect(panel(page).getByRole('textbox', { name: 'Svenska (sv)' })).toHaveValue('');
  await panel(page).getByRole('button', { name: 'Copy to all languages' }).click();
  await expect(panel(page).getByRole('textbox', { name: 'Svenska (sv)' })).toHaveValue('Case number');
  await panel(page).getByRole('button', { name: 'Insert' }).click();
  await expect(page.getByRole('status').first()).toHaveText('Inserted listings.columns[0] into app.config.json.');
  await expect.poll(() => text(page, 'app.config.json').inputValue().then((t) => JSON.parse(t).listings.columns)).toEqual([
    { property: 'acme:caseNumber', label: { en: 'Case number', sv: 'Case number', 'pt-BR': 'Case number' }, appliesTo: ['acme:caseFolder'] },
  ]);
  await expect(checks(page).getByRole('status')).toHaveText('No warnings.');
  await expect(findings(page)).toHaveCount(0);

  // On the column's property: Use here.
  await cursorAt(page, 'app.config.json', '"acme:caseNumber"');
  await expect(browser(page)).toContainText('Inserts into listings.columns[0].property (properties)');
  const use = browser(page).getByRole('button', { name: 'Use here acme:keywords' });
  await use.click();
  await expect(use).toBeFocused();
  await expect(page.getByRole('status').first()).toHaveText('Inserted acme:keywords into listings.columns[0].property of app.config.json.');
  await expect.poll(() => text(page, 'app.config.json').inputValue().then((t) => JSON.parse(t).listings.columns[0].property)).toBe('acme:keywords');
  expect(await text(page, 'app.config.json').evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd))).toBe('"acme:keywords"');
});

test('Add as indicator: an aspect makes an indicator by aspect with its English label; a type makes none; Add item can be by aspect', async ({ page }) => {
  await withModel(page);
  await cursorAt(page, 'app.config.json', '"indicators"');
  await expect(browser(page)).toContainText('Inserts into listings.indicators (properties) and listings.indicators (aspects) of app.config.json.');
  await chooseClass(page, 'acme:caseFolder');
  await expect(browser(page).getByRole('button', { name: 'Add as indicator acme:caseFolder' })).toHaveCount(0);
  await chooseClass(page, 'acme:reviewable');
  await browser(page).getByRole('button', { name: 'Add as indicator acme:reviewable' }).click();
  await expect(settingHeading(page)).toHaveText('New item in listings.indicators');
  await expect(panel(page).getByRole('combobox', { name: 'Form' })).toHaveValue('by aspect');
  await expect(panel(page).getByRole('combobox', { name: 'aspect (required)' })).toHaveValue('acme:reviewable');
  await expect(panel(page).getByRole('combobox', { name: 'property (required)' })).toHaveCount(0);
  await expect(panel(page).getByRole('textbox', { name: 'English (en)' })).toHaveValue('Reviewable');
  // No icon until one is chosen: a text chip.
  await expect(panel(page).getByRole('combobox', { name: 'icon' })).toHaveValue('');
  await panel(page).getByRole('combobox', { name: 'icon' }).selectOption('flag');
  await panel(page).getByRole('combobox', { name: 'tone' }).selectOption('warning');
  expect((await axe(page)).violations).toEqual([]);
  await panel(page).getByRole('button', { name: 'Insert' }).click();
  await expect(page.getByRole('status').first()).toHaveText('Inserted listings.indicators[0] into app.config.json.');
  const indicators = () => text(page, 'app.config.json').inputValue().then((t) => JSON.parse(t).listings.indicators);
  await expect.poll(indicators).toEqual([{ aspect: 'acme:reviewable', label: { en: 'Reviewable' }, icon: 'flag', tone: 'warning' }]);
  await expect(checks(page).getByRole('status')).toHaveText('No warnings.');
  await expect(findings(page)).toHaveCount(0);

  // A new item from the Setting panel starts by property value; Form switches it to by aspect.
  await cursorAt(page, 'app.config.json', '"indicators"');
  await panel(page).getByRole('button', { name: 'Add item' }).click();
  const form = panel(page).getByRole('combobox', { name: 'Form' });
  await expect(form).toHaveValue('by property value');
  await expect(panel(page).getByRole('combobox', { name: 'property (required)' })).toBeVisible();
  await form.selectOption('by aspect');
  await expect(panel(page).getByRole('combobox', { name: 'property (required)' })).toHaveCount(0);
  const aspect = panel(page).getByRole('combobox', { name: 'aspect (required)' });
  await aspect.pressSequentially('cm:titl');
  await page.getByRole('option', { name: /^cm:titled( |$)/ }).click();
  await expect(aspect).toHaveValue('cm:titled');
  await expect(panel(page).getByRole('button', { name: 'Insert' })).toBeDisabled();
  await panel(page).getByRole('textbox', { name: 'English (en)' }).fill('Titled');
  // An icon chosen and taken back: "(none)" leaves the key out.
  const icon = panel(page).getByRole('combobox', { name: 'icon' });
  await icon.selectOption('star');
  await icon.selectOption({ label: '(none)' });
  await expect(icon).toHaveValue('');
  await panel(page).getByRole('button', { name: 'Insert' }).click();
  await expect.poll(indicators).toEqual([
    { aspect: 'acme:reviewable', label: { en: 'Reviewable' }, icon: 'flag', tone: 'warning' },
    { aspect: 'cm:titled', label: { en: 'Titled' } },
  ]);
  await expect(checks(page).getByRole('status')).toHaveText('No warnings.');
  await expect(findings(page)).toHaveCount(0);
});

test('an indicator lists and offers only its own form\'s settings; a key of the other form is "not used in this form", with Remove', async ({ page }) => {
  await page.goto(PAGE);
  await text(page, 'app.config.json').fill(JSON.stringify({ listings: { indicators: [
    { property: 'cm:autoVersion', values: { true: { label: { en: 'V' } } }, label: { en: 'Stray' } },
    { aspect: 'cm:titled', label: { en: 'Titled' }, values: {} },
  ] } }, null, 2));
  await expect(checks(page).getByRole('status')).toHaveText('No warnings.');
  await cursorAt(page, 'app.config.json', '"cm:autoVersion"');
  await panel(page).getByRole('button', { name: 'Up to listings.indicators[0]' }).click();
  await expect(settingHeading(page)).toHaveText('listings.indicators[0]');
  const settings = () => panel(page).getByRole('list', { name: 'Settings of item 1' }).getByRole('listitem');
  await expect(settings()).toHaveText(['property setGo to', 'appliesTo not setAdd', 'views not setAdd', 'values setGo to', 'label not used in this formRemove']);
  for (const key of ['aspect', 'label', 'icon', 'tone']) await expect(panel(page).getByRole('button', { name: `Add ${key}` })).toHaveCount(0);
  expect((await axe(page)).violations).toEqual([]);
  await panel(page).getByRole('button', { name: 'Remove label' }).click();
  await expect.poll(() => text(page, 'app.config.json').inputValue().then((t) => JSON.parse(t).listings.indicators[0])).toEqual({ property: 'cm:autoVersion', values: { true: { label: { en: 'V' } } } });
  await expect(settings()).toHaveText(['property setGo to', 'appliesTo not setAdd', 'views not setAdd', 'values setGo to']);

  // By aspect: no property or values to add; its icon and tone are offered.
  await cursorAt(page, 'app.config.json', '"cm:titled"');
  await panel(page).getByRole('button', { name: 'Up to listings.indicators[1]' }).click();
  await expect(panel(page).getByRole('list', { name: 'Settings of item 2' }).getByRole('listitem')).toHaveText([
    'appliesTo not setAdd', 'views not setAdd', 'aspect setGo to', 'label setGo to', 'icon not setAdd', 'tone not setAdd', 'values not used in this formRemove',
  ]);
  for (const key of ['property', 'values']) await expect(panel(page).getByRole('button', { name: `Add ${key}` })).toHaveCount(0);
  // At the key itself: what it is, not its help as a setting, and Remove.
  await cursorAt(page, 'app.config.json', '"values": {}');
  await expect(settingHeading(page)).toHaveText('listings.indicators[1].values');
  await expect(panel(page)).toContainText('values is not used in this form (by aspect): the client ignores it.');
  await expect(panel(page)).not.toContainText('What to show per property value');
  await panel(page).getByRole('button', { name: 'Remove values' }).click();
  await expect.poll(() => text(page, 'app.config.json').inputValue().then((t) => JSON.parse(t).listings.indicators[1])).toEqual({ aspect: 'cm:titled', label: { en: 'Titled' } });
  await expect(checks(page).getByRole('status')).toHaveText('No warnings.');
});

test('forms: an aspect becomes a group with its properties; a property goes into a group', async ({ page }) => {
  await withModel(page, 'forms.config.json');
  await cursorAt(page, 'forms.config.json', '"groups"');
  await chooseClass(page, 'acme:reviewable');
  await expect(browser(page).getByRole('button', { name: 'Add as group acme:reviewDate' })).toHaveCount(0);
  await browser(page).getByRole('button', { name: 'Add as group acme:reviewable' }).click();
  await expect(panel(page).getByRole('textbox', { name: 'id (required)' })).toHaveValue('reviewable');
  await expect(panel(page).getByRole('textbox', { name: 'English (en)' })).toHaveValue('Reviewable');
  expect((await axe(page)).violations).toEqual([]);
  await panel(page).getByRole('button', { name: 'Insert' }).click();
  await expect.poll(() => text(page, 'forms.config.json').inputValue().then((t) => JSON.parse(t).groups[1])).toEqual(
    { id: 'reviewable', label: { en: 'Reviewable' }, appliesTo: ['acme:reviewable'], properties: [{ name: 'acme:reviewDate' }] });

  await cursorAt(page, 'forms.config.json', '"properties"');
  await chooseClass(page, 'acme:caseFolder');
  // At once: the cursor counts as soon as the focus leaves the text.
  await browser(page).getByRole('button', { name: 'Add to this group acme:caseNumber' }).click();
  await expect(settingHeading(page)).toHaveText('New item in groups[0].properties');
  await panel(page).getByRole('button', { name: 'Insert' }).click();
  await expect.poll(() => text(page, 'forms.config.json').inputValue().then((t) => JSON.parse(t).groups[0].properties[3])).toEqual({ name: 'acme:caseNumber' });
  await expect(checks(page).getByRole('status')).toHaveText('No warnings.');
  await expect(findings(page)).toHaveCount(0);
});

test('hidden: a name is appended, then "Already in the list"; a kind it does not take has no button', async ({ page }) => {
  await withModel(page, 'forms.config.json');
  await cursorAt(page, 'forms.config.json', '"hidden"');
  await chooseClass(page, 'acme:caseFolder');
  await expect(browser(page).getByRole('button', { name: /^Add .* acme:caseFolder$/ })).toHaveCount(0);
  await expect(browser(page).getByRole('button', { name: 'Add to hidden acme:owner' })).toBeVisible();
  await browser(page).getByRole('button', { name: 'Add to hidden acme:caseNumber' }).click();
  await expect(browser(page).getByRole('row', { name: /acme:caseNumber/ })).toContainText('Already in the list');
  await expect(browser(page).getByRole('button', { name: 'Copy name acme:caseNumber' })).toBeFocused();
  await expect(page.getByRole('status').first()).toHaveText('Inserted acme:caseNumber into hidden of forms.config.json.');
  await expect.poll(() => text(page, 'forms.config.json').inputValue().then((t) => JSON.parse(t).hidden)).toEqual(['acme:caseNumber']);
  // The cursor where no name goes: none is offered.
  await cursorAt(page, 'forms.config.json', '{', 0);
  await expect(browser(page)).toContainText('The place at the cursor in forms.config.json takes no model names');
  await expect(browser(page).getByRole('button', { name: /^(Add|Use)/ })).toHaveCount(0);
});

test('keyboard only: insert a name from the model browser', async ({ page }) => {
  await withModel(page, 'forms.config.json');
  await cursorAt(page, 'forms.config.json', '"addable"');
  await page.getByRole('searchbox', { name: 'Filter types and aspects' }).focus();
  await page.keyboard.type('acme:reviewable');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Space');
  const target = 'Add to addable acme:reviewable';
  for (let i = 0; i < 10 && (await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))) !== target; i++) await page.keyboard.press('Tab');
  await expect(browser(page).getByRole('button', { name: target })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => text(page, 'forms.config.json').inputValue().then((t) => JSON.parse(t).aspects.addable)).toEqual(['acme:reviewable']);
  await expect(browser(page).getByRole('button', { name: 'Copy name acme:reviewable' })).toBeFocused();
});

test('an insert into an uploaded file keeps every other byte, and nothing is stored', async ({ page }) => {
  await page.goto(PAGE);
  const before = await stored(page);
  await tab(page, 'forms.config.json').click();
  const original = '\uFEFF{\r\n\t"hidden": [\r\n\t],\r\n\t"aspects": { "addable": [] }\r\n}';
  await choose(page, 'Upload…', [{ name: 'forms.config.json', mimeType: 'application/json', buffer: Buffer.from(original, 'utf8') }]);
  await expect(page.getByRole('status').first()).toHaveText('forms.config.json: loaded forms.config.json. 2 settings the client knows are not in it: see "Not in this file".');
  await choose(page, 'Upload model files…', [MODEL_XML]);
  await cursorAt(page, 'forms.config.json', '"hidden"');
  await chooseClass(page, 'acme:caseFolder');
  await browser(page).getByRole('button', { name: 'Add to hidden acme:caseNumber' }).click();
  await expect(checks(page).getByRole('status')).toHaveText('No warnings.');
  const expected = '\uFEFF{\r\n\t"hidden": [\r\n\t\t"acme:caseNumber"\r\n\t],\r\n\t"aspects": { "addable": [] }\r\n}';
  expect((await download(page)).equals(Buffer.from(expected, 'utf8'))).toBe(true);
  expect(await stored(page)).toEqual(before);
});

// Repair round 2: a draft belongs to one text; every write goes through the guard.

const status = (page: Page) => page.getByRole('status').first();
const TWO_GROUPS = JSON.stringify({ groups: [
  { id: 'a', label: { en: 'A' }, appliesTo: ['cm:content'], properties: [{ name: 'cm:name' }] },
  { id: 'b', label: { en: 'B' }, appliesTo: ['cm:content'], properties: [{ name: 'cm:title' }] },
] }, null, 2);

test('a draft is discarded when its text changes: an earlier group deleted in the text', async ({ page }) => {
  await page.goto(PAGE);
  await tab(page, 'forms.config.json').click();
  await text(page, 'forms.config.json').fill(TWO_GROUPS);
  await cursorAt(page, 'forms.config.json', '"cm:title"');
  await panel(page).getByRole('button', { name: 'Up to groups[1].properties[0]' }).click();
  await panel(page).getByRole('button', { name: 'Up to groups[1].properties' }).click();
  await panel(page).getByRole('button', { name: 'Add item' }).click();
  await panel(page).getByRole('combobox', { name: 'name (required)' }).fill('cm:description');
  await page.keyboard.press('Escape');
  await expect(panel(page).getByRole('button', { name: 'Insert' })).toBeEnabled();
  // Group a goes: groups[1] is no longer group b.
  const onlyB = JSON.stringify({ groups: [JSON.parse(TWO_GROUPS).groups[1]] }, null, 2);
  await text(page, 'forms.config.json').fill(onlyB);
  await expect(status(page)).toHaveText('Draft discarded: the text changed.');
  await expect(panel(page).getByRole('button', { name: 'Insert' })).toHaveCount(0);
  expect(await text(page, 'forms.config.json').inputValue()).toBe(onlyB);
});

test('a draft is discarded by an upload and by Start from defaults; another tab keeps its own', async ({ page }) => {
  await page.goto(PAGE);
  await choose(page, 'Upload…', [{ name: 'app.config.json', mimeType: 'application/json', buffer: Buffer.from('{ "searchFacets": [] }') }]);
  await expect(status(page)).toHaveText('app.config.json: loaded app.config.json. 16 settings the client knows are not in it: see "Not in this file".');
  await cursorAt(page, 'app.config.json', '"searchFacets"');
  await panel(page).getByRole('button', { name: 'Add item' }).click();
  // The forms tab has no draft; back on this one, the draft is still there.
  await tab(page, 'forms.config.json').click();
  await expect(panel(page).getByRole('button', { name: 'Insert' })).toHaveCount(0);
  await tab(page, 'app.config.json').click();
  await expect(settingHeading(page)).toHaveText('New item in searchFacets');
  await page.getByRole('button', { name: 'Start from defaults' }).click();
  await expect(status(page)).toHaveText('app.config.json: started from the defaults. Draft discarded: the text changed.');
  await expect(panel(page).getByRole('button', { name: 'Insert' })).toHaveCount(0);

  await cursorAt(page, 'app.config.json', '"searchFacets"');
  await panel(page).getByRole('button', { name: 'Add item' }).click();
  await choose(page, 'Upload…', [{ name: 'app.config.json', mimeType: 'application/json', buffer: Buffer.from('{}') }]);
  await expect(status(page)).toHaveText('app.config.json: loaded app.config.json. 17 settings the client knows are not in it: see "Not in this file". Draft discarded: the text changed.');
  await expect(panel(page).getByRole('button', { name: 'Insert' })).toHaveCount(0);
});

test('Remove that the client would refuse is not done; the reason is at the button', async ({ page }) => {
  await page.goto(PAGE);
  const facet = '{\n  "searchFacets": [{ "type": "field", "field": "cm:author", "label": { "en": "Author" } }],\n  "auth": { "type": "oidc", "oidc": { "issuer": "https://idp.example.com", "clientId": "c" } }\n}';
  await text(page, 'app.config.json').fill(facet);
  await expect(checks(page).getByRole('status')).toHaveText('No warnings.');
  await cursorAt(page, 'app.config.json', '"field":');
  const removeField = panel(page).getByRole('button', { name: 'Remove field' });
  await removeField.click();
  await expect(panel(page).getByRole('alert')).toHaveText('Not changed: searchFacets[0] a field facet needs a property name in "field".');
  await expect(removeField).toHaveAccessibleDescription('Not changed: searchFacets[0] a field facet needs a property name in "field".');
  await cursorAt(page, 'app.config.json', '"oidc":');
  await panel(page).getByRole('button', { name: 'Remove oidc' }).click();
  await expect(panel(page).getByRole('alert')).toHaveText('Not changed: auth "oidc.issuer" must be an https URL (http only for localhost).');
  expect(await text(page, 'app.config.json').inputValue()).toBe(facet);
});

test('list entries follow the list: refused text in an entry is dropped, and said, when the list changes', async ({ page }) => {
  await page.goto(PAGE);
  await text(page, 'app.config.json').fill('{ "listings": { "exclude": { "types": ["cm:a", "cm:b", "cm:c"] } } }');
  await cursorAt(page, 'app.config.json', '"types"');
  const second = panel(page).getByRole('combobox', { name: 'Entry 2' });
  await second.fill('bad');
  await page.keyboard.press('Escape');
  await expect(second).toHaveAttribute('aria-invalid', 'true');
  await panel(page).getByRole('button', { name: 'Remove entry 1' }).click();
  await expect(panel(page).getByRole('combobox', { name: 'Entry 1' })).toHaveValue('cm:b');
  await expect(second).toHaveValue('cm:c');
  await expect(second).not.toHaveAttribute('aria-invalid', 'true');
  await expect(status(page)).toHaveText(/^Not written to listings\.exclude\.types\[1\]: /);
  await second.fill('cm:d');
  await page.keyboard.press('Escape');
  await expect.poll(() => text(page, 'app.config.json').inputValue().then((t) => JSON.parse(t).listings.exclude.types)).toEqual(['cm:b', 'cm:d']);
  await panel(page).getByRole('button', { name: 'Remove entry 2' }).click();
  await expect.poll(() => text(page, 'app.config.json').inputValue().then((t) => JSON.parse(t).listings.exclude.types)).toEqual(['cm:b']);
});

test('refused text left behind is said once: the cursor moves on', async ({ page }) => {
  await startFromDefaults(page);
  await cursorAt(page, 'app.config.json', '"appName"');
  await panel(page).getByRole('textbox', { name: 'appName' }).fill('');
  await expect(status(page)).toHaveText('app.config.json: started from the defaults.');
  await cursorAt(page, 'app.config.json', '"logoUrl"');
  await expect(settingHeading(page)).toHaveText('logoUrl');
  await expect(status(page)).toHaveText('Not written to appName: appName expected a non-empty string.');
});

test('a draft from the model browser over a draft with typed content says it replaced it', async ({ page }) => {
  await withModel(page);
  await cursorAt(page, 'app.config.json', '"columns"');
  await panel(page).getByRole('button', { name: 'Add item' }).click();
  await chooseClass(page, 'acme:caseFolder');
  // An untouched draft goes without a word.
  await browser(page).getByRole('button', { name: 'Add as column acme:keywords' }).click();
  await expect(status(page)).toHaveText('A new item for listings.columns is in the Setting panel: check it, then Insert.');
  await panel(page).getByRole('textbox', { name: 'English (en)' }).fill('Words');
  await browser(page).getByRole('button', { name: 'Add as column acme:caseNumber' }).click();
  await expect(status(page)).toHaveText('A new item for listings.columns is in the Setting panel: check it, then Insert. It replaced the draft that was open.');
  await expect(panel(page).getByRole('combobox', { name: 'property (required)' })).toHaveValue('acme:caseNumber');
});

test('an older file: the settings it does not have are listed, added one by one or all with their defaults', async ({ page }) => {
  await page.goto(PAGE);
  const old = '{\n  "appName": "Old archive",\n  "auth": { "type": "basic" },\n  "upload": {\n    "exclude": [".exe"]\n  }\n}\n';
  await choose(page, 'Upload…', [{ name: 'old.json', mimeType: 'application/json', buffer: Buffer.from(old) }]);
  await expect(page.getByRole('status').first()).toHaveText('app.config.json: loaded old.json. 15 settings the client knows are not in it: see "Not in this file".');
  // The upload itself changes nothing, and what is not in the file is not a warning.
  await expect(text(page, 'app.config.json')).toHaveValue(old);
  await expect(checks(page).getByRole('status')).toHaveText('No warnings.');
  const missing = page.getByRole('tabpanel').locator('.cfg-missing');
  const notice = missing.getByRole('heading', { name: /^Not in this file/ });
  await expect(notice).toHaveText('Not in this file (15)');
  const entries = missing.getByRole('listitem');
  await expect(entries.locator('code').first()).toHaveText('logoText');
  await expect(entries.filter({ hasText: 'upload.maxSizeMb' })).toContainText('default null');
  expect((await axe(page)).violations).toEqual([]);

  // Add one: its default is written into its object, it leaves the list, the focus goes to the next entry's Add.
  await missing.getByRole('button', { name: 'Add upload.maxSizeMb' }).click();
  await expect(text(page, 'app.config.json')).toHaveValue(old.replace('[".exe"]', '[".exe"],\n    "maxSizeMb": null'));
  await expect(page.getByRole('status').first()).toHaveText('Added upload.maxSizeMb with its default to app.config.json.');
  await expect(notice).toHaveText('Not in this file (14)');
  await expect(missing.getByRole('button', { name: 'Add searchForms' })).toBeFocused();

  // Go to: the Setting panel shows the object the setting belongs to; the status line stays. For the file itself the
  // text keeps its selection rather than being selected whole.
  await missing.getByRole('button', { name: 'Go to app.config.json, which logoText belongs to' }).click();
  await expect(settingHeading(page)).toHaveText('app.config.json');
  await expect(page.getByRole('status').first()).toHaveText('Added upload.maxSizeMb with its default to app.config.json.');
  const selection = await text(page, 'app.config.json').evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd, el.value.length]);
  expect(selection[1] - selection[0]).toBeLessThan(selection[2]);

  // Add all: one change, every one with a default the client takes; with none left the notice goes.
  const before = await text(page, 'app.config.json').inputValue();
  await missing.getByRole('button', { name: 'Add all with defaults' }).click();
  await expect(page.getByRole('status').first()).toHaveText('Added 14 settings with their defaults to app.config.json: logoText, logoUrl, languages, '
    + 'defaultLanguage, theme, searchFacets, formsConfig, onlineEdit, sites, roots, listings, classification, rules, searchForms.');
  await expect(missing).toHaveCount(0);
  await expect(checks(page).getByRole('heading', { name: 'Checks' })).toBeFocused();
  await expect(checks(page).getByRole('status')).toHaveText('No warnings.');
  const after = await text(page, 'app.config.json').inputValue();
  expect(after.startsWith(before.slice(0, before.lastIndexOf('\n}')))).toBe(true);
  expect(JSON.parse(after).rules).toEqual({ enabled: true });

  // A required setting without a default needs your input: Add opens the draft of that key in the Setting panel.
  const oidc = '{ "auth": { "type": "oidc", "oidc": {} } }';
  await text(page, 'app.config.json').fill(oidc);
  await expect(entries.filter({ hasText: 'auth.oidc.issuer' })).toContainText('needs your input');
  await missing.getByRole('button', { name: 'Add auth.oidc.issuer' }).click();
  await expect(settingHeading(page)).toHaveText('New value for auth.oidc.issuer');
  await expect(settingHeading(page)).toBeFocused();
  await expect(page.getByRole('status').first()).toHaveText('A value for auth.oidc.issuer is in the Setting panel: check it, then Insert.');
  // Another Add over a draft with something typed in it replaces it, and says so.
  await panel(page).getByRole('textbox', { name: 'Value' }).fill('https://idp.example.com');
  await missing.getByRole('button', { name: 'Add auth.oidc.clientId' }).click();
  await expect(settingHeading(page)).toHaveText('New value for auth.oidc.clientId');
  await expect(page.getByRole('status').first())
    .toHaveText('A value for auth.oidc.clientId is in the Setting panel: check it, then Insert. It replaced the draft that was open.');
  await expect(text(page, 'app.config.json')).toHaveValue(oidc);
  expect((await axe(page)).violations).toEqual([]);

  // Add all with one setting: "its default".
  const defaults = JSON.parse(await startFromDefaults(page));
  delete defaults.rules;
  await text(page, 'app.config.json').fill(JSON.stringify(defaults, null, 2));
  await missing.getByRole('button', { name: 'Add all with defaults' }).click();
  await expect(page.getByRole('status').first()).toHaveText('Added 1 setting with its default to app.config.json: rules.');
});

// The live preview: the client in a frame, on the texts being edited, handed over in this tab's sessionStorage.

const DRAFT = 'armanium-preview-draft:';
const preview = (page: Page) => page.frameLocator('iframe[title="Preview of the client"]');
const drafts = (page: Page) => page.evaluate((prefix) => Object.keys(sessionStorage).filter((k) => k.startsWith(prefix)).sort(), DRAFT);
const draftOf = (page: Page, file: string) => page.evaluate((key) => JSON.parse(sessionStorage.getItem(key) ?? 'null'), DRAFT + file);

test('the preview runs the client on the texts, keeps the last valid one, switches width, and leaves nothing when hidden', async ({ page }) => {
  await mockBackend(page);
  await startFromDefaults(page);
  const show = page.getByRole('button', { name: 'Show preview' });
  await expect(show).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('iframe')).toHaveCount(0);
  expect(await drafts(page)).toEqual([]);

  await show.click();
  await expect(page.getByRole('button', { name: 'Hide preview' })).toHaveAttribute('aria-expanded', 'true');
  expect(await drafts(page)).toEqual([`${DRAFT}app.config.json`, `${DRAFT}forms.config.json`]);
  await expect(preview(page).getByRole('heading', { level: 1 })).toHaveText('Armanium');
  // The empty forms text is the client's defaults.
  expect(await draftOf(page, 'forms.config.json')).toEqual({});

  await cursorAt(page, 'app.config.json', '"appName"');
  await panel(page).getByRole('textbox', { name: 'appName' }).fill('Preview Archive');
  await expect(preview(page).getByRole('heading', { level: 1 })).toHaveText('Preview Archive');

  await text(page, 'app.config.json').fill('{ "appName": "Broken" ');
  await expect(page.getByText('Preview shows the last valid text of app.config.json: this text is not valid JSON.')).toBeVisible();
  expect((await draftOf(page, 'app.config.json')).appName).toBe('Preview Archive');
  await expect(preview(page).getByRole('heading', { level: 1 })).toHaveText('Preview Archive');
  expect((await axe(page)).violations).toEqual([]);

  await page.getByRole('button', { name: 'Phone' }).click();
  await expect(page.getByRole('button', { name: 'Phone' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('iframe')).toHaveCSS('width', '390px');
  await page.getByRole('button', { name: 'Reload preview' }).click();
  await expect(preview(page).getByRole('heading', { level: 1 })).toHaveText('Preview Archive');

  await page.getByRole('button', { name: 'Hide preview' }).click();
  await expect(page.locator('iframe')).toHaveCount(0);
  expect(await drafts(page)).toEqual([]);
});

test('drafts go when the configurator is left; the client on its own ignores one, and the configurator clears it at start', async ({ page }) => {
  await mockBackend(page);
  await startFromDefaults(page);
  await page.getByRole('button', { name: 'Show preview' }).click();
  expect(await drafts(page)).toHaveLength(2);
  await page.goto('/');
  expect(await drafts(page)).toEqual([]);

  await page.evaluate((key) => sessionStorage.setItem(key, '{ "appName": "Draft only" }'), `${DRAFT}app.config.json`);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Armanium');
  await page.goto(PAGE);
  await expect(page.getByRole('button', { name: 'Show preview' })).toBeVisible();
  expect(await drafts(page)).toEqual([]);
});

test('theme colours: a picked colour is written as hex through the guard, shown by the preview, and Remove takes it out', async ({ page }) => {
  await mockBackend(page);
  await startFromDefaults(page);
  await page.getByRole('button', { name: 'Show preview' }).click();
  await expect(preview(page).getByRole('heading', { level: 1 })).toHaveText('Armanium');
  const theme = () => text(page, 'app.config.json').inputValue().then((t) => JSON.parse(t).theme);

  await cursorAt(page, 'app.config.json', '"theme"');
  await expect(settingHeading(page)).toHaveText('theme');
  const picker = panel(page).getByLabel('--header-bg', { exact: true });
  await expect(picker).toHaveValue('#1565c0');
  await expect(panel(page).getByRole('group', { name: 'Colours' })).toContainText('default #1565c0');
  await expect(panel(page).getByLabel('--indicator-danger-bg', { exact: true })).toBeHidden();
  await picker.fill('#aa3300');
  await expect.poll(theme).toEqual({ '--header-bg': '#aa3300' });
  expect(await text(page, 'app.config.json').inputValue()).toContain('"--header-bg": "#aa3300"');
  await expect(checks(page).getByRole('status')).toHaveText('No warnings.');
  await expect.poll(() => preview(page).locator('html').evaluate((el) => el.style.getPropertyValue('--header-bg'))).toBe('#aa3300');

  // The entry itself: its text and a picker beside it.
  await cursorAt(page, 'app.config.json', '"--header-bg"');
  await expect(settingHeading(page)).toHaveText('theme.--header-bg');
  await expect(panel(page).getByLabel('Colour picker for --header-bg')).toHaveValue('#aa3300');
  await panel(page).getByLabel('Colour picker for --header-bg').fill('#003366');
  await expect.poll(theme).toEqual({ '--header-bg': '#003366' });

  await cursorAt(page, 'app.config.json', '"theme"');
  await expect(settingHeading(page)).toHaveText('theme');
  await panel(page).getByRole('button', { name: 'Remove --header-bg' }).click();
  await expect.poll(theme).toEqual({});
  await expect(picker).toBeFocused();
  await expect(checks(page).getByRole('status')).toHaveText('No warnings.');
});

test('the preview cannot take the page down: a text never valid shows the defaults, a frame on another origin comes back, a full storage is said', async ({ page }) => {
  await mockBackend(page);
  await page.route('http://other.test/**', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Other</title><h1>Other site</h1>' }));
  await page.goto(PAGE);
  await text(page, 'app.config.json').fill('{ "appName": ');
  await page.getByRole('button', { name: 'Show preview' }).click();
  await expect(page.getByText('Preview shows the client\'s defaults for app.config.json: this text is not valid JSON.')).toBeVisible();
  await expect(preview(page).getByRole('heading', { level: 1 })).toHaveText('Armanium');
  await text(page, 'app.config.json').fill('{ "appName": "First" }');
  await expect(preview(page).getByRole('heading', { level: 1 })).toHaveText('First');
  await expect(page.getByText(/^Preview shows/)).toHaveCount(0);

  // A frame that went to another origin cannot be reloaded from the configurator: it is sent back to the client.
  await page.locator('iframe').evaluate((f: HTMLIFrameElement) => { f.contentWindow!.location.href = 'http://other.test/'; });
  await expect(preview(page).getByRole('heading', { level: 1 })).toHaveText('Other site');
  await text(page, 'app.config.json').fill('{ "appName": "Second" }');
  await expect(preview(page).getByRole('heading', { level: 1 })).toHaveText('Second');
  await expect(page.getByRole('heading', { name: 'Configurator', level: 1 })).toBeVisible();
  await expect(text(page, 'app.config.json')).toHaveValue('{ "appName": "Second" }');

  // Storage that refuses the draft: a line says so, the page stays.
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }; });
  await text(page, 'app.config.json').fill('{ "appName": "Third" }');
  await expect(page.getByText('Preview could not be updated: The quota has been exceeded.')).toBeVisible();
  await expect(text(page, 'app.config.json')).toHaveValue('{ "appName": "Third" }');
  await expect(preview(page).getByRole('heading', { level: 1 })).toHaveText('Second');
});

test('theme colours: axe clean with every colour shown; a value that is not hex keeps its text, the picker starts from the default', async ({ page }) => {
  await page.goto(PAGE);
  await text(page, 'app.config.json').fill('{\n  "appName": "x",\n  "theme": { "--primary": "rgb(0, 0, 0)" }\n}');
  await cursorAt(page, 'app.config.json', '"theme"');
  await expect(settingHeading(page)).toHaveText('theme');
  await panel(page).getByText('More colours').click();
  await expect(panel(page).getByLabel('--indicator-danger-bg', { exact: true })).toBeVisible();
  await expect(panel(page).getByLabel('--primary', { exact: true })).toHaveValue('#1565c0');
  await expect(panel(page).getByRole('group', { name: 'Colours' })).toContainText('rgb(0, 0, 0)');
  expect((await axe(page)).violations).toEqual([]);

  await cursorAt(page, 'app.config.json', '"--primary"');
  await expect(settingHeading(page)).toHaveText('theme.--primary');
  await expect(panel(page).getByRole('textbox', { name: '--primary', exact: true })).toHaveValue('rgb(0, 0, 0)');
  const picker = panel(page).getByLabel('Colour picker for --primary');
  await expect(picker).toHaveValue('#1565c0');
  expect((await axe(page)).violations).toEqual([]);
  await picker.fill('#224466');
  await expect.poll(() => text(page, 'app.config.json').inputValue().then((t) => JSON.parse(t).theme)).toEqual({ '--primary': '#224466' });
  await expect(panel(page).getByRole('textbox', { name: '--primary', exact: true })).toHaveValue('#224466');
  await expect(checks(page).getByRole('status')).toHaveText('No warnings.');
});
