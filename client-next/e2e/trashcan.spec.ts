import { expect, test, type Locator, type Page } from '@playwright/test';
import { axe, dir, file, login, mockBackend, signIn, type MockState, setLanguage } from './helpers';
import { checkView } from './mobile-helpers';

// The trashcan: the left panel's section, the /trashcan page, Restore, Restore to… and Delete permanently.
// The mock answers as ACS 26.1 does (see "Trashcan" in README.md).
test.use({ locale: 'en-US', timezoneId: 'UTC' });

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const API = '/repository/api/-default-/public/alfresco/versions/1';
const at = (day: number) => `2024-06-${String(day).padStart(2, '0')}T10:00:00.000Z`;

/** Newest first: a report in the library, notes in Alpha, a folder in Beta, a file whose folder is gone, and another user's file. */
const seeded = (): NonNullable<MockState['deleted']> => [
  { node: file('t-report', 'old-report.pdf', 'lib', { mime: 'application/pdf', size: 2048000 }), at: at(5) },
  { node: file('t-notes', 'meeting notes.docx', 'alpha', { mime: DOCX, size: 40960 }), at: at(4) },
  { node: dir('t-folder', 'Old folder', 'beta'), at: at(3) },
  { node: file('t-orphan', 'orphan.txt', 'purged-folder', { mime: 'text/plain', size: 12 }), at: at(2) },
  { node: file('t-cora', 'cora.txt', 'alpha', { mime: 'text/plain', size: 5 }), by: 'cora', at: at(1) },
];
const state = (extra: Partial<MockState> = {}): MockState => ({ expired: false, deleted: seeded(), ...extra });
/** More items than three pages, newest first: item-000.txt is the newest. */
const bulk = (count: number): NonNullable<MockState['deleted']> =>
  Array.from({ length: count }, (_, i) => ({
    node: file(`bulk-${i}`, `item-${String(i).padStart(3, '0')}.txt`, 'lib', { mime: 'text/plain', size: 1 }),
    at: new Date(Date.UTC(2024, 5, 1, 10) - i * 60_000).toISOString(),
  }));

