import { expect, test, type Page } from '@playwright/test';
import { axe, controlRoot, login, mockBackend, panelHasItem, panelMore, signIn, type MockState, setLanguage } from './helpers';
import { checkView } from './mobile-helpers';

// Shared Files and My Files: the repository's Shared folder and the user's home folder, browsed like a site's folders.
// The mock answers as ACS 26.1 does (see "Shared Files and My Files" in README.md).
test.use({ locale: 'en-US', timezoneId: 'UTC' });

const API = '/repository/api/-default-/public/alfresco/versions/1';
const state = (extra: Partial<MockState> = {}): MockState => ({ expired: false, ...extra });
// A root's panel: the folder information, plus Rules (on by default); no properties form, permissions or comments.
const ROOT_TABS = ['Properties', 'Rules'];
const main = (page: Page) => page.getByRole('main');
const heading = (page: Page) => main(page).getByRole('heading', { level: 1 });
const nav = (page: Page) => page.getByRole('navigation', { name: /^(Browse|Bläddra)$/ });
const drawer = (page: Page) => page.getByRole('dialog', { name: /^(Menu|Meny)$/ });
const rootRows = (page: Page) => nav(page).locator('.nav-section').first().getByRole('link');
const tree = (page: Page) => page.getByRole('tree', { name: /^(Folders|Mappar)$/ });
const crumbs = (page: Page) => main(page).getByRole('navigation', { name: /^(Breadcrumb|Sökväg)$/ }).getByRole('listitem');
const details = (page: Page) => page.getByRole('complementary');
const table = (page: Page) => page.locator('table.doc-table');
const row = (page: Page, name: string) => table(page).getByRole('row', { name: new RegExp(name.replace('.', '\\.')) });
const folderCards = (page: Page) => main(page).getByRole('region', { name: /^Folders/ }).getByRole('link');
const more = (page: Page, name: string) => main(page).getByRole('button', { name: `More actions for ${name}`, exact: true });
const menuItems = (page: Page) => page.getByRole('menu').getByRole('menuitem');
const createButton = (page: Page) => main(page).getByRole('button', { name: 'Create' });
const dialog = (page: Page) => page.getByRole('dialog').or(page.getByRole('alertdialog'));
const notices = (page: Page) => page.getByRole('region', { name: 'Notifications' });
const bar = (page: Page) => page.getByRole('group', { name: 'Actions for the checked items' });
const writes = (s: MockState) => s.writes!.map((w) => `${w.method} ${w.path.replace(API, '')}`);

/** app.config.json as the deployment says it (everything else is left to the defaults). */
async function configure(page: Page, roots: Record<string, unknown>) {
  await page.context().route('**/app.config.json', (route) => route.fulfill({ json: { roots } }));
}

async function toSwedish(page: Page) {
  await setLanguage(page.getByRole('banner'), 'Svenska');
  await expect(page.locator('html')).toHaveAttribute('lang', 'sv');
}

/** What the row menu of `name` offers. */
async function offered(page: Page, name: string) {
  await more(page, name).click();
  const items = await menuItems(page).allTextContents();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  return items;
}

