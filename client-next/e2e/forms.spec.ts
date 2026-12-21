import { expect, serveShipped, test, type Locator, type Page, type Request } from './test';
import { axe, dir, file, login, mockBackend, signIn, type MockNode, type MockState, setLanguage } from './helpers';

// The Properties tab and its form, against the loftux test model (e2e/fixtures/model.json, recorded from ACS 26.1).
test.use({ timezoneId: 'Europe/Stockholm' });

const details = (page: Page) => page.getByRole('complementary');
const notices = (page: Page) => page.getByRole('region', { name: /^(Notifications|Aviseringar)$/ });
const tabPanel = (page: Page) => details(page).getByRole('tabpanel');
const groupHeadings = (page: Page) => tabPanel(page).locator('.prop-group > h4');
const group = (page: Page, name: string) => tabPanel(page).getByRole('region', { name, exact: true });
const editButton = (page: Page) => details(page).getByRole('button', { name: /^(Edit properties|Redigera egenskaper)$/ });
const form = (page: Page) => details(page).getByRole('form');
const field = (page: Page, name: string) => form(page).getByRole('textbox', { name, exact: true });
const save = (page: Page) => form(page).locator('button[type="submit"]');
const dialog = (page: Page) => page.getByRole('alertdialog');

/** `dt: dd` pairs of a view group (the narrow spaces of formatted times as plain ones). */
async function pairs(list: Locator): Promise<string[]> {
  await expect(list).toBeVisible();
  return list.locator('dt').evaluateAll((dts) => dts.map((dt) => `${dt.textContent}: ${dt.nextElementSibling?.textContent}`.replace(/[\u202f\u00a0]/g, ' ')));
}

const escape = (text: string) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
/** The field's description includes the message (after the repository's help text, if any). */
const describedAs = (input: Locator, message: string) => expect(input).toHaveAccessibleDescription(escape(message));

/** Fresh nodes per test (the mock changes them): a loftux document and a case folder in Beta. */
const nodes = (): MockNode[] => [
  file('ldoc', 'case.txt', 'beta', {
    mime: 'text/plain', size: 100, title: 'Hello', description: 'Desc', nodeType: 'loftux:document',
    aspects: ['loftux:identification', 'loftux:measures', 'loftux:dates'],
    ml: { 'cm:title': { sv: 'Hej titel' }, 'loftux:summary': { sv: 'Sammanfattning sv' } },
    props: {
      'loftux:documentNumber': 'D-1', 'loftux:documentType': 'Contract', 'loftux:summary': 'Summary en',
      'loftux:refNumber': 'ABC-2026-001', 'loftux:docStatus': 'InReview', 'loftux:shortCode': 'abcd', 'loftux:contactEmail': 'a.b@example.com',
      'loftux:keywords': ['alpha', 'beta'], 'loftux:systemId': 'SYS-1',
      'loftux:pageCount': 12, 'loftux:fileSizeBytes': 9876543210, 'loftux:budget': 1234.5, 'loftux:rating': 4.5,
      'loftux:effectiveDate': '2026-12-24T00:00:00.000+0000', 'loftux:approvedAt': '2026-12-03T10:15:30.000+0000',
      'loftux:internalOnly': true, 'loftux:remarks': 'Remark en', 'x:writtenByCode': 'W-7',
    },
  }),
  {
    ...dir('lcase', 'Case 2026', 'beta'), nodeType: 'loftux:caseFolder', aspects: ['loftux:retention'],
    props: { 'loftux:caseNumber': '2026-0001', 'loftux:caseStatus': 'Open', 'loftux:responsibleUnit': 'Unit A', 'loftux:retentionYears': 5 },
  },
];

/** A forms config with labels, value labels, read-only entries and validators of its own. */
const TEST_FORMS = {
  groups: [
    {
      id: 'general', label: { en: 'General', sv: 'Allmänt' }, appliesTo: ['cm:content', 'cm:folder'],
      properties: [{ name: 'cm:name' }, { name: 'cm:title' }, { name: 'cm:description', widget: 'textarea' }],
    },
    {
      id: 'case', label: { en: 'Case data', sv: 'Ärendedata' }, appliesTo: ['loftux:identification'],
      properties: [
        { name: 'loftux:refNumber' },
        { name: 'loftux:docStatus', options: { InReview: { en: 'In review', sv: 'Under granskning' }, Approved: { en: 'Approved', sv: 'Godkänd' } } },
        { name: 'loftux:shortCode' },
        { name: 'loftux:contactEmail', label: { en: 'E-mail', sv: 'E-post' }, validator: 'email' },
        { name: 'loftux:keywords' },
        { name: 'loftux:systemId' },
        { name: 'loftux:documentNumber', pattern: 'D-[0-9]+', patternMessage: { en: 'Use D- and digits, like D-12.', sv: 'Använd D- och siffror, till exempel D-12.' }, maxLength: 8 },
        { name: 'loftux:pageCount', min: 1, max: 9999 },
        { name: 'loftux:documentType', readOnly: true },
        { name: 'x:writtenByCode', label: { en: 'Written by code' } },
      ],
    },
  ],
  hidden: ['loftux:fileSizeBytes'],
  autoGroups: { excludePrefixes: ['sys', 'cm'] },
  aspects: { addable: [] },
};

async function open(page: Page, path: string, extra: Partial<MockState> = {}, forms: unknown = null) {
  const s: MockState = { expired: false, extraNodes: nodes(), ...extra };
  if (forms) await page.route('**/forms.config.json', (route) => route.fulfill({ json: forms }));
  await login(page, s, path);
  await expect(groupHeadings(page).first()).toBeVisible();
  return s;
}

const node = (s: MockState, id: string) => s.nodes!.find((n) => n.id === id)!;
const puts = (s: MockState, id = 'ldoc') =>
  s.writes!.filter((w) => w.method === 'PUT' && w.path.endsWith(`/nodes/${id}`)).map((w) => JSON.parse(w.body!));
const putRequest = (page: Page, id = 'ldoc') => page.waitForRequest((r: Request) => r.method() === 'PUT' && r.url().includes(`/nodes/${id}?`));

