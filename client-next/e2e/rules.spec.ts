import { expect, test, type Locator, type Page } from '@playwright/test';
import { axe, dir, login, type MockNode, type MockRule, type MockState, setLanguage } from './helpers';

// The Rules tab, the rule dialog and the rule indicator of folder listings, against the rule web-script mock.

const VERSION: MockRule = {
  id: 'rule-version', title: 'Version new files', description: 'Every new file gets versions', ruleType: ['inbound'], applyToChildren: true,
  conditions: [{ name: 'compare-mime-type', invert: true, params: { value: 'application/pdf' } }],
  actions: [{ name: 'add-features', params: { 'aspect-name': 'cm:versionable' } }],
};
const EXTRACT: MockRule = {
  id: 'rule-extract', title: 'Extract metadata', ruleType: ['update'], disabled: true, executeAsynchronously: true,
  actions: [{ name: 'extract-metadata' }],
};
const ARCHIVE: MockRule = { id: 'rule-archive', title: 'Move to archive', ruleType: ['outbound'], actions: [{ name: 'move', params: { 'destination-folder': 'workspace://SpacesStore/r-src' } }] };
const TAG: MockRule = { id: 'rule-tag', title: 'Tag reports', ruleType: ['inbound', 'update'], actions: [{ name: 'custom-action' }] };
const LONE: MockRule = { id: 'rule-lone', title: 'Lone rule', ruleType: ['inbound'] };
// As the repository answers it, with what the dialog does not show: ids and urls, a hidden parameter, a step of a
// definition the client does not know, a compensating action and a key of its own.
const STORED = {
  id: 'rule-stored', title: 'Stored rule', description: 'Kept as is', ruleType: ['inbound'], applyToChildren: false, executeAsynchronously: false, disabled: false,
  futureKey: { kept: true },
  action: {
    id: 'stored-action', actionDefinitionName: 'composite-action', executeAsync: false, url: 'stored-action-url',
    compensatingAction: { id: 'stored-comp', actionDefinitionName: 'script', parameterValues: { 'script-ref': 'workspace://SpacesStore/s-1', actionContext: 'rule' } },
    conditions: [{ id: 'stored-c0', conditionDefinitionName: 'no-condition', invertCondition: false, url: 'stored-c0-url' }],
    actions: [
      { id: 'stored-a0', actionDefinitionName: 'add-features', parameterValues: { 'aspect-name': 'cm:versionable', actionContext: 'rule', hidden: 'kept' }, executeAsync: false, url: 'stored-a0-url' },
      { id: 'stored-a1', actionDefinitionName: 'plugin-only', parameterValues: { level: 3 }, executeAsync: false, url: 'stored-a1-url' },
      { id: 'stored-a2', actionDefinitionName: 'copy', parameterValues: { 'destination-folder': 'workspace://SpacesStore/r-src' }, executeAsync: false, url: 'stored-a2-url' },
    ],
  },
};
/** What goes back to the repository: the rule as read, without the actionContext it adds to each action (and refuses back). */
const SENT = {
  ...STORED,
  owningNode: { nodeRef: 'workspace://SpacesStore/r-edit', name: 'Editable' }, url: '/api/node/workspace/SpacesStore/r-edit/ruleset/rules/rule-stored',
  action: {
    ...STORED.action,
    compensatingAction: { ...STORED.action.compensatingAction, parameterValues: { 'script-ref': 'workspace://SpacesStore/s-1' } },
    actions: [{ ...STORED.action.actions[0], parameterValues: { 'aspect-name': 'cm:versionable', hidden: 'kept' } }, ...STORED.action.actions.slice(1)],
  },
};
const STORED_RULE: MockRule = { id: 'rule-stored', title: 'Stored rule', description: 'Kept as is', ruleType: ['inbound'], raw: STORED };

// Rules Top applies "Version new files" to its subfolders: Sub inherits it, Own has a rule too, Ignoring has its own
// but ignores inherited ones, Linked uses the rules of Rule Source (and inherits). Plain has nothing.
const NODES: MockNode[] = [
  dir('r-top', 'Rules Top', 'lib'),
  dir('r-sub', 'Sub', 'r-top'),
  dir('r-own', 'Own', 'r-top'),
  { ...dir('r-ign', 'Ignoring', 'r-top'), aspects: ['rule:ignoreInheritedRules'] },
  dir('r-linked', 'Linked', 'r-top'),
  dir('r-src', 'Rule Source', 'lib'),
  dir('r-empty', 'Plain', 'lib'),
  dir('r-edit', 'Editable', 'lib'),
];
const state = (extra: Partial<MockState> = {}): MockState => ({
  expired: false, extraNodes: NODES,
  rules: { 'r-top': [VERSION, EXTRACT], 'r-own': [TAG], 'r-ign': [LONE], 'r-src': [ARCHIVE], 'r-edit': [{ ...STORED_RULE }] },
  ruleLinks: { 'r-linked': 'r-src' },
  ...extra,
});