test.describe('the rows in the left panel', () => {
  test('Shared Files and My Files come first, above the Sites, and lead to /shared and /my', async ({ page }) => {
    await login(page, state());
    await expect(rootRows(page)).toHaveText(['Shared Files', 'My Files']);
    await expect(rootRows(page).first()).toHaveAttribute('href', /\/shared$/);
    await expect(rootRows(page).last()).toHaveAttribute('href', /\/my$/);
    // No pin button, no current mark while a site is shown; the site section follows.
    await expect(nav(page).locator('.nav-section').first().getByRole('button')).toHaveCount(0);
    await expect(rootRows(page).first()).not.toHaveAttribute('aria-current', /.*/);
    await expect(nav(page).locator('.nav-section').nth(1).getByRole('heading', { level: 3 })).toHaveText('Sites');
  });

  test('a root switched off in the config has no row, is never asked for, and its route goes to the start', async ({ page }) => {
    const asked: string[] = [];
    page.on('request', (r) => /\/nodes\/-(shared|my)-/.test(r.url()) && asked.push(new URL(r.url()).pathname.split('/').pop()!));
    await configure(page, { sharedFiles: false });
    await login(page, state(), '/shared');
    await expect(page).toHaveURL(/\/browse\/lib$/);
    await expect(rootRows(page)).toHaveText(['My Files']);
    expect(asked).toEqual(['-my-']);
  });

  test('with both off there are no rows', async ({ page }) => {
    await configure(page, { sharedFiles: false, myFiles: false });
    await login(page, state());
    await expect(heading(page)).toHaveText('Demo Site');
    await expect(nav(page).locator('.nav-section').first().getByRole('heading', { level: 3 })).toHaveText('Sites');
    await page.goto('/my');
    await expect(page).toHaveURL(/\/browse\/lib$/);
  });

  test('a value that is no boolean is the default for that root only', async ({ page }) => {
    await configure(page, { sharedFiles: 'no', myFiles: false });
    await login(page, state());
    await expect(rootRows(page)).toHaveText(['Shared Files']);
  });

  test('a root the user cannot read is not offered, without an error, and its route says not found', async ({ page }) => {
    await login(page, state({ unreadable: ['shared-files'] }));
    await expect(heading(page)).toHaveText('Demo Site');
    await expect(rootRows(page)).toHaveText(['My Files']);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await page.goto('/shared');
    await expect(main(page).getByRole('alert').getByRole('heading')).toHaveText('Not found or no access');
    await expect(main(page).getByRole('link', { name: 'Back to the start' })).toBeVisible();
  });

  test('a user sees their own home as My Files; another user\'s home is not readable', async ({ page }) => {
    await mockBackend(page, state());
    await page.goto('/my');
    await signIn(page, 'cora');
    await expect(page).toHaveURL(/\/browse\/home-cora$/);
    await expect(heading(page)).toHaveText('My Files');
    await expect(folderCards(page)).toHaveText(['Cora Private']);
    await page.goto('/browse/home-admin');
    await expect(main(page).getByRole('alert').getByRole('heading')).toHaveText('Not found or no access');
    await page.goto('/browse/home-cora-private');
    await expect(crumbs(page)).toHaveText(['My Files', 'Cora Private']);
  });
});

