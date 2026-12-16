import { expect, test, type Locator, type Page } from '@playwright/test';
import { axe, mockBackend, OTHER_SITE, signIn, SITE, type MockState, setLanguage } from './helpers';
import { checkView, expectNoOverflow, expectTouchTargets } from './mobile-helpers';

// Site administration: Create site (the plus next to the Sites heading), Manage members (next to the pen) and
// Public/Private in the site edit. The mock answers as ACS 26.1 does (see "Site administration" in README.md).
test.use({ locale: 'en-US' });

const API = '/repository/api/-default-/public/alfresco/versions/1';
const CREATORS_GROUP = 'GROUP_site_creators';

const main = (page: Page) => page.getByRole('main');
const heading = (page: Page) => main(page).getByRole('heading', { level: 1 });
const nav = (page: Page) => page.getByRole('navigation', { name: /^(Browse|Bläddra)$/ });
const sitesSection = (page: Page) => nav(page).getByRole('region', { name: /^(Sites|Samarbetsytor)$/ });
const createButton = (page: Page) => page.getByRole('button', { name: /^(Create site|Skapa samarbetsyta)$/ }).and(sitesSection(page).locator('button')).or(
  page.getByRole('dialog', { name: /^(Menu|Meny)$/ }).getByRole('button', { name: /^(Create site|Skapa samarbetsyta)$/ }),
);
const pen = (page: Page) => main(page).getByRole('button', { name: /^(Edit site information|Redigera information om samarbetsytan)$/ });
const membersButton = (page: Page) => main(page).getByRole('button', { name: /^(Manage members|Hantera medlemmar)$/ });
const notices = (page: Page) => page.getByRole('region', { name: /^(Notifications|Aviseringar)$/ });
const createDialog = (page: Page) => page.getByRole('dialog', { name: /^(Create site|Skapa samarbetsyta)$/ });
const membersDialog = (page: Page) => page.getByRole('dialog', { name: /^(Members of|Medlemmar i) / });
const addDialog = (page: Page) => page.getByRole('dialog', { name: /^(Add user or group to|Lägg till person eller grupp i) / });
const confirmDialog = (page: Page) => page.getByRole('alertdialog');
const editDialog = (page: Page) => page.getByRole('dialog', { name: /^(Edit site information|Redigera information om samarbetsytan)$/ });
const usersList = (page: Page) => membersDialog(page).getByRole('list', { name: /^(Users|Användare)$/ });
const groupsList = (page: Page) => membersDialog(page).getByRole('list', { name: /^(Groups|Grupper)$/ });
const rowOf = (list: Locator, name: string) => list.getByRole('listitem').filter({ hasText: name });
const roleSelect = (page: Page, name: string) => membersDialog(page).getByRole('combobox', { name: `Role of ${name}` });
const removeButton = (page: Page, name: string) => membersDialog(page).getByRole('button', { name: `Remove ${name} from the site` });
const alertIn = (dialog: Locator) => dialog.getByRole('alert');

/** The members dialog's rows as "name role". */
const rows = async (list: Locator) =>
  Promise.all((await list.getByRole('listitem').all()).map(async (li) => `${(await li.locator('.perm-name').innerText()).split('\n')[0]} | ${await li.getByRole('combobox').inputValue()}`));

/** Writes to the repository's site endpoints as the mock logged them: method, path below the API root and the parsed body. */
const calls = (s: MockState) =>
  s.writes!.filter((w) => w.path.startsWith(API)).map((w) => [w.method, w.path.slice(API.length), w.body ? JSON.parse(w.body) : null] as const);
const siteCalls = (s: MockState, startsWith = '/sites') => calls(s).filter(([, path]) => path.startsWith(startsWith));

async function as(page: Page, user: string, path = '/browse/lib', s: MockState = { expired: false }, config?: object) {
  if (config) await page.route('**/app.config.json', (route) => route.fulfill({ json: config }));
  await mockBackend(page, s);
  await page.goto(path);
  await signIn(page, user);
  await expect(heading(page)).toBeVisible();
  return s;
}

/** The users and groups of the demo site: two managers, a collaborator, a consumer, and a group (bob and carl are in it, so only through it). */
const seeded = (extra: Partial<MockState> = {}): MockState => ({
  expired: false,
  memberships: {
    demo: {
      users: { admin: 'SiteManager', sam: 'SiteManager', cora: 'SiteCollaborator', rita: 'SiteConsumer' },
      groups: { GROUP_reviewers: 'SiteContributor' },
    },
  },
  groupMembers: { GROUP_reviewers: ['bob', 'carl'] },
  ...extra,
});

const inLanguage = async (page: Page, language: 'en' | 'sv') => {
  if (language === 'sv') await setLanguage(page, 'Svenska');
};

/** A visibility choice: the radio's input sits under its label, which is what is clicked. */
const choose = (group: Locator, name: RegExp) => group.locator('label.radio').filter({ hasText: name }).click();

/** Requests for a user's groups, with their query. */
function watchGroups(page: Page) {
  const asked: Record<string, string>[] = [];
  page.on('request', (r) => r.url().includes('/people/-me-/groups') && asked.push(Object.fromEntries(new URL(r.url()).searchParams)));
  return asked;
}

test.describe('who is offered Create site', () => {
  test('a repository administrator with the default group, and nothing is asked for', async ({ page }) => {
    const asked = watchGroups(page);
    await as(page, 'sam');
    await expect(nav(page).getByRole('link', { name: 'Demo Site' })).toBeVisible();
    await expect(createButton(page)).toBeVisible();
    await expect(createButton(page)).toHaveAttribute('aria-label', 'Create site');
    expect(asked).toEqual([]);
  });

  test('not the others with the default group (a site manager included), and nothing is asked for', async ({ page }) => {
    const asked = watchGroups(page);
    await as(page, 'admin');
    await expect(nav(page).getByRole('link', { name: 'Demo Site' })).toBeVisible();
    await expect(createButton(page)).toHaveCount(0);
    expect(asked).toEqual([]);
  });

  test('a member of the configured group, found in the user\'s own groups; others never get the button', async ({ page }) => {
    const asked = watchGroups(page);
    await as(page, 'bob', '/browse/lib2', seeded({ groupMembers: { [CREATORS_GROUP]: ['bob'] } }), { sites: { createGroup: CREATORS_GROUP } });
    await expect(createButton(page)).toBeVisible();
    // Only the id is asked for, a page of 100.
    expect(asked).toEqual([{ skipCount: '0', maxItems: '100', fields: 'id' }]);
  });

  test('not a user outside the configured group, who is looked up once', async ({ page }) => {
    const asked = watchGroups(page);
    await as(page, 'admin', '/browse/lib', seeded({ groupMembers: { [CREATORS_GROUP]: ['bob'] } }), { sites: { createGroup: CREATORS_GROUP } });
    await expect(nav(page).getByRole('link', { name: 'Demo Site' })).toBeVisible();
    await expect.poll(() => asked.length).toBe(1);
    await expect(createButton(page)).toHaveCount(0);
  });

  test('a repository administrator always, without a lookup, whatever group is configured', async ({ page }) => {
    const asked = watchGroups(page);
    await as(page, 'sam', '/browse/lib', { expired: false }, { sites: { createGroup: CREATORS_GROUP } });
    await expect(createButton(page)).toBeVisible();
    expect(asked).toEqual([]);
  });

  test('the groups are read page by page until the group is found, and no further', async ({ page }) => {
    const asked = watchGroups(page);
    // 230 groups, Everyone and the site's two: three pages; g-150 is on the second.
    const groupMembers = Object.fromEntries(Array.from({ length: 230 }, (_, i) => [`GROUP_g-${String(i).padStart(3, '0')}`, ['bob']]));
    await as(page, 'bob', '/browse/lib2', seeded({ groupMembers }), { sites: { createGroup: 'GROUP_g-150' } });
    await expect(createButton(page)).toBeVisible();
    expect(asked.map((q) => q.skipCount)).toEqual(['0', '100']);
  });

  test('a group the user is not in is looked for to the last page; no button, and no new request when the navigation panel is shown again', async ({ page }) => {
    const asked = watchGroups(page);
    const groupMembers = Object.fromEntries(Array.from({ length: 230 }, (_, i) => [`GROUP_g-${String(i).padStart(3, '0')}`, ['bob']]));
    await as(page, 'bob', '/browse/lib2', seeded({ groupMembers }), { sites: { createGroup: 'GROUP_nowhere' } });
    await expect.poll(() => asked.map((q) => q.skipCount)).toEqual(['0', '100', '200']);
    await expect(createButton(page)).toHaveCount(0);
    // The search page has its own left panel; coming back remounts the navigation panel, which asks for nothing.
    await page.getByRole('searchbox', { name: 'Search all sites' }).fill('report');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/search/);
    await page.goBack();
    await expect(nav(page).getByRole('link', { name: 'Demo Site' }).or(nav(page).getByRole('link', { name: 'Zeta Site' })).first()).toBeVisible();
    expect(asked).toHaveLength(3);
  });

  for (const nobody of ['', null]) {
    test(`nobody when the group is ${JSON.stringify(nobody)}, a repository administrator included`, async ({ page }) => {
      const asked = watchGroups(page);
      await as(page, 'sam', '/browse/lib', { expired: false }, { sites: { createGroup: nobody } });
      await expect(nav(page).getByRole('link', { name: 'Demo Site' })).toBeVisible();
      await expect(createButton(page)).toHaveCount(0);
      expect(asked).toEqual([]);
    });
  }
});