async function startEditing(page: Page) {
  await editButton(page).click();
  await expect(form(page)).toBeVisible();
}

test.describe('view', () => {
  test('a document: facts first, the General group, then a group per type and aspect, values as the reader expects', async ({ page }) => {
    await open(page, '/browse/beta?sel=ldoc');
    await expect(details(page).getByRole('tab', { selected: true })).toHaveText('Properties');
    await expect(groupHeadings(page)).toHaveText(['Summary', 'General', 'Loftux Document', 'Identification', 'Measures', 'Dates and flags']);
    expect(await pairs(group(page, 'Summary'))).toEqual(expect.arrayContaining(['Size: 100 B']));
    expect(await pairs(group(page, 'General'))).toEqual(['Name: case.txt', 'Title: Hello', 'Description: Desc']);
    expect(await pairs(group(page, 'Dates and flags'))).toEqual([
      'Effective date: Dec 24, 2026', 'Remarks: Remark en', 'Approved at: Dec 3, 2026, 11:15 AM', 'Internal only: Yes',
    ]);
    expect(await pairs(group(page, 'Measures'))).toEqual(['Size in bytes: 9,876,543,210', 'Page count: 12', 'Rating: 4.5', 'Budget: 1,234.5']);
    expect(await pairs(group(page, 'Identification'))).toEqual(expect.arrayContaining(['Keywords: alpha, beta', 'Status: InReview', 'System id: SYS-1']));
  });

  test('a folder of a custom type: its own group and its mandatory aspect', async ({ page }) => {
    await open(page, '/browse/beta?sel=lcase');
    await expect(groupHeadings(page)).toHaveText(['Summary', 'General', 'Loftux Case Folder', 'Retention']);
    expect(await pairs(group(page, 'Loftux Case Folder'))).toEqual(['Case status: Open', 'Case number: 2026-0001', 'Responsible unit: Unit A']);
    await expect(editButton(page)).toBeVisible();
  });

  test('a stock document shows only the facts and General; no technical aspects', async ({ page }) => {
    await open(page, '/browse/lib?sel=report');
    await expect(groupHeadings(page)).toHaveText(['Summary', 'General']);
    expect(await pairs(group(page, 'General'))).toEqual(['Name: report.pdf', 'Title: Annual report', 'Description: Draft for review']);
  });

  test('the forms config: groups, labels, list value labels, hidden properties, a property written by code', async ({ page }) => {
    await open(page, '/browse/beta?sel=ldoc', {}, TEST_FORMS);
    await expect(groupHeadings(page)).toHaveText(['Summary', 'General', 'Case data', 'Loftux Document', 'Measures', 'Dates and flags']);
    expect(await pairs(group(page, 'Case data'))).toEqual([
      'Reference number: ABC-2026-001', 'Status: In review', 'Short code: abcd', 'E-mail: a.b@example.com', 'Keywords: alpha, beta',
      'System id: SYS-1', 'Document number: D-1', 'Page count: 12', 'Document type: Contract', 'Written by code: W-7',
    ]);
    expect(await pairs(group(page, 'Loftux Document'))).toEqual(['Summary: Summary en']);
    expect(await pairs(group(page, 'Measures'))).toEqual(['Rating: 4.5', 'Budget: 1,234.5']);
  });

  test('a d:date shows the stored day in any time zone', async ({ browser }) => {
    const context = await browser.newContext({ timezoneId: 'America/Los_Angeles' });
    await serveShipped(context);
    const page = await context.newPage();
    await open(page, '/browse/beta?sel=ldoc');
    expect(await pairs(group(page, 'Dates and flags'))).toContain('Effective date: Dec 24, 2026');
    await startEditing(page);
    await expect(form(page).getByLabel('Effective date')).toHaveValue('2026-12-24');
    await context.close();
  });

  test('no Edit for a reader', async ({ page }) => {
    await mockBackend(page, { expired: false, extraNodes: nodes() });
    await page.goto('/browse/beta?sel=ldoc');
    await signIn(page, 'rita');
    await expect(groupHeadings(page).nth(1)).toHaveText('General');
    await expect(editButton(page)).toHaveCount(0);
  });

  test('no Edit on a document locked by someone else', async ({ page }) => {
    await open(page, '/browse/beta?sel=ldoc', { extraNodes: nodes().map((n) => (n.id === 'ldoc' ? { ...n, locked: true } : n)) });
    await expect(groupHeadings(page).nth(1)).toHaveText('General');
    await expect(editButton(page)).toHaveCount(0);
  });
});