test.describe('browsing', () => {
  test('/shared redirects to the folder; the row is current, no site is, the tree is the root\'s and Filter is searching the root', async ({ page }) => {
    await login(page, state(), '/shared');
    await expect(page).toHaveURL(/\/browse\/shared-files$/);
    await expect(heading(page)).toHaveText('Shared Files');
    await expect(page).toHaveTitle(/^Shared Files – /);
    await expect(rootRows(page).first()).toHaveAttribute('aria-current', 'true');
    await expect(rootRows(page).last()).not.toHaveAttribute('aria-current', /.*/);
    await expect(nav(page).getByRole('link', { name: /Demo Site/ })).not.toHaveAttribute('aria-current', /.*/);
    await expect(tree(page).getByRole('treeitem')).toHaveText(['Cora Ideas', 'Policies']);
    await expect(nav(page).getByRole('region', { name: 'Filter', exact: true })).toBeVisible();
    await expect(crumbs(page)).toHaveText(['Shared Files']);
    // Folders first, then the documents of the root.
    await expect(folderCards(page)).toHaveText(['Cora Ideas', 'Policies']);
    await expect(table(page).getByRole('rowheader')).toHaveText(['note-from-cora.txt']);
  });

  test('inside a root: the breadcrumb starts at the root, its row stays current, the tree marks the folder', async ({ page }) => {
    await login(page, state(), '/my');
    await expect(page).toHaveURL(/\/browse\/home-admin$/);
    await expect(heading(page)).toHaveText('My Files');
    await expect(main(page)).not.toContainText(/User Homes|Company Home/);
    await folderCards(page).filter({ hasText: 'Projects' }).click();
    await expect(page).toHaveURL(/\/browse\/home-admin-projects$/);
    await expect(heading(page)).toHaveText('Projects');
    await expect(page).toHaveTitle(/^Projects – /);
    await expect(crumbs(page)).toHaveText(['My Files', 'Projects']);
    await expect(crumbs(page).first().getByRole('link')).toHaveAttribute('href', /\/browse\/home-admin$/);
    await expect(rootRows(page).last()).toHaveAttribute('aria-current', 'true');
    await expect(tree(page).getByRole('treeitem', { name: 'Projects' })).toHaveAttribute('aria-current', 'page');
    await expect(nav(page).getByRole('region', { name: 'Filter', exact: true })).toBeVisible();
    // Directly in a deeper folder the ancestors are open.
    await page.goto('/browse/shared-policies');
    await expect(rootRows(page).first()).toHaveAttribute('aria-current', 'true');
    await expect(tree(page).getByRole('treeitem', { name: 'Policies' })).toHaveAttribute('aria-current', 'page');
    await expect(crumbs(page)).toHaveText(['Shared Files', 'Policies']);
  });

  test('a folder named Shared elsewhere, and a site, are not the roots', async ({ page }) => {
    const lookalike = { id: 'fake-shared', name: 'Shared', parentId: 'lib', isFolder: true };
    await login(page, state({ extraNodes: [lookalike] }), '/browse/fake-shared');
    await expect(heading(page)).toHaveText('Shared');
    await expect(crumbs(page)).toHaveText(['Demo Site', 'Shared']);
    await expect(rootRows(page).first()).not.toHaveAttribute('aria-current', /.*/);
    await expect(nav(page).getByRole('link', { name: /Demo Site/ })).toHaveAttribute('aria-current', 'true');
    // Not a root: it can be deleted.
    await page.goto('/browse/lib');
    expect(await offered(page, 'Shared')).toContain('Delete');
  });

  test('in Swedish: the labels, the breadcrumb, the heading and the title', async ({ page }) => {
    await login(page, state(), '/browse/home-admin-projects');
    await toSwedish(page);
    await expect(rootRows(page)).toHaveText(['Delade filer', 'Mina filer']);
    await expect(rootRows(page).last()).toHaveAttribute('aria-current', 'true');
    await expect(crumbs(page)).toHaveText(['Mina filer', 'Projects']);
    await expect(page).toHaveTitle(/^Projects – /);
    await crumbs(page).first().getByRole('link').click();
    await expect(heading(page)).toHaveText('Mina filer');
    await expect(page).toHaveTitle(/^Mina filer – /);
    await expect(details(page).getByRole('heading', { level: 3 })).toHaveText('Mina filer');
    await rootRows(page).first().click();
    await expect(heading(page)).toHaveText('Delade filer');
    await expect(page).toHaveTitle(/^Delade filer – /);
    await expect(crumbs(page)).toHaveText(['Delade filer']);
    await expect(tree(page)).toBeVisible();
  });

  test('the details panel of a root shows the folder information, not the properties form, and the location of an item', async ({ page }) => {
    await login(page, state(), '/browse/home-admin');
    await expect(details(page).getByRole('heading', { level: 3 })).toHaveText('My Files');
    await expect(details(page).getByRole('tab')).toHaveText(ROOT_TABS);
    await expect(details(page).getByText('Created')).toBeVisible();
    // Nothing of a site: no edit and members buttons, no visibility.
    await expect(main(page).getByRole('button', { name: /site|members|Edit/i })).toHaveCount(0);
    await expect(details(page).getByText(/Visibility|Public|Private/)).toHaveCount(0);
    await page.goto('/browse/home-admin-projects?sel=home-admin-plan');
    await details(page).getByRole('tab', { name: 'Properties' }).click();
    await expect(details(page).getByText('My Files / Projects')).toBeVisible();
    await expect(details(page)).not.toContainText(/User Homes|Company Home/);
  });
});