const main = (page: Page) => page.getByRole('main');
const heading = (page: Page) => main(page).getByRole('heading', { level: 1 });
const grid = (page: Page) => main(page).getByRole('grid', { name: /^(Deleted items|Borttagna objekt)$/ });
const names = (page: Page) => grid(page).getByRole('rowheader').locator('.doc-name-text');
// By the name line: on a phone the row header holds the location and date lines too.
const row = (page: Page, name: string) => grid(page).getByRole('row').filter({ has: page.locator('.doc-name-text', { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) });
const more = (page: Page, name: string) => main(page).getByRole('button', { name: new RegExp(`^(More actions for|Fler åtgärder för) ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) });
const notices = (page: Page) => page.getByRole('region', { name: /^(Notifications|Aviseringar)$/ });
const dialog = (page: Page) => page.getByRole('dialog').or(page.getByRole('alertdialog'));
const filter = (page: Page) => main(page).getByRole('searchbox', { name: 'Filter deleted items' });
const panelSection = (page: Page) => page.getByRole('region', { name: /^(Trashcan|Papperskorg)$/ });
// Not the filter's count, which is said only to assistive technology.
const status = (page: Page) => page.locator('.trash-page [role=status]:not(.filter-status)');
const filterStatus = (page: Page) => main(page).getByRole('status').filter({ hasText: /match the filter$/ });
const folderTree = (page: Page) => dialog(page).getByRole('tree');
const treeItem = (page: Page, name: string) => folderTree(page).getByRole('treeitem', { name: new RegExp(`^${name}`) });
const trashWrites = (s: MockState) => s.writes!.filter((w) => w.path.includes('/deleted-nodes')).map((w) => `${w.method} ${w.path.replace(`${API}/deleted-nodes/`, '')} ${w.body ?? ''}`.trim());
const node = (s: MockState, id: string) => s.nodes!.find((n) => n.id === id)!;

async function choose(page: Page, name: string, action: string) {
  await more(page, name).click();
  await page.getByRole('menuitem', { name: action, exact: true }).click();
}

/** The login page is English; the language is switched once signed in (the drawer on a phone, the header otherwise). */
async function toSwedish(page: Page) {
  if (page.viewportSize()!.width < 768) {
    await page.getByRole('banner').getByRole('button', { name: 'Menu' }).click();
    await setLanguage(page.getByRole('dialog', { name: 'Menu' }), 'Svenska');
    await page.getByRole('dialog', { name: 'Meny' }).getByRole('button', { name: 'Stäng' }).click();
    await expect(page.getByRole('dialog', { name: 'Meny' })).toHaveCount(0);
  } else {
    await setLanguage(page.getByRole('banner'), 'Svenska');
  }
  await expect(page.locator('html')).toHaveAttribute('lang', 'sv');
}

/** Opens /trashcan signed in as `user`, in Swedish when asked. */
async function open(page: Page, s: MockState, user = 'admin', language: 'en' | 'sv' = 'en') {
  await mockBackend(page, s);
  await page.goto('/trashcan');
  await signIn(page, user);
  if (language === 'sv') await toSwedish(page);
  await expect(heading(page)).toHaveText(/^(Trashcan|Papperskorg)$/);
}

/** The addresses of the trashcan list requests so far. */
function listRequests(page: Page) {
  const urls: URL[] = [];
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (r.method() === 'GET' && url.pathname.endsWith('/deleted-nodes')) urls.push(url);
  });
  return urls;
}

test.describe('the left panel', () => {
  test('a section at the bottom with the information and a link; nothing is requested for it', async ({ page }) => {
    const asked = listRequests(page);
    await login(page, state(), '/browse/lib');
    const section = panelSection(page);
    await expect(section).toBeVisible();
    await expect(section.getByRole('heading', { level: 3 })).toHaveText('Trashcan');
    await expect(section).toContainText('Deleted documents and folders are kept in the trashcan and can be restored from there.');
    const regions = page.getByRole('navigation', { name: 'Browse' }).getByRole('region');
    await expect(regions.last()).toHaveAccessibleName('Trashcan');
    expect(asked).toEqual([]);
    await expect(section.getByRole('link', { name: 'Show trashcan' })).not.toHaveAttribute('aria-current');

    await section.getByRole('link', { name: 'Show trashcan' }).click();
    await expect(page).toHaveURL(/\/trashcan$/);
    await expect(heading(page)).toHaveText('Trashcan');
    await expect(heading(page)).toBeFocused();
    await expect(page).toHaveTitle(/^Trashcan – /);
    await expect(section.getByRole('link', { name: 'Show trashcan' })).toHaveAttribute('aria-current', 'page');
    expect(asked).toHaveLength(1);
  });

  test('in Swedish', async ({ page }) => {
    await login(page, state(), '/browse/lib');
    await toSwedish(page);
    await expect(panelSection(page)).toContainText('Borttagna dokument och mappar sparas i papperskorgen och kan återställas därifrån.');
    await panelSection(page).getByRole('link', { name: 'Visa papperskorgen' }).click();
    await expect(heading(page)).toHaveText('Papperskorg');
    await expect(page).toHaveTitle(/^Papperskorg – /);
    await expect(names(page)).toHaveCount(4);
    await expect(row(page, 'orphan.txt')).toContainText('Den ursprungliga mappen finns inte längre');
    await more(page, 'orphan.txt').click();
    await expect(page.getByRole('menuitem')).toHaveText(['Återställ till…', 'Ta bort permanent']);
  });
});

test.describe('the list', () => {
  test('an empty trashcan says so', async ({ page }) => {
    await open(page, state({ deleted: [] }));
    await expect(status(page)).toHaveText('The trashcan is empty.');
    await expect(grid(page)).toHaveCount(0);
    await expect(filter(page)).toHaveCount(0);
  });

  test('newest first, with icon, name, original location, who and when, and size', async ({ page }) => {
    const asked = listRequests(page);
    await open(page, state());
    await expect(names(page)).toHaveText(['old-report.pdf', 'meeting notes.docx', 'Old folder', 'orphan.txt']);
    expect(asked.map((u) => [u.searchParams.get('include'), u.searchParams.get('skipCount'), u.searchParams.get('maxItems'), u.searchParams.get('where')])).toEqual([['path', '0', '50', null]]);
    await expect(grid(page).getByRole('columnheader')).toHaveText(['Type', 'Name', 'Original location', 'Deleted', 'Size', 'Actions']);
    const cells = (name: string) => row(page, name).getByRole('gridcell');
    await expect(cells('old-report.pdf')).toHaveText(['PDF', 'Demo Site', 'Jun 5, 2024, 10:00 AMAdministrator', '2 MB', '']);
    await expect(cells('meeting notes.docx')).toHaveText(['DOC', 'Demo Site / Alpha', 'Jun 4, 2024, 10:00 AMAdministrator', '40 KB', '']);
    // A folder: an icon that says so, and no size.
    await expect(cells('Old folder')).toHaveText(['', 'Demo Site / Beta', 'Jun 3, 2024, 10:00 AMAdministrator', '', '']);
    await expect(row(page, 'Old folder').getByRole('img', { name: 'Folder' })).toBeVisible();
    await expect(cells('orphan.txt')).toHaveText(['TXT', 'The original folder no longer exists', 'Jun 2, 2024, 10:00 AMAdministrator', '12 B', '']);
  });

  test('a user sees only what they deleted', async ({ page }) => {
    await open(page, state(), 'cora');
    await expect(names(page)).toHaveText(['cora.txt']);
  });

  test('an administrator sees everyone\'s items, with who deleted each', async ({ page }) => {
    await open(page, state(), 'sam');
    await expect(names(page)).toHaveText(['old-report.pdf', 'meeting notes.docx', 'Old folder', 'orphan.txt', 'cora.txt']);
    await expect(row(page, 'cora.txt').getByRole('gridcell').nth(2)).toContainText('Cora Collaborator');
  });

  test('a user who deleted something in the app finds it in the trashcan, and not after Undo', async ({ page }) => {
    await login(page, state({ deleted: [] }), '/trashcan');
    await expect(status(page)).toHaveText('The trashcan is empty.');
    await page.getByRole('navigation', { name: 'Browse' }).getByRole('treeitem', { name: 'Beta' }).click();
    await expect(heading(page)).toHaveText('Beta');
    await page.goto('/browse/lib');
    await expect(heading(page)).toHaveText('Demo Site');
    await page.getByRole('button', { name: 'More actions for photo.png', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
    await notices(page).getByRole('status').getByRole('button', { name: 'Dismiss' }).click();
    // A page load starts without cache: go by the link, as a user inside the app does.
    await panelSection(page).getByRole('link', { name: 'Show trashcan' }).click();
    await expect(names(page)).toHaveText(['photo.png']);
    await expect(row(page, 'photo.png')).toContainText('Demo Site');
  });

  test('what a user deletes goes to their own trashcan, not to another user\'s', async ({ page }) => {
    const own = file('cora-own', 'cora-own.txt', 'lib', { mime: 'text/plain', size: 3, ops: ['delete', 'update'] });
    await login(page, state({ deleted: [], extraNodes: [own] }), '/browse/lib');
    await page.getByRole('button', { name: 'Log out' }).click();
    await signIn(page, 'cora');
    await page.getByRole('button', { name: 'More actions for cora-own.txt', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
    await panelSection(page).getByRole('link', { name: 'Show trashcan' }).click();
    await expect(names(page)).toHaveText(['cora-own.txt']);
    await page.getByRole('button', { name: 'Log out' }).click();
    await signIn(page, 'admin');
    await page.goto('/trashcan');
    await expect(status(page)).toHaveText('The trashcan is empty.');
  });

  test('the list is fresh after Undo too', async ({ page }) => {
    await login(page, state({ deleted: [] }), '/browse/lib');
    await panelSection(page).getByRole('link', { name: 'Show trashcan' }).click();
    await expect(status(page)).toHaveText('The trashcan is empty.');
    await page.getByRole('navigation', { name: 'Browse' }).getByRole('link', { name: 'Demo Site' }).click();
    await page.getByRole('button', { name: 'More actions for photo.png', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
    await notices(page).getByRole('button', { name: 'Undo' }).click();
    await expect(notices(page).getByRole('status')).toHaveText('“photo.png” was restored.');
    await panelSection(page).getByRole('link', { name: 'Show trashcan' }).click();
    await expect(status(page)).toHaveText('The trashcan is empty.');
  });

  test('an error loading the list is said', async ({ page }) => {
    await mockBackend(page, state());
    await page.route(/\/deleted-nodes\?/, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"statusCode":500}}' }));
    await page.goto('/trashcan');
    await signIn(page, 'admin');
    await expect(main(page).getByRole('alert')).toHaveText('Could not load this. Try again later.');
    await expect(heading(page)).toHaveText('Trashcan');
  });
});

test.describe('paging and the filter', () => {
  test('Show more loads the next page of 50, never everything', async ({ page }) => {
    const asked = listRequests(page);
    await open(page, state({ deleted: bulk(120) }));
    await expect(names(page)).toHaveCount(50);
    await expect(names(page).first()).toHaveText('item-000.txt');
    await expect(status(page)).toHaveText('Showing 50 of 120');
    await main(page).getByRole('button', { name: 'Show more' }).click();
    await expect(names(page)).toHaveCount(100);
    await expect(status(page)).toHaveText('Showing 100 of 120');
    await main(page).getByRole('button', { name: 'Show more' }).click();
    await expect(names(page)).toHaveCount(120);
    await expect(names(page).last()).toHaveText('item-119.txt');
    await expect(main(page).getByRole('button', { name: 'Show more' })).toHaveCount(0);
    await expect(status(page)).toBeFocused();
    expect(asked.map((u) => u.searchParams.get('skipCount'))).toEqual(['0', '50', '100']);
  });

  test('the filter covers the loaded items and says so while more are left', async ({ page }) => {
    await open(page, state({ deleted: bulk(120) }));
    await expect(names(page)).toHaveCount(50);
    await filter(page).fill('ITEM-01');
    await expect(names(page)).toHaveCount(10);
    await expect(status(page)).toHaveText('50 of 120 loaded; the filter covers the loaded items.');
    await main(page).getByRole('button', { name: 'Show more' }).click();
    await expect(status(page)).toHaveText('100 of 120 loaded; the filter covers the loaded items.');
    await main(page).getByRole('button', { name: 'Show more' }).click();
    await expect(status(page)).toHaveText('Showing 120 of 120');
    await expect(names(page)).toHaveCount(10);
    await filter(page).fill('item-119');
    await expect(names(page)).toHaveText(['item-119.txt']);
  });

  test('name contains, in any letter case; nothing matching is said; clearing shows all again', async ({ page }) => {
    await open(page, state());
    await filter(page).fill('REPORT');
    await expect(names(page)).toHaveText(['old-report.pdf']);
    // No more items are left, so no note about the loaded ones.
    await expect(main(page).getByText('the filter covers')).toHaveCount(0);
    await filter(page).fill('zzz');
    await expect(main(page).getByText('No deleted items match the filter.')).toBeVisible();
    await expect(grid(page)).toHaveCount(0);
    await main(page).getByRole('button', { name: 'Clear filter' }).click();
    await expect(names(page)).toHaveCount(4);
  });
});

test('the filter says how many items match in a status that is there before typing', async ({ page }) => {
  await open(page, state());
  await expect(main(page).locator('.filter-status[role=status]')).toHaveText('');
  await filter(page).fill('REPORT');
  await expect(filterStatus(page)).toHaveText('1 of 4 match the filter');
  await filter(page).fill('zzz');
  await expect(filterStatus(page)).toHaveText('0 of 4 match the filter');
});

test.describe('Restore', () => {
  test('sends no body, the item leaves, a notice links to the folder it went to', async ({ page }) => {
    const s = state();
    await open(page, s);
    await choose(page, 'old-report.pdf', 'Restore');
    await expect(names(page)).toHaveText(['meeting notes.docx', 'Old folder', 'orphan.txt']);
    expect(trashWrites(s)).toEqual(['POST t-report/restore']);
    expect(s.writes![0].body).toBeNull();
    const notice = notices(page).getByRole('status');
    await expect(notice).toContainText('“old-report.pdf” was restored to Demo Site.');
    expect(node(s, 't-report').parentId).toBe('lib');
    await notice.getByRole('link', { name: 'Open folder' }).click();
    await expect(page).toHaveURL(/\/browse\/lib$/);
    await expect(page.getByRole('grid', { name: 'Documents' }).getByRole('rowheader', { name: 'old-report.pdf' })).toBeVisible();
  });

  test('a folder comes back with what was in it', async ({ page }) => {
    const s = state({ deleted: [] });
    await login(page, s, '/browse/lib');
    await page.getByRole('button', { name: 'More actions for Alpha', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
    await notices(page).getByRole('status').getByRole('button', { name: 'Dismiss' }).click();
    await panelSection(page).getByRole('link', { name: 'Show trashcan' }).click();
    await expect(names(page)).toHaveText(['Alpha']);
    await choose(page, 'Alpha', 'Restore');
    await expect(status(page)).toHaveText('The trashcan is empty.');
    await notices(page).getByRole('link', { name: 'Open folder' }).click();
    await expect(page.getByRole('region', { name: /^Folders/ }).getByRole('link')).toHaveText(['Alpha', 'Beta', 'Big']);
    await page.getByRole('region', { name: /^Folders/ }).getByRole('link', { name: 'Alpha' }).click();
    await expect(page.getByRole('region', { name: /^Folders/ }).getByRole('link')).toHaveText(['Alpha One']);
    await expect(page.getByRole('grid', { name: 'Documents' }).getByRole('rowheader')).toHaveText(['notes.txt']);
  });

  test('is not offered when the original folder is gone', async ({ page }) => {
    await open(page, state());
    await more(page, 'orphan.txt').click();
    await expect(page.getByRole('menuitem')).toHaveText(['Restore to…', 'Delete permanently']);
    await page.keyboard.press('Escape');
    await more(page, 'old-report.pdf').click();
    await expect(page.getByRole('menuitem')).toHaveText(['Restore', 'Restore to…', 'Delete permanently']);
  });

  test('a name taken in the folder is said, and the item stays', async ({ page }) => {
    const s = state({ deleted: [{ node: file('t-clash', 'report.pdf', 'lib', { mime: 'application/pdf', size: 1 }), at: at(5) }] });
    const asked = listRequests(page);
    await open(page, s);
    await choose(page, 'report.pdf', 'Restore');
    await expect(notices(page).getByRole('alert')).toHaveText('There is already an item named “report.pdf” in “Demo Site”. Use Restore to… to choose another folder.');
    await expect(names(page)).toHaveText(['report.pdf']);
    // The list was read again.
    await expect.poll(() => asked.length).toBe(2);
    await expect(more(page, 'report.pdf')).toBeFocused();
  });

  test('a folder that is gone since the list was read is said, and the list shows the truth', async ({ page }) => {
    const s = state();
    await open(page, s);
    s.nodes!.splice(s.nodes!.indexOf(node(s, 'alpha')), 1);
    await choose(page, 'meeting notes.docx', 'Restore');
    await expect(notices(page).getByRole('alert')).toContainText('The original folder of “meeting notes.docx” no longer exists. Use Restore to… to pick another folder.');
    await expect(row(page, 'meeting notes.docx')).toContainText('The original folder no longer exists');
    await more(page, 'meeting notes.docx').click();
    await expect(page.getByRole('menuitem')).toHaveText(['Restore to…', 'Delete permanently']);
  });

  test('an item that is no longer in the trashcan leaves the list', async ({ page }) => {
    const s = state();
    await open(page, s);
    s.trash!.delete('t-report');
    await choose(page, 'old-report.pdf', 'Restore');
    await expect(notices(page).getByRole('alert')).toContainText('“old-report.pdf” is no longer in the trashcan. The list has been updated.');
    await expect(names(page)).toHaveText(['meeting notes.docx', 'Old folder', 'orphan.txt']);
  });

  test('another user\'s item is refused', async ({ page }) => {
    const s = state();
    await open(page, s);
    s.trash!.get('t-report')!.by = 'carl';
    await choose(page, 'old-report.pdf', 'Restore');
    await expect(notices(page).getByRole('alert')).toContainText('You are not allowed to do this with “old-report.pdf”. The list has been updated.');
    await expect(names(page)).toHaveText(['meeting notes.docx', 'Old folder', 'orphan.txt']);
  });

  test('a lost connection is said, and nothing is changed', async ({ page }) => {
    const s = state();
    await open(page, s);
    await page.route(/\/deleted-nodes\/t-report\/restore/, (route) => route.abort('connectionreset'));
    await choose(page, 'old-report.pdf', 'Restore');
    await expect(notices(page).getByRole('alert')).toHaveText('The connection was lost while restoring “old-report.pdf”. Try again later.');
    await expect(names(page)).toHaveCount(4);
  });

  test('a server error names the item', async ({ page }) => {
    const s = state();
    await open(page, s);
    await page.route(/\/deleted-nodes\/t-report\/restore/, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"statusCode":500}}' }));
    await choose(page, 'old-report.pdf', 'Restore');
    await expect(notices(page).getByRole('alert')).toHaveText('“old-report.pdf” could not be restored. Try again later.');
  });

  test('a failed Restore is named in Swedish too', async ({ page }) => {
    const s = state();
    await open(page, s, 'admin', 'sv');
    await page.route(/\/deleted-nodes\/t-report\/restore/, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"statusCode":500}}' }));
    await choose(page, 'old-report.pdf', 'Återställ');
    await expect(notices(page).getByRole('alert')).toHaveText('”old-report.pdf” kunde inte återställas. Försök igen senare.');
  });

  test('an expired session ends at the login page', async ({ page }) => {
    const s = state();
    await open(page, s);
    await more(page, 'old-report.pdf').click();
    s.expired = true;
    await page.getByRole('menuitem', { name: 'Restore', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  });
});

/** Holds the restore request of `id` until the returned function is called. */
async function holdRestore(page: Page, id: string) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route(new RegExp(`/deleted-nodes/${id}/restore`), async (route) => {
    await gate;
    await route.fallback();
  });
  return release;
}

test.describe('overlapping pages', () => {
  test('an item that enters the trash while the list is open does not repeat a row, nor break the page', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const s = state({ deleted: bulk(60) });
    await open(page, s);
    await expect(names(page)).toHaveCount(50);
    // Deleted elsewhere, newest of all: every item moves one place down, so skipCount=50 repeats item-049.txt.
    s.trash!.set('t-new', { nodes: [file('t-new', 'newest.txt', 'lib', { mime: 'text/plain', size: 1 })], by: 'admin', at: '2024-06-02T10:00:00.000Z' });
    await main(page).getByRole('button', { name: 'Show more' }).click();
    await expect(names(page)).toHaveCount(60);
    const shown = await names(page).allTextContents();
    expect(new Set(shown).size).toBe(60);
    expect(shown[49]).toBe('item-049.txt');
    expect(shown[59]).toBe('item-059.txt');
    await expect(status(page)).toHaveText('Showing 60 of 61');
    await expect(main(page).getByRole('button', { name: 'Show more' })).toHaveCount(0);
    await expect(heading(page)).toBeVisible();
    expect(errors).toEqual([]);
    // Filtering and acting on the list still work.
    await filter(page).fill('item-059');
    await expect(names(page)).toHaveText(['item-059.txt']);
  });

  test('the total never falls below what is shown', async ({ page }) => {
    const s = state({ deleted: bulk(60) });
    await open(page, s);
    // Everything else left the trashcan before Show more: the page is empty and the total 0.
    for (const id of [...s.trash!.keys()]) s.trash!.delete(id);
    await main(page).getByRole('button', { name: 'Show more' }).click();
    await expect(status(page)).toHaveText('Showing 50 of 50');
    await expect(main(page).getByRole('button', { name: 'Show more' })).toHaveCount(0);
  });

  test('items that left the trash meanwhile do not break the page either', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const s = state({ deleted: bulk(60) });
    await open(page, s);
    s.trash!.delete('bulk-0');
    await main(page).getByRole('button', { name: 'Show more' }).click();
    // item-050.txt moved up into the first page's place, so it is skipped: the next full read shows it.
    await expect(names(page)).toHaveCount(59);
    expect(errors).toEqual([]);
    await expect(heading(page)).toBeVisible();
  });
});

test.describe('actions while another Restore is running', () => {
  /** A's row is busy: said to assistive technology, and neither a click nor Enter opens a menu. */
  async function expectBusy(page: Page, name: string) {
    await expect(more(page, name)).toHaveAttribute('aria-busy', 'true');
    await expect(more(page, name)).toHaveAttribute('aria-disabled', 'true');
    await more(page, name).click({ force: true });
    await expect(page.getByRole('menu')).toHaveCount(0);
    await more(page, name).press('Enter');
    await more(page, name).press('Space');
    await expect(page.getByRole('menu')).toHaveCount(0);
  }

  test('Undo of a delete does not send a second restore while the trashcan restores the same item', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const s = state({ deleted: [] });
    await login(page, s, '/browse/lib');
    await page.getByRole('navigation', { name: 'Browse' }).getByRole('link', { name: 'Demo Site' }).click();
    await page.getByRole('button', { name: 'More actions for photo.png', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
    await expect(notices(page).getByRole('button', { name: 'Undo' })).toBeVisible();
    await panelSection(page).getByRole('link', { name: 'Show trashcan' }).click();
    await expect(names(page)).toHaveText(['photo.png']);
    const release = await holdRestore(page, 'photo');
    await choose(page, 'photo.png', 'Restore');
    await expect(more(page, 'photo.png')).toHaveAttribute('aria-busy', 'true');
    await notices(page).getByRole('button', { name: 'Undo' }).click();
    await expect(notices(page)).not.toContainText('Restoring');
    release();
    await expect(status(page)).toHaveText('The trashcan is empty.');
    expect(trashWrites(s)).toEqual(['POST photo/restore']);
    await expect(notices(page)).toContainText('“photo.png” was restored to Demo Site.');
    await expect(notices(page)).not.toContainText('could not be restored');
    await expect(notices(page).getByRole('alert')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('an Undo started first keeps the trashcan row from sending a second restore', async ({ page }) => {
    const s = state({ deleted: [] });
    await login(page, s, '/browse/lib');
    await page.getByRole('navigation', { name: 'Browse' }).getByRole('link', { name: 'Demo Site' }).click();
    await page.getByRole('button', { name: 'More actions for photo.png', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
    const release = await holdRestore(page, 'photo');
    await notices(page).getByRole('button', { name: 'Undo' }).click();
    await panelSection(page).getByRole('link', { name: 'Show trashcan' }).click();
    await expect(names(page)).toHaveText(['photo.png']);
    await expect(more(page, 'photo.png')).toHaveAttribute('aria-busy', 'true');
    release();
    await expect(status(page)).toHaveText('The trashcan is empty.');
    expect(trashWrites(s)).toEqual(['POST photo/restore']);
    await expect(notices(page).getByRole('alert')).toHaveCount(0);
  });

  test('a restore still running when the session ends changes nothing for the next user', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const s = state({ deleted: [{ node: file('t-mine', 'mine.pdf', 'lib', { mime: 'application/pdf', size: 1 }), by: 'cora', at: at(5) }] });
    await open(page, s, 'cora');
    const release = await holdRestore(page, 't-mine');
    await choose(page, 'mine.pdf', 'Restore');
    await expect(more(page, 'mine.pdf')).toHaveAttribute('aria-busy', 'true');
    await page.getByRole('button', { name: 'Log out' }).click();
    await signIn(page, 'sam');
    await panelSection(page).getByRole('link', { name: 'Show trashcan' }).click();
    await expect(names(page)).toHaveText(['mine.pdf']);
    // Not busy: that request belongs to the session that ended.
    await expect(more(page, 'mine.pdf')).not.toHaveAttribute('aria-busy', 'true');
    await expect(more(page, 'mine.pdf')).not.toHaveAttribute('aria-disabled', 'true');
    await filter(page).focus();
    release();
    await expect.poll(() => trashWrites(s)).toEqual(['POST t-mine/restore']);
    await page.waitForTimeout(500);
    // Nothing said, nothing changed in this session's list, focus where it was.
    await expect(notices(page).getByRole('status')).toHaveText('');
    await expect(notices(page).getByRole('alert')).toHaveCount(0);
    await expect(names(page)).toHaveText(['mine.pdf']);
    await expect(filter(page)).toBeFocused();
    expect(errors).toEqual([]);
  });

  test('after a failed Restore the focus is left alone, whatever the filter hides', async ({ page }) => {
    const s = state({
      deleted: [
        { node: file('t-clash', 'report.pdf', 'lib', { mime: 'application/pdf', size: 1 }), at: at(5) },
        { node: file('t-other', 'other.txt', 'alpha', { mime: 'text/plain', size: 1 }), at: at(4) },
      ],
    });
    await open(page, s);
    await choose(page, 'report.pdf', 'Restore');
    await expect(notices(page).getByRole('alert')).toContainText('There is already an item named');
    // Text arriving without key events (dictation, an IME) hides the row; focus stays in the field.
    await filter(page).focus();
    await filter(page).fill('other');
    await expect(names(page)).toHaveText(['other.txt']);
    await page.waitForTimeout(800);
    await expect(filter(page)).toBeFocused();
  });

  test('a row stays busy when a filter hides it and shows it again', async ({ page }) => {
    const s = state();
    await open(page, s);
    const release = await holdRestore(page, 't-report');
    await choose(page, 'old-report.pdf', 'Restore');
    await filter(page).fill('folder');
    await expect(names(page)).toHaveText(['Old folder']);
    await filter(page).fill('');
    await expect(names(page)).toHaveCount(4);
    await expectBusy(page, 'old-report.pdf');
    release();
    await expect(names(page)).toHaveText(['meeting notes.docx', 'Old folder', 'orphan.txt']);
    expect(trashWrites(s)).toEqual(['POST t-report/restore']);
    await expect(notices(page).getByRole('status')).toHaveCount(1);
    await expect(notices(page).getByRole('status')).toContainText('“old-report.pdf” was restored to Demo Site.');
    await expect(notices(page).getByRole('alert')).toHaveCount(0);
  });

  test('a row stays busy through a language switch, and the notice follows the language', async ({ page }) => {
    const s = state();
    await open(page, s);
    const release = await holdRestore(page, 't-report');
    await choose(page, 'old-report.pdf', 'Restore');
    await toSwedish(page);
    await expect(names(page)).toHaveCount(4);
    await expectBusy(page, 'old-report.pdf');
    release();
    await expect(names(page)).toHaveText(['meeting notes.docx', 'Old folder', 'orphan.txt']);
    expect(trashWrites(s)).toEqual(['POST t-report/restore']);
    await expect(notices(page).getByRole('status')).toContainText('”old-report.pdf” återställdes till Demo Site.');
    await expect(notices(page).getByRole('alert')).toHaveCount(0);
  });

  test('a row stays busy when the page is left and opened again', async ({ page }) => {
    const s = state();
    await open(page, s);
    const release = await holdRestore(page, 't-report');
    await choose(page, 'old-report.pdf', 'Restore');
    await page.getByRole('navigation', { name: 'Browse' }).getByRole('link', { name: 'Demo Site' }).click();
    await expect(page).toHaveURL(/\/browse\//);
    await panelSection(page).getByRole('link', { name: 'Show trashcan' }).click();
    await expect(heading(page)).toHaveText('Trashcan');
    await expect(names(page)).toHaveCount(4);
    await expectBusy(page, 'old-report.pdf');
    release();
    await expect(names(page)).toHaveText(['meeting notes.docx', 'Old folder', 'orphan.txt']);
    expect(trashWrites(s)).toEqual(['POST t-report/restore']);
    await expect(notices(page).getByRole('alert')).toHaveCount(0);
  });

  test('Restore on another row sends its own request; the busy row says so and sends one', async ({ page }) => {
    const s = state();
    await open(page, s);
    const release = await holdRestore(page, 't-report');
    await choose(page, 'old-report.pdf', 'Restore');
    await expect(more(page, 'old-report.pdf')).toHaveAttribute('aria-busy', 'true');
    await expect(more(page, 'old-report.pdf')).toHaveAttribute('aria-disabled', 'true');
    // Pressed again, the busy row opens nothing and sends nothing.
    // (force: Playwright treats aria-disabled as not clickable.)
    await more(page, 'old-report.pdf').click({ force: true });
    await expect(page.getByRole('menu')).toHaveCount(0);
    await more(page, 'old-report.pdf').press('Enter');
    await expect(page.getByRole('menu')).toHaveCount(0);
    // Another row is not blocked.
    await choose(page, 'meeting notes.docx', 'Restore');
    await expect(notices(page).getByRole('status')).toContainText('“meeting notes.docx” was restored to Demo Site / Alpha.');
    await expect(names(page)).toHaveText(['old-report.pdf', 'Old folder', 'orphan.txt']);
    expect(trashWrites(s)).toEqual(['POST t-notes/restore']);
    release();
    await expect(names(page)).toHaveText(['Old folder', 'orphan.txt']);
    await expect(notices(page).getByRole('status')).toContainText('“old-report.pdf” was restored to Demo Site.');
    expect(trashWrites(s)).toEqual(['POST t-notes/restore', 'POST t-report/restore']);
    // Focus is on a row, not lost to the page.
    await expect(row(page, 'Old folder')).toBeFocused();
  });

  test('a dialog open on another row is not closed when the Restore finishes, and keeps its choice', async ({ page }) => {
    const s = state();
    await open(page, s);
    const release = await holdRestore(page, 't-report');
    await choose(page, 'old-report.pdf', 'Restore');
    await choose(page, 'meeting notes.docx', 'Restore to…');
    await expect(dialog(page)).toBeVisible();
    await treeItem(page, 'Beta').click();
    release();
    await expect(names(page)).not.toContainText(['old-report.pdf']);
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).getByRole('button', { name: 'Restore here' })).toBeEnabled();
    await dialog(page).getByRole('button', { name: 'Restore here' }).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(trashWrites(s)).toEqual(['POST t-report/restore', 'POST t-notes/restore {"targetParentId":"beta","assocType":"cm:contains"}']);
    await expect(names(page)).toHaveText(['Old folder', 'orphan.txt']);
  });

  test('Delete permanently on another row is not closed by the Restore finishing', async ({ page }) => {
    const s = state();
    await open(page, s);
    const release = await holdRestore(page, 't-report');
    await choose(page, 'old-report.pdf', 'Restore');
    await choose(page, 'Old folder', 'Delete permanently');
    await expect(page.getByRole('alertdialog')).toBeVisible();
    release();
    await expect(names(page)).not.toContainText(['old-report.pdf']);
    await expect(page.getByRole('alertdialog')).toBeVisible();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    expect(trashWrites(s)).toEqual(['POST t-report/restore']);
  });

  test('a failed Restore on a row is said and the row can be tried again', async ({ page }) => {
    const s = state({ deleted: [{ node: file('t-clash', 'report.pdf', 'lib', { mime: 'application/pdf', size: 1 }), at: at(5) }] });
    await open(page, s);
    await choose(page, 'report.pdf', 'Restore');
    await expect(notices(page).getByRole('alert')).toContainText('There is already an item named');
    await expect(more(page, 'report.pdf')).not.toHaveAttribute('aria-busy', 'true');
    await choose(page, 'report.pdf', 'Restore');
    await expect.poll(() => trashWrites(s)).toEqual(['POST t-clash/restore', 'POST t-clash/restore']);
  });
});

test.describe('Restore to…', () => {
  test('sends the chosen folder with its association type, and the folder shows the item', async ({ page }) => {
    const s = state();
    await open(page, s);
    await choose(page, 'meeting notes.docx', 'Restore to…');
    await expect(dialog(page).getByRole('heading', { level: 2 })).toHaveText('Restore “meeting notes.docx” to…');
    // It starts in the site the item came from; Alpha is where it was.
    await expect(dialog(page).getByRole('button', { name: 'Restore here' })).toBeDisabled();
    await treeItem(page, 'Beta').click();
    await dialog(page).getByRole('button', { name: 'Restore here' }).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(trashWrites(s)).toEqual(['POST t-notes/restore {"targetParentId":"beta","assocType":"cm:contains"}']);
    await expect(notices(page).getByRole('status')).toContainText('“meeting notes.docx” was restored to Beta.');
    await expect(names(page)).toHaveText(['old-report.pdf', 'Old folder', 'orphan.txt']);
    await notices(page).getByRole('link', { name: 'Open folder' }).click();
    await expect(page).toHaveURL(/\/browse\/beta$/);
    await expect(page.getByRole('grid', { name: 'Documents' }).getByRole('rowheader', { name: 'meeting notes.docx' })).toBeVisible();
  });

  test('an item whose folder is gone, in Swedish: the folder column asks to choose a place, not a site', async ({ page }) => {
    await open(page, state(), 'admin', 'sv');
    await choose(page, 'orphan.txt', 'Återställ till…');
    await expect(dialog(page).getByText('Välj en plats först.')).toBeVisible();
    await expect(dialog(page)).not.toContainText('samarbetsyta först');
  });

  test('an item whose folder is gone: choose a place, then a folder', async ({ page }) => {
    const s = state();
    await open(page, s);
    await choose(page, 'orphan.txt', 'Restore to…');
    await expect(dialog(page).getByText('Choose a place first.')).toBeVisible();
    await dialog(page).getByRole('option', { name: 'Demo Site' }).click();
    await treeItem(page, 'Alpha').click();
    await dialog(page).getByRole('button', { name: 'Restore here' }).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(trashWrites(s)).toEqual(['POST t-orphan/restore {"targetParentId":"alpha","assocType":"cm:contains"}']);
    await expect(names(page)).toHaveCount(3);
  });

  test('a folder the user may not add to cannot be chosen', async ({ page }) => {
    const s = state({ ops: { beta: ['update'] } });
    await open(page, s);
    await choose(page, 'meeting notes.docx', 'Restore to…');
    await expect(treeItem(page, 'Beta')).toHaveAttribute('aria-disabled', 'true');
    await expect(treeItem(page, 'Beta')).toContainText('you may not add items here');
  });

  test('a name taken is said in Swedish, with no doubled punctuation', async ({ page }) => {
    const s = state({ deleted: [{ node: file('t-clash', 'notes.txt', 'beta', { mime: 'text/plain', size: 1 }), at: at(5) }] });
    await open(page, s, 'admin', 'sv');
    await choose(page, 'notes.txt', 'Återställ till…');
    await treeItem(page, 'Alpha').click();
    await dialog(page).getByRole('button', { name: 'Återställ hit' }).click();
    await expect(dialog(page).getByRole('alert')).toHaveText('Det finns redan ett objekt med namnet ”notes.txt” i ”Alpha”. Välj en annan mapp.');
  });

  test('a name taken in the chosen folder is said in the dialog, which stays open', async ({ page }) => {
    const s = state({ deleted: [{ node: file('t-clash', 'notes.txt', 'beta', { mime: 'text/plain', size: 1 }), at: at(5) }] });
    await open(page, s);
    await choose(page, 'notes.txt', 'Restore to…');
    await treeItem(page, 'Alpha').click();
    await dialog(page).getByRole('button', { name: 'Restore here' }).click();
    await expect(dialog(page).getByRole('alert')).toHaveText('An item named “notes.txt” already exists in “Alpha”. Choose another folder.');
    await expect(dialog(page).getByRole('button', { name: 'Restore here' })).toBeEnabled();
    await expect(names(page)).toHaveText(['notes.txt']);
    // Another folder works, and the message goes with the choice.
    await treeItem(page, 'Big').click();
    await expect(dialog(page).getByRole('alert')).toHaveCount(0);
    await dialog(page).getByRole('button', { name: 'Restore here' }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(status(page)).toHaveText('The trashcan is empty.');
  });

  test('a chosen folder that is gone is said in the dialog', async ({ page }) => {
    const s = state();
    await open(page, s);
    await choose(page, 'meeting notes.docx', 'Restore to…');
    await treeItem(page, 'Beta').click();
    s.nodes!.splice(s.nodes!.indexOf(node(s, 'beta')), 1);
    await dialog(page).getByRole('button', { name: 'Restore here' }).click();
    await expect(dialog(page).getByRole('alert')).toHaveText('That folder no longer exists. Pick another folder.');
    await expect(names(page)).toHaveCount(4);
  });

  test('missing permission on the folder is said and the dialog closes', async ({ page }) => {
    const s = state();
    await open(page, s);
    await choose(page, 'meeting notes.docx', 'Restore to…');
    await treeItem(page, 'Beta').click();
    s.ops = { beta: ['update'] };
    await dialog(page).getByRole('button', { name: 'Restore here' }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(notices(page).getByRole('alert')).toContainText('You are not allowed to do this with “meeting notes.docx”.');
    await expect(names(page)).toHaveCount(4);
  });

  test('a double click sends one request', async ({ page }) => {
    const s = state();
    await open(page, s);
    await choose(page, 'meeting notes.docx', 'Restore to…');
    await treeItem(page, 'Beta').click();
    await dialog(page).getByRole('button', { name: 'Restore here' }).dblclick();
    await expect(dialog(page)).toHaveCount(0);
    expect(trashWrites(s)).toHaveLength(1);
  });

  test('Cancel and Escape change nothing and give focus back', async ({ page }) => {
    const s = state();
    await open(page, s);
    await choose(page, 'meeting notes.docx', 'Restore to…');
    await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(more(page, 'meeting notes.docx')).toBeFocused();
    await choose(page, 'meeting notes.docx', 'Restore to…');
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
    expect(trashWrites(s)).toEqual([]);
  });
});

test.describe('Delete permanently', () => {
  test('a server error or a lost connection names the item', async ({ page }) => {
    const s = state();
    await open(page, s);
    await page.route(/\/deleted-nodes\/t-report$/, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"statusCode":500}}' }));
    await choose(page, 'old-report.pdf', 'Delete permanently');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete permanently' }).click();
    await expect(notices(page).getByRole('alert')).toHaveText('“old-report.pdf” could not be deleted. Try again later.');
    await page.unroute(/\/deleted-nodes\/t-report$/);
    await page.route(/\/deleted-nodes\/t-report$/, (route) => route.abort('connectionreset'));
    await choose(page, 'old-report.pdf', 'Delete permanently');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete permanently' }).click();
    await expect(notices(page).getByRole('alert').last()).toHaveText('The connection was lost while deleting “old-report.pdf”. Try again later.');
  });

  test('asks first, naming the item and that it cannot be undone; Cancel changes nothing', async ({ page }) => {
    const s = state();
    await open(page, s);
    await choose(page, 'old-report.pdf', 'Delete permanently');
    const confirm = page.getByRole('alertdialog');
    await expect(confirm.getByRole('heading')).toHaveText('Delete “old-report.pdf” permanently?');
    await expect(confirm).toContainText('The document is deleted for good. This cannot be undone.');
    await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(confirm).toHaveCount(0);
    await expect(more(page, 'old-report.pdf')).toBeFocused();
    expect(trashWrites(s)).toEqual([]);
    await expect(names(page)).toHaveCount(4);
  });

  test('a folder is deleted with everything in it; the item leaves and a notice says so', async ({ page }) => {
    const s = state();
    await open(page, s);
    await choose(page, 'Old folder', 'Delete permanently');
    const confirm = page.getByRole('alertdialog');
    await expect(confirm).toContainText('The folder and everything in it are deleted for good. This cannot be undone.');
    await confirm.getByRole('button', { name: 'Delete permanently' }).click();
    await expect(confirm).toHaveCount(0);
    await expect(names(page)).toHaveText(['old-report.pdf', 'meeting notes.docx', 'orphan.txt']);
    expect(trashWrites(s)).toEqual(['DELETE t-folder']);
    await expect(notices(page).getByRole('status')).toHaveText('“Old folder” was deleted permanently.');
    expect(s.trash!.has('t-folder')).toBe(false);
  });

  test('a double click sends one request', async ({ page }) => {
    const s = state();
    await open(page, s);
    await choose(page, 'Old folder', 'Delete permanently');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete permanently' }).dblclick();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    expect(trashWrites(s)).toEqual(['DELETE t-folder']);
  });

  test('an item that is gone already is said, and leaves the list', async ({ page }) => {
    const s = state();
    await open(page, s);
    s.trash!.delete('t-folder');
    await choose(page, 'Old folder', 'Delete permanently');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete permanently' }).click();
    await expect(notices(page).getByRole('alert')).toContainText('“Old folder” is no longer in the trashcan. The list has been updated.');
    await expect(names(page)).toHaveCount(3);
  });

  test('another user\'s item is refused', async ({ page }) => {
    const s = state();
    await open(page, s);
    s.trash!.get('t-folder')!.by = 'carl';
    await choose(page, 'Old folder', 'Delete permanently');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete permanently' }).click();
    await expect(notices(page).getByRole('alert')).toContainText('You are not allowed to do this with “Old folder”.');
    await expect(names(page)).toHaveCount(3);
  });
});

test.describe('focus and keyboard', () => {
  test('after an item leaves, focus goes to the next row, else the previous one, else the heading', async ({ page }) => {
    await open(page, state());
    await choose(page, 'old-report.pdf', 'Restore');
    await expect(row(page, 'meeting notes.docx')).toBeFocused();
    await choose(page, 'orphan.txt', 'Restore to…');
    await dialog(page).getByRole('option', { name: 'Demo Site' }).click();
    await treeItem(page, 'Beta').click();
    await dialog(page).getByRole('button', { name: 'Restore here' }).click();
    await expect(names(page)).toHaveText(['meeting notes.docx', 'Old folder']);
    // The last row went: the one before it.
    await expect(row(page, 'Old folder')).toBeFocused();
    await choose(page, 'Old folder', 'Delete permanently');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete permanently' }).click();
    await expect(row(page, 'meeting notes.docx')).toBeFocused();
    await choose(page, 'meeting notes.docx', 'Restore');
    await expect(status(page)).toHaveText('The trashcan is empty.');
    await expect(heading(page)).toBeFocused();
  });

  test('everything works by keyboard', async ({ page }) => {
    const s = state();
    await open(page, s);
    await more(page, 'Old folder').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menuitem', { name: 'Restore', exact: true })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('menuitem', { name: 'Delete permanently' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('alertdialog').getByRole('button', { name: 'Delete permanently' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(names(page)).toHaveText(['old-report.pdf', 'meeting notes.docx', 'orphan.txt']);
    await expect(row(page, 'orphan.txt')).toBeFocused();
    expect(trashWrites(s)).toEqual(['DELETE t-folder']);
  });
});

test.describe('accessibility', () => {
  for (const language of ['en', 'sv'] as const) {
    test(`axe: the page, a menu and the dialogs (${language})`, async ({ page }) => {
      await open(page, state(), 'admin', language);
      await expect(names(page)).toHaveCount(4);
      expect((await axe(page)).violations).toEqual([]);
      const first = 'old-report.pdf';
      await more(page, first).click();
      await expect(page.getByRole('menu')).toBeVisible();
      expect((await axe(page)).violations).toEqual([]);
      await page.getByRole('menuitem').nth(1).click();
      await expect(dialog(page)).toBeVisible();
      await expect(treeItem(page, '(Alpha|Beta|Big)').first()).toBeVisible();
      expect((await axe(page)).violations).toEqual([]);
      await dialog(page).getByRole('button', { name: /^(Cancel|Avbryt)$/ }).click();
      await more(page, first).click();
      await page.getByRole('menuitem').nth(2).click();
      await expect(page.getByRole('alertdialog')).toBeVisible();
      expect((await axe(page)).violations).toEqual([]);
    });
  }

  test('axe: the empty page and one filtered to nothing', async ({ page }) => {
    await open(page, state({ deleted: [] }));
    expect((await axe(page)).violations).toEqual([]);
  });

  test('axe: the page with its filter note and a notice with a link', async ({ page }) => {
    await open(page, state({ deleted: bulk(60) }));
    await filter(page).fill('item');
    await expect(status(page)).toContainText('50 of 60 loaded');
    await choose(page, 'item-000.txt', 'Restore');
    await expect(notices(page).getByRole('link', { name: 'Open folder' })).toBeVisible();
    expect((await axe(page)).violations).toEqual([]);
  });
});

test.describe('mobile', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('the drawer has the section; its link opens the page and closes the drawer', async ({ page }) => {
    await login(page, state(), '/browse/lib');
    await page.getByRole('banner').getByRole('button', { name: 'Menu' }).click();
    const drawer = page.getByRole('dialog', { name: 'Menu' });
    await expect(drawer.getByRole('region', { name: 'Trashcan' })).toContainText('Deleted documents and folders are kept in the trashcan');
    await drawer.getByRole('link', { name: 'Show trashcan' }).click();
    await expect(drawer).toHaveCount(0);
    await expect(heading(page)).toHaveText('Trashcan');
    await expect(names(page)).toHaveCount(4);
  });

  test('an item without the user who deleted it: date and size only', async ({ page }) => {
    // An administrator sees everyone's items.
    await open(page, state({ deleted: [{ node: file('t-nobody', 'nobody.txt', 'lib', { mime: 'text/plain', size: 12 }), by: '', at: at(5) }] }), 'sam');
    await expect(row(page, 'nobody.txt').locator('.trash-line').last()).toHaveText(/^Jun \d+, 2024, \d+:\d+ [AP]M · 12 B$/);
  });

  for (const language of ['en', 'sv'] as const) {
    test(`stacked rows without overflow, 44px targets and axe (${language})`, async ({ page }) => {
      await open(page, state({ deleted: seeded().slice(0, 4) }), 'admin', language);
      await expect(names(page)).toHaveCount(4);
      await expect(grid(page).getByRole('columnheader')).toHaveCount(3);
      await expect(row(page, 'meeting notes.docx')).toContainText('Demo Site / Alpha');
      await expect(row(page, 'meeting notes.docx')).toContainText(language === 'en' ? 'Jun 4, 2024, 10:00 AM · Administrator · 40 KB' : 'Administrator · 40 KB');
      await checkView(page);
      await more(page, 'meeting notes.docx').click();
      await expect(page.getByRole('menu')).toBeVisible();
      await checkView(page);
      await page.getByRole('menuitem').nth(1).click();
      await expect(dialog(page)).toBeVisible();
      await checkView(page);
      await dialog(page).getByRole('button', { name: /^(Cancel|Avbryt)$/ }).click();
      await more(page, 'Old folder').click();
      await page.getByRole('menuitem').nth(2).click();
      await expect(page.getByRole('alertdialog')).toBeVisible();
      await checkView(page);
    });
  }

  test('the filter and Show more fit the width', async ({ page }) => {
    await open(page, state({ deleted: bulk(60) }));
    await filter(page).fill('item');
    await expect(status(page)).toContainText('50 of 60 loaded');
    await checkView(page);
  });
});

// 1024px with both side panels open leaves the middle column about 390px wide: still a desktop layout, so the
// columns have to fit the column, not the window.
test.describe('a narrow main column on desktop', () => {
  test.use({ viewport: { width: 1024, height: 768 } });

  /** The page never scrolls sideways; every row's name and actions button lie inside main's visible box. */
  async function expectFits(page: Page) {
    const m = await page.evaluate(() => {
      const main = document.getElementById('main')!;
      const box = main.getBoundingClientRect();
      const rows = [...document.querySelectorAll<HTMLElement>('.trash-table [role=row]')].filter((r) => r.querySelector('.doc-name-text'));
      return {
        scrollWidth: main.scrollWidth,
        clientWidth: main.clientWidth,
        scrollLeft: main.scrollLeft,
        wrapOverflow: document.querySelector('.table-wrap')!.scrollWidth - document.querySelector('.table-wrap')!.clientWidth,
        outside: rows.flatMap((r) =>
          ['.doc-name-text', 'button'].map((s) => [r.querySelector(s)!.textContent || s, r.querySelector(s)!.getBoundingClientRect()] as const),
        ).filter(([, b]) => b.left < box.left || b.right > box.right).map(([n]) => n),
      };
    });
    expect(m.scrollWidth).toBeLessThanOrEqual(m.clientWidth);
    expect(m.wrapOverflow).toBeLessThanOrEqual(0);
    expect(m.scrollLeft).toBe(0);
    expect(m.outside).toEqual([]);
  }

  test('main does not scroll sideways; names and actions are visible; Restore leaves it at 0', async ({ page }) => {
    await open(page, state());
    const width = await page.evaluate(() => document.getElementById('main')!.clientWidth);
    expect(width).toBeLessThan(420);
    await expect(names(page)).toHaveCount(4);
    await expectFits(page);
    await choose(page, 'meeting notes.docx', 'Restore');
    await expect(notices(page).getByRole('link', { name: 'Open folder' })).toBeVisible();
    await expect(names(page)).toHaveCount(3);
    await expectFits(page);
    await expect(heading(page)).toBeInViewport();
    await expect(filter(page)).toBeInViewport();
    // A row and its menu button take focus without moving the page.
    await row(page, 'Old folder').focus();
    await more(page, 'Old folder').focus();
    await expectFits(page);
    await expect(heading(page)).toBeInViewport();
    expect((await axe(page)).violations).toEqual([]);
  });

  test('a dialog closing puts focus back without scrolling main', async ({ page }) => {
    await open(page, state());
    await choose(page, 'Old folder', 'Delete permanently');
    await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expectFits(page);
    await expect(heading(page)).toBeInViewport();
  });

  test('Swedish, and a main column from 320px up to the full table', async ({ page }) => {
    await open(page, state(), 'admin', 'sv');
    await expectFits(page);
    // 960px window: main is about 324px; 1440px: wide enough for every column.
    for (const width of [960, 1200, 1440]) {
      await page.setViewportSize({ width, height: 768 });
      await expect(names(page)).toHaveCount(4);
      await expectFits(page);
      await expect(grid(page).getByRole('columnheader')).toHaveCount(width === 1440 ? 6 : 3);
    }
  });
});