test.describe('edit', () => {
  test('every widget kind is saved in one PUT with only the changed values, in the UI language', async ({ page }) => {
    const s = await open(page, '/browse/beta?sel=ldoc');
    await startEditing(page);
    await expect(field(page, 'Name')).toBeFocused();
    await field(page, 'Description (English version)').fill('New description');
    await field(page, 'Reference number').fill('XYZ-2027-002');
    await form(page).getByRole('combobox', { name: 'Status' }).selectOption('Approved');
    await field(page, 'Keywords, value 1').fill('gamma');
    await form(page).getByRole('button', { name: 'Remove value 2 of “Keywords”' }).click();
    await form(page).getByRole('button', { name: 'Add value to “Keywords”' }).click();
    await expect(field(page, 'Keywords, value 2')).toBeFocused();
    await page.keyboard.type('delta');
    await field(page, 'Page count').fill('13');
    await field(page, 'Size in bytes').fill('12345678901');
    await field(page, 'Rating').fill('3,5');
    await form(page).getByLabel('Effective date').fill('2027-01-31');
    await form(page).getByLabel('Approved at').fill('2026-12-05T08:30');
    await form(page).getByRole('checkbox', { name: 'Internal only' }).uncheck();
    await field(page, 'Summary (English version)').fill('New summary');
    const request = putRequest(page);
    await save(page).click();
    expect((await request).headers()['accept-language']).toBe('en');
    await expect(form(page)).toHaveCount(0);
    await expect(notices(page).getByRole('status').last()).toHaveText('The properties of “case.txt” were saved.');
    expect(puts(s)).toEqual([{
      properties: {
        'cm:description': 'New description', 'loftux:refNumber': 'XYZ-2027-002', 'loftux:docStatus': 'Approved',
        'loftux:keywords': ['gamma', 'delta'], 'loftux:pageCount': 13, 'loftux:fileSizeBytes': 12345678901, 'loftux:rating': 3.5,
        'loftux:effectiveDate': '2027-01-31', 'loftux:approvedAt': '2026-12-05T07:30:00.000Z', 'loftux:internalOnly': false,
        'loftux:summary': 'New summary',
      },
    }]);
    expect(await pairs(group(page, 'Dates and flags'))).toEqual([
      'Effective date: Jan 31, 2027', 'Remarks: Remark en', 'Approved at: Dec 5, 2026, 8:30 AM', 'Internal only: No',
    ]);
    await expect(editButton(page)).toBeFocused();
  });

  test('renaming in the form updates the list and the panel; clearing a value sends null', async ({ page }) => {
    const s = await open(page, '/browse/beta?sel=ldoc');
    await startEditing(page);
    await field(page, 'Name').fill('renamed.txt');
    await field(page, 'Title (English version)').fill('');
    await save(page).click();
    await expect(form(page)).toHaveCount(0);
    expect(puts(s)).toEqual([{ name: 'renamed.txt', properties: { 'cm:title': null } }]);
    await expect(page.getByRole('row', { name: /renamed\.txt/ })).toBeVisible();
    await expect(details(page).getByRole('heading', { name: 'renamed.txt' })).toBeVisible();
    expect(await pairs(group(page, 'General'))).toEqual(['Name: renamed.txt', 'Title: –', 'Description: Desc']);
  });

  test('a folder: edit its custom metadata; the browse heading follows a new name', async ({ page }) => {
    const s = await open(page, '/browse/lcase');
    await startEditing(page);
    await form(page).getByRole('combobox', { name: 'Case status' }).selectOption('Closed');
    await field(page, 'Name').fill('Case 2026 closed');
    await field(page, 'Retention period (years)').fill('7');
    await save(page).click();
    await expect(form(page)).toHaveCount(0);
    expect(puts(s, 'lcase')).toEqual([{ name: 'Case 2026 closed', properties: { 'loftux:caseStatus': 'Closed', 'loftux:retentionYears': 7 } }]);
    await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText('Case 2026 closed');
    expect(await pairs(group(page, 'Loftux Case Folder'))).toContain('Case status: Closed');
  });

  test('the document page: the heading and the panel show the saved name', async ({ page }) => {
    await open(page, '/document/ldoc');
    await startEditing(page);
    await field(page, 'Name').fill('contract.txt');
    await save(page).click();
    await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText('contract.txt');
    await expect(details(page).getByRole('heading', { name: 'contract.txt' })).toBeVisible();
  });

  test('read-only from the config, protected in the model and unknown to the model: shown as text, never sent', async ({ page }) => {
    const s = await open(page, '/browse/beta?sel=ldoc', {}, TEST_FORMS);
    await startEditing(page);
    for (const label of ['System id', 'Document type', 'Written by code']) {
      await expect(form(page).getByRole('textbox', { name: label })).toHaveCount(0);
      await expect(form(page).getByText(`${label} (read only)`)).toBeVisible();
    }
    await expect(form(page).getByText('SYS-1')).toBeVisible();
    await field(page, 'Short code').fill('wxyz');
    await save(page).click();
    await expect(form(page)).toHaveCount(0);
    expect(puts(s)).toEqual([{ properties: { 'loftux:shortCode': 'wxyz' } }]);
  });

  test('Cancel discards; saving without changes sends nothing', async ({ page }) => {
    const s = await open(page, '/browse/beta?sel=ldoc');
    await startEditing(page);
    await field(page, 'Reference number').fill('NEW-2026-001');
    await form(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(form(page)).toHaveCount(0);
    expect(await pairs(group(page, 'Identification'))).toContain('Reference number: ABC-2026-001');
    await startEditing(page);
    await save(page).click();
    await expect(form(page)).toHaveCount(0);
    expect(puts(s)).toEqual([]);
  });

  test('Save pressed twice sends one request', async ({ page }) => {
    const s = await open(page, '/browse/beta?sel=ldoc');
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/nodes/ldoc?*', async (route) => {
      if (route.request().method() === 'PUT') await held;
      await route.fallback();
    });
    await startEditing(page);
    await field(page, 'Short code').fill('qrst');
    await save(page).dblclick();
    await expect(save(page)).toHaveText('Saving…');
    await save(page).click({ force: true });
    await page.keyboard.press('Enter');
    release();
    await expect(form(page)).toHaveCount(0);
    expect(puts(s)).toHaveLength(1);
  });
});

test.describe('validation', () => {
  const cases: [string, string, string, string][] = [
    // field label, value, message, form config
    ['Name', 'a:b', 'A name cannot contain any of these characters: " * \\ < > ? / : |', 'default'],
    ['Name', '', 'Enter a name.', 'default'],
    ['Name', 'trail.', 'A name cannot end with a dot or a space.', 'default'],
    ['Reference number', '', 'Fill in this field.', 'default'],
    ['Reference number', 'abc-1', 'The value does not have the expected format: Three capital letters, year and three digits, for example ABC-2026-001', 'default'],
    ['Short code', 'ab', 'Use 3 to 8 characters.', 'default'],
    ['Rating', '9', 'Enter a value from 1 to 5.', 'default'],
    ['Page count', '12.5', 'Enter a whole number.', 'default'],
    ['Budget', '12x', 'Enter a number.', 'default'],
    ['E-mail', 'a.b@example', 'Enter an e-mail address, like name@example.com.', 'test'],
    ['Document number', 'X-12', 'Use D- and digits, like D-12.', 'test'],
    ['Document number', 'D-1234567', 'Use at most 8 characters.', 'test'],
    ['Page count', '0', 'Enter a value from 1 to 9999.', 'test'],
  ];
  for (const [label, value, message, config] of cases) {
    test(`${label} "${value}" (${config} config): the message at the field, focus on it, nothing sent`, async ({ page }) => {
      const s = await open(page, '/browse/beta?sel=ldoc', {}, config === 'test' ? TEST_FORMS : null);
      await startEditing(page);
      // Another field first, so the focus has to move.
      await field(page, 'Title (English version)').fill('Changed');
      const input = field(page, label);
      await input.fill(value);
      await save(page).click();
      await expect(input).toBeFocused();
      await expect(input).toHaveAttribute('aria-invalid', 'true');
      await describedAs(input, message);
      await expect(form(page)).toBeVisible();
      expect(puts(s)).toEqual([]);
      // Typing clears the message.
      await input.pressSequentially('1');
      await expect(input).not.toHaveAttribute('aria-invalid', 'true');
    });
  }

  test('Swedish messages', async ({ page }) => {
    await open(page, '/browse/beta?sel=ldoc', {}, TEST_FORMS);
    await setLanguage(page, 'Svenska');
    await startEditing(page);
    await field(page, 'Referensnummer').fill('');
    await field(page, 'E-post').fill('nope');
    await field(page, 'Dokumentnummer').fill('X');
    await save(page).click();
    await expect(field(page, 'Referensnummer')).toBeFocused();
    await describedAs(field(page, 'Referensnummer'), 'Fyll i fältet.');
    await describedAs(field(page, 'E-post'), 'Ange en e-postadress, till exempel namn@example.com.');
    await describedAs(field(page, 'Dokumentnummer'), 'Använd D- och siffror, till exempel D-12.');
  });
});