const details = (page: Page) => page.getByRole('complementary');
const tab = (page: Page) => details(page).getByRole('tab', { name: /^(Rules|Regler)$/ });
const panel = (page: Page) => details(page).getByRole('tabpanel');
const own = (page: Page) => panel(page).getByRole('list', { name: 'Set on this folder' });
const inherited = (page: Page) => panel(page).getByRole('list', { name: 'Inherited' });
const inheritSwitch = (page: Page) => panel(page).getByRole('switch', { name: 'Inherit rules from parent folders' });
const main = (page: Page) => page.getByRole('main');
const tile = (page: Page, name: string) => main(page).locator('.folder-grid > li').filter({ has: page.getByRole('link', { name: new RegExp(`^${name}`) }) });
const dialog = (page: Page) => page.getByRole('dialog').last();
const notices = (page: Page) => page.getByRole('region', { name: /^(Notifications|Aviseringar)$/ });
const row = (page: Page, name: string) => dialog(page).getByRole('group', { name });
// The combo box's list (the type selects have options of their own).
const choices = (page: Page) => page.locator('.combo-popover').getByRole('option');
/** Types into a combo box once the dialog has scrolled it into view (a scroll closes its list and reverts what was typed). */
async function inView(page: Page, target: Locator) {
  await target.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}
async function typeInto(page: Page, box: Locator, text: string) {
  await inView(page, box);
  await box.fill(text);
}
/** Opens a combo box's whole list with its button (in view first, for the same reason). */
async function showChoices(page: Page, where: Locator, label: string) {
  const button = where.getByRole('button', { name: `Show choices for ${label}` });
  await inView(page, button);
  await button.click();
}
const ruleWrites = (s: MockState) => s.writes!.filter((w) => w.path.includes('/ruleset/rules'));
const folderRow = (page: Page, name: string) => main(page).getByRole('table', { name: 'Folders' }).getByRole('row').filter({ has: page.getByRole('link', { name, exact: true }) });

async function openTab(page: Page, path: string, s = state()) {
  await login(page, s, path);
  await tab(page).click();
  return s;
}

test('own rules: when they run, a Disabled mark, conditions and actions from the rule, and no inherited ones', async ({ page }) => {
  await openTab(page, '/browse/r-top');
  await expect(details(page).getByRole('tab')).toHaveText(['Properties', 'Permissions', 'Rules', 'Comments (0)']);
  const rules = own(page).getByRole('listitem').filter({ has: page.locator('.rule-title') });
  await expect(rules).toHaveCount(2);
  const version = rules.filter({ hasText: 'Version new files' });
  await expect(version).toContainText('Every new file gets versions');
  await expect(version.locator('dl')).toHaveText(
    'Runs whenitems are created or enter this folderConditionsNot: Content of mimetype: application/pdfActionsAdd aspect: cm:versionable'
    + 'Applies to subfoldersYesRuns in the backgroundNo',
  );
  await expect(version).not.toContainText('Disabled');
  const extract = rules.filter({ hasText: 'Extract metadata' });
  await expect(extract.locator('.rule-disabled')).toHaveText('Disabled');
  // No condition set: the repository's "All Items"; no parameters: the label alone.
  await expect(extract.locator('dl')).toHaveText(
    'Runs whenitems are updatedConditionsAll ItemsActionsExtract common metadata fieldsApplies to subfoldersNoRuns in the backgroundYes',
  );
  await expect(panel(page).getByText('No rules are inherited.')).toBeVisible();
  expect((await axe(page)).violations).toEqual([]);
});

test('inherited rules in their own group, each linking to the folder it is set on; unknown definitions show their names', async ({ page }) => {
  await openTab(page, '/browse/r-top?sel=r-own');
  await expect(own(page).getByRole('listitem').filter({ has: page.locator('.rule-title') })).toHaveCount(1);
  const tag = own(page).locator('.rule');
  await expect(tag).toContainText('Runs whenitems are created or enter this folder; items are updated');
  await expect(tag.locator('dl')).toContainText('Actionscustom-action');
  const item = inherited(page).locator('.rule');
  // Only the rule Rules Top applies to subfolders.
  await expect(item).toHaveCount(1);
  await expect(item.locator('.rule-title')).toHaveText('Version new files');
  // The folder's own rule can be changed; an inherited one only on the folder it is set on.
  await expect(tag.getByRole('button')).toHaveText(['Edit', 'Disable', 'Delete']);
  await expect(item.getByRole('button')).toHaveCount(0);
  await item.getByRole('link', { name: 'Rules Top' }).click();
  await expect(page).toHaveURL(/\/browse\/r-top$/);
});