test.describe('what is offered', () => {
  // Shared Files lists only create (as probed); My Files lists everything, and the client must still not offer it on the root.
  const EVERYTHING = ['create', 'update', 'delete', 'updatePermissions'];

  for (const [id, label] of [['home-admin', 'My Files'], ['shared-files', 'Shared Files']] as const) {
    test(`the root ${label} has nothing to change, rename, delete, copy, zip, favourite, comment or give permissions on, whatever the repository lists`, async ({ page }) => {
      await login(page, state({ ops: { [id]: EVERYTHING } }), `/browse/${id}`);
      await expect(heading(page)).toHaveText(label);
      await expect(createButton(page)).toBeVisible();
      await expect(details(page).getByRole('tab')).toHaveText(ROOT_TABS);
      await expect(details(page).getByRole('button', { name: 'Favourite', exact: true })).toHaveCount(0);
      await expect(details(page).getByRole('button', { name: /Edit properties|Delete|Rename|Move to…|Copy to…|zip/ })).toHaveCount(0);
      expect(await panelMore(page).count()).toBe(0);
      // The same node chosen as the details' item (the repository's alias is the only way to it, but a URL says so too).
      await page.goto(`/browse/lib?sel=${id}`);
      await expect(details(page).getByRole('heading', { level: 3 })).toHaveText(label);
      await expect(details(page).getByRole('tab')).toHaveText(ROOT_TABS);
      expect(await panelMore(page).count()).toBe(0);
    });
  }

  test('a folder inside has them: row menu, details More menu and the selection bar', async ({ page }) => {
    await login(page, state(), '/browse/home-admin');
    expect(await offered(page, 'Projects')).toEqual(['Download as zip', 'Copy to…', 'Move to…', 'Delete']);
    await page.goto('/browse/home-admin?sel=home-admin-projects');
    await expect(details(page).getByRole('tab')).toHaveText(['Properties', 'Permissions', 'Rules', /^Comments/]);
    await expect(details(page).getByRole('button', { name: 'Favourite', exact: true })).toBeVisible();
    expect(await panelHasItem(page, 'Delete')).toBe(true);
    await page.keyboard.press('Escape');
    await main(page).getByRole('region', { name: /^Folders/ }).getByRole('checkbox', { name: 'Select Projects' }).check({ force: true });
    await expect(bar(page).getByRole('button', { name: 'Delete' })).toBeVisible();
  });

  test('in Shared Files another user\'s items come without write actions, one\'s own with them', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/shared-files');
    // Cora's folder: create only (anyone may add to it); her document: nothing; the user's own folder: all.
    expect(await offered(page, 'Cora Ideas')).toEqual(['Download as zip', 'Copy to…']);
    expect(await offered(page, 'note-from-cora.txt')).toEqual(['View', 'Download', 'Copy to…']);
    expect(await offered(page, 'Policies')).toEqual(['Download as zip', 'Copy to…', 'Move to…', 'Delete']);

    await page.goto('/browse/shared-files?sel=shared-note');
    await expect(details(page).getByRole('heading', { level: 3 })).toHaveText('note-from-cora.txt');
    await expect(details(page).getByRole('button', { name: /Edit properties|Delete|New version|Check out/ })).toHaveCount(0);
    await expect(details(page).getByRole('tab', { name: 'Permissions' })).toBeVisible();
    await details(page).getByRole('tab', { name: 'Comments' }).click();
    await expect(details(page).getByRole('textbox', { name: /comment/i })).toHaveCount(0);

    await page.goto('/browse/shared-files');
    await row(page, 'note-from-cora.txt').getByRole('checkbox').check({ force: true });
    await expect(bar(page)).toContainText('1 selected');
    await expect(bar(page).getByRole('button', { name: /Delete|Move/ })).toHaveCount(0);

    // Inside her folder the user may still add.
    await page.goto('/browse/shared-ideas');
    await expect(crumbs(page)).toHaveText(['Shared Files', 'Cora Ideas']);
    await expect(createButton(page)).toBeVisible();
    expect(writes(s)).toEqual([]);
  });

  test('create a folder and upload a file in each root', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/shared-files');
    for (const [id, label, folder, file] of [['shared-files', 'Shared Files', 'Made in shared', 'hello-shared.txt'], ['home-admin', 'My Files', 'Made in my', 'hello-my.txt']]) {
      await page.goto(`/browse/${id}`);
      await createButton(page).click();
      await page.getByRole('menuitem', { name: 'New folder' }).click();
      await expect(dialog(page).getByText(`In ${label}`, { exact: true })).toBeVisible();
      await dialog(page).getByRole('textbox', { name: 'Name' }).fill(folder);
      await dialog(page).getByRole('button', { name: 'Create' }).click();
      await expect(dialog(page)).toHaveCount(0);
      await expect(folderCards(page).filter({ hasText: folder })).toBeVisible();

      const chooser = page.waitForEvent('filechooser');
      await main(page).getByRole('button', { name: 'Upload', exact: true }).click();
      await (await chooser).setFiles({ name: file, mimeType: 'text/plain', buffer: Buffer.alloc(12, 'a') });
      await expect(table(page).getByRole('rowheader').filter({ hasText: file })).toBeVisible();
      expect(writes(s)).toContain(`POST /nodes/${id}/children`);
    }
    // The new folder is the user's own: it has operations.
    await folderCards(page).filter({ hasText: 'Made in my' }).click();
    await expect(heading(page)).toHaveText('Made in my');
    await expect(crumbs(page)).toHaveText(['My Files', 'Made in my']);
    await expect(createButton(page)).toBeVisible();
  });

  test('delete goes to the trashcan with the root\'s name as location; restore puts it back there', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/home-admin-projects');
    await more(page, 'plan.txt').click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
    await expect(row(page, 'plan.txt')).toHaveCount(0);
    await page.goto('/browse/shared-files');
    await more(page, 'Policies').click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
    await expect(folderCards(page)).toHaveText(['Cora Ideas']);

    await nav(page).getByRole('link', { name: 'Show trashcan' }).click();
    const grid = main(page).getByRole('grid', { name: 'Deleted items' });
    const trashRow = (name: string) => grid.getByRole('row').filter({ has: page.locator('.doc-name-text', { hasText: new RegExp(`^${name}$`) }) });
    await expect(trashRow('plan.txt')).toContainText('My Files / Projects');
    await expect(trashRow('Policies')).toContainText('Shared Files');
    await expect(trashRow('Policies')).not.toContainText('Company Home');

    await main(page).getByRole('button', { name: 'More actions for plan.txt', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Restore', exact: true }).click();
    await expect(notices(page).getByRole('status')).toContainText('“plan.txt” was restored to My Files / Projects.');
    expect(s.nodes!.find((n) => n.id === 'home-admin-plan')!.parentId).toBe('home-admin-projects');
  });

  test('a document page inside a root: breadcrumb, title and Show in folder', async ({ page }) => {
    await login(page, state(), '/document/shared-policy');
    await expect(heading(page)).toHaveText('security-policy.txt');
    await expect(crumbs(page)).toHaveText(['Shared Files', 'Policies', 'security-policy.txt']);
    await expect(crumbs(page).first().getByRole('link')).toHaveAttribute('href', /\/browse\/shared-files$/);
    await main(page).getByRole('link', { name: 'Show in folder' }).click();
    await expect(page).toHaveURL(/\/browse\/shared-policies\?sel=shared-policy$/);
    await expect(crumbs(page)).toHaveText(['Shared Files', 'Policies']);
    await expect(details(page).getByRole('heading', { level: 3 })).toHaveText('security-policy.txt');
  });
});