test.describe('d:mltext', () => {
  test('the label says which language version is edited; Swedish reads and writes the Swedish text', async ({ page }) => {
    const s = await open(page, '/browse/beta?sel=ldoc');
    await startEditing(page);
    await expect(field(page, 'Title (English version)')).toHaveValue('Hello');
    await expect(field(page, 'Summary (English version)')).toHaveValue('Summary en');
    await form(page).getByRole('button', { name: 'Cancel' }).click();

    const read = page.waitForRequest((r) => r.method() === 'GET' && /\/nodes\/ldoc\?/.test(r.url()));
    await setLanguage(page, 'Svenska');
    expect((await read).headers()['accept-language']).toBe('sv');
    expect(await pairs(group(page, 'Allmänt'))).toEqual(['Namn: case.txt', 'Titel: Hej titel', 'Beskrivning: Desc']);
    await editButton(page).click();
    await expect(field(page, 'Titel (svensk version)')).toHaveValue('Hej titel');
    await field(page, 'Titel (svensk version)').fill('Ny titel');
    // No Swedish text yet: the default one is shown, and saving creates the Swedish one.
    await expect(field(page, 'Beskrivning (svensk version)')).toHaveValue('Desc');
    const request = putRequest(page);
    await save(page).click();
    expect((await request).headers()['accept-language']).toBe('sv');
    await expect(form(page)).toHaveCount(0);
    expect(puts(s)).toEqual([{ properties: { 'cm:title': 'Ny titel' } }]);
    expect(node(s, 'ldoc')).toMatchObject({ title: 'Hello', ml: { 'cm:title': { sv: 'Ny titel' } } });
    expect(await pairs(group(page, 'Allmänt'))).toContain('Titel: Ny titel');
  });

  test('clearing the Swedish version leaves Swedish without a value, English as it was (as ACS 26.1)', async ({ page }) => {
    const s = await open(page, '/browse/beta?sel=ldoc');
    await setLanguage(page, 'Svenska');
    await editButton(page).click();
    await field(page, 'Titel (svensk version)').fill('');
    await save(page).click();
    await expect(form(page)).toHaveCount(0);
    expect(puts(s)).toEqual([{ properties: { 'cm:title': null } }]);
    expect(await pairs(group(page, 'Allmänt'))).toContain('Titel: –');
    await setLanguage(page, 'English');
    expect(await pairs(group(page, 'General'))).toContain('Title: Hello');
  });
});

test.describe('repository answers', () => {
  test('a refusal (422) keeps the form and the values, and names the property', async ({ page }) => {
    const summary = '11030057 Found 1 integrity violations:\nInvalid property value: \n   Property: {http://www.loftux.se/model/content/1.0}refNumber\n   Constraint: 11030056 Value does not match';
    const s = await open(page, '/browse/beta?sel=ldoc', { propertyAnswers: [{ status: 422, summary }] });
    await startEditing(page);
    await field(page, 'Reference number').fill('ABC-2026-777');
    await save(page).click();
    await expect(form(page).getByRole('alert')).toHaveText('The repository did not accept the value of “Reference number”. Check it and try again.');
    await expect(field(page, 'Reference number')).toHaveValue('ABC-2026-777');
    await save(page).click();
    await expect(form(page)).toHaveCount(0);
    expect(puts(s)).toHaveLength(2);
    expect(node(s, 'ldoc').props!['loftux:refNumber']).toBe('ABC-2026-777');
  });

  test('a refusal without a property (400), and a duplicate name at the name field', async ({ page }) => {
    const s = await open(page, '/browse/beta?sel=ldoc', { propertyAnswers: [{ status: 400, summary: 'For input string: "x"' }] });
    await startEditing(page);
    await field(page, 'Short code').fill('lmno');
    await save(page).click();
    await expect(form(page).getByRole('alert')).toHaveText('The repository did not accept the changes. Check the values and try again.');
    await field(page, 'Name').fill('Case 2026');
    await save(page).click();
    await expect(field(page, 'Name')).toBeFocused();
    await describedAs(field(page, 'Name'), 'There is already an item named “Case 2026” in this folder.');
    expect(node(s, 'ldoc').name).toBe('case.txt');
  });

  for (const answer of [{ status: 504, applied: true }, 'drop'] as const) {
    test(`a lost answer (${typeof answer === 'string' ? answer : answer.status}): may or may not be saved; the view refreshes; saving again sends nothing new`, async ({ page }) => {
      const s = await open(page, '/browse/beta?sel=ldoc', { propertyAnswers: [answer] });
      await startEditing(page);
      await field(page, 'Short code').fill('lost');
      const reread = page.waitForRequest((r) => r.method() === 'GET' && /\/nodes\/ldoc\?/.test(r.url()));
      await save(page).click();
      await expect(form(page).getByRole('alert')).toHaveText(/may or may not have been saved/);
      await expect(form(page).getByRole('alert')).not.toContainText('failed');
      await reread;
      await expect(field(page, 'Short code')).toHaveValue('lost');
      await save(page).click();
      await expect(form(page)).toHaveCount(0);
      expect(puts(s)).toHaveLength(1);
      expect(await pairs(group(page, 'Identification'))).toContain('Short code: lost');
    });
  }
});