test('a linked folder names the folder whose rules it uses; those rules are read from that folder', async ({ page }) => {
  const s = await openTab(page, '/browse/r-top?sel=r-linked');
  await expect(panel(page).getByText('This folder uses the rules of')).toBeVisible();
  await expect(panel(page).getByRole('link', { name: 'Rule Source' })).toHaveAttribute('href', '/browse/r-src');
  const rules = panel(page).getByRole('list', { name: 'Rules of the linked folder' });
  await expect(rules.locator('.rule-title')).toHaveText(['Move to archive']);
  await expect(rules.locator('dl')).toContainText('Runs whenitems are deleted or leave this folder');
  // A folder parameter shows the folder's name.
  await expect(rules.locator('dl')).toContainText('Move: Rule Source');
  expect(s.ruleRequests).toContain('/repository/s/api/node/workspace/SpacesStore/r-src/ruleset/rules/rule-archive');
  // Linked rules are changed on the folder they belong to.
  await expect(panel(page).getByRole('button', { name: /rule/ })).toHaveCount(0);
  expect((await axe(page)).violations).toEqual([]);
});

test('a folder without rules says so; Swedish texts', async ({ page }) => {
  await openTab(page, '/browse/lib?sel=r-empty');
  await expect(panel(page).getByText('This folder has no rules.')).toBeVisible();
  await expect(panel(page).getByText('No rules are inherited.')).toBeVisible();
  await setLanguage(page, 'Svenska');
  await expect(tab(page)).toHaveText('Regler');
  await tab(page).click();
  await expect(panel(page).getByText('Mappen har inga regler.')).toBeVisible();
  await expect(panel(page).getByRole('switch', { name: 'Ärv regler från överordnade mappar' })).toBeChecked();
});

test('the inherit switch adds and removes rule:ignoreInheritedRules; focus stays on it; the listing follows', async ({ page }) => {
  const s = await openTab(page, '/browse/r-top?sel=r-sub');
  await page.getByRole('button', { name: 'Folder list' }).click();
  await expect(folderRow(page, 'Sub').locator('.indicator')).toHaveAttribute('title', 'Inherits rules');
  await expect(inheritSwitch(page)).toBeChecked();
  await expect(inherited(page).locator('.rule-title')).toHaveText(['Version new files']);
  await inheritSwitch(page).focus();
  await page.keyboard.press('Space');
  await expect(inheritSwitch(page)).not.toBeChecked();
  await expect(inheritSwitch(page)).toBeFocused();
  await expect(inherited(page)).toHaveCount(0);
  const puts = s.writes!.filter((w) => w.method === 'PUT' && w.path.endsWith('/nodes/r-sub')).map((w) => JSON.parse(w.body!).aspectNames as string[]);
  expect(puts.at(-1)).toContain('rule:ignoreInheritedRules');
  await expect(folderRow(page, 'Sub').locator('.indicator')).toHaveCount(0);
  await page.keyboard.press('Space');
  await expect(inheritSwitch(page)).toBeChecked();
  await expect(inheritSwitch(page)).toBeFocused();
  await expect(inherited(page).locator('.rule-title')).toHaveText(['Version new files']);
  const last = JSON.parse(s.writes!.filter((w) => w.path.endsWith('/nodes/r-sub')).at(-1)!.body!).aspectNames as string[];
  expect(last).not.toContain('rule:ignoreInheritedRules');
  await expect(folderRow(page, 'Sub').locator('.indicator')).toHaveAttribute('title', 'Inherits rules');
  expect((await axe(page)).violations).toEqual([]);
});

test('without update on the folder the inheritance is told, not offered', async ({ page }) => {
  await openTab(page, '/browse/r-top?sel=r-ign', state({ ops: { 'r-ign': ['create'] } }));
  await expect(panel(page).getByRole('switch')).toHaveCount(0);
  await expect(panel(page).getByText('Does not inherit rules from parent folders.')).toBeVisible();
  // It inherits nothing: no inherited group.
  await expect(inherited(page)).toHaveCount(0);
  await expect(own(page).locator('.rule-title')).toHaveText(['Lone rule']);
  // Nor are rules offered for change without updatePermissions.
  await expect(panel(page).getByRole('button')).toHaveCount(0);
});

