import { expect, test, type Page } from '@playwright/test';
import { axe, dir, file, mockBackend, signIn, type MockNode, type MockState, setLanguage } from './helpers';

// The Permissions tab and its editor against the mock (which answers as ACS 26.1, see the M5 API facts).
// In the mock admin is the demo site's manager (updatePermissions), cora a collaborator and rita a consumer.

const details = (page: Page) => page.getByRole('complementary');
const tab = (page: Page) => details(page).getByRole('tab', { name: /^(Permissions|Behörigheter)$/ });
const panel = (page: Page) => details(page).getByRole('tabpanel');
const local = (page: Page) => panel(page).getByRole('list', { name: 'Set on this item' });
const inherited = (page: Page) => panel(page).getByRole('list', { name: 'Inherited' });
const inherit = (page: Page) => panel(page).getByRole('checkbox', { name: 'Inherit permissions from the parent folder' });
const addButton = (page: Page) => panel(page).getByRole('button', { name: 'Add user or group' });
const dialog = (page: Page) => page.getByRole('dialog');
const notices = (page: Page) => page.getByRole('region', { name: /^(Notifications|Aviseringar)$/ });
const permissionPuts = (s: MockState, id: string) =>
  s.writes!.filter((w) => w.method === 'PUT' && w.path.endsWith(`/nodes/${id}`)).map((w) => JSON.parse(w.body!));
const allowed = (authorityId: string, name: string) => ({ authorityId, name, accessStatus: 'ALLOWED' as const });

/** A folder in the demo site with permissions of every kind set on it, and a document below it. */
const nodes = (): MockNode[] => [
  {
    ...dir('case', 'Case', 'lib'),
    perms: {
      local: [
        allowed('cora', 'Collaborator'),
        allowed('ann', 'Consumer'),
        allowed('ann', 'Editor'),
        allowed('GROUP_editors', 'Coordinator'),
        allowed('GROUP_site_other_SiteConsumer', 'SiteConsumer'),
        { authorityId: 'carl', name: 'Consumer', accessStatus: 'DENIED' },
      ],
    },
  },
  file('case-doc', 'case.txt', 'case', { mime: 'text/plain', size: 10, version: '1.0' }),
  dir('shared', 'Shared', 'ch'),
];

/** The same, with an entry for a user the repository no longer has (a write would be refused: unknown authority). */
const withGoneUser = (): MockNode[] => nodes().map((n) => (n.id === 'case' ? { ...n, perms: { local: [...n.perms!.local!, allowed('gone-user', 'ReadPermissions')] } } : n));

async function open(page: Page, path: string, { user = 'admin', ...extra }: Partial<MockState> & { user?: string } = {}) {
  const s: MockState = { expired: false, extraNodes: nodes(), ...extra };
  await mockBackend(page, s);
  await page.goto(path);
  await signIn(page, user);
  await tab(page).click();
  return s;
}

const rows = (list: ReturnType<typeof local>) => list.getByRole('listitem');

test('the tab follows Properties on the folder panel, the document panel and the document page', async ({ page }) => {
  await open(page, '/browse/case');
  await expect(details(page).getByRole('tab')).toHaveText(['Properties', 'Permissions', 'Rules', 'Comments (0)']);
  await page.goto('/browse/case?sel=case-doc');
  await expect(details(page).getByRole('tab')).toHaveText(['Properties', 'Permissions', 'Versions', 'Comments (0)']);
  await page.goto('/document/case-doc');
  await expect(details(page).getByRole('tab')).toHaveText(['Properties', 'Permissions', 'Versions', 'Comments (0)']);
  await tab(page).click();
  await expect(panel(page).getByText('Inherits permissions from the parent folder.')).toHaveCount(0);
  await expect(inherit(page)).toBeChecked();
  // The document inherits what is set on its folder.
  await expect(inherited(page)).toContainText('Ann Author');
});