test.describe('a node changed meanwhile', () => {
  test('locked by someone else before Save: the typed values and the message stay, Save is gone, Cancel closes', async ({ page }) => {
    const s = await open(page, '/browse/beta?sel=ldoc');
    await startEditing(page);
    await field(page, 'Short code').fill('typed');
    await field(page, 'Description (English version)').fill('Typed description');
    // Another user locks it (cm:lockable joins the aspects, so the form model is read again).
    Object.assign(node(s, 'ldoc'), { locked: true, lockOwner: 'carl' });
    const lockable = page.waitForRequest((r) => r.url().includes('/aspects/cm%3Alockable') || r.url().includes('/aspects/cm:lockable'));
    await save(page).click();
    await lockable;
    await expect(form(page).getByRole('alert')).toHaveText('“case.txt” is now locked, so the changes cannot be saved. Your values are still here to copy; Cancel closes the form.');
    await expect(field(page, 'Short code')).toHaveValue('typed');
    await expect(field(page, 'Description (English version)')).toHaveValue('Typed description');
    await expect(save(page)).toHaveCount(0);
    expect(puts(s)).toHaveLength(1);
    expect(node(s, 'ldoc').props!['loftux:shortCode']).toBe('abcd');
    await form(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(form(page)).toHaveCount(0);
    await expect(editButton(page)).toHaveCount(0);
  });

  test('the form model failing to load drops the typed values: the item selected again shows no form', async ({ page }) => {
    const s = await open(page, '/browse/beta?sel=ldoc');
    await startEditing(page);
    await field(page, 'Short code').fill('typed');
    // Another user locks it (cm:lockable joins the aspects) and its definition cannot be read.
    Object.assign(node(s, 'ldoc'), { locked: true, lockOwner: 'carl' });
    const lockable = /\/aspects\/cm(%3A|:)lockable/;
    await page.route(lockable, (route) => route.fulfill({ status: 500, json: { error: { statusCode: 500 } } }));
    await save(page).click();
    await expect(tabPanel(page).getByText('The property definitions could not be loaded. Try again later.')).toBeVisible();
    await expect(form(page)).toHaveCount(0);
    await page.unroute(lockable);
    // Away and back (the model is read again): no form, no typed value, no question.
    for (const to of ['/browse/beta', '/browse/beta?sel=ldoc']) {
      await page.evaluate((url) => {
        history.pushState(history.state, '', url);
        dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
      }, to);
    }
    // The facts, then the model's groups (shown or as a form).
    await expect(tabPanel(page).locator('.prop-group').nth(1)).toBeVisible();
    await expect(form(page)).toHaveCount(0);
    await expect(tabPanel(page)).not.toContainText('typed');
    await expect(dialog(page)).toHaveCount(0);
  });

  test('a lost answer that adds an aspect (cm:titled) keeps the form, the values and the message', async ({ page }) => {
    const bare = nodes().map((n) => (n.id === 'ldoc' ? { ...n, title: undefined, description: undefined, ml: {} } : n));
    const s = await open(page, '/browse/beta?sel=ldoc', { extraNodes: bare, propertyAnswers: [{ status: 504, applied: true }] });
    await startEditing(page);
    await field(page, 'Title (English version)').fill('New title');
    await field(page, 'Short code').fill('lost');
    const titled = page.waitForRequest((r) => r.method() === 'GET' && /\/nodes\/ldoc\?/.test(r.url()));
    await save(page).click();
    await titled;
    await expect(form(page).getByRole('alert')).toHaveText(/may or may not have been saved/);
    expect(node(s, 'ldoc').title).toBe('New title');
    await expect(field(page, 'Title (English version)')).toHaveValue('New title');
    await expect(field(page, 'Short code')).toHaveValue('lost');
    await expect(form(page).getByRole('alert')).toHaveText(/may or may not have been saved/);
  });

  /** Another user removes loftux:measures, and with it its values (as ACS 26.1). */
  const removeMeasures = (s: MockState) => {
    const n = node(s, 'ldoc');
    n.aspects = n.aspects!.filter((a) => a !== 'loftux:measures');
    for (const p of ['loftux:fileSizeBytes', 'loftux:pageCount', 'loftux:rating', 'loftux:budget']) delete n.props![p];
  };
  const removedAlert = (page: Page) => form(page).getByRole('alert').filter({ hasText: 'no longer on' });

  test('an aspect removed while a save gets no answer: its typed values are listed to copy, not sent, and the notice names them', async ({ page }) => {
    const s = await open(page, '/browse/beta?sel=ldoc', { propertyAnswers: [{ status: 504 }] });
    await startEditing(page);
    await field(page, 'Page count').fill('13');
    await field(page, 'Rating').fill('3,5');
    await field(page, 'Short code').fill('kept');
    // Removed after the read before saving, while the save is under way.
    let first = true;
    await page.route('**/nodes/ldoc?*', async (route) => {
      if (route.request().method() === 'PUT' && first) {
        first = false;
        removeMeasures(s);
      }
      await route.fallback();
    });
    const reread = page.waitForRequest((r) => r.method() === 'GET' && /\/nodes\/ldoc\?/.test(r.url()) && !first);
    await save(page).click();
    await reread;
    await expect(removedAlert(page)).toContainText('These fields are no longer on “case.txt”, so their values cannot be saved.');
    expect(await pairs(removedAlert(page).locator('dl'))).toEqual(['Page count: 13', 'Rating: 3,5']);
    await expect(field(page, 'Page count')).toHaveCount(0);
    await expect(field(page, 'Short code')).toHaveValue('kept');
    await save(page).click();
    await expect(form(page)).toHaveCount(0);
    expect(puts(s)).toEqual([
      { properties: { 'loftux:pageCount': 13, 'loftux:rating': 3.5, 'loftux:shortCode': 'kept' } },
      { properties: { 'loftux:shortCode': 'kept' } },
    ]);
    await expect(notices(page).getByRole('status').last()).toHaveText(
      'The properties of “case.txt” were saved, except Page count, Rating: those fields are no longer on the item.',
    );
    expect(node(s, 'ldoc').aspects).not.toContain('loftux:measures');
  });

  test('an aspect removed before Save, with no read in between: the node is read first, its values are not sent, the aspect stays removed', async ({ page }) => {
    const s = await open(page, '/browse/beta?sel=ldoc');
    await startEditing(page);
    await field(page, 'Page count').fill('13');
    removeMeasures(s);
    const requests: string[] = [];
    page.on('request', (r) => /\/nodes\/ldoc\?/.test(r.url()) && requests.push(r.method()));
    // Nothing else changed: nothing is sent, the form stays with the value to copy.
    await save(page).click();
    await expect(removedAlert(page)).toBeVisible();
    expect(await pairs(removedAlert(page).locator('dl'))).toEqual(['Page count: 13']);
    await expect(form(page)).toBeVisible();
    expect(requests[0]).toBe('GET');
    expect(puts(s)).toEqual([]);
    await field(page, 'Short code').fill('kept');
    await save(page).click();
    await expect(form(page)).toHaveCount(0);
    expect(puts(s)).toEqual([{ properties: { 'loftux:shortCode': 'kept' } }]);
    expect(requests.filter((m) => m === 'PUT')).toHaveLength(1);
    // Read again right before the PUT.
    expect(requests[requests.indexOf('PUT') - 1]).toBe('GET');
    expect(node(s, 'ldoc').aspects).not.toContain('loftux:measures');
    expect(node(s, 'ldoc').props!['loftux:pageCount']).toBeUndefined();
    await expect(notices(page).getByRole('status').last()).toHaveText(
      'The properties of “case.txt” were saved, except Page count: those fields are no longer on the item.',
    );
  });

  test('the read before saving fails: no answer sends nothing and keeps the form; gone is said as for a save', async ({ page }) => {
    const s = await open(page, '/browse/beta?sel=ldoc');
    await startEditing(page);
    await field(page, 'Short code').fill('typed');
    const answers = [503, 404];
    await page.route('**/nodes/ldoc?*', (route) => {
      if (route.request().method() !== 'GET' || !answers.length) return route.fallback();
      const status = answers.shift()!;
      return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error: { statusCode: status, briefSummary: 'mock' } }) });
    });
    await save(page).click();
    await expect(form(page).getByRole('alert')).toHaveText('The changes could not be saved: the repository did not answer, and nothing was sent. Try again.');
    await expect(field(page, 'Short code')).toHaveValue('typed');
    await save(page).click();
    await expect(form(page).getByRole('alert')).toHaveText('“case.txt” no longer exists. The view has been updated.');
    expect(puts(s)).toEqual([]);
  });

  test('a stored value the constraints no longer accept does not block saving another field; mandatory still does', async ({ page }) => {
    const legacy = nodes().map((n) => (n.id === 'ldoc' ? { ...n, props: { ...n.props, 'loftux:refNumber': 'legacy-1', 'loftux:shortCode': 'x' } } : n));
    const s = await open(page, '/browse/beta?sel=ldoc', { extraNodes: legacy });
    await startEditing(page);
    await field(page, 'Page count').fill('14');
    await save(page).click();
    await expect(form(page)).toHaveCount(0);
    expect(puts(s)).toEqual([{ properties: { 'loftux:pageCount': 14 } }]);
    // Changing the legacy value checks it; emptying a mandatory one is refused.
    await startEditing(page);
    await field(page, 'Reference number').fill('legacy-2');
    await save(page).click();
    await describedAs(field(page, 'Reference number'), 'The value does not have the expected format');
    await field(page, 'Reference number').fill('');
    await save(page).click();
    await describedAs(field(page, 'Reference number'), 'Fill in this field.');
    expect(puts(s)).toHaveLength(1);
  });

  test('a d:int beyond 32 bits is refused at the field', async ({ page }) => {
    const s = await open(page, '/browse/beta?sel=ldoc');
    await startEditing(page);
    await field(page, 'Page count').fill('3000000000');
    await save(page).click();
    await describedAs(field(page, 'Page count'), 'Enter a value from -2147483648 to 2147483647.');
    expect(puts(s)).toEqual([]);
  });
});