test('indicators in grid and list: own, inherited, both, none; one inherited-rules request for the listing', async ({ page }) => {
  const s = state();
  await login(page, s, '/browse/r-top');
  const states = { Ignoring: 'Has rules', Linked: 'Has rules and inherits rules', Own: 'Has rules and inherits rules', Sub: 'Inherits rules' };
  for (const [name, label] of Object.entries(states)) {
    await expect(tile(page, name).locator('.indicator')).toHaveAttribute('title', label);
    // The text alternative is part of the tile's link.
    await expect(tile(page, name).getByRole('link')).toHaveAccessibleName(`${name} ${label}`);
  }
  await page.getByRole('button', { name: 'Folder list' }).click();
  const table = main(page).getByRole('table', { name: 'Folders' });
  await expect(table.getByRole('columnheader')).toHaveText(['Select', 'Type', 'Status', 'Name', 'Modified', 'Actions']);
  for (const [name, label] of Object.entries(states)) await expect(folderRow(page, name).getByText(label)).toBeAttached();
  // Asked for the first folder that does not ignore inherited rules, once for all.
  expect(s.ruleRequests!.filter((p) => p.endsWith('/inheritedrules'))).toEqual(['/repository/s/api/node/workspace/SpacesStore/r-linked/ruleset/inheritedrules']);
  expect((await axe(page)).violations).toEqual([]);

  // In the library nothing is inherited: only the folders with rules of their own show one.
  await page.goto('/browse/lib');
  await expect(folderRow(page, 'Rules Top').locator('.indicator')).toHaveAttribute('title', 'Has rules');
  await expect(folderRow(page, 'Rule Source').locator('.indicator')).toHaveAttribute('title', 'Has rules');
  await expect(folderRow(page, 'Plain').locator('.indicator')).toHaveCount(0);
});

test('no inherited-rules request when every listed folder ignores inherited rules', async ({ page }) => {
  const s = state({ extraNodes: [...NODES, { ...dir('r-solo', 'Solo', 'r-empty'), aspects: ['rule:ignoreInheritedRules'] }] });
  await login(page, s, '/browse/r-empty');
  await expect(tile(page, 'Solo')).toBeVisible();
  await expect(tile(page, 'Solo').locator('.indicator')).toHaveCount(0);
  expect(s.ruleRequests!.filter((p) => p.endsWith('/inheritedrules'))).toEqual([]);
});

test('rules off in the config: no tab, no indicator, no rule requests', async ({ page }) => {
  await page.context().route('**/app.config.json', (route) => route.fulfill({ json: { rules: { enabled: false } } }));
  const s = state();
  await login(page, s, '/browse/r-top?sel=r-own');
  await expect(details(page).getByRole('tab')).toHaveText(['Properties', 'Permissions', 'Comments (0)']);
  await expect(tile(page, 'Sub')).toBeVisible();
  await expect(main(page).locator('.indicator')).toHaveCount(0);
  await page.getByRole('button', { name: 'Folder list' }).click();
  await expect(main(page).getByRole('table', { name: 'Folders' }).getByRole('columnheader')).toHaveText(['Select', 'Type', 'Name', 'Modified', 'Actions']);
  // A document library has no tabs, as before.
  await page.goto('/browse/lib');
  await expect(details(page).getByRole('heading', { name: 'Demo Site' })).toBeVisible();
  await expect(details(page).getByRole('tab')).toHaveCount(0);
  expect(s.ruleRequests).toEqual([]);
});