test.describe('landing without any site', () => {
  test('goes to My Files, else Shared Files, else says there is no site', async ({ page }) => {
    await login(page, state({ sites: [] }));
    await expect(page).toHaveURL(/\/browse\/home-admin$/);
    await expect(heading(page)).toHaveText('My Files');
    await expect(rootRows(page).last()).toHaveAttribute('aria-current', 'true');
  });

  test('My Files off or unreadable: Shared Files', async ({ page }) => {
    await configure(page, { myFiles: false });
    await login(page, state({ sites: [] }));
    await expect(page).toHaveURL(/\/browse\/shared-files$/);
    await expect(heading(page)).toHaveText('Shared Files');
  });

  test('neither: today\'s message', async ({ page }) => {
    await configure(page, { sharedFiles: false, myFiles: false });
    await login(page, state({ sites: [] }));
    await expect(heading(page)).toHaveText('No sites');
    await expect(nav(page)).toContainText('You are not a member of any site.');
    await expect(rootRows(page)).toHaveCount(0);
  });

  test('both unreadable: today\'s message, no error', async ({ page }) => {
    await login(page, state({ sites: [], unreadable: ['shared-files', 'home-admin'] }));
    await expect(heading(page)).toHaveText('No sites');
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('a user with a site still lands in it', async ({ page }) => {
    await login(page, state());
    await expect(page).toHaveURL(/\/browse\/lib$/);
  });
});

/** Opens `path` as admin with `GET /nodes/-my-` under the test's control. */
async function openWithMy(page: Page, mode: 'ok' | 'hang' | 'abort' | number, path: string, extra: Partial<MockState> = {}) {
  await mockBackend(page, state(extra));
  const my = controlRoot(page, 'my', mode);
  await page.goto(path);
  await signIn(page, 'admin');
  return my;
}

test.describe('while a root is not answering or fails', () => {
  test('a site folder, its selection and a document page in a site render at once, without waiting for My Files', async ({ page }) => {
    const my = await openWithMy(page, 'hang', '/browse/alpha?sel=notes');
    await expect(heading(page)).toHaveText('Alpha');
    await expect(crumbs(page)).toHaveText(['Demo Site', 'Alpha']);
    await expect(details(page).getByRole('heading', { level: 3 })).toHaveText('notes.txt');
    await page.goto('/document/notes');
    await expect(heading(page)).toHaveText('notes.txt');
    await expect(crumbs(page)).toHaveText(['Demo Site', 'Alpha', 'notes.txt']);
    expect(my.asked).toBeGreaterThan(0);
  });

  test('a folder inside a root never shows the repository\'s folder names while the roots are pending', async ({ page }) => {
    // Listening from before the page opens: the folder may answer before a wait started afterwards.
    let answered = false;
    page.on('response', (r) => { if (/\/nodes\/home-admin-projects(\?|$)/.test(r.url())) answered = true; });
    const my = await openWithMy(page, 'hang', '/browse/home-admin-projects');
    await expect.poll(() => answered).toBe(true);
    await expect(main(page).getByText('Loading…')).toBeVisible();
    await expect(heading(page)).toHaveCount(0);
    await expect(main(page)).not.toContainText(/Company Home|User Homes|admin/);
    my.release();
    await expect(heading(page)).toHaveText('Projects');
    await expect(crumbs(page)).toHaveText(['My Files', 'Projects']);
  });

  test('with My Files failing (500) a folder outside the sites and the roots still renders', async ({ page }) => {
    const plain = { id: 'plain', name: 'Plain', parentId: 'ch', isFolder: true };
    await openWithMy(page, 500, '/browse/plain', { extraNodes: [plain] });
    await expect(heading(page)).toHaveText('Plain');
    await expect(crumbs(page)).toHaveText(['Company Home', 'Plain']);
    await expect(rootRows(page)).toHaveText(['Shared Files']);
  });
});

test.describe('the selection bar and the root folders', () => {
  const folderCheck = (page: Page, name: string) =>
    main(page).locator('.folder-grid > li').filter({ has: page.getByRole('link', { name, exact: true }) }).locator('label.check');
  const download = (page: Page) => bar(page).getByRole('button', { name: 'Download' });
  const zipRequests = (page: Page) => {
    const seen: string[] = [];
    page.on('request', (r) => r.method() === 'POST' && /\/downloads$/.test(r.url()) && seen.push(r.url()));
    return seen;
  };

  test('a ticked root (the own home, Shared) has no Download and no zip is requested; ordinary folders keep it', async ({ page }) => {
    await login(page, state(), '/browse/user-homes');
    const zips = zipRequests(page);
    await expect(folderCards(page).filter({ hasText: 'cora' })).toBeVisible();
    await folderCheck(page, 'admin').click();
    await expect(bar(page)).toContainText('1 selected');
    await expect(download(page)).toHaveCount(0);
    await expect(bar(page)).toContainText(/Download.*: not possible for 1 of the checked items/);
    // With an ordinary folder among them the root still blocks it.
    await folderCheck(page, 'cora').click();
    await expect(bar(page)).toContainText('2 selected');
    await expect(download(page)).toHaveCount(0);
    await folderCheck(page, 'admin').click();
    await expect(bar(page)).toContainText('1 selected');
    await expect(download(page)).toBeVisible();
    await folderCheck(page, 'cora').click();
    await expect(bar(page)).toHaveCount(0);
    await page.goto('/browse/ch');
    await expect(folderCards(page).filter({ hasText: 'Sites' })).toBeVisible();
    await folderCheck(page, 'Shared').click();
    await expect(bar(page)).toContainText('1 selected');
    await expect(download(page)).toHaveCount(0);
    await folderCheck(page, 'Shared').click();
    await folderCheck(page, 'Sites').click();
    await expect(download(page)).toBeVisible();
    expect(zips).toEqual([]);
    await download(page).click();
    await expect.poll(() => zips.length).toBe(1);
  });

  test('also while My Files has failed: the home is not known by id, so what is outside the sites has no Download', async ({ page }) => {
    await openWithMy(page, 500, '/browse/user-homes');
    const zips = zipRequests(page);
    await expect(folderCards(page).filter({ hasText: 'cora' })).toBeVisible();
    await folderCheck(page, 'admin').click();
    await expect(bar(page)).toContainText('1 selected');
    await expect(download(page)).toHaveCount(0);
    await page.waitForTimeout(500);
    expect(zips).toEqual([]);
  });
});

test.describe('the search details wait for the roots like the browse details', () => {
  const actions = /Edit properties|Delete|Rename|Move to…|Copy to…|zip/;

  test('a selected folder outside the sites shows nothing until the roots settle, then as My Files without actions', async ({ page }) => {
    const my = await openWithMy(page, 'hang', '/search?q=notes&sel=home-admin', { ops: { 'home-admin': ['create', 'update', 'delete', 'updatePermissions'] } });
    await expect(details(page).getByText('Loading…')).toBeVisible();
    await expect(details(page).getByRole('heading', { level: 3 })).toHaveCount(0);
    await expect(details(page).getByRole('tab')).toHaveCount(0);
    expect(await panelHasItem(page, actions)).toBe(false);
    my.release();
    await expect(details(page).getByRole('heading', { level: 3 })).toHaveText('My Files');
    await expect(details(page).getByRole('tab')).toHaveText(ROOT_TABS);
    expect(await panelHasItem(page, actions)).toBe(false);
  });

  test('a selected hit in a site renders at once, with its tabs, while My Files is not answering', async ({ page }) => {
    await openWithMy(page, 'hang', '/search?q=notes&sel=notes');
    await expect(details(page).getByRole('heading', { level: 3 })).toHaveText('notes.txt');
    await expect(details(page).getByRole('tab', { name: 'Permissions' })).toBeVisible();
  });
});

test.describe('a root that failed to answer: nothing outside the sites and the other root is offered for change', () => {
  // The repository lists every operation on a home folder; the client must not offer them on what might be one.
  const EVERYTHING = ['create', 'update', 'delete', 'updatePermissions'];
  // Quick buttons (Download as zip), the More menu and the Properties tab (Edit properties) are all looked at.
  const changing = /Edit properties|Delete|Rename|Move to…|Copy to…|zip/;

  test('My Files failing (500): its folder renders, in the panel and as a row in User Homes, without Move, Delete or Edit properties', async ({ page }) => {
    await openWithMy(page, 500, '/browse/home-admin', { ops: { 'home-admin': EVERYTHING } });
    // The repository's own names are shown: that is all there is to go by.
    await expect(heading(page)).toHaveText('admin');
    await expect(createButton(page)).toBeVisible();
    await expect(details(page).getByRole('heading', { level: 3 })).toHaveText('admin');
    await expect(details(page).getByRole('tab')).toHaveText(ROOT_TABS);
    await expect(details(page).getByRole('button', { name: changing })).toHaveCount(0);
    expect(await panelMore(page).count()).toBe(0);
    await page.goto('/browse/user-homes');
    await expect(heading(page)).toHaveText('User Homes');
    // The cards must be there before the menu is looked for: an empty page would pass for "nothing offered".
    await expect(folderCards(page).filter({ hasText: 'admin' }).first()).toBeVisible();
    const items = (await more(page, 'admin').count()) ? await offered(page, 'admin') : [];
    expect(items.filter((i) => changing.test(i) || /Copy|zip/.test(i))).toEqual([]);
    await page.goto('/browse/user-homes?sel=home-admin');
    await expect(details(page).getByRole('heading', { level: 3 })).toHaveText('admin');
    await expect(details(page).getByRole('tab')).toHaveText(ROOT_TABS);
    await expect(details(page).getByRole('button', { name: changing })).toHaveCount(0);
    expect(await panelHasItem(page, changing)).toBe(false);
  });

  test('a folder inside the failed home is not known to be outside a root: nothing that changes it either', async ({ page }) => {
    await openWithMy(page, 500, '/browse/home-admin?sel=home-admin-projects', { ops: { 'home-admin-projects': EVERYTHING } });
    await expect(details(page).getByRole('heading', { level: 3 })).toHaveText('Projects');
    await expect(details(page).getByRole('tab')).toHaveText(ROOT_TABS);
    await expect(details(page).getByRole('button', { name: changing })).toHaveCount(0);
    expect(await panelHasItem(page, changing)).toBe(false);
  });

  test('a document outside the sites keeps what the repository allows, in its row and in the panel, while the folder it is in offers nothing that changes it', async ({ page }) => {
    await openWithMy(page, 500, '/browse/home-admin-projects', { ops: { 'home-admin-projects': EVERYTHING } });
    await expect(heading(page)).toHaveText('Projects');
    // Only a folder might be the failed root: the document lists delete, update and updatePermissions.
    const items = await offered(page, 'plan.txt');
    expect(items).toContain('Delete');
    expect(items).toContain('Move to…');
    await page.goto('/browse/home-admin-projects?sel=home-admin-plan');
    await expect(details(page).getByRole('heading', { level: 3 })).toHaveText('plan.txt');
    expect(await panelHasItem(page, 'Delete')).toBe(true);
    await expect(details(page).getByRole('tab', { name: 'Permissions' })).toBeVisible();
    await page.goto('/browse/home-admin-projects');
    await expect(details(page).getByRole('heading', { level: 3 })).toHaveText('Projects');
    await expect(details(page).getByRole('tab')).toHaveText(ROOT_TABS);
    expect(await panelHasItem(page, changing)).toBe(false);
  });

  test('a site folder keeps its actions, and so does a folder in the other root, while My Files fails', async ({ page }) => {
    await openWithMy(page, 500, '/browse/lib');
    await expect(heading(page)).toHaveText('Demo Site');
    expect(await offered(page, 'Alpha')).toContain('Delete');
    expect(await offered(page, 'Alpha')).toContain('Move to…');
    await page.goto('/browse/lib?sel=alpha');
    await expect(details(page).getByRole('heading', { level: 3 })).toHaveText('Alpha');
    expect(await panelHasItem(page, 'Delete')).toBe(true);
    await page.keyboard.press('Escape');
    // The Shared root answered, so what is inside it is known: its items follow allowableOperations as ever.
    await page.goto('/browse/shared-files');
    await expect(heading(page)).toHaveText('Shared Files');
    expect(await offered(page, 'Policies')).toContain('Copy to…');
  });

  test('Shared failing (the connection is lost): its folder renders, without actions; My Files and a site are as ever', async ({ page }) => {
    await mockBackend(page, state({ ops: { 'shared-files': EVERYTHING } }));
    controlRoot(page, 'shared', 'abort');
    await page.goto('/browse/shared-files');
    await signIn(page, 'admin');
    await expect(heading(page)).toHaveText('Shared');
    await expect(crumbs(page)).toHaveText(['Company Home', 'Shared']);
    await expect(details(page).getByRole('heading', { level: 3 })).toHaveText('Shared');
    await expect(details(page).getByRole('tab')).toHaveText(ROOT_TABS);
    await expect(details(page).getByRole('button', { name: changing })).toHaveCount(0);
    expect(await panelMore(page).count()).toBe(0);
    await page.goto('/browse/home-admin');
    await expect(heading(page)).toHaveText('My Files');
    expect(await offered(page, 'Projects')).toContain('Delete');
    await page.goto('/browse/lib');
    expect(await offered(page, 'Alpha')).toContain('Delete');
  });

  test('/my and /shared: the load failure message when the root failed, not found when it cannot be read', async ({ page }) => {
    await openWithMy(page, 500, '/my');
    await expect(main(page).getByRole('alert').getByRole('heading')).toHaveText('Could not load this. Try again later.');
    await expect(main(page)).not.toContainText('Not found or no access');
    await page.goto('/shared');
    await expect(page).toHaveURL(/\/browse\/shared-files$/);
  });

  test('/my on a 403 says not found as before', async ({ page }) => {
    await openWithMy(page, 403, '/my');
    await expect(main(page).getByRole('alert').getByRole('heading')).toHaveText('Not found or no access');
  });
});

test.describe('layout and accessibility', () => {
  for (const language of ['en', 'sv'] as const) {
    test(`axe: the browse page in each root (${language})`, async ({ page }) => {
      await login(page, state(), '/browse/home-admin-projects');
      if (language === 'sv') await toSwedish(page);
      await expect(heading(page)).toHaveText('Projects');
      expect((await axe(page)).violations).toEqual([]);
      await page.goto('/browse/shared-files');
      await expect(heading(page)).toHaveText(language === 'sv' ? 'Delade filer' : 'Shared Files');
      expect((await axe(page)).violations).toEqual([]);
      await page.goto('/browse/home-admin');
      await expect(heading(page)).toHaveText(language === 'sv' ? 'Mina filer' : 'My Files');
      expect((await axe(page)).violations).toEqual([]);
    });
  }

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test('the drawer has the rows above the Sites; a row opens the root and closes the drawer', async ({ page }) => {
      await login(page, state(), '/browse/lib');
      const menu = page.getByRole('banner').getByRole('button', { name: 'Menu' });
      await menu.click();
      await expect(drawer(page).locator('.nav-section').first().getByRole('link')).toHaveText(['Shared Files', 'My Files']);
      await expect(drawer(page).getByRole('region', { name: 'Sites', exact: true })).toBeVisible();
      await checkView(page);
      await drawer(page).getByRole('link', { name: 'My Files', exact: true }).click();
      await expect(drawer(page)).toHaveCount(0);
      await expect(page).toHaveURL(/\/browse\/home-admin$/);
      await expect(heading(page)).toHaveText('My Files');
      await checkView(page);

      await menu.click();
      await expect(drawer(page).getByRole('link', { name: 'My Files', exact: true })).toHaveAttribute('aria-current', 'true');
      await expect(drawer(page).getByRole('tree', { name: 'Folders' }).getByRole('treeitem')).toHaveText(['Projects']);
      await checkView(page);
    });

    test('a folder inside Shared Files, in Swedish', async ({ page }) => {
      await login(page, state(), '/browse/shared-policies');
      await page.getByRole('banner').getByRole('button', { name: 'Menu' }).click();
      await setLanguage(drawer(page), 'Svenska');
      await drawer(page).getByRole('button', { name: 'Stäng' }).click();
      await expect(drawer(page)).toHaveCount(0);
      await expect(heading(page)).toHaveText('Policies');
      await checkView(page);
    });
  });
});