test('read-only for a collaborator: names, roles, Denied and both sections, without controls', async ({ page }) => {
  await open(page, '/browse/case', { user: 'cora', extraNodes: withGoneUser() });
  await expect(panel(page).getByText('Inherits permissions from the parent folder.')).toBeVisible();
  await expect(panel(page).getByRole('checkbox')).toHaveCount(0);
  await expect(panel(page).locator('button:not(.user-link)')).toHaveCount(0);
  await expect(panel(page).getByRole('combobox')).toHaveCount(0);
  // By display name; a user who no longer exists shows the id; another site's group by its id with a capital.
  await expect(rows(local(page))).toHaveText([
    'Ann AuthorConsumer', 'Ann AuthorEditor', 'Carl CreatorConsumerDenied', 'Cora CollaboratorCollaborator',
    'EditorsCoordinator', 'gone-userReadPermissions', 'Other Site Consumer',
  ].map((x) => new RegExp(x.replace(/([()])/g, '\\$1'))));
  await expect(local(page).getByText('Denied')).toHaveCount(1);
  // The site's groups under the site title, sorted.
  await expect(rows(inherited(page))).toHaveText([/Demo Site Site Collaborator/, /Demo Site Site Consumer/, /Demo Site Site Contributor/, /Demo Site Site Manager/]);
  expect(await axe(page).then((r) => r.violations)).toEqual([]);
});

test('each entry says in words whether it is a user or a group', async ({ page }) => {
  await open(page, '/browse/case');
  await expect(rows(local(page)).filter({ hasText: 'Ann Author' }).first().getByRole('img')).toHaveAccessibleName('User');
  await expect(rows(local(page)).filter({ hasText: 'Editors' }).first().getByRole('img')).toHaveAccessibleName('Group');
});

test('a consumer sees it read-only too; an empty local list says so', async ({ page }) => {
  await open(page, '/browse/alpha', { user: 'rita' });
  await expect(panel(page).getByText('No permissions are set on this item.')).toBeVisible();
  await expect(rows(inherited(page))).toHaveCount(4);
  await expect(panel(page).getByRole('button')).toHaveCount(0);
});

test('names are asked for once per authority', async ({ page }) => {
  const asked: string[] = [];
  // The repository's API only (the dev server serves src/core/people/ too).
  page.on('request', (r) => /\/versions\/1\/(people|groups)\/(?!-me-)[^/]+$/.test(new URL(r.url()).pathname) && asked.push(new URL(r.url()).pathname.split('/').pop()!));
  await open(page, '/browse/case', { extraNodes: withGoneUser() });
  await expect(local(page)).toContainText('Editors');
  await page.getByRole('row', { name: /case\.txt/ }).click();
  await expect(details(page).getByRole('heading', { name: 'case.txt' })).toBeVisible();
  await tab(page).click();
  await expect(inherited(page)).toContainText('Editors');
  expect(asked.sort()).toEqual(['GROUP_editors', 'ann', 'carl', 'cora', 'gone-user']);
});