test('new rule: a condition with Not, an aspect from the list, a destination folder; the listing then shows the rule', async ({ page }) => {
  const s = await openTab(page, '/browse/lib?sel=r-empty');
  await page.getByRole('button', { name: 'Folder list' }).click();
  await expect(folderRow(page, 'Plain').locator('.indicator')).toHaveCount(0);
  await panel(page).getByRole('button', { name: 'New rule' }).click();
  await expect(dialog(page)).toHaveAccessibleName('New rule for Plain');
  await expect(dialog(page).getByRole('textbox', { name: 'Title' })).toBeFocused();
  await page.keyboard.type('Version PDFs');
  await expect(dialog(page).getByRole('group', { name: 'Runs when' }).getByRole('checkbox', { name: 'items are created or enter this folder' })).toBeChecked();
  await expect(dialog(page).getByText('No conditions: the rule applies to all items.')).toBeVisible();

  // Added by keyboard: focus goes to the new row's type.
  await dialog(page).getByRole('button', { name: 'Add condition' }).focus();
  await page.keyboard.press('Enter');
  const condition = row(page, 'Condition 1');
  await expect(condition.getByRole('combobox', { name: 'Condition', exact: true })).toBeFocused();
  // "All items" and the composite condition are not a row's choice.
  await expect(condition.getByRole('combobox', { name: 'Condition', exact: true }).locator('option')).toHaveText(['Choose…', 'Content of mimetype', 'Has aspect', 'Property value']);
  await condition.getByRole('combobox', { name: 'Condition', exact: true }).selectOption('compare-mime-type');
  await condition.getByRole('checkbox', { name: 'Not (the condition is false)' }).check();
  // A long list says it shows part of it, only while it is open.
  const more = condition.getByText('Showing 50 of 60: type to narrow the list.');
  await expect(more).toHaveCount(0);
  await showChoices(page, condition, 'Property');
  await expect(choices(page)).toHaveCount(50);
  await expect(more).toBeVisible();
  await expect(condition.getByRole('combobox', { name: 'Property' })).toHaveAccessibleDescription('Showing 50 of 60: type to narrow the list.');
  await choices(page).filter({ hasText: 'Property 7' }).first().click();
  await expect(condition.getByRole('combobox', { name: 'Property' })).toHaveValue('Property 7');
  await expect(more).toHaveCount(0);
  await typeInto(page, condition.getByRole('combobox', { name: 'Value' }), 'pdf');
  await choices(page).filter({ hasText: 'Adobe PDF Document' }).click();
  await expect(condition.getByRole('combobox', { name: 'Value' })).toHaveValue('Adobe PDF Document');

  const action = row(page, 'Action 1');
  await action.getByRole('combobox', { name: 'Action', exact: true }).selectOption('add-features');
  await typeInto(page, action.getByRole('combobox', { name: 'Aspect' }), 'vers');
  await expect(choices(page)).toHaveCount(1);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(action.getByRole('combobox', { name: 'Aspect' })).toHaveValue('Versionable');

  await dialog(page).getByRole('button', { name: 'Add action' }).click();
  const copy = row(page, 'Action 2');
  await expect(copy.getByRole('combobox', { name: 'Action', exact: true })).toBeFocused();
  await copy.getByRole('combobox', { name: 'Action', exact: true }).selectOption('copy');
  await expect(copy.getByText('Nothing chosen')).toBeVisible();
  await copy.getByRole('button', { name: 'Choose Destination folder' }).click();
  await expect(dialog(page)).toHaveAccessibleName('Choose folder: Destination folder');
  await dialog(page).getByRole('tree', { name: 'Folders' }).getByRole('treeitem', { name: 'Rule Source' }).click();
  await dialog(page).getByRole('button', { name: 'Choose' }).click();
  await expect(dialog(page)).toHaveAccessibleName('New rule for Plain');
  await expect(copy.getByText('Rule Source')).toBeVisible();
  expect((await axe(page)).violations).toEqual([]);

  await dialog(page).getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(notices(page)).toContainText('Rule Version PDFs created.');
  const [post] = ruleWrites(s);
  expect(post.method).toBe('POST');
  expect(post.path).toBe('/repository/s/api/node/workspace/SpacesStore/r-empty/ruleset/rules');
  expect(JSON.parse(post.body!)).toEqual({
    title: 'Version PDFs', description: '', ruleType: ['inbound'], applyToChildren: false, executeAsynchronously: false, disabled: false,
    action: {
      actionDefinitionName: 'composite-action',
      conditions: [{ conditionDefinitionName: 'compare-mime-type', invertCondition: true, parameterValues: { property: 'my:prop7', value: 'application/pdf' } }],
      actions: [
        { actionDefinitionName: 'add-features', parameterValues: { 'aspect-name': 'cm:versionable' } },
        { actionDefinitionName: 'copy', parameterValues: { 'destination-folder': 'workspace://SpacesStore/r-src' } },
      ],
    },
  });
  await expect(own(page).locator('.rule-title')).toHaveText(['Version PDFs']);
  await expect(own(page).locator('dl')).toContainText('Not: Content of mimetype (Property: my:prop7; Value: application/pdf)');
  // The first rule gave the folder rule:rules: the listing shows it.
  await expect(folderRow(page, 'Plain').locator('.indicator')).toHaveAttribute('title', 'Has rules');
});