test.describe('create a site', () => {
  const dialogFields = (page: Page) => ({
    title: createDialog(page).getByRole('textbox', { name: /^Name/ }),
    shortName: createDialog(page).getByRole('textbox', { name: 'Short name' }),
    description: createDialog(page).getByRole('textbox', { name: /^Description/ }),
    visibility: createDialog(page).getByRole('radiogroup', { name: 'Visibility' }),
    create: createDialog(page).getByRole('button', { name: 'Create', exact: true }),
  });

  test('the form: required fields, a suggested short name that follows the title until it is written in, help, Private chosen', async ({ page }) => {
    await as(page, 'sam');
    await createButton(page).click();
    const f = dialogFields(page);
    await expect(createDialog(page).getByRole('heading', { level: 2 })).toHaveText('Create site');
    await expect(f.title).toBeFocused();
    await expect(f.title).toHaveJSProperty('required', true);
    await expect(f.shortName).toHaveJSProperty('required', true);
    await expect(f.shortName).toHaveAccessibleDescription(/permanent address name; it cannot be changed later/);
    await expect(f.visibility.getByRole('radio', { name: /^Private/ })).toBeChecked();
    await expect(f.visibility.getByRole('radio', { name: /^Public/ })).not.toBeChecked();
    await expect(f.visibility.locator('label.radio').filter({ hasText: /^Public/ })).toContainText('Everyone who can sign in');
    await expect(createDialog(page).getByRole('radio')).toHaveCount(2);

    await f.title.fill('Projekt Åre & Älvdalen');
    await expect(f.shortName).toHaveValue('projekt-are-alvdalen');
    await f.title.fill('Östra Öland 2024');
    await expect(f.shortName).toHaveValue('ostra-oland-2024');
    // Written in: the title no longer changes it.
    await f.shortName.fill('my-own');
    await f.title.fill('Another title');
    await expect(f.shortName).toHaveValue('my-own');
    // Emptied again: it follows the title once more.
    await f.shortName.fill('');
    await f.title.fill('Third');
    await expect(f.shortName).toHaveValue('third');
  });

  test('Visibility by keyboard: arrow keys change the choice', async ({ page }) => {
    await as(page, 'sam');
    await createButton(page).click();
    const f = dialogFields(page);
    await f.visibility.getByRole('radio', { name: /^Private/ }).focus();
    await page.keyboard.press('ArrowUp');
    await expect(f.visibility.getByRole('radio', { name: /^Public/ })).toBeChecked();
  });

  test('a short name with other characters, over 72, or none, and a missing name, are refused before anything is sent', async ({ page }) => {
    const s = await as(page, 'sam');
    await createButton(page).click();
    const f = dialogFields(page);
    await f.create.click();
    await expect(f.title).toBeFocused();
    await expect(f.title).toHaveAccessibleDescription('Enter a name.');
    await f.title.fill('A title');
    await f.shortName.fill('');
    await f.create.click();
    await expect(f.shortName).toBeFocused();
    await expect(f.shortName).toHaveAccessibleDescription(/Enter a short name\./);
    for (const [value, text] of [['My Site', 'Use only the letters a–z or A–Z, digits and dashes.'], ['sitå', 'Use only the letters a–z or A–Z, digits and dashes.'], ['a'.repeat(73), 'Use at most 72 characters.']]) {
      await f.shortName.fill(value);
      await f.create.click();
      await expect(f.shortName).toHaveAccessibleDescription(new RegExp(text.replace('.', '\\.')));
    }
    expect(siteCalls(s)).toEqual([]);
    await expect(createDialog(page)).toBeVisible();
  });

  test('capital letters are a valid short name and are sent as written; the suggestion stays lower case', async ({ page }) => {
    const s = await as(page, 'sam');
    await createButton(page).click();
    const f = dialogFields(page);
    await f.title.fill('Big Team');
    await expect(f.shortName).toHaveValue('big-team');
    await f.shortName.fill('Big-Team');
    await f.create.click();
    await expect(page).toHaveURL(/\/browse\/lib-Big-Team$/);
    expect(siteCalls(s).map(([m, , body]) => `${m} ${body.id}`)).toEqual(['POST Big-Team']);
  });

  test('Create: the exact request, then the site is open, listed and pinned, with a notice and focus on its heading', async ({ page }) => {
    const s = await as(page, 'sam');
    await createButton(page).click();
    const f = dialogFields(page);
    await f.title.fill('Projekt Åre');
    await f.description.fill('The **new** site\nSecond line');
    await choose(f.visibility, /^Public/);
    await f.create.click();
    await expect(createDialog(page)).toHaveCount(0);
    expect(siteCalls(s)).toEqual([[
      'POST', '/sites', { id: 'projekt-are', title: 'Projekt Åre', description: 'The **new** site\nSecond line', visibility: 'PUBLIC' },
    ]]);
    await expect(page).toHaveURL(/\/browse\/lib-projekt-are$/);
    await expect(heading(page)).toHaveText('Projekt Åre');
    await expect(heading(page)).toBeFocused();
    await expect(notices(page).getByRole('status')).toHaveText('The site “Projekt Åre” was created.');
    // The creator is its manager and it is their favourite.
    await expect(nav(page).getByRole('list', { name: 'Pinned' }).getByRole('link', { name: 'Projekt Åre' })).toBeVisible();
    await expect(pen(page)).toBeVisible();
    await expect(membersButton(page)).toBeVisible();
    expect(s.sites!.find((x) => x.id === 'projekt-are')).toMatchObject({ title: 'Projekt Åre', visibility: 'PUBLIC', creator: 'sam' });
  });

  test('Private is the default and an empty description is sent as such', async ({ page }) => {
    const s = await as(page, 'sam');
    await createButton(page).click();
    await dialogFields(page).title.fill('Quiet');
    await dialogFields(page).create.click();
    await expect(page).toHaveURL(/\/browse\/lib-quiet$/);
    expect(siteCalls(s)).toEqual([['POST', '/sites', { id: 'quiet', title: 'Quiet', description: '', visibility: 'PRIVATE' }]]);
  });

  test('Cancel and Escape return focus to the button', async ({ page }) => {
    const s = await as(page, 'sam');
    await createButton(page).click();
    await createDialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(createDialog(page)).toHaveCount(0);
    await expect(createButton(page)).toBeFocused();
    await createButton(page).press('Enter');
    await expect(createDialog(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(createButton(page)).toBeFocused();
    expect(siteCalls(s)).toEqual([]);
  });

  test('a short name in use is said under the field, the dialog stays and another name goes through', async ({ page }) => {
    const s = await as(page, 'sam');
    await createButton(page).click();
    const f = dialogFields(page);
    await f.title.fill('Demo');
    await expect(f.shortName).toHaveValue('demo');
    await f.create.click();
    await expect(f.shortName).toHaveAccessibleDescription(/This short name is already in use\. Choose another\./);
    await expect(f.shortName).toBeFocused();
    await expect(f.shortName).toHaveAttribute('aria-invalid', 'true');
    // Never the repository's text.
    await expect(createDialog(page)).not.toContainText('Unable to create site');
    await expect(createDialog(page)).toBeVisible();
    await f.shortName.fill('demo-2');
    await f.create.click();
    await expect(page).toHaveURL(/\/browse\/lib-demo-2$/);
    expect(siteCalls(s).map(([m, , body]) => `${m} ${body.id}`)).toEqual(['POST demo', 'POST demo-2']);
  });

  test('an id the repository does not accept is a field error; any other refusal is a general error that keeps the input', async ({ page }) => {
    const s = await as(page, 'sam', '/browse/lib', {
      expired: false,
      siteWriteAnswers: [{ status: 400, summary: 'Invalid site id - should consist of alphanumeric/dash characters' }, { status: 403 }],
    });
    await createButton(page).click();
    const f = dialogFields(page);
    await f.title.fill('Odd');
    await f.create.click();
    await expect(f.shortName).toHaveAccessibleDescription(/The repository did not accept this short name/);
    await expect(createDialog(page)).not.toContainText('alphanumeric');
    // The field error stays until the field changes.
    await f.title.fill('Odder');
    await f.create.click();
    await expect(alertIn(createDialog(page))).toHaveText('The site could not be created. Try again later.');
    await expect(f.title).toHaveValue('Odder');
    expect(siteCalls(s)).toHaveLength(2);
    await f.create.click();
    await expect(page).toHaveURL(/\/browse\/lib-odder$/);
  });

  test('a 400 that is not about the short name is the general error, not a field error', async ({ page }) => {
    await as(page, 'sam', '/browse/lib', { expired: false, siteWriteAnswers: [{ status: 400, summary: 'Site title is expected: null' }] });
    await createButton(page).click();
    const f = dialogFields(page);
    await f.title.fill('Odd');
    await f.create.click();
    await expect(alertIn(createDialog(page))).toHaveText('The site could not be created. Try again later.');
    await expect(f.shortName).not.toHaveAccessibleDescription(/did not accept/);
    await expect(createDialog(page)).not.toContainText('Site title is expected');
  });

  for (const answer of ['drop', 502] as const) {
    test(`a lost answer (${answer}) says the site may have been created and the list is read again`, async ({ page }) => {
      const s = await as(page, 'sam', '/browse/lib', { expired: false, siteWriteAnswers: [answer === 'drop' ? 'drop' : { status: answer }] });
      let lists = 0;
      page.on('request', (r) => /\/versions\/1\/sites\?/.test(r.url()) && lists++);
      await createButton(page).click();
      await dialogFields(page).title.fill('Maybe');
      await dialogFields(page).create.click();
      await expect(alertIn(createDialog(page))).toHaveText(/^The repository did not answer: the site may or may not have been created\./);
      await expect.poll(() => lists).toBeGreaterThan(0);
      expect(siteCalls(s)).toHaveLength(1);
    });
  }

  test('pressed many times, one request is sent', async ({ page }) => {
    let release!: () => void;
    const s = await as(page, 'sam', '/browse/lib', { expired: false, siteHold: new Promise<void>((resolve) => (release = resolve)) });
    await createButton(page).click();
    await dialogFields(page).title.fill('Once');
    for (let i = 0; i < 3; i++) await dialogFields(page).create.click({ force: true });
    await page.keyboard.press('Enter');
    await expect.poll(() => siteCalls(s).length).toBe(1);
    // Busy: Escape does not close it.
    await page.keyboard.press('Escape');
    await expect(createDialog(page)).toBeVisible();
    release();
    await expect(page).toHaveURL(/\/browse\/lib-once$/);
    expect(siteCalls(s)).toHaveLength(1);
  });
});

test.describe('who is offered Manage members', () => {
  test('a manager of the site, next to the pen; a repository administrator who is no member gets the pen only', async ({ page }) => {
    await as(page, 'admin');
    await expect(pen(page)).toBeVisible();
    await expect(membersButton(page)).toBeVisible();
    // Next to the pen: the pen first.
    const [penBox, membersBox] = [await pen(page).boundingBox(), await membersButton(page).boundingBox()];
    expect(membersBox!.x).toBeGreaterThan(penBox!.x);
    expect(Math.abs(membersBox!.y - penBox!.y)).toBeLessThan(4);
  });

  test('not a repository administrator who is no member of the site', async ({ page }) => {
    await as(page, 'sam', '/browse/lib2');
    await expect(heading(page)).toHaveText('Zeta Site');
    await expect(pen(page)).toBeVisible();
    await expect(membersButton(page)).toHaveCount(0);
  });

  for (const user of ['cora', 'rita']) {
    test(`not ${user === 'cora' ? 'a collaborator' : 'a consumer'}`, async ({ page }) => {
      await as(page, user);
      await expect(heading(page)).toHaveText('Demo Site');
      await expect(membersButton(page)).toHaveCount(0);
      await expect(pen(page)).toHaveCount(0);
    });
  }

  test('not on a folder page', async ({ page }) => {
    await as(page, 'admin', '/browse/alpha');
    await expect(heading(page)).toHaveText('Alpha');
    await expect(membersButton(page)).toHaveCount(0);
  });
});

test.describe('the members dialog', () => {
  test('two lists, users the site has itself and groups, with the explanation; a user only in a group is not one of them', async ({ page }) => {
    const requests: string[] = [];
    page.on('request', (r) => /\/sites\/demo\/(group-)?members/.test(r.url()) && requests.push(decodeURIComponent(new URL(r.url()).pathname.slice(API.length) + new URL(r.url()).search)));
    await as(page, 'admin', '/browse/lib', seeded());
    await membersButton(page).click();
    await expect(membersDialog(page).getByRole('heading', { level: 2 })).toHaveText('Members of “Demo Site”');
    await expect(membersDialog(page)).toContainText('People who are members only through a group are not listed one by one');
    await expect.poll(() => rows(usersList(page))).toEqual([
      'Administrator | SiteManager', 'Cora Collaborator | SiteCollaborator', 'Rita Reader | SiteConsumer', 'Sam Sysadmin | SiteManager',
    ]);
    await expect(rowOf(usersList(page), 'Rita Reader')).toContainText('rita@example.com');
    await expect.poll(() => rows(groupsList(page))).toEqual(['Reviewers | SiteContributor']);
    await expect(membersDialog(page)).not.toContainText('Bob Builder');
    expect(requests).toContain('/sites/demo/members?skipCount=0&maxItems=50&where=(isMemberOfGroup=false)');
    expect(requests).toContain('/sites/demo/group-members?skipCount=0&maxItems=50');
    // Names for the role: the existing labels.
    await expect(roleSelect(page, 'Rita Reader').locator('option')).toHaveText(['Site Manager', 'Site Collaborator', 'Site Contributor', 'Site Consumer']);
  });

  test('each member says in words whether it is a user or a group', async ({ page }) => {
    await as(page, 'admin', '/browse/lib', seeded());
    await membersButton(page).click();
    await expect(rowOf(usersList(page), 'Rita Reader').getByRole('img')).toHaveAccessibleName('User');
    await expect(rowOf(groupsList(page), 'Reviewers').getByRole('img')).toHaveAccessibleName('Group');
  });

  test('no members at all: a line says so; Escape closes and focus returns to the button', async ({ page }) => {
    await as(page, 'admin', '/browse/lib', seeded({ memberships: { demo: { users: { admin: 'SiteManager' }, groups: {} } } }));
    await membersButton(page).press('Enter');
    await expect(membersDialog(page)).toContainText('No groups are members of this site.');
    await page.keyboard.press('Escape');
    await expect(membersDialog(page)).toHaveCount(0);
    await expect(membersButton(page)).toBeFocused();
  });

  test('a long list is paged with Show more, and the filter works on what is loaded and says so', async ({ page }) => {
    const users = Object.fromEntries([['admin', 'SiteManager'], ...Array.from({ length: 120 }, (_, i) => [`u-${String(i).padStart(3, '0')}`, 'SiteConsumer'])]);
    const asked: string[] = [];
    page.on('request', (r) => /\/sites\/demo\/members\?/.test(r.url()) && asked.push(new URL(r.url()).searchParams.get('skipCount')!));
    await as(page, 'admin', '/browse/lib', seeded({ memberships: { demo: { users, groups: {} } } }));
    await membersButton(page).click();
    await expect(usersList(page).getByRole('listitem')).toHaveCount(50);
    const more = membersDialog(page).getByRole('button', { name: 'Show more' });
    await expect(membersDialog(page).getByRole('status').filter({ hasText: 'Showing 50 of 121' })).toBeVisible();
    // The filter does not ask for anything and counts what is loaded.
    const filter = membersDialog(page).getByRole('searchbox', { name: 'Filter members' });
    await filter.fill('u-04');
    await expect(usersList(page).getByRole('listitem')).toHaveCount(9);
    await expect(membersDialog(page).getByRole('status').filter({ hasText: '50 of 121 loaded; the filter covers the loaded items.' })).toBeVisible();
    expect(asked).toEqual(['0']);
    await filter.fill('u-1');
    await expect(membersDialog(page).getByText('No loaded members match the filter.')).toBeVisible();
    await more.click();
    await expect.poll(() => asked).toEqual(['0', '50']);
    await filter.fill('');
    await expect(usersList(page).getByRole('listitem')).toHaveCount(100);
    await more.click();
    await expect(usersList(page).getByRole('listitem')).toHaveCount(121);
    await expect(more).toHaveCount(0);
    expect(asked).toEqual(['0', '50', '100']);
    await expect(membersDialog(page).getByRole('status').filter({ hasText: 'Showing 121 of 121' })).toBeVisible();
  });

  test('the filter says per list how many members match', async ({ page }) => {
    await as(page, 'admin', '/browse/lib', seeded());
    await membersButton(page).click();
    await expect.poll(() => rows(usersList(page))).toHaveLength(4);
    await membersDialog(page).getByRole('searchbox', { name: 'Filter members' }).fill('rita');
    await expect(membersDialog(page).getByRole('status').filter({ hasText: 'Users: 1 of 4 match the filter' })).toHaveCount(1);
    await expect(membersDialog(page).getByRole('status').filter({ hasText: 'Groups: 0 of 1 match the filter' })).toHaveCount(1);
  });

  test('a role changes at once with one request; the row is busy meanwhile; every place shows it', async ({ page }) => {
    let release!: () => void;
    const s = await as(page, 'admin', '/browse/lib', seeded({ siteHold: new Promise<void>((resolve) => (release = resolve)) }));
    await membersButton(page).click();
    const select = roleSelect(page, 'Rita Reader');
    await expect(select).toHaveValue('SiteConsumer');
    await select.selectOption('SiteCollaborator');
    const row = rowOf(usersList(page), 'Rita Reader');
    await expect(row).toHaveAttribute('aria-busy', 'true');
    await expect(select).toHaveAttribute('aria-disabled', 'true');
    await expect(select).toHaveValue('SiteCollaborator');
    // Nothing else can be done with the row meanwhile; other rows are free.
    await removeButton(page, 'Rita Reader').click({ force: true });
    await expect(roleSelect(page, 'Cora Collaborator')).not.toHaveAttribute('aria-disabled', 'true');
    expect(siteCalls(s, '/sites/demo/members')).toEqual([['PUT', '/sites/demo/members/rita', { role: 'SiteCollaborator' }]]);
    release();
    await expect(row).not.toHaveAttribute('aria-busy', 'true');
    await expect(select).toHaveValue('SiteCollaborator');
    await expect(membersDialog(page).getByRole('status').filter({ hasText: 'Rita Reader now has the role Site Collaborator.' })).toBeVisible();
    expect(siteCalls(s, '/sites/demo/members')).toHaveLength(1);
    expect(s.memberships!.demo.users.rita).toBe('SiteCollaborator');
  });

  test('a group\'s role and removal use the group endpoints; focus stays in the list', async ({ page }) => {
    const s = await as(page, 'admin', '/browse/lib', seeded());
    await membersButton(page).click();
    await roleSelect(page, 'Reviewers').selectOption('SiteCollaborator');
    await expect(membersDialog(page).getByRole('status').filter({ hasText: 'Reviewers now has the role Site Collaborator.' })).toBeVisible();
    await removeButton(page, 'Reviewers').click();
    await expect(groupsList(page)).toHaveCount(0);
    await expect(membersDialog(page).getByText('No groups are members of this site.')).toBeVisible();
    await expect(membersDialog(page).getByRole('heading', { name: 'Groups' })).toBeFocused();
    expect(siteCalls(s, '/sites/demo/group-members')).toEqual([
      ['PUT', '/sites/demo/group-members/GROUP_reviewers', { role: 'SiteCollaborator' }],
      ['DELETE', '/sites/demo/group-members/GROUP_reviewers', null],
    ]);
  });

  test('Remove deletes the direct membership, the row goes and focus moves to the list heading', async ({ page }) => {
    const s = await as(page, 'admin', '/browse/lib', seeded());
    await membersButton(page).click();
    await removeButton(page, 'Rita Reader').click();
    await expect(rowOf(usersList(page), 'Rita Reader')).toHaveCount(0);
    await expect(membersDialog(page).getByRole('status').filter({ hasText: 'Rita Reader was removed from the site.' })).toBeVisible();
    await expect(membersDialog(page).getByRole('heading', { name: 'Users' })).toBeFocused();
    expect(siteCalls(s, '/sites/demo/members')).toEqual([['DELETE', '/sites/demo/members/rita', null]]);
    expect(s.memberships!.demo.users.rita).toBeUndefined();
  });

  test('changing someone else needs no question; another manager may be demoted while there are two', async ({ page }) => {
    const s = await as(page, 'admin', '/browse/lib', seeded());
    await membersButton(page).click();
    await roleSelect(page, 'Sam Sysadmin').selectOption('SiteConsumer');
    await expect(roleSelect(page, 'Sam Sysadmin')).toHaveValue('SiteConsumer');
    await expect(confirmDialog(page)).toHaveCount(0);
    expect(s.memberships!.demo.users.sam).toBe('SiteConsumer');
  });

  test('the membership changes show elsewhere without a reload: the site and its permissions are read again', async ({ page }) => {
    const reads: string[] = [];
    page.on('request', (r) => r.method() === 'GET' && /\/(sites\/demo|nodes\/lib)(\?|$)|\/people\/-me-\/sites/.test(r.url()) && reads.push(new URL(r.url()).pathname.slice(API.length)));
    await as(page, 'admin', '/browse/lib', seeded());
    await membersButton(page).click();
    await expect(usersList(page).getByRole('listitem')).toHaveCount(4);
    const before = reads.length;
    await roleSelect(page, 'Rita Reader').selectOption('SiteContributor');
    await expect(membersDialog(page).getByRole('status').filter({ hasText: 'now has the role' })).toBeVisible();
    await expect.poll(() => reads.slice(before).filter((p) => p === '/sites/demo').length).toBeGreaterThan(0);
    expect(reads.slice(before).filter((p) => p === '/nodes/lib')).not.toHaveLength(0);
  });
});

test.describe('add a user or a group', () => {
  const search = (page: Page) => addDialog(page).getByRole('searchbox', { name: 'Search people and groups' });
  const people = (page: Page) => addDialog(page).getByRole('region', { name: 'People' });
  const groups = (page: Page) => addDialog(page).getByRole('region', { name: 'Groups' });

  test('a person with the chosen role (Consumer first); it appears in Users, the dialog stays open and says so', async ({ page }) => {
    const s = await as(page, 'admin', '/browse/lib', seeded());
    await membersButton(page).click();
    await membersDialog(page).getByRole('button', { name: 'Add user or group' }).click();
    await expect(addDialog(page).getByRole('heading', { level: 2 })).toHaveText('Add user or group to “Demo Site”');
    await expect(search(page)).toBeFocused();
    await expect(addDialog(page).getByRole('combobox', { name: 'Role' })).toHaveValue('SiteConsumer');
    // Only people and groups found by name: no Everyone, no site groups.
    await expect(addDialog(page)).not.toContainText('Everyone');
    await expect(addDialog(page)).toContainText('Type at least 2 characters to search.');
    await search(page).fill('bob');
    await expect(people(page).getByRole('button')).toHaveText([/Bob Builder.*bob@example\.com/]);
    await addDialog(page).getByRole('combobox', { name: 'Role' }).selectOption('SiteCollaborator');
    await people(page).getByRole('button', { name: /Bob Builder/ }).click();
    await expect(addDialog(page).getByRole('status').filter({ hasText: 'Bob Builder was added with the role Site Collaborator.' })).toBeVisible();
    expect(siteCalls(s, '/sites/demo/members')).toEqual([['POST', '/sites/demo/members', { id: 'bob', role: 'SiteCollaborator' }]]);
    await expect(people(page).getByRole('button', { name: /Bob Builder/ })).toHaveAttribute('aria-disabled', 'true');
    await expect(people(page).getByRole('button', { name: /Bob Builder/ })).toContainText('(already added)');
    await addDialog(page).getByRole('button', { name: 'Close' }).click();
    await expect(addDialog(page)).toHaveCount(0);
    await expect(membersDialog(page).getByRole('button', { name: 'Add user or group' })).toBeFocused();
    await expect(rowOf(usersList(page), 'Bob Builder')).toBeVisible();
    await expect(roleSelect(page, 'Bob Builder')).toHaveValue('SiteCollaborator');
  });

  test('a group, found by name, goes to the group endpoint and appears in Groups; no site group is offered', async ({ page }) => {
    const s = await as(page, 'admin', '/browse/lib', seeded());
    await membersButton(page).click();
    await membersDialog(page).getByRole('button', { name: 'Add user or group' }).click();
    await search(page).fill('site');
    await expect(groups(page)).toContainText('No matches.');
    await search(page).fill('Editors');
    await expect(groups(page).getByRole('button')).toHaveText([/Editors/]);
    await addDialog(page).getByRole('combobox', { name: 'Role' }).selectOption('SiteContributor');
    await groups(page).getByRole('button', { name: /Editors/ }).click();
    await expect(addDialog(page).getByRole('status').filter({ hasText: 'Editors was added with the role Site Contributor.' })).toBeVisible();
    expect(siteCalls(s, '/sites/demo/group-members')).toEqual([['POST', '/sites/demo/group-members', { id: 'GROUP_editors', role: 'SiteContributor' }]]);
    await page.keyboard.press('Escape');
    await expect.poll(() => rows(groupsList(page))).toEqual(['Editors | SiteContributor', 'Reviewers | SiteContributor']);
  });

  test('already a member (someone else added them meanwhile): said by name, and the list is read again', async ({ page }) => {
    const s = await as(page, 'admin', '/browse/lib', seeded());
    await membersButton(page).click();
    await expect(usersList(page).getByRole('listitem')).toHaveCount(4);
    s.memberships!.demo.users.ann = 'SiteConsumer';
    await membersDialog(page).getByRole('button', { name: 'Add user or group' }).click();
    await search(page).fill('ann');
    await people(page).getByRole('button', { name: /Ann Author/ }).click();
    await expect(alertIn(addDialog(page))).toHaveText('Ann Author is already a member of this site.');
    await expect(addDialog(page)).not.toContainText('is already a member of site demo');
    await expect(people(page).getByRole('button', { name: /Ann Author/ })).toContainText('(already added)');
    await page.keyboard.press('Escape');
    await expect(rowOf(usersList(page), 'Ann Author')).toBeVisible();
  });

  test('an unknown user or group, a refusal and a lost connection each have their own text', async ({ page }) => {
    const s = await as(page, 'admin', '/browse/lib', seeded({
      siteWriteAnswers: [
        { status: 404, summary: 'The entity with id: bob was not found' },
        { status: 403, summary: 'Permission was denied' },
        'drop',
      ],
    }));
    await membersButton(page).click();
    await membersDialog(page).getByRole('button', { name: 'Add user or group' }).click();
    await search(page).fill('bob');
    const bob = people(page).getByRole('button', { name: /Bob Builder/ });
    await bob.click();
    await expect(alertIn(addDialog(page))).toHaveText('“Bob Builder” was not found in the repository.');
    await bob.click();
    await expect(alertIn(addDialog(page))).toHaveText('You are not allowed to change the members of this site. The lists have been refreshed.');
    await bob.click();
    await expect(alertIn(addDialog(page))).toHaveText(/^The repository did not answer: the change for “Bob Builder” may or may not have been made\./);
    expect(siteCalls(s, '/sites/demo/members')).toHaveLength(3);
    // Nothing was added by the refused ones, and a failure never shows the repository's own text.
    await bob.click();
    await expect(addDialog(page).getByRole('status').filter({ hasText: 'Bob Builder was added' })).toBeVisible();
    await expect(alertIn(addDialog(page))).toHaveCount(0);
  });
});

test.describe('refusals and the rules', () => {
  test('a user who is no member any more (removed by someone else): said, and the list is read again', async ({ page }) => {
    const s = await as(page, 'admin', '/browse/lib', seeded());
    await membersButton(page).click();
    await expect(usersList(page).getByRole('listitem')).toHaveCount(4);
    delete s.memberships!.demo.users.rita;
    let reads = 0;
    page.on('request', (r) => /\/sites\/demo\/members\?/.test(r.url()) && reads++);
    await roleSelect(page, 'Rita Reader').selectOption('SiteContributor');
    await expect(alertIn(membersDialog(page))).toHaveText('Rita Reader is not a member of this site (any more). The lists have been refreshed.');
    await expect(rowOf(usersList(page), 'Rita Reader')).toHaveCount(0);
    expect(reads).toBe(1);
  });

  test('not allowed (422 or 403): says so and reads the lists and the site again; no connection: may or may not have been made', async ({ page }) => {
    const s = await as(page, 'admin', '/browse/lib', seeded({
      siteWriteAnswers: [
        { status: 422, summary: 'The current user does not have permissions to modify the membership details of the site demo.' },
        { status: 403, summary: 'Permission was denied' },
        'drop',
      ],
    }));
    await membersButton(page).click();
    await expect(usersList(page).getByRole('listitem')).toHaveCount(4);
    let reads = 0;
    let siteReads = 0;
    page.on('request', (r) => /\/sites\/demo\/members\?/.test(r.url()) && reads++);
    page.on('request', (r) => r.method() === 'GET' && /\/sites\/demo\?/.test(r.url() + '?') && siteReads++);
    const select = roleSelect(page, 'Rita Reader');
    await select.selectOption('SiteContributor');
    await expect(alertIn(membersDialog(page))).toHaveText('You are not allowed to change the members of this site. The lists have been refreshed.');
    await expect(select).toHaveValue('SiteConsumer');
    await expect.poll(() => siteReads).toBeGreaterThan(0);
    await removeButton(page, 'Rita Reader').click();
    await expect(alertIn(membersDialog(page))).toHaveText('You are not allowed to change the members of this site. The lists have been refreshed.');
    await select.selectOption('SiteContributor');
    await expect(alertIn(membersDialog(page))).toHaveText(/^The repository did not answer: the change for “Rita Reader” may or may not have been made\./);
    expect(reads).toBe(3);
    expect(s.memberships!.demo.users.rita).toBe('SiteConsumer');
    // The next success clears the message.
    await select.selectOption('SiteContributor');
    await expect(alertIn(membersDialog(page))).toHaveCount(0);
  });

  test('the only manager cannot demote or remove themself: a site needs a manager; both ask first and the dialog stays', async ({ page }) => {
    const s = await as(page, 'admin', '/browse/lib', seeded({ memberships: { demo: { users: { admin: 'SiteManager', rita: 'SiteConsumer' }, groups: {} } } }));
    await membersButton(page).click();
    await roleSelect(page, 'Administrator').selectOption('SiteConsumer');
    await expect(confirmDialog(page).getByRole('heading', { level: 2 })).toHaveText('Change your own role?');
    await confirmDialog(page).getByRole('button', { name: 'Change my role' }).click();
    await expect(alertIn(membersDialog(page))).toHaveText('A site needs at least one manager. Make someone else a manager first.');
    await expect(roleSelect(page, 'Administrator')).toHaveValue('SiteManager');
    await removeButton(page, 'Administrator').click();
    await expect(confirmDialog(page).getByRole('heading', { level: 2 })).toHaveText('Remove yourself from the site?');
    await confirmDialog(page).getByRole('button', { name: 'Remove me' }).click();
    await expect(alertIn(membersDialog(page))).toHaveText('A site needs at least one manager. Make someone else a manager first.');
    await expect(rowOf(usersList(page), 'Administrator')).toBeVisible();
    expect(siteCalls(s, '/sites/demo/members').map(([m]) => m)).toEqual(['PUT', 'DELETE']);
    await expect(membersDialog(page)).toBeVisible();
    await expect(pen(page)).toHaveCount(1);
    expect(s.memberships!.demo.users.admin).toBe('SiteManager');
  });
});

test.describe('rights lost while the members dialog is open', () => {
  const lostManager = 'You are no longer a manager of “Demo Site”, so you cannot change its members. The page has been refreshed.';
  const lostAccess = 'You no longer have access to “Demo Site”, so you cannot manage it. The page has been refreshed.';
  const unclear = (name: string) => `The change for “${name}” was not made. If ${name} is the only manager, a site needs at least one manager: make someone else a manager first.`;

  /** The dialog is gone, the notice says why, the pen and the members button went with the role, and focus is on the heading. */
  async function expectLost(page: Page, text: string) {
    await expect(notices(page).getByRole('alert')).toHaveText(text);
    await expect(membersDialog(page)).toHaveCount(0);
    await expect(addDialog(page)).toHaveCount(0);
    await expect(pen(page)).toHaveCount(0);
    await expect(membersButton(page)).toHaveCount(0);
    await expect(heading(page)).toBeFocused();
    expect((await axe(page)).violations).toEqual([]);
  }

  test('a role change refused (422) after the user was demoted by someone else: said, the dialog closes and the controls go', async ({ page }) => {
    const s = await as(page, 'admin', '/browse/lib', seeded());
    await membersButton(page).click();
    await expect(usersList(page).getByRole('listitem')).toHaveCount(4);
    s.memberships!.demo.users.admin = 'SiteCollaborator';
    await roleSelect(page, 'Rita Reader').selectOption('SiteContributor');
    await expectLost(page, lostManager);
    expect(s.memberships!.demo.users.rita).toBe('SiteConsumer');
  });

  test('a removal refused (403) after the user was demoted: the same', async ({ page }) => {
    const s = await as(page, 'admin', '/browse/lib', seeded());
    await membersButton(page).click();
    await expect(usersList(page).getByRole('listitem')).toHaveCount(4);
    s.memberships!.demo.users.admin = 'SiteCollaborator';
    await removeButton(page, 'Rita Reader').click();
    await expectLost(page, lostManager);
    expect(s.memberships!.demo.users.rita).toBe('SiteConsumer');
  });

  test('removed from the private site meanwhile (404 "relationship resource"): no access, said, no rows left and the app stays up', async ({ page }) => {
    const s = await as(page, 'admin', '/browse/lib', seeded());
    await membersButton(page).click();
    await expect(usersList(page).getByRole('listitem')).toHaveCount(4);
    delete s.memberships!.demo.users.admin;
    await roleSelect(page, 'Rita Reader').selectOption('SiteContributor');
    await expectLost(page, lostAccess);
    await expect(main(page)).not.toBeEmpty();
    await expect(nav(page).getByRole('link', { name: 'Demo Site' })).toHaveCount(0);
  });

  test('a 404 for a user who is still a manager keeps the "not found" text and the dialog; the site is read again', async ({ page }) => {
    await as(page, 'admin', '/browse/lib', seeded({ siteWriteAnswers: [{ status: 404, summary: 'The entity with id: rita was not found' }] }));
    await membersButton(page).click();
    await expect(usersList(page).getByRole('listitem')).toHaveCount(4);
    let siteReads = 0;
    page.on('request', (r) => r.method() === 'GET' && /\/sites\/demo$/.test(new URL(r.url()).pathname) && siteReads++);
    await removeButton(page, 'Rita Reader').click();
    await expect(alertIn(membersDialog(page))).toHaveText('“Rita Reader” was not found in the repository.');
    expect(siteReads).toBe(1);
    await expect(pen(page)).toHaveCount(1);
  });

  test('add refused (403) after the user was demoted: both dialogs close and the controls go', async ({ page }) => {
    const s = await as(page, 'admin', '/browse/lib', seeded());
    await membersButton(page).click();
    await membersDialog(page).getByRole('button', { name: 'Add user or group' }).click();
    s.memberships!.demo.users.admin = 'SiteCollaborator';
    await addDialog(page).getByRole('searchbox', { name: 'Search people and groups' }).fill('bob');
    await addDialog(page).getByRole('region', { name: 'People' }).getByRole('button', { name: /Bob Builder/ }).click();
    await expectLost(page, lostManager);
    expect(siteCalls(s, '/sites/demo/members')).toEqual([['POST', '/sites/demo/members', { id: 'bob', role: 'SiteConsumer' }]]);
    expect(s.memberships!.demo.users.bob).toBeUndefined();
  });

  test('the last manager rule in another language: a 422 or a removal\'s 400 that no text explains says so, once', async ({ page }) => {
    await as(page, 'admin', '/browse/lib', seeded({
      siteWriteAnswers: [{ status: 422, summary: 'Ändringen nekades' }, { status: 400, summary: 'Kan inte ta bort sista ansvarig' }],
    }));
    await membersButton(page).click();
    await expect(usersList(page).getByRole('listitem')).toHaveCount(4);
    await roleSelect(page, 'Rita Reader').selectOption('SiteContributor');
    await expect(alertIn(membersDialog(page))).toHaveText(unclear('Rita Reader'));
    await removeButton(page, 'Rita Reader').click();
    await expect(alertIn(membersDialog(page))).toHaveText(unclear('Rita Reader'));
    await expect(membersDialog(page)).toBeVisible();
    await expect(pen(page)).toHaveCount(1);
  });

  test('an unexplained 422 for a user who is no manager any more is lost rights, not the last manager rule', async ({ page }) => {
    const s = await as(page, 'admin', '/browse/lib', seeded({ siteWriteAnswers: [{ status: 422, summary: 'Ändringen nekades' }] }));
    await membersButton(page).click();
    await expect(usersList(page).getByRole('listitem')).toHaveCount(4);
    s.memberships!.demo.users.admin = 'SiteConsumer';
    await roleSelect(page, 'Rita Reader').selectOption('SiteContributor');
    await expectLost(page, lostManager);
  });

  test('the notice and the unclear refusal are in Swedish too', async ({ page }) => {
    const s = await as(page, 'admin', '/browse/lib', seeded({ siteWriteAnswers: [{ status: 422, summary: 'Ändringen nekades' }] }));
    await inLanguage(page, 'sv');
    await page.getByRole('button', { name: 'Hantera medlemmar' }).click();
    await expect(usersList(page).getByRole('listitem')).toHaveCount(4);
    await membersDialog(page).getByRole('combobox', { name: 'Roll för Rita Reader' }).selectOption('SiteContributor');
    await expect(alertIn(membersDialog(page))).toHaveText(
      'Ändringen för ”Rita Reader” gjordes inte. Om Rita Reader är den enda ansvariga måste en samarbetsyta ha minst en ansvarig: gör någon annan ansvarig först.',
    );
    s.memberships!.demo.users.admin = 'SiteCollaborator';
    await membersDialog(page).getByRole('combobox', { name: 'Roll för Rita Reader' }).selectOption('SiteContributor');
    await expect(notices(page).getByRole('alert')).toHaveText('Du är inte längre ansvarig för ”Demo Site” och kan därför inte ändra medlemmarna. Sidan har uppdaterats.');
    await expect(membersDialog(page)).toHaveCount(0);
    await expect(heading(page)).toBeFocused();
  });

  test('the mock answers a non-member\'s PUT on a private site with 404, as the repository does', async ({ page }) => {
    const s = await as(page, 'bob', '/browse/lib2');
    const status = await page.evaluate(async (url) => (await fetch(url, { method: 'PUT', body: JSON.stringify({ title: 'Mine' }) })).status, `${API}/sites/demo`);
    expect(status).toBe(404);
    expect(s.sites!.find((x) => x.id === 'demo')!.title).toBe('Demo Site');
  });
});

test.describe('changing or removing yourself', () => {
  test('asks first; Cancel sends nothing', async ({ page }) => {
    const s = await as(page, 'admin', '/browse/lib', seeded());
    await membersButton(page).click();
    await roleSelect(page, 'Administrator').selectOption('SiteCollaborator');
    await expect(confirmDialog(page)).toContainText('You will no longer be able to manage the members and the information of “Demo Site”.');
    await expect(confirmDialog(page).getByRole('button', { name: 'Cancel' })).toBeFocused();
    await confirmDialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(confirmDialog(page)).toHaveCount(0);
    await expect(roleSelect(page, 'Administrator')).toHaveValue('SiteManager');
    await removeButton(page, 'Administrator').click();
    await page.keyboard.press('Escape');
    await expect(confirmDialog(page)).toHaveCount(0);
    expect(siteCalls(s, '/sites/demo/members')).toEqual([]);
    await expect(membersDialog(page)).toBeVisible();
  });

  test('a new role: the dialog closes, the pen and the members button go, a notice says so and focus is on the heading', async ({ page }) => {
    const s = await as(page, 'admin', '/browse/lib', seeded());
    await membersButton(page).click();
    await roleSelect(page, 'Administrator').selectOption('SiteCollaborator');
    await confirmDialog(page).getByRole('button', { name: 'Change my role' }).click();
    await expect(membersDialog(page)).toHaveCount(0);
    expect(siteCalls(s, '/sites/demo/members')).toEqual([['PUT', '/sites/demo/members/admin', { role: 'SiteCollaborator' }]]);
    await expect(notices(page).getByRole('status')).toHaveText('Your role in “Demo Site” is now Site Collaborator.');
    await expect(pen(page)).toHaveCount(0);
    await expect(membersButton(page)).toHaveCount(0);
    await expect(heading(page)).toHaveText('Demo Site');
    await expect(heading(page)).toBeFocused();
  });

  test('leaving a private site: access is gone, the start page opens with a notice and the site is not listed', async ({ page }) => {
    const s = await as(page, 'admin', '/browse/lib', seeded());
    await membersButton(page).click();
    await removeButton(page, 'Administrator').click();
    await expect(confirmDialog(page)).toContainText('You will lose access to “Demo Site”, which is private, and cannot manage it.');
    await confirmDialog(page).getByRole('button', { name: 'Remove me' }).click();
    expect(siteCalls(s, '/sites/demo/members')).toEqual([['DELETE', '/sites/demo/members/admin', null]]);
    await expect(page).toHaveURL(/\/browse\/lib2$/);
    await expect(heading(page)).toHaveText('Zeta Site');
    await expect(notices(page).getByRole('status')).toHaveText('You were removed from “Demo Site”. It is private, so you no longer have access to it.');
    await expect(nav(page).getByRole('link', { name: 'Zeta Site' })).toBeVisible();
    await expect(nav(page).getByRole('link', { name: 'Demo Site' })).toHaveCount(0);
  });

  test('leaving a public site: it stays open, without the pen and the members button', async ({ page }) => {
    const s = await as(page, 'admin', '/browse/lib', seeded({ sites: [{ ...SITE, visibility: 'PUBLIC' }, OTHER_SITE] }));
    await membersButton(page).click();
    await removeButton(page, 'Administrator').click();
    await expect(confirmDialog(page)).toContainText('You will no longer be a member of “Demo Site” and cannot manage it.');
    await confirmDialog(page).getByRole('button', { name: 'Remove me' }).click();
    await expect(membersDialog(page)).toHaveCount(0);
    await expect(notices(page).getByRole('status')).toHaveText('You were removed from “Demo Site”.');
    await expect(page).toHaveURL(/\/browse\/lib$/);
    await expect(pen(page)).toHaveCount(0);
    await expect(membersButton(page)).toHaveCount(0);
    await expect(heading(page)).toBeFocused();
    expect(s.memberships!.demo.users.admin).toBeUndefined();
  });
});

test.describe('Public or Private in the site edit', () => {
  const radio = (page: Page, name: RegExp) => editDialog(page).getByRole('radiogroup', { name: 'Visibility' }).getByRole('radio', { name });
  const save = (page: Page) => editDialog(page).getByRole('button', { name: 'Save' });
  const demo = (s: MockState) => s.sites!.find((x) => x.id === 'demo')!;
  const puts = (s: MockState) => siteCalls(s).filter(([m]) => m === 'PUT');

  test('the site\'s visibility is chosen; switching sends nothing but the visibility and everything shows it', async ({ page }) => {
    const s = await as(page, 'admin');
    await pen(page).click();
    await expect(radio(page, /^Private/)).toBeChecked();
    await expect(radio(page, /^Public/)).not.toBeChecked();
    await expect(editDialog(page)).not.toContainText('moderated');
    await choose(editDialog(page), /^Public/);
    await save(page).click();
    await expect(editDialog(page)).toHaveCount(0);
    expect(puts(s)).toEqual([['PUT', '/sites/demo', { visibility: 'PUBLIC' }]]);
    expect(demo(s).visibility).toBe('PUBLIC');
    await expect(notices(page).getByRole('status')).toHaveText('The information of “Demo Site” was saved.');
    await expect(pen(page)).toBeFocused();
    // Read again: the dialog opens with the new choice.
    await pen(page).click();
    await expect(radio(page, /^Public/)).toBeChecked();
    // Unchanged: nothing is sent.
    await save(page).click();
    expect(puts(s)).toHaveLength(1);
  });

  test('only what changed is sent: the title, the description, or both with the visibility', async ({ page }) => {
    const s = await as(page, 'admin');
    await pen(page).click();
    await editDialog(page).getByRole('textbox', { name: /^Name/ }).fill('Renamed');
    await save(page).click();
    await expect(editDialog(page)).toHaveCount(0);
    await pen(page).click();
    await editDialog(page).getByRole('textbox', { name: /^Description/ }).fill('New text');
    await save(page).click();
    await expect(editDialog(page)).toHaveCount(0);
    await pen(page).click();
    await editDialog(page).getByRole('textbox', { name: /^Name/ }).fill('Renamed again');
    await editDialog(page).getByRole('textbox', { name: /^Description/ }).fill('Newer text');
    await choose(editDialog(page), /^Public/);
    await save(page).click();
    await expect(editDialog(page)).toHaveCount(0);
    expect(puts(s).map(([, , body]) => body)).toEqual([
      { title: 'Renamed' }, { description: 'New text' }, { title: 'Renamed again', description: 'Newer text', visibility: 'PUBLIC' },
    ]);
  });

  test('a moderated site says so and has neither chosen; the visibility is sent only when one is picked', async ({ page }) => {
    const s = await as(page, 'admin', '/browse/lib', { expired: false, sites: [{ ...SITE, visibility: 'MODERATED' }, OTHER_SITE] });
    await pen(page).click();
    await expect(editDialog(page).getByRole('radiogroup', { name: 'Visibility' })).toHaveAccessibleDescription(/This site is moderated\./);
    await expect(radio(page, /^Public/)).not.toBeChecked();
    await expect(radio(page, /^Private/)).not.toBeChecked();
    await editDialog(page).getByRole('textbox', { name: /^Name/ }).fill('Still moderated');
    await save(page).click();
    await expect(editDialog(page)).toHaveCount(0);
    expect(puts(s).map(([, , body]) => body)).toEqual([{ title: 'Still moderated' }]);
    expect(demo(s).visibility).toBe('MODERATED');
    await pen(page).click();
    // No choice and no change: nothing is sent.
    await save(page).click();
    expect(puts(s)).toHaveLength(1);
    await pen(page).click();
    await choose(editDialog(page), /^Private/);
    await save(page).click();
    await expect(editDialog(page)).toHaveCount(0);
    expect(puts(s).map(([, , body]) => body).at(-1)).toEqual({ visibility: 'PRIVATE' });
    expect(demo(s).visibility).toBe('PRIVATE');
  });

  test('a refusal keeps the dialog and the choice; the Swedish version of the name and description stay as before', async ({ page }) => {
    const s = await as(page, 'admin', '/browse/lib', { expired: false, siteAnswers: [{ status: 403 }] });
    await setLanguage(page, 'Svenska');
    await pen(page).click();
    await expect(editDialog(page).getByRole('radiogroup', { name: 'Synlighet' }).getByRole('radio', { name: /^Privat/ })).toBeChecked();
    await choose(editDialog(page), /^Offentlig/);
    await editDialog(page).getByRole('textbox', { name: 'Namn (svensk version)' }).fill('Demoyta');
    await editDialog(page).getByRole('button', { name: 'Spara' }).click();
    await expect(alertIn(editDialog(page))).toHaveText('Du har inte behörighet att ändra samarbetsytan.');
    await expect(editDialog(page).getByRole('radio', { name: /^Offentlig/ })).toBeChecked();
    await editDialog(page).getByRole('button', { name: 'Spara' }).click();
    await expect(editDialog(page)).toHaveCount(0);
    expect(puts(s).map(([, , body]) => body).at(-1)).toEqual({ title: 'Demoyta', visibility: 'PUBLIC' });
    expect(demo(s).ml?.sv?.title).toBe('Demoyta');
    expect(demo(s).title).toBe('Demo Site');
  });
});

for (const language of ['en', 'sv'] as const) {
  test.describe(`axe on every dialog (${language})`, () => {
    test('desktop', async ({ page }) => {
      await as(page, 'sam', '/browse/lib', seeded());
      await inLanguage(page, language);
      await createButton(page).click();
      await createDialog(page).getByRole('textbox').first().fill('X');
      await createDialog(page).getByRole('textbox', { name: /^(Short name|Kortnamn)$/ }).fill('Bad Name');
      await createDialog(page).getByRole('button', { name: /^(Create|Skapa)$/ }).click();
      await expect(createDialog(page).locator('[data-invalid]').first()).toBeVisible();
      expect((await axe(page)).violations).toEqual([]);
      await page.keyboard.press('Escape');

      await pen(page).click();
      expect((await axe(page)).violations).toEqual([]);
      await page.keyboard.press('Escape');

      await membersButton(page).click();
      await expect(usersList(page).getByRole('listitem')).toHaveCount(4);
      expect((await axe(page)).violations).toEqual([]);
      await membersDialog(page).getByRole('button', { name: /^(Add user or group|Lägg till person eller grupp)$/ }).click();
      await addDialog(page).getByRole('searchbox').fill('ann');
      await expect(addDialog(page).getByRole('button', { name: /Ann Author/ })).toBeVisible();
      expect((await axe(page)).violations).toEqual([]);
      await addDialog(page).getByRole('button', { name: /^(Close|Stäng)$/ }).click();
      // The signed-in user is Sam: removing oneself asks first.
      await removeButtonAny(page, 'Sam Sysadmin').click();
      await expect(confirmDialog(page)).toBeVisible();
      expect((await axe(page)).violations).toEqual([]);
    });

    test('mobile: no horizontal scroll, touch targets, axe', async ({ page }) => {
      await page.setViewportSize({ width: 375, height: 812 });
      await as(page, 'sam', '/browse/lib', seeded());
      // The plus is in the drawer, with the Sites heading; so is the language.
      await page.getByRole('banner').getByRole('button', { name: /^(Menu|Meny)$/ }).click();
      const drawer = page.getByRole('dialog', { name: /^(Menu|Meny)$/ });
      if (language === 'sv') await setLanguage(drawer, 'Svenska');
      await expect(drawer.getByRole('button', { name: /^(Create site|Skapa samarbetsyta)$/ })).toBeVisible();
      await checkView(page);
      await drawer.getByRole('button', { name: /^(Create site|Skapa samarbetsyta)$/ }).click();
      await expect(createDialog(page)).toBeVisible();
      await checkView(page);
      await createDialog(page).getByRole('button', { name: /^(Create|Skapa)$/ }).click();
      await checkView(page);
      await page.keyboard.press('Escape');
      if (await drawer.count()) await drawer.getByRole('button', { name: /^(Close|Stäng)$/ }).click();
      await expect(drawer).toHaveCount(0);

      await checkView(page);
      await pen(page).click();
      await checkView(page);
      await page.keyboard.press('Escape');
      await membersButton(page).click();
      await expect(usersList(page).getByRole('listitem')).toHaveCount(4);
      await checkView(page);
      await membersDialog(page).getByRole('button', { name: /^(Add user or group|Lägg till person eller grupp)$/ }).click();
      await addDialog(page).getByRole('searchbox').fill('ann');
      await expect(addDialog(page).getByRole('button', { name: /Ann Author/ })).toBeVisible();
      await checkView(page);
      await addDialog(page).getByRole('button', { name: /^(Close|Stäng)$/ }).click();
      // The signed-in user is Sam: removing oneself asks first.
      await removeButtonAny(page, 'Sam Sysadmin').click();
      await expect(confirmDialog(page)).toBeVisible();
      await checkView(page);
      await expectNoOverflow(page);
      await expectTouchTargets(page);
    });
  });
}

/** The Remove button of a member in either language. */
const removeButtonAny = (page: Page, name: string) => membersDialog(page).getByRole('button', { name: new RegExp(`^(Remove ${name} from the site|Ta bort ${name} från samarbetsytan)$`) });

test('the dialogs are in Swedish with the repository\'s texts never shown', async ({ page }) => {
  const s = await as(page, 'sam', '/browse/lib', seeded());
  await inLanguage(page, 'sv');
  await expect(createButton(page)).toHaveAttribute('aria-label', 'Skapa samarbetsyta');
  await createButton(page).click();
  await expect(createDialog(page).getByRole('textbox', { name: 'Kortnamn' })).toBeVisible();
  await expect(createDialog(page).getByRole('radiogroup', { name: 'Synlighet' })).toBeVisible();
  await createDialog(page).getByRole('textbox', { name: /^Namn/ }).fill('Demo');
  await createDialog(page).getByRole('button', { name: 'Skapa', exact: true }).click();
  await expect(createDialog(page).getByRole('textbox', { name: 'Kortnamn' })).toHaveAccessibleDescription(/Kortnamnet används redan/);
  await page.keyboard.press('Escape');
  await membersButton(page).click();
  await expect(membersDialog(page).getByRole('heading', { level: 2 })).toHaveText('Medlemmar i ”Demo Site”');
  await expect(membersDialog(page)).toContainText('Personer som bara är medlemmar genom en grupp listas inte en och en');
  await membersDialog(page).getByRole('combobox', { name: 'Roll för Rita Reader' }).selectOption('SiteContributor');
  await expect(membersDialog(page).getByRole('status').filter({ hasText: 'Rita Reader har nu rollen Bidragsgivare i samarbetsytan.' })).toBeVisible();
  await membersDialog(page).getByRole('button', { name: 'Ta bort Rita Reader från samarbetsytan' }).click();
  await expect(rowOf(usersList(page), 'Rita Reader')).toHaveCount(0);
  expect(siteCalls(s, '/sites/demo/members').map(([m]) => m)).toEqual(['PUT', 'DELETE']);
});