test.describe('unsaved changes', () => {
  test('navigating away asks; Keep editing stays, Discard goes', async ({ page }) => {
    await open(page, '/browse/beta?sel=ldoc');
    await startEditing(page);
    await field(page, 'Short code').fill('dirty');
    const crumb = page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Demo Site' });
    await crumb.click();
    await expect(dialog(page)).toContainText('Your changes to the properties of “case.txt” have not been saved.');
    await dialog(page).getByRole('button', { name: 'Keep editing' }).click();
    await expect(page).toHaveURL(/\/browse\/beta\?sel=ldoc$/);
    await expect(field(page, 'Short code')).toHaveValue('dirty');

    await page.getByRole('row', { name: /case\.txt/ }).click(); // the same item: no question
    await expect(dialog(page)).toHaveCount(0);
    await crumb.click();
    await dialog(page).getByRole('button', { name: 'Discard changes' }).click();
    await expect(page).toHaveURL(/\/browse\/lib$/);
    await expect(form(page)).toHaveCount(0);
  });

  test('another tab and back keeps the form and its values (browse panel); Back from another tab still asks', async ({ page }) => {
    await open(page, '/browse/lib?sel=report');
    await page.getByRole('main').getByRole('region', { name: /^Folders/ }).getByRole('link', { name: 'Beta', exact: true }).click();
    await page.getByRole('row', { name: /case\.txt/ }).click();
    await expect(page).toHaveURL(/\/browse\/beta\?sel=ldoc$/);
    await startEditing(page);
    await field(page, 'Short code').fill('dirty');
    await details(page).getByRole('tab', { name: 'Versions' }).click();
    await expect(details(page).getByRole('tab', { name: 'Versions', selected: true })).toBeVisible();
    // Kept, but out of sight and out of reach.
    await expect(form(page)).toHaveCount(0);
    expect((await axe(page)).violations).toEqual([]);
    await page.goBack();
    await expect(dialog(page)).toContainText('Your changes to the properties of “case.txt” have not been saved.');
    await dialog(page).getByRole('button', { name: 'Keep editing' }).click();
    await expect(page).toHaveURL(/\/browse\/beta\?sel=ldoc$/);
    await details(page).getByRole('tab', { name: 'Properties' }).click();
    await expect(field(page, 'Short code')).toHaveValue('dirty');
  });

  test('another tab and back keeps the form and its values (document page)', async ({ page }) => {
    await open(page, '/document/ldoc');
    await startEditing(page);
    await field(page, 'Short code').fill('dirty');
    await details(page).getByRole('tab', { name: /^Comments/ }).click();
    await expect(form(page)).toHaveCount(0);
    await details(page).getByRole('tab', { name: 'Properties' }).click();
    await expect(field(page, 'Short code')).toHaveValue('dirty');
  });

  test('hiding the panel asks; without changes nothing is asked', async ({ page }) => {
    await open(page, '/browse/beta?sel=ldoc');
    await startEditing(page);
    const hide = page.getByRole('button', { name: 'Hide Details' });
    await hide.click();
    await expect(details(page).getByRole('button', { name: 'Show Details' })).toBeVisible();
    await details(page).getByRole('button', { name: 'Show Details' }).click();
    await startEditing(page);
    await field(page, 'Short code').fill('dirty');
    await page.getByRole('button', { name: 'Hide Details' }).click();
    await dialog(page).getByRole('button', { name: 'Keep editing' }).click();
    await expect(field(page, 'Short code')).toHaveValue('dirty');
    await page.getByRole('button', { name: 'Hide Details' }).click();
    await dialog(page).getByRole('button', { name: 'Discard changes' }).click();
    await expect(details(page).getByRole('button', { name: 'Show Details' })).toBeVisible();
  });
});