test('edit sends the rule back as read with only the changes: ids, hidden values, unknown steps and extra keys kept', async ({ page }) => {
  const s = await openTab(page, '/browse/lib?sel=r-edit');
  const stored = own(page).locator('.rule');
  await stored.getByRole('button', { name: 'Edit rule Stored rule' }).click();
  await expect(dialog(page)).toHaveAccessibleName('Edit rule Stored rule');
  await expect(dialog(page).getByRole('textbox', { name: 'Title' })).toHaveValue('Stored rule');
  // The step of an unknown definition shows by its name, with no fields.
  const unknownType = row(page, 'Action 2').getByRole('combobox', { name: 'Action', exact: true });
  await expect(unknownType).toHaveValue('plugin-only');
  // A type the server no longer lists stays a choice for its row: changed and changed back, it is sent as read.
  await unknownType.selectOption('extract-metadata');
  await unknownType.selectOption('plugin-only');
  await dialog(page).getByRole('textbox', { name: 'Title' }).fill('Renamed rule');
  const aspect = row(page, 'Action 1').getByRole('combobox', { name: 'Aspect' });
  await expect(aspect).toHaveValue('Versionable');
  // Another type with the same parameter starts empty; back at the type it was read with, the read value is there again.
  const type = row(page, 'Action 1').getByRole('combobox', { name: 'Action', exact: true });
  await type.selectOption('remove-features');
  await expect(aspect).toHaveValue('');
  await type.selectOption('add-features');
  await expect(aspect).toHaveValue('Versionable');
  // The button shows the whole list, not only what matches the chosen value.
  await showChoices(page, row(page, 'Action 1'), 'Aspect');
  await expect(choices(page)).toHaveCount(4);
  await choices(page).filter({ hasText: 'Titled' }).click();
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(notices(page)).toContainText('Rule Renamed rule saved.');
  const [put] = ruleWrites(s);
  expect(put.method).toBe('PUT');
  expect(put.path).toBe('/repository/s/api/node/workspace/SpacesStore/r-edit/ruleset/rules/rule-stored');
  expect(JSON.parse(put.body!)).toEqual({
    ...SENT, title: 'Renamed rule',
    action: { ...SENT.action, actions: [{ ...SENT.action.actions[0], parameterValues: { 'aspect-name': 'cm:titled', hidden: 'kept' } }, ...SENT.action.actions.slice(1)] },
  });
  await expect(own(page).locator('.rule-title')).toHaveText(['Renamed rule']);
  await expect(stored.getByRole('button', { name: 'Edit rule Renamed rule' })).toBeFocused();
});

test('disable and enable send the whole rule with disabled flipped; focus stays on the button', async ({ page }) => {
  const s = await openTab(page, '/browse/lib?sel=r-edit');
  const stored = own(page).locator('.rule');
  await stored.getByRole('button', { name: 'Disable rule Stored rule' }).click();
  await expect(stored.locator('.rule-disabled')).toHaveText('Disabled');
  await expect(notices(page)).toContainText('Rule Stored rule disabled.');
  const enable = stored.getByRole('button', { name: 'Enable rule Stored rule' });
  await expect(enable).toBeFocused();
  expect(JSON.parse(ruleWrites(s)[0].body!)).toEqual({ ...SENT, disabled: true });
  await page.keyboard.press('Enter');
  await expect(stored.locator('.rule-disabled')).toHaveCount(0);
  await expect(stored.getByRole('button', { name: 'Disable rule Stored rule' })).toBeFocused();
  expect(JSON.parse(ruleWrites(s)[1].body!).disabled).toBe(false);
});

test('delete asks first; Cancel keeps the rule; the last rule deleted takes the indicator away', async ({ page }) => {
  // The deleted rule is not asked for again (the repository answers 404 for it).
  const failed: string[] = [];
  page.on('response', (r) => r.url().includes('/ruleset') && r.status() >= 400 && failed.push(`${r.status()} ${r.url()}`));
  const s = await openTab(page, '/browse/lib?sel=r-edit');
  await page.getByRole('button', { name: 'Folder list' }).click();
  await expect(folderRow(page, 'Editable').locator('.indicator')).toHaveAttribute('title', 'Has rules');
  const remove = own(page).getByRole('button', { name: 'Delete rule Stored rule' });
  await remove.click();
  const confirm = page.getByRole('alertdialog', { name: 'Delete rule Stored rule?' });
  await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(confirm).toHaveCount(0);
  await expect(remove).toBeFocused();
  expect(ruleWrites(s)).toEqual([]);
  await remove.click();
  await confirm.getByRole('button', { name: 'Delete' }).click();
  await expect(notices(page)).toContainText('Rule Stored rule deleted.');
  await expect(panel(page).getByText('This folder has no rules.')).toBeVisible();
  await expect(panel(page).getByRole('heading', { name: 'Set on this folder' })).toBeFocused();
  expect(ruleWrites(s).map((w) => `${w.method} ${w.path}`)).toEqual(['DELETE /repository/s/api/node/workspace/SpacesStore/r-edit/ruleset/rules/rule-stored']);
  await expect(folderRow(page, 'Editable').locator('.indicator')).toHaveCount(0);
  expect(failed).toEqual([]);
});