test('change a role: the fresh local list with one role changed; controls disabled while it is written', async ({ page }) => {
  const s = await open(page, '/browse/case');
  // Someone else adds an entry after the list was shown: it is kept.
  s.nodes!.find((n) => n.id === 'case')!.perms!.local!.push(allowed('rita', 'Consumer'));
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/nodes/case?*', async (route) => {
    if (route.request().method() === 'PUT') await held;
    await route.fallback();
  });
  const role = local(page).getByRole('combobox', { name: 'Role of Editors' });
  await expect(role).toHaveValue('Coordinator');
  await expect(role.locator('option')).toHaveText(['Contributor', 'Collaborator', 'Coordinator', 'Editor', 'Consumer']);
  await role.focus();
  await role.selectOption('Editor');
  await expect(panel(page).getByRole('status')).toHaveText('Saving…');
  await expect(inherit(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(addButton(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(role).toHaveAttribute('aria-disabled', 'true');
  release();
  await expect(notices(page).getByRole('status')).toHaveText('The permissions of “Case” were changed.');
  await expect(role).toHaveValue('Editor');
  await expect(role).toBeFocused();
  const [body] = permissionPuts(s, 'case');
  expect(body.permissions.locallySet).toContainEqual(allowed('GROUP_editors', 'Editor'));
  expect(body.permissions.locallySet).toContainEqual(allowed('rita', 'Consumer'));
  expect(body.permissions.locallySet).not.toContainEqual(allowed('GROUP_editors', 'Coordinator'));
  expect(body.permissions.locallySet).toHaveLength(7);
  expect(Object.keys(body.permissions)).toEqual(['locallySet']);
  await expect(local(page)).toContainText('Rita Reader');
  // A Denied entry has no role select, but can be removed.
  await expect(local(page).getByRole('combobox', { name: 'Role of Carl Creator' })).toHaveCount(0);
  await expect(local(page).getByRole('button', { name: 'Remove Carl Creator (Consumer)' })).toBeVisible();
  expect(await axe(page).then((r) => r.violations)).toEqual([]);
});

test('remove: exactly that entry, another role of the same user stays; focus stays in the section', async ({ page }) => {
  const s = await open(page, '/browse/case');
  await local(page).getByRole('button', { name: 'Remove Ann Author (Consumer)' }).click();
  await expect(notices(page).getByRole('status')).toHaveText('The permissions of “Case” were changed.');
  await expect(rows(local(page))).toHaveCount(5);
  await expect(local(page).getByRole('button', { name: 'Remove Ann Author (Editor)' })).toBeVisible();
  await expect(panel(page).getByRole('heading', { name: 'Set on this item' })).toBeFocused();
  const [body] = permissionPuts(s, 'case');
  expect(body.permissions.locallySet).not.toContainEqual(allowed('ann', 'Consumer'));
  expect(body.permissions.locallySet).toContainEqual(allowed('ann', 'Editor'));
  // Another site's group and a Denied entry are removable too.
  await local(page).getByRole('button', { name: 'Remove Other Site Consumer (Site Consumer)' }).click();
  await expect(rows(local(page))).toHaveCount(4);
  await local(page).getByRole('button', { name: 'Remove Carl Creator (Consumer)' }).click();
  await expect(rows(local(page))).toHaveCount(3);
  await expect(local(page).getByText('Denied')).toHaveCount(0);
});

test("another site's group keeps its role (no select) but can be removed; this site's group has a select", async ({ page }) => {
  const own = allowed('GROUP_site_demo_SiteContributor', 'Contributor');
  const s = await open(page, '/browse/case', { extraNodes: nodes().map((n) => (n.id === 'case' ? { ...n, perms: { local: [...n.perms!.local!, own] } } : n)) });
  const row = (name: string) => rows(local(page)).filter({ hasText: name });
  await expect(row('Demo Site Site Contributor').getByRole('combobox')).toHaveCount(1);
  await expect(row('Other Site Consumer').getByRole('combobox')).toHaveCount(0);
  await expect(row('Other Site Consumer')).toHaveText('Other Site ConsumerSite Consumer');
  await row('Other Site Consumer').getByRole('button', { name: 'Remove Other Site Consumer (Site Consumer)' }).click();
  await expect(notices(page).getByRole('status')).toHaveText('The permissions of “Case” were changed.');
  await expect(row('Other Site Consumer')).toHaveCount(0);
  const [body] = permissionPuts(s, 'case');
  expect(body.permissions.locallySet).not.toContainEqual(allowed('GROUP_site_other_SiteConsumer', 'SiteConsumer'));
  expect(body.permissions.locallySet).toContainEqual(own);
});

test('outside every site a site group keeps its role too', async ({ page }) => {
  const group = allowed('GROUP_site_demo_SiteCollaborator', 'SiteCollaborator');
  await open(page, '/browse/shared', { extraNodes: nodes().map((n) => (n.id === 'shared' ? { ...n, perms: { local: [group, allowed('ann', 'Editor')] } } : n)) });
  await expect(rows(local(page))).toHaveCount(2);
  await expect(local(page).getByRole('combobox')).toHaveCount(1);
  await expect(local(page).getByRole('combobox', { name: 'Role of Ann Author' })).toBeVisible();
  await expect(local(page).getByRole('button', { name: 'Remove Demo Site Collaborator (Site Collaborator)' })).toBeVisible();
});

test('a change to an entry someone else changed or removed meanwhile writes nothing and shows the list as it is now', async ({ page }) => {
  const s = await open(page, '/browse/case');
  const role = local(page).getByRole('combobox', { name: 'Role of Editors' });
  await expect(role).toHaveValue('Coordinator');
  // Someone else changes the group's role and removes one of Ann's after the list was shown.
  const caseLocal = s.nodes!.find((n) => n.id === 'case')!.perms!.local!;
  caseLocal.splice(caseLocal.findIndex((e) => e.authorityId === 'GROUP_editors'), 1, allowed('GROUP_editors', 'Consumer'));
  await role.selectOption('Editor');
  const message = 'The permissions of “Case” were not changed: someone else changed them in the meantime. The view shows them as they are now.';
  await expect(notices(page).getByRole('alert')).toHaveText(message);
  await expect(role).toHaveValue('Consumer');
  caseLocal.splice(caseLocal.findIndex((e) => e.authorityId === 'ann' && e.name === 'Consumer'), 1);
  await local(page).getByRole('button', { name: 'Remove Ann Author (Consumer)' }).click();
  await expect(notices(page).getByRole('alert').last()).toHaveText(message);
  await expect(local(page).getByRole('button', { name: 'Remove Ann Author (Consumer)' })).toHaveCount(0);
  await expect(local(page).getByRole('button', { name: 'Remove Ann Author (Editor)' })).toBeVisible();
  expect(permissionPuts(s, 'case')).toEqual([]);
});

test('a role the authority holds in another entry (allowed or denied) is not offered; one given meanwhile writes nothing', async ({ page }) => {
  const s = await open(page, '/browse/case', { extraNodes: nodes().map((n) => (n.id === 'case' ? { ...n, perms: { local: [...n.perms!.local!, allowed('carl', 'Editor')] } } : n)) });
  // Carl: Editor, and Consumer denied. Ann: Consumer and Editor (rows sorted by role).
  await expect(local(page).getByRole('combobox', { name: 'Role of Carl Creator' }).locator('option')).toHaveText(['Contributor', 'Collaborator', 'Coordinator', 'Editor']);
  const ann = local(page).getByRole('combobox', { name: 'Role of Ann Author' });
  await expect(ann).toHaveCount(2);
  await expect(ann.nth(0).locator('option')).toHaveText(['Contributor', 'Collaborator', 'Coordinator', 'Consumer']);
  await expect(ann.nth(1).locator('option')).toHaveText(['Contributor', 'Collaborator', 'Coordinator', 'Editor']);

  // Someone else denies Editors the role Editor after the list was shown: the repository would refuse both.
  const caseLocal = s.nodes!.find((n) => n.id === 'case')!.perms!.local!;
  caseLocal.push({ authorityId: 'GROUP_editors', name: 'Editor', accessStatus: 'DENIED' });
  await local(page).getByRole('combobox', { name: 'Role of Editors' }).selectOption('Editor');
  const message = 'The permissions of “Case” were not changed: someone else changed them in the meantime. The view shows them as they are now.';
  await expect(notices(page).getByRole('alert')).toHaveText(message);
  await expect(rows(local(page)).filter({ hasText: 'Editors' }).last()).toHaveText('EditorsEditorDenied');
  await expect(local(page).getByRole('combobox', { name: 'Role of Editors' })).toHaveValue('Coordinator');
  await expect(local(page).getByRole('combobox', { name: 'Role of Editors' }).locator('option')).toHaveText(['Contributor', 'Collaborator', 'Coordinator', 'Consumer']);

  // The same for an add: Rita is denied Consumer meanwhile.
  await addButton(page).click();
  await dialog(page).getByRole('searchbox', { name: 'Search people and groups' }).fill('rita');
  caseLocal.push({ authorityId: 'rita', name: 'Consumer', accessStatus: 'DENIED' });
  await dialog(page).getByRole('region', { name: 'People' }).getByRole('button', { name: /Rita Reader/ }).click();
  await expect(notices(page).getByRole('alert').last()).toHaveText(message);
  await expect(dialog(page).getByRole('region', { name: 'People' }).getByRole('button', { name: /Rita Reader/ })).toContainText('(already added)');
  expect(permissionPuts(s, 'case')).toEqual([]);
});

test('the mock refuses the same authority and role twice, as the repository does', async ({ page }) => {
  await mockBackend(page, { expired: false, extraNodes: nodes() });
  await page.goto('/');
  const body = { permissions: { locallySet: [allowed('ann', 'Consumer'), { authorityId: 'ann', name: 'Consumer', accessStatus: 'DENIED' }] } };
  const res = await page.evaluate((b) => fetch('/repository/api/-default-/public/alfresco/versions/1/nodes/case', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(async (r) => [r.status, (await r.json()).error.briefSummary]), body);
  expect(res).toEqual([400, '11040059 Duplicate node permissions, there is more than one permission with the same authority and name!']);
});

test('inheritance off asks first (Cancel changes nothing); on does not ask', async ({ page }) => {
  const s = await open(page, '/browse/alpha');
  await expect(rows(inherited(page))).toHaveCount(4);
  await inherit(page).click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm.getByRole('heading')).toHaveText('Stop inheriting permissions?');
  await expect(confirm).toContainText('Everyone who has access to “Alpha” only through the parent folder loses it.');
  expect(await axe(page).then((r) => r.violations)).toEqual([]);
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(inherit(page)).toBeChecked();
  await expect(inherit(page)).toBeFocused();
  expect(permissionPuts(s, 'alpha')).toEqual([]);

  await inherit(page).click();
  await confirm.getByRole('button', { name: 'Stop inheriting' }).click();
  await expect(notices(page).getByRole('status')).toHaveText('The permissions of “Alpha” were changed.');
  await expect(inherit(page)).not.toBeChecked();
  expect(permissionPuts(s, 'alpha')).toEqual([{ permissions: { isInheritanceEnabled: false } }]);
  // The repository adds the site's managers itself: shown without controls, and said why.
  await expect(rows(local(page))).toHaveText([/Demo Site Site Manager.*Site managers always keep access\./]);
  await expect(local(page).getByRole('button')).toHaveCount(0);
  await expect(local(page).getByRole('combobox')).toHaveCount(0);
  await expect(panel(page).getByRole('heading', { name: 'Inherited' })).toHaveCount(0);
  expect(await axe(page).then((r) => r.violations)).toEqual([]);

  await inherit(page).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(inherit(page)).toBeChecked();
  await expect(rows(inherited(page))).toHaveCount(4);
  // The managers' entry stays set on the item (ACS 26.1), now as an ordinary one that can be removed.
  await expect(panel(page).getByText('Site managers always keep access.')).toHaveCount(0);
  await local(page).getByRole('button', { name: 'Remove Demo Site Site Manager (Site Manager)' }).click();
  await expect(panel(page).getByText('No permissions are set on this item.')).toBeVisible();
  expect(permissionPuts(s, 'alpha').slice(0, 2)).toEqual([{ permissions: { isInheritanceEnabled: false } }, { permissions: { isInheritanceEnabled: true } }]);
});

test.describe('Add user or group', () => {
  const people = (page: Page) => dialog(page).getByRole('region', { name: 'People' });
  const groups = (page: Page) => dialog(page).getByRole('region', { name: 'Groups' });
  const suggested = (page: Page) => dialog(page).getByRole('region', { name: 'Suggestions' });
  const search = (page: Page) => dialog(page).getByRole('searchbox', { name: 'Search people and groups' });
  const roleSelect = (page: Page) => dialog(page).getByRole('combobox', { name: 'Role' });

  test('a person, with the chosen role; the dialog stays open and shows it as added; Escape returns focus', async ({ page }) => {
    const s = await open(page, '/browse/alpha');
    await addButton(page).click();
    await expect(dialog(page).getByRole('heading', { level: 2 })).toHaveText('Add user or group to “Alpha”');
    await expect(search(page)).toBeFocused();
    await expect(roleSelect(page)).toHaveValue('Consumer');
    await expect(dialog(page).getByText('Type at least 2 characters to search.')).toBeVisible();
    await search(page).fill('a');
    await expect(people(page)).toHaveCount(0);
    await search(page).fill('ann');
    await expect(people(page).getByRole('button')).toHaveText([/Ann Author.*ann@example\.com/]);
    await expect(groups(page)).toContainText('No matches.');
    expect(await axe(page).then((r) => r.violations)).toEqual([]);
    await roleSelect(page).selectOption('Editor');
    await people(page).getByRole('button', { name: /Ann Author/ }).click();
    await expect(notices(page).getByRole('status')).toHaveText('Ann Author was given the role Editor on “Alpha”.');
    await expect(people(page).getByRole('button', { name: /Ann Author/ })).toHaveAttribute('aria-disabled', 'true');
    await expect(people(page).getByRole('button', { name: /Ann Author/ })).toContainText('(already added)');
    await expect(people(page).getByRole('button', { name: /Ann Author/ })).toBeFocused();
    expect(permissionPuts(s, 'alpha')).toEqual([{ permissions: { locallySet: [allowed('ann', 'Editor')] } }]);
    // Pressed again: nothing is sent.
    await people(page).getByRole('button', { name: /Ann Author/ }).click({ force: true });
    expect(permissionPuts(s, 'alpha')).toHaveLength(1);
    // With another role it can be added.
    await roleSelect(page).selectOption('Consumer');
    await expect(people(page).getByRole('button', { name: /Ann Author/ })).not.toHaveAttribute('aria-disabled', 'true');
    await search(page).focus();
    await search(page).fill('');
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
    await expect(addButton(page)).toBeFocused();
    await expect(rows(local(page))).toHaveText([/Ann Author.*Editor/]);
  });

  test('a person by first and last name, in either order or as word starts, through the search API', async ({ page }) => {
    const s = await open(page, '/browse/alpha');
    const searches: string[] = [];
    page.on('request', (r) => r.url().endsWith('/search/versions/1/search') && searches.push(r.postDataJSON().query.query));
    await addButton(page).click();
    for (const term of ['Rita Reader', 'reader rita', 'rit rea']) {
      const asked = page.waitForRequest((r) => r.url().endsWith('/search/versions/1/search') && r.postDataJSON().query.query.startsWith('TYPE:"cm:person"'));
      await search(page).fill(term);
      await asked;
      await expect(people(page).getByRole('button')).toHaveText([/Rita Reader.*rita@example\.com/]);
    }
    expect(searches).toContain('TYPE:"cm:person" AND (cm:firstName:"rit*" OR cm:lastName:"rit*" OR cm:userName:"rit*") AND (cm:firstName:"rea*" OR cm:lastName:"rea*" OR cm:userName:"rea*")');
    await search(page).fill('rita nobody');
    await expect(people(page)).toContainText('No matches.');
    await search(page).fill('Rita Reader');
    await people(page).getByRole('button', { name: /Rita Reader/ }).click();
    await expect(notices(page).getByRole('status')).toHaveText('Rita Reader was given the role Consumer on “Alpha”.');
    expect(permissionPuts(s, 'alpha')).toEqual([{ permissions: { locallySet: [allowed('rita', 'Consumer')] } }]);
    expect(await axe(page).then((r) => r.violations)).toEqual([]);
  });

  test('a group: paged results, no site groups; Close returns focus', async ({ page }) => {
    const s = await open(page, '/browse/alpha');
    const searches: string[] = [];
    page.on('request', (r) => r.url().endsWith('/search/versions/1/search') && searches.push(r.postDataJSON().query.query));
    await addButton(page).click();
    await search(page).fill('team');
    await expect(groups(page).getByRole('listitem')).toHaveCount(10);
    await expect(groups(page).getByRole('status')).toHaveText('Showing 10 of 12');
    await groups(page).getByRole('button', { name: 'Show more' }).click();
    await expect(groups(page).getByRole('listitem')).toHaveCount(12);
    expect(searches.at(-1)).toContain('AND NOT cm:authorityName:"GROUP_site_*"');
    // Site groups never come up, of this site or another one.
    await search(page).fill('site');
    await expect(groups(page)).toContainText('No matches.');
    await search(page).fill('edit');
    await roleSelect(page).selectOption('Collaborator');
    await groups(page).getByRole('button', { name: 'Editors' }).click();
    await expect(notices(page).getByRole('status')).toHaveText('Editors was given the role Collaborator on “Alpha”.');
    expect(permissionPuts(s, 'alpha')).toEqual([{ permissions: { locallySet: [allowed('GROUP_editors', 'Collaborator')] } }]);
    await dialog(page).getByRole('button', { name: 'Close' }).click();
    await expect(addButton(page)).toBeFocused();
    await expect(rows(local(page))).toHaveText([/Editors.*Collaborator/]);
  });

  test("suggestions: Everyone and this site's groups only, by name; already added cannot be added again", async ({ page }) => {
    const s = await open(page, '/browse/case');
    await addButton(page).click();
    await expect(suggested(page).getByRole('button')).toHaveText([
      'Everyone', 'Demo Site Site Manager', 'Demo Site Site Collaborator', 'Demo Site Site Contributor', 'Demo Site Site Consumer',
    ]);
    await roleSelect(page).selectOption('Collaborator');
    await suggested(page).getByRole('button', { name: 'Demo Site Site Collaborator' }).click();
    await expect(notices(page).getByRole('status')).toHaveText('Demo Site Site Collaborator was given the role Collaborator on “Case”.');
    await expect(suggested(page).getByRole('button', { name: /^Demo Site Site Collaborator ?\(already added\)$/ })).toHaveAttribute('aria-disabled', 'true');
    const [body] = permissionPuts(s, 'case');
    expect(body.permissions.locallySet).toContainEqual(allowed('GROUP_site_demo_SiteCollaborator', 'Collaborator'));
    expect(body.permissions.locallySet).toHaveLength(7);
    expect(await axe(page).then((r) => r.violations)).toEqual([]);
  });

  test('outside a site only Everyone is suggested', async ({ page }) => {
    await open(page, '/browse/shared');
    await addButton(page).click();
    await expect(suggested(page).getByRole('button')).toHaveText(['Everyone']);
  });
});

test('a refused write says why and shows the list as the repository has it', async ({ page }) => {
  const s = await open(page, '/browse/case');
  // The right is taken away meanwhile.
  s.ops = { case: ['update', 'create'] };
  await local(page).getByRole('combobox', { name: 'Role of Editors' }).selectOption('Consumer');
  await expect(notices(page).getByRole('alert')).toHaveText('The permissions of “Case” were not changed: Permission was denied');
  await expect(local(page).getByRole('combobox')).toHaveCount(0);
  await expect(rows(local(page))).toContainText([/Editors.*Coordinator/]);
});

test('an unknown authority is refused with the repository message', async ({ page }) => {
  const s = await open(page, '/browse/case');
  // The local list read before the write holds an authority the repository no longer knows.
  s.nodes!.find((n) => n.id === 'case')!.perms!.local!.push(allowed('nobody', 'Consumer'));
  await local(page).getByRole('button', { name: 'Remove Ann Author (Editor)' }).click();
  await expect(notices(page).getByRole('alert')).toHaveText('The permissions of “Case” were not changed: Cannot set permissions on this node - unknown authority: nobody');
  await expect(local(page).getByRole('button', { name: 'Remove Ann Author (Editor)' })).toBeVisible();
});

test('switching the language with the tab open keeps it open, with its controls in the new language', async ({ page }) => {
  await open(page, '/browse/case');
  await expect(local(page).getByRole('button', { name: 'Remove Ann Author (Editor)' })).toBeVisible();
  await setLanguage(page, 'Svenska');
  await expect(tab(page)).toHaveAttribute('aria-selected', 'true');
  const lokal = panel(page).getByRole('list', { name: 'Satta på det här objektet' });
  await expect(lokal.getByRole('button', { name: /^Ta bort Ann Author/ }).first()).toBeVisible();
  await expect(lokal.getByRole('combobox').first()).toBeVisible();
  expect(await axe(page).then((r) => r.violations)).toEqual([]);
});

test('Swedish: tab, sections and site group names', async ({ page }) => {
  await open(page, '/browse/case', { user: 'cora' });
  await setLanguage(page, 'Svenska');
  await expect(tab(page)).toHaveText('Behörigheter');
  await tab(page).click();
  await expect(panel(page).getByText('Ärver behörigheter från överordnad mapp.')).toBeVisible();
  await expect(panel(page).getByRole('list', { name: 'Ärvda' })).toContainText('Demo Site: Ansvarig för samarbetsytan');
  await expect(panel(page).getByRole('list', { name: 'Satta på det här objektet' })).toContainText('Nekad');
  expect(await axe(page).then((r) => r.violations)).toEqual([]);
});