test.describe('unsaved changes: browser and header', () => {
  const historyLength = (page: Page) => page.evaluate(() => window.history.length);
  const patched = (page: Page) => page.evaluate(() => Object.hasOwn(window.history, 'pushState') || Object.hasOwn(window.history, 'replaceState'));
  const folderLink = (page: Page, name: string) => page.getByRole('main').getByRole('region', { name: /^Folders/ }).getByRole('link', { name, exact: true });

  test('Back and Forward ask; staying keeps the URL and the history as they were', async ({ page }) => {
    await open(page, '/browse/lib?sel=report');
    await folderLink(page, 'Beta').click();
    await page.getByRole('row', { name: /case\.txt/ }).click();
    await expect(page).toHaveURL(/\/browse\/beta\?sel=ldoc$/);
    await startEditing(page);
    await field(page, 'Short code').fill('dirty');
    const length = await historyLength(page);

    await page.goBack();
    await expect(dialog(page)).toContainText('Your changes to the properties of “case.txt” have not been saved.');
    await expect(page).toHaveURL(/\/browse\/beta\?sel=ldoc$/);
    await dialog(page).getByRole('button', { name: 'Keep editing' }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/browse\/beta\?sel=ldoc$/);
    expect(await historyLength(page)).toBe(length);
    await expect(field(page, 'Short code')).toHaveValue('dirty');

    await page.goBack();
    await dialog(page).getByRole('button', { name: 'Discard changes' }).click();
    await expect(page).toHaveURL(/\/browse\/lib\?sel=report$/);
    await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText('Demo Site');
    expect(await historyLength(page)).toBe(length);
    // The form is gone, and so is the guard.
    expect(await patched(page)).toBe(false);

    // Forward, from a dirty form on the earlier page.
    await startEditing(page);
    await field(page, 'Title (English version)').fill('dirty');
    await page.goForward();
    await expect(dialog(page)).toBeVisible();
    await dialog(page).getByRole('button', { name: 'Keep editing' }).click();
    await expect(page).toHaveURL(/\/browse\/lib\?sel=report$/);
    expect(await historyLength(page)).toBe(length);
    await expect(field(page, 'Title (English version)')).toHaveValue('dirty');
    await page.goForward();
    await dialog(page).getByRole('button', { name: 'Discard changes' }).click();
    await expect(page).toHaveURL(/\/browse\/beta\?sel=ldoc$/);
    await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText('Beta');
    expect(await historyLength(page)).toBe(length);
  });

  test('Back pressed again while the question is open is undone: Keep editing stays, Discard goes one step back', async ({ page }) => {
    const position = () => page.evaluate(() => (window.history.state as { idx?: number } | null)?.idx);
    await open(page, '/browse/lib?sel=report');
    await folderLink(page, 'Beta').click();
    await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Demo Site' }).click();
    await expect(page).toHaveURL(/\/browse\/lib$/);
    await folderLink(page, 'Beta').click();
    await page.getByRole('row', { name: /case\.txt/ }).click();
    await expect(page).toHaveURL(/\/browse\/beta\?sel=ldoc$/);
    await startEditing(page);
    await field(page, 'Short code').fill('dirty');
    const length = await historyLength(page);
    const at = await position(page);
    expect(at).toEqual(expect.any(Number));

    for (const discard of [false, true]) {
      await page.goBack();
      await expect(dialog(page)).toBeVisible();
      await page.goBack();
      await expect(dialog(page)).toHaveCount(1);
      await expect.poll(position).toBe(at);
      await dialog(page).getByRole('button', { name: discard ? 'Discard changes' : 'Keep editing' }).click();
      await expect(dialog(page)).toHaveCount(0);
      await expect.poll(position).toBe(discard ? at! - 1 : at);
      // Nothing more follows.
      await page.waitForTimeout(500);
      expect(await position(page)).toBe(discard ? at! - 1 : at);
      await expect(page).toHaveURL(discard ? /\/browse\/lib$/ : /\/browse\/beta\?sel=ldoc$/);
      expect(await historyLength(page)).toBe(length);
    }
    await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText('Demo Site');
    expect(await patched(page)).toBe(false);
  });

  test('switching the language asks; staying keeps the language and the values', async ({ page }) => {
    await open(page, '/browse/beta?sel=ldoc');
    await startEditing(page);
    await field(page, 'Title (English version)').fill('dirty');
    await setLanguage(page, 'Svenska');
    await dialog(page).getByRole('button', { name: 'Keep editing' }).click();
    // Declined: the (three-language) dropdown shows the still-current language again.
    await expect(page.getByRole('combobox', { name: 'Language' })).toHaveValue('en');
    await expect(field(page, 'Title (English version)')).toHaveValue('dirty');
    await setLanguage(page, 'Svenska');
    await dialog(page).getByRole('button', { name: 'Discard changes' }).click();
    await expect(page.getByRole('combobox', { name: 'Språk' })).toHaveValue('sv');
    await expect(form(page)).toHaveCount(0);
    await expect(editButton(page)).toHaveText('Redigera egenskaper');
  });

  test('logging out asks; staying keeps the session and the values', async ({ page }) => {
    await open(page, '/browse/beta?sel=ldoc');
    await startEditing(page);
    await field(page, 'Short code').fill('dirty');
    const logout = page.getByRole('banner').getByRole('button', { name: 'Log out' });
    await logout.click();
    await dialog(page).getByRole('button', { name: 'Keep editing' }).click();
    await expect(field(page, 'Short code')).toHaveValue('dirty');
    await expect(logout).toBeVisible();
    await logout.click();
    await dialog(page).getByRole('button', { name: 'Discard changes' }).click();
    await expect(page.getByRole('button', { name: /^(Sign in|Log in)$/ })).toBeVisible();
  });

  test('reloading or closing the tab gets the browser question while there are changes, and not after', async ({ page }) => {
    await open(page, '/browse/beta?sel=ldoc');
    const dialogs: string[] = [];
    page.on('dialog', (d) => {
      dialogs.push(d.type());
      void d.dismiss();
    });
    await startEditing(page);
    expect(await patched(page)).toBe(false);
    await field(page, 'Short code').fill('dirty');
    expect(await patched(page)).toBe(true);
    await page.close({ runBeforeUnload: true });
    await expect.poll(() => dialogs).toEqual(['beforeunload']);
    await expect(field(page, 'Short code')).toHaveValue('dirty');
    await form(page).getByRole('button', { name: 'Cancel' }).click();
    expect(await patched(page)).toBe(false);
    await page.close({ runBeforeUnload: true });
    await expect.poll(() => page.isClosed()).toBe(true);
    expect(dialogs).toEqual(['beforeunload']);
  });
});