test('a row given another type shows and sends only what was chosen for that type', async ({ page }) => {
  const s = await openTab(page, '/browse/lib?sel=r-empty');
  await panel(page).getByRole('button', { name: 'New rule' }).click();
  await dialog(page).getByRole('textbox', { name: 'Title' }).fill('Retyped');
  await dialog(page).getByRole('button', { name: 'Add condition' }).click();
  const condition = row(page, 'Condition 1');
  const conditionType = condition.getByRole('combobox', { name: 'Condition', exact: true });
  await conditionType.selectOption('compare-mime-type');
  await showChoices(page, condition, 'Property');
  await choices(page).filter({ hasText: /^Title/ }).click();
  await expect(condition.getByRole('combobox', { name: 'Property' })).toHaveValue('Title');
  // Both types have Property and Value: neither carries over.
  await conditionType.selectOption('compare-property-value');
  await expect(condition.getByRole('combobox', { name: 'Property' })).toHaveValue('');
  await expect(condition.getByRole('textbox', { name: 'Value' })).toHaveValue('');
  await condition.getByRole('textbox', { name: 'Value' }).fill('x');

  const action = row(page, 'Action 1');
  const actionType = action.getByRole('combobox', { name: 'Action', exact: true });
  await actionType.selectOption('add-features');
  await showChoices(page, action, 'Aspect');
  await choices(page).filter({ hasText: 'Titled' }).click();
  await expect(action.getByRole('combobox', { name: 'Aspect' })).toHaveValue('Titled');
  await actionType.selectOption('remove-features');
  await expect(action.getByRole('combobox', { name: 'Aspect' })).toHaveValue('');
  await showChoices(page, action, 'Aspect');
  await choices(page).filter({ hasText: 'Versionable' }).click();

  await dialog(page).getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const body = JSON.parse(ruleWrites(s)[0].body!);
  expect(body.action.conditions).toEqual([{ conditionDefinitionName: 'compare-property-value', invertCondition: false, parameterValues: { value: 'x' } }]);
  expect(body.action.actions).toEqual([{ actionDefinitionName: 'remove-features', parameterValues: { 'aspect-name': 'cm:versionable' } }]);
});

test('text typed in a value list without picking: an exact label is chosen, anything else is a problem at the field', async ({ page }) => {
  const s = await openTab(page, '/browse/lib?sel=r-edit');
  await own(page).getByRole('button', { name: 'Edit rule Stored rule' }).click();
  const aspect = row(page, 'Action 1').getByRole('combobox', { name: 'Aspect' });
  await expect(aspect).toHaveValue('Versionable');
  await typeInto(page, aspect, 'zzz');
  // Leaving the field keeps what was typed.
  await page.keyboard.press('Tab');
  await expect(aspect).toHaveValue('zzz');
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await expect(aspect).toBeFocused();
  await expect(aspect).toHaveValue('zzz');
  await expect(aspect).toHaveAccessibleDescription('Choose a value from the list.');
  expect(ruleWrites(s)).toEqual([]);
  // A label typed in full (any case) is that value.
  await typeInto(page, aspect, ' titled ');
  await page.keyboard.press('Tab');
  await expect(aspect).toHaveValue('Titled');
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(JSON.parse(ruleWrites(s)[0].body!).action.actions[0].parameterValues['aspect-name']).toBe('cm:titled');
});