test('keyboard only: open the form, change a value, save', async ({ page }) => {
  const s = await open(page, '/browse/beta?sel=ldoc');
  await editButton(page).focus();
  await page.keyboard.press('Enter');
  await expect(field(page, 'Name')).toBeFocused();
  for (let i = 0; i < 40 && !(await field(page, 'Reference number').evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('KEY-2026-123');
  for (let i = 0; i < 80 && !(await save(page).evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab');
  await expect(save(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(form(page)).toHaveCount(0);
  await expect(editButton(page)).toBeFocused();
  expect(puts(s)).toEqual([{ properties: { 'loftux:refNumber': 'KEY-2026-123' } }]);
});

test.describe('focus ring', () => {
  /** The elements from `el` up to the details panel that draw an outline. */
  const ringed = (el: Locator) => el.evaluate((start) => {
    const found: string[] = [];
    for (let e: Element | null = start; e && e.tagName !== 'ASIDE'; e = e.parentElement) {
      const c = getComputedStyle(e);
      if (c.outlineStyle !== 'none' && parseFloat(c.outlineWidth) > 0) found.push(e === start ? 'self' : `${e.tagName.toLowerCase()}.${e.className}`);
    }
    return found;
  });

  test('Tab between the fields of the form rings only the field, not the tab panel or the tabs around it', async ({ page }) => {
    await open(page, '/browse/beta?sel=ldoc');
    await editButton(page).focus();
    await page.keyboard.press('Enter');
    await expect(field(page, 'Name')).toBeFocused();
    const title = field(page, 'Title (English version)');
    for (let i = 0; i < 5 && !(await title.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab');
    await expect(title).toBeFocused();
    expect(await ringed(title)).toEqual(['self']);
    expect(await tabPanel(page).evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('none');
  });

  test('a tab panel with nothing to tab to gets the ring itself when reached by keyboard', async ({ page }) => {
    await mockBackend(page, { expired: false });
    await page.goto('/browse/lib?sel=budget');
    await signIn(page, 'rita');
    const comments = details(page).getByRole('tab', { name: /^Comments/ });
    await comments.click();
    await expect(tabPanel(page)).toContainText('You may read the comments but not add any.');
    await expect(tabPanel(page)).toHaveAttribute('tabindex', '0');
    await page.keyboard.press('Tab');
    await expect(tabPanel(page)).toBeFocused();
    expect(await ringed(tabPanel(page))).toEqual(['self']);
  });
});

test.describe('axe', () => {
  for (const language of ['en', 'sv']) {
    test(`view and edit, with errors, document and folder (${language})`, async ({ page }) => {
      await open(page, '/browse/beta?sel=ldoc', {}, TEST_FORMS);
      if (language === 'sv') await setLanguage(page, 'Svenska');
      await expect(editButton(page)).toBeVisible();
      expect((await axe(page)).violations).toEqual([]);
      await startEditing(page);
      expect((await axe(page)).violations).toEqual([]);
      await field(page, language === 'en' ? 'Reference number' : 'Referensnummer').fill('');
      await save(page).click();
      await expect(form(page).locator('[aria-invalid="true"]').first()).toBeFocused();
      expect((await axe(page)).violations).toEqual([]);
      await form(page).getByRole('button', { name: /^(Cancel|Avbryt)$/ }).click();

      await page.goto('/browse/beta?sel=lcase');
      await expect(editButton(page)).toBeVisible();
      expect((await axe(page)).violations).toEqual([]);
      await startEditing(page);
      await field(page, language === 'en' ? 'Case number' : 'Ärendenummer').fill('26-1');
      await save(page).click();
      await expect(form(page).locator('[aria-invalid="true"]')).toBeFocused();
      expect((await axe(page)).violations).toEqual([]);
    });
  }
});