test('Save decides typed text too: an exact label is saved without leaving the field', async ({ page }) => {
  const s = await openTab(page, '/browse/lib?sel=r-edit');
  await own(page).getByRole('button', { name: 'Edit rule Stored rule' }).click();
  await typeInto(page, row(page, 'Action 1').getByRole('combobox', { name: 'Aspect' }), 'Titled');
  // The list is still open (the rest is hidden from assistive technology meanwhile): Save is clicked straight away.
  await page.getByRole('button', { name: 'Save', includeHidden: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(JSON.parse(ruleWrites(s)[0].body!).action.actions[0].parameterValues['aspect-name']).toBe('cm:titled');
});

test('removing a row keeps what the rows below it hold; text matching nothing says so', async ({ page }) => {
  await openTab(page, '/browse/lib?sel=r-empty');
  await panel(page).getByRole('button', { name: 'New rule' }).click();
  await row(page, 'Action 1').getByRole('combobox', { name: 'Action', exact: true }).selectOption('add-features');
  await showChoices(page, row(page, 'Action 1'), 'Aspect');
  await choices(page).filter({ hasText: 'Titled' }).click();
  await dialog(page).getByRole('button', { name: 'Add action' }).click();
  await row(page, 'Action 2').getByRole('combobox', { name: 'Action', exact: true }).selectOption('add-features');
  const second = row(page, 'Action 2').getByRole('combobox', { name: 'Aspect' });
  await typeInto(page, second, 'nothing like it');
  // The library gives its empty state the option role: that message is all the list holds.
  await expect(choices(page)).toHaveText(['Nothing matches.']);
  await typeInto(page, second, 'vers');
  await choices(page).filter({ hasText: 'Versionable' }).click();
  await row(page, 'Action 1').getByRole('button', { name: 'Remove action 1' }).click();
  await expect(row(page, 'Action 1').getByRole('combobox', { name: 'Aspect' })).toHaveValue('Versionable');
  await expect(row(page, 'Action 2')).toHaveCount(0);
});

test('problems show at their fields and nothing is sent; Remove moves focus to the next row', async ({ page }) => {
  const s = await openTab(page, '/browse/lib?sel=r-empty');
  await panel(page).getByRole('button', { name: 'New rule' }).click();
  await dialog(page).getByRole('checkbox', { name: 'items are created or enter this folder' }).uncheck();
  await dialog(page).getByRole('button', { name: 'Create' }).click();
  const title = dialog(page).getByRole('textbox', { name: 'Title' });
  await expect(title).toBeFocused();
  await expect(title).toHaveAccessibleDescription('Enter a title.');
  await expect(dialog(page).getByRole('group', { name: 'Runs when' })).toHaveAccessibleDescription('Choose at least one.');
  const type = row(page, 'Action 1').getByRole('combobox', { name: 'Action', exact: true });
  await expect(type).toHaveAccessibleDescription('Choose a type.');
  await expect(type).toHaveAttribute('aria-invalid', 'true');

  await type.selectOption('move');
  await expect(row(page, 'Action 1').getByRole('button', { name: 'Choose Destination folder' })).toHaveAccessibleDescription('Nothing chosen Enter a value.');
  await dialog(page).getByRole('button', { name: 'Add action' }).click();
  await row(page, 'Action 2').getByRole('combobox', { name: 'Action', exact: true }).selectOption('extract-metadata');
  await row(page, 'Action 1').getByRole('button', { name: 'Remove action 1' }).click();
  // The next row is now the first.
  await expect(row(page, 'Action 1').getByRole('combobox', { name: 'Action', exact: true })).toBeFocused();
  await expect(row(page, 'Action 1').getByRole('combobox', { name: 'Action', exact: true })).toHaveValue('extract-metadata');
  await row(page, 'Action 1').getByRole('button', { name: 'Remove action 1' }).click();
  await expect(dialog(page).getByRole('button', { name: 'Add action' })).toBeFocused();
  await expect(dialog(page).getByRole('group', { name: 'Actions' })).toHaveAccessibleDescription('Add at least one action.');
  expect((await axe(page)).violations).toEqual([]);
  expect(ruleWrites(s)).toEqual([]);
});

test("the repository's refusal keeps the dialog open with what was typed and says why", async ({ page }) => {
  const s = await openTab(page, '/browse/lib?sel=r-empty', state({ refuseRuleWrites: true }));
  await panel(page).getByRole('button', { name: 'New rule' }).click();
  await dialog(page).getByRole('textbox', { name: 'Title' }).fill('Not allowed');
  await row(page, 'Action 1').getByRole('combobox', { name: 'Action', exact: true }).selectOption('extract-metadata');
  await dialog(page).getByRole('button', { name: 'Create' }).click();
  await expect(dialog(page).getByRole('alert')).toHaveText('You do not have permission to change the rules of Plain.');
  await expect(dialog(page).getByRole('textbox', { name: 'Title' })).toHaveValue('Not allowed');
  expect(ruleWrites(s)).toHaveLength(1);
  // A refused enable/disable tells it in a notice.
  await dialog(page).getByRole('button', { name: 'Cancel' }).click();
  await page.goto('/browse/lib?sel=r-edit');
  await tab(page).click();
  await own(page).getByRole('button', { name: 'Disable rule Stored rule' }).click();
  await expect(notices(page)).toContainText('You do not have permission to change the rules of Editable.');
  await expect(own(page).locator('.rule-disabled')).toHaveCount(0);
});

test("a site's document library has Properties and Rules tabs; rules are set there like on any folder", async ({ page }) => {
  const s = await openTab(page, '/browse/lib');
  await expect(details(page).getByRole('tab')).toHaveText(['Properties', 'Rules']);
  await expect(panel(page).getByText('This folder has no rules.')).toBeVisible();
  // A document library inherits nothing worth showing, but the switch is there as for any folder.
  await expect(inheritSwitch(page)).toBeChecked();
  await panel(page).getByRole('button', { name: 'New rule' }).click();
  await expect(dialog(page)).toHaveAccessibleName('New rule for Demo Site');
  await dialog(page).getByRole('textbox', { name: 'Title' }).fill('Library rule');
  await row(page, 'Action 1').getByRole('combobox', { name: 'Action', exact: true }).selectOption('extract-metadata');
  await dialog(page).getByRole('button', { name: 'Create' }).click();
  await expect(own(page).locator('.rule-title')).toHaveText(['Library rule']);
  expect(ruleWrites(s)[0].path).toBe('/repository/s/api/node/workspace/SpacesStore/lib/ruleset/rules');
  await details(page).getByRole('tab', { name: 'Properties' }).click();
  await expect(panel(page).getByText('Title')).toBeVisible();
  expect((await axe(page)).violations).toEqual([]);
});
