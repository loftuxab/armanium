import { expect, test, type Page, type Request } from '@playwright/test';
import { axe, controlRoot, login, mockBackend, signIn, type MockState, setLanguage } from './helpers';
import { checkView } from './mobile-helpers';

// Shared Files and My Files as search scopes and as destinations of Copy to, Move to and Restore to.
// The mock answers as ACS 26.1 does (see "Shared Files and My Files" in README.md): ANCESTOR by node id, buckets
// _SHARED_FILES_ and _REPOSITORY_, another user's home unreadable.
test.use({ locale: 'en-US', timezoneId: 'UTC' });

const API = '/repository/api/-default-/public/alfresco/versions/1';
const SEARCH = /\/search\/versions\/1\/search$/;
const state = (extra: Partial<MockState> = {}): MockState => ({ expired: false, ...extra });
const main = (page: Page) => page.getByRole('main');
const heading = (page: Page) => main(page).getByRole('heading', { level: 1 });
const banner = (page: Page) => page.getByRole('banner');
const scope = (page: Page) => banner(page).getByLabel(/^(Search scope|Sökomfång)$/);
const searchbox = (page: Page) => banner(page).getByRole('searchbox');
const hits = (page: Page) => main(page).getByRole('grid');
const hitRows = (page: Page) => hits(page).getByRole('row');
const summary = (page: Page) => main(page).getByRole('status').first();
const details = (page: Page) => page.getByRole('complementary');
const nav = (page: Page) => page.getByRole('navigation', { name: /^(Browse|Bläddra)$/ });
const refine = (page: Page) => page.getByRole('region', { name: /^(Refine|Förfina)$/ });
const filterSection = (page: Page) => nav(page).getByRole('region', { name: /^(Filter)$/ });
const crumbs = (page: Page) => main(page).getByRole('navigation', { name: /^(Breadcrumb|Sökväg)$/ }).getByRole('listitem');
const notices = (page: Page) => page.getByRole('region', { name: /^(Notifications|Aviseringar)$/ });
const picker = (page: Page) => page.getByRole('dialog');
const rootList = (page: Page) => picker(page).getByRole('listbox', { name: /^(Other places|Andra platser)$/ });
const siteList = (page: Page) => picker(page).getByRole('listbox', { name: /^(Site|Samarbetsyta)$/ });
const tree = (page: Page) => picker(page).getByRole('tree');
const treeItem = (page: Page, name: string) => tree(page).getByRole('treeitem', { name: new RegExp(`^${name}`) });
const chosen = (page: Page) => picker(page).locator('.picker-chosen');
const writes = (s: MockState) => s.writes!.map((w) => `${w.method} ${w.path.replace(API, '')} ${w.body ?? ''}`.trim());
type Body = { filterQueries: { query: string }[] };
const searches = (page: Page) => {
  const seen: Body[] = [];
  page.on('request', (r: Request) => SEARCH.test(r.url()) && seen.push(r.postDataJSON() as Body));
  return seen;
};

/** app.config.json as the deployment says it (everything else is left to the defaults). */
async function configure(page: Page, roots: Record<string, unknown>) {
  await page.context().route('**/app.config.json', (route) => route.fulfill({ json: { roots } }));
}

async function toSwedish(page: Page) {
  await setLanguage(banner(page), 'Svenska');
  await expect(page.locator('html')).toHaveAttribute('lang', 'sv');
}

async function searchFor(page: Page, text: string) {
  await searchbox(page).fill(text);
  await searchbox(page).press('Enter');
}

const rowMenu = async (page: Page, name: string, action: string) => {
  await page.getByRole('button', { name: `More actions for ${name}`, exact: true }).click();
  await page.getByRole('menuitem', { name: action }).click();
};

/** The names a hit list shows, in order. */
const hitNames = (page: Page) => hitRows(page).locator('.hit-name').allTextContents();

test.describe('the scope in the header', () => {
  for (const [id, label, text, hit, url] of [
    ['home-admin-projects', 'My Files', 'plan', 'plan.txt', 'root=my'],
    ['shared-policies', 'Shared Files', 'policy', 'security-policy.txt', 'root=shared'],
  ] as const) {
    test(`inside ${label} the select offers All sites and ${label}, and searching there finds only what is below it`, async ({ page }) => {
      await login(page, state(), `/browse/${id}`);
      await expect(crumbs(page).first()).toHaveText(label);
      await expect(scope(page).getByRole('option')).toHaveText(['All sites', label]);
      await expect(scope(page)).toHaveValue('');
      await scope(page).selectOption(label);
      await expect(banner(page).getByRole('searchbox', { name: `Search ${label}` })).toBeVisible();
      const seen = searches(page);
      await searchFor(page, text);
      await expect(page).toHaveURL(new RegExp(`/search\\?q=${text}&${url}$`));
      await expect(summary(page)).toContainText(`1 result for “${text}” in ${label}`);
      await expect(hitRows(page).locator('.hit-name')).toHaveText([hit]);
      // The scope is the root's folder, by id: no path, and not the sites.
      expect(seen[0].filterQueries[0].query).toMatch(/^ANCESTOR:"workspace:\/\/SpacesStore\/(shared-files|home-admin)"$/);
      // The search page shows it in the select, and the site facet is gone as for a site.
      await expect(scope(page)).toHaveValue(`root:${url.split('=')[1]}`);
      await expect(scope(page).getByRole('option')).toHaveText(['All sites', label]);
      await expect(refine(page).getByRole('group', { name: 'Site' })).toHaveCount(0);
      await expect(refine(page).getByRole('group', { name: 'File type' })).toBeVisible();
      // Widening the scope keeps the words.
      await scope(page).selectOption('All sites');
      await searchFor(page, text);
      await expect(page).toHaveURL(new RegExp(`/search\\?q=${text}$`));
      await expect(hitRows(page)).toHaveCount(0);
    });
  }

  test('in a site the select is as it was; the scope of a site search does not find the roots', async ({ page }) => {
    await login(page, state());
    await expect(scope(page).getByRole('option')).toHaveText(['All sites', 'Demo Site']);
    await page.goto('/search?q=txt&site=demo');
    await expect(summary(page)).toContainText('in Demo Site');
    await expect(scope(page).getByRole('option')).toHaveText(['All sites', 'Demo Site']);
    await expect(scope(page)).toHaveValue('demo');
  });

  test('All sites means the sites only: the documents of both roots are not found', async ({ page }) => {
    const seen = searches(page);
    await login(page, state(), '/search?q=txt');
    // The 60 documents of Alpha Deep and notes.txt; none of the four in the roots.
    await expect(heading(page)).toHaveText('61 results for “txt”');
    expect(seen[0].filterQueries[0].query).toBe('PATH:"/app:company_home/st:sites/*/cm:documentLibrary//*"');
    await page.goto('/search?q=policy');
    await expect(heading(page)).toHaveText(/^0 results for/);
  });

  test('a search in each root finds everything below it, at any depth, and nothing of the other', async ({ page }) => {
    await login(page, state(), '/search?q=txt&root=shared');
    await expect(heading(page)).toHaveText('3 results for “txt”');
    expect(await hitNames(page)).toEqual(expect.arrayContaining(['security-policy.txt', 'ideas.txt', 'note-from-cora.txt']));
    await page.goto('/search?q=txt&root=my');
    await expect(heading(page)).toHaveText('1 result for “txt”');
    expect(await hitNames(page)).toEqual(['plan.txt']);
    await page.goto('/search?q=txt&site=demo');
    await expect(heading(page)).toHaveText('61 results for “txt”');
  });

  test('another user\'s home is empty: a user finds nothing of the administrator in My Files', async ({ page }) => {
    await mockBackend(page, state());
    await page.goto('/search?q=plan&root=my');
    await signIn(page, 'cora');
    await expect(heading(page)).toHaveText(/^0 results for/);
    await expect(summary(page)).toContainText('in My Files');
    // Shared Files is the same for everyone.
    await page.goto('/search?q=policy&root=shared');
    await expect(heading(page)).toHaveText('1 result for “policy”');
  });

  /** The reply to a search the way the client builds one, limited by `ANCESTOR` to `folder`. */
  const ask = (page: Page, folder: string) =>
    page.evaluate(async (id) => {
      const res = await fetch('/repository/api/-default-/public/search/versions/1/search', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          query: { query: 'TYPE:"cm:content"', language: 'afts' },
          include: ['path'],
          filterQueries: [{ query: `ANCESTOR:"workspace://SpacesStore/${id}"` }, { query: 'TYPE:"cm:content"' }, { query: 'TYPE:"cm:content"' }, { query: 'TYPE:"cm:content"' }],
          facetFields: { facets: [{ field: 'SITE', label: 'site', mincount: 1 }] },
        }),
      });
      const body = await res.json() as { list: { pagination: { totalItems: number }; context: { facetsFields: { buckets: { label: string }[] }[] } } };
      return { total: body.list.pagination.totalItems, buckets: body.list.context.facetsFields[0].buckets.map((b) => b.label) };
    }, folder);

  test('the mock: Shared and My Files have their own non-site buckets', async ({ page }) => {
    await login(page, state());
    expect(await ask(page, 'shared-files')).toEqual({ total: 3, buckets: ['_SHARED_FILES_'] });
    expect(await ask(page, 'home-admin')).toEqual({ total: 1, buckets: ['_REPOSITORY_'] });
  });

  test('the mock: ANCESTOR of another user\'s home answers no hits, and no error', async ({ page }) => {
    await mockBackend(page, state());
    await page.goto('/');
    await signIn(page, 'cora');
    expect(await ask(page, 'home-admin')).toEqual({ total: 0, buckets: [] });
    expect(await ask(page, 'shared-files')).toEqual({ total: 3, buckets: ['_SHARED_FILES_'] });
  });
});

test.describe('opening a search with a root', () => {
  test('waits for the roots: no request without the scope, no results of all sites on the way', async ({ page }) => {
    const seen = searches(page);
    await login(page, state(), '/search?q=policy&root=shared');
    await expect(heading(page)).toHaveText('1 result for “policy”');
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((b) => b.filterQueries[0].query === 'ANCESTOR:"workspace://SpacesStore/shared-files"')).toBe(true);
    await expect(scope(page)).toHaveValue('root:shared');
  });

  test('an unknown value is all sites, without an error', async ({ page }) => {
    const seen = searches(page);
    await login(page, state(), '/search?q=annual&root=everything');
    await expect(summary(page)).toContainText('in all sites');
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(scope(page)).toHaveValue('');
    expect(seen.every((b) => b.filterQueries[0].query.startsWith('PATH:'))).toBe(true);
  });

  test('a root that is switched off, or the user cannot read, is all sites, without an error', async ({ page }) => {
    const seen = searches(page);
    await configure(page, { sharedFiles: false });
    await login(page, state(), '/search?q=annual&root=shared');
    await expect(summary(page)).toContainText('in all sites');
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(scope(page).getByRole('option')).toHaveText(['All sites']);
    expect(seen.every((b) => b.filterQueries[0].query.startsWith('PATH:'))).toBe(true);
    // Changing the search leaves the root out of the URL too.
    await page.getByRole('radio', { name: /^Documents/ }).click();
    await expect(page).toHaveURL(/\/search\?q=annual&type=documents$/);
  });

  test('a root the user cannot read is all sites, without an error', async ({ page }) => {
    await login(page, state({ unreadable: ['home-admin'] }), '/search?q=plan&root=my');
    await expect(summary(page)).toContainText('in all sites');
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('a site wins over a root in the URL', async ({ page }) => {
    await login(page, state(), '/search?q=annual&site=demo&root=shared');
    await expect(summary(page)).toContainText('in Demo Site');
  });

  test('Close search goes back to the root, or to where the search started', async ({ page }) => {
    await login(page, state(), '/search?q=plan&root=my');
    await main(page).getByRole('link', { name: 'Close search' }).click();
    await expect(page).toHaveURL(/\/browse\/home-admin$/);
    await page.goto('/browse/shared-policies');
    await scope(page).selectOption('Shared Files');
    await searchFor(page, 'policy');
    await expect(hitRows(page)).toHaveCount(1);
    await main(page).getByRole('link', { name: 'Close search' }).click();
    await expect(page).toHaveURL(/\/browse\/shared-policies$/);
    await page.goto('/search?q=policy&root=shared');
    await main(page).getByRole('link', { name: 'Close search' }).click();
    await expect(page).toHaveURL(/\/browse\/shared-files$/);
  });
});

test.describe('the Filter section in a root', () => {
  test('is shown, named for the root, and searches there; the quick filters keep the scope', async ({ page }) => {
    await login(page, state(), '/browse/shared-files');
    await expect(filterSection(page)).toBeVisible();
    const form = filterSection(page).getByRole('search', { name: 'Search in Shared Files' });
    await form.getByRole('searchbox').fill('policy');
    await form.getByRole('button', { name: 'Search' }).click();
    await expect(page).toHaveURL(/\/search\?q=policy&root=shared$/);
    await expect(hitRows(page)).toHaveCount(1);

    await page.goto('/browse/home-admin-projects');
    await expect(filterSection(page).getByRole('search', { name: 'Search in My Files' })).toBeVisible();
    const quick = filterSection(page).getByRole('list', { name: 'Quick filters' }).getByRole('link');
    await expect(quick).toHaveText(['My documents', 'Modified last week', 'Checked out']);
    for (const link of await quick.all()) await expect(link).toHaveAttribute('href', /^\/search\?q=&root=my&/);
    await quick.first().click();
    await expect(page).toHaveURL(/\/search\?q=&root=my&mine=1$/);
    await expect(heading(page)).toHaveText('2 results');
    await expect(summary(page)).toContainText('in My Files');
    await expect(hitRows(page)).toHaveCount(2);
  });

  test('in a site it is as it was', async ({ page }) => {
    await login(page, state());
    await expect(filterSection(page).getByRole('search', { name: 'Search in the site' })).toBeVisible();
    await expect(filterSection(page).getByRole('link', { name: 'My documents' })).toHaveAttribute('href', '/search?q=&site=demo&mine=1');
  });

  test('in Swedish', async ({ page }) => {
    await login(page, state(), '/browse/shared-files');
    await toSwedish(page);
    await expect(filterSection(page).getByRole('search', { name: 'Sök i Delade filer' })).toBeVisible();
    await page.goto('/browse/home-admin');
    await expect(filterSection(page).getByRole('search', { name: 'Sök i Mina filer' })).toBeVisible();
  });
});

test.describe('hits in a root', () => {
  test('show the root and the folders below it; the details show the location, not a site', async ({ page }) => {
    await login(page, state(), '/search?q=ideas&root=shared');
    await expect(heading(page)).toHaveText('2 results for “ideas”');
    const where = hitRows(page).locator('.hit-where');
    await expect(where).toHaveText(['Shared Files', 'Shared Files / Cora Ideas']);
    await expect(summary(page)).toContainText('in Shared Files');

    // The folder: a Location row, no Site row.
    await hitRows(page).filter({ hasText: 'Cora Ideas' }).first().click();
    await expect(details(page).getByRole('heading', { level: 3 })).toHaveText('Cora Ideas');
    await expect(details(page).getByText('Location', { exact: true })).toBeVisible();
    await expect(details(page).locator('dd', { hasText: /^Shared Files$/ })).toBeVisible();
    await expect(details(page).getByText('Site', { exact: true })).toHaveCount(0);
    await expect(details(page)).not.toContainText(/Company Home/);
    await details(page).getByRole('link', { name: 'Show in folder' }).click();
    await expect(page).toHaveURL(/\/browse\/shared-files\?sel=shared-ideas$/);
    await expect(crumbs(page)).toHaveText(['Shared Files']);

    // The document: its location (the root's name and the folder) and the links.
    await page.goto('/search?q=ideas&root=shared&sel=shared-idea');
    await details(page).getByRole('tab', { name: 'Properties' }).click();
    await expect(details(page).getByText('Shared Files / Cora Ideas')).toBeVisible();
    await expect(details(page).getByText('Site', { exact: true })).toHaveCount(0);
    await details(page).getByRole('link', { name: 'Show in folder' }).click();
    await expect(page).toHaveURL(/\/browse\/shared-ideas\?sel=shared-idea$/);
    await expect(crumbs(page)).toHaveText(['Shared Files', 'Cora Ideas']);
    await page.goBack();
    await details(page).getByRole('link', { name: 'Open' }).click();
    await expect(page).toHaveURL(/\/document\/shared-idea$/);
  });

  test('a hit in My Files, and in Swedish', async ({ page }) => {
    await login(page, state(), '/search?q=plan&root=my&sel=home-admin-plan');
    await expect(hitRows(page).locator('.hit-where')).toHaveText(['My Files / Projects']);
    await toSwedish(page);
    await expect(hitRows(page).locator('.hit-where')).toHaveText(['Mina filer / Projects']);
    await expect(summary(page)).toContainText('i Mina filer');
    await details(page).getByRole('tab', { name: 'Egenskaper' }).click();
    await expect(details(page).getByText('Mina filer / Projects')).toBeVisible();
    await page.goto('/search?q=ideas&root=shared&sel=shared-ideas');
    await expect(details(page).locator('dd', { hasText: /^Delade filer$/ })).toBeVisible();
    await expect(details(page).getByText('Plats', { exact: true })).toBeVisible();
    await expect(details(page).getByText('Samarbetsyta', { exact: true })).toHaveCount(0);
  });
});

test.describe('layout and accessibility of the search', () => {
  for (const language of ['en', 'sv'] as const) {
    test(`axe: the search page with a root scope and a selected hit (${language})`, async ({ page }) => {
      await login(page, state(), '/search?q=ideas&root=shared&sel=shared-ideas');
      if (language === 'sv') await toSwedish(page);
      await expect(hitRows(page)).toHaveCount(2);
      await expect(details(page).getByRole('heading', { level: 3 })).toHaveText('Cora Ideas');
      expect((await axe(page)).violations).toEqual([]);
      await page.goto('/browse/shared-files');
      await expect(filterSection(page)).toBeVisible();
      expect((await axe(page)).violations).toEqual([]);
    });
  }

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const chips = (page: Page) => main(page).getByRole('radiogroup', { name: /^(Search scope|Sökomfång)$/ });

    test('a root that failed to answer stays the checked scope chip, and the error state shows', async ({ page }) => {
      await mockBackend(page, state());
      controlRoot(page, 'my', 500);
      await page.goto('/search?q=plan&root=my');
      await signIn(page, 'admin');
      await expect(main(page).getByRole('alert')).toContainText('The search could not be run');
      await expect(chips(page).getByRole('radio')).toHaveText(['All sites', 'My Files']);
      await expect(chips(page).getByRole('radio', { name: 'My Files' })).toBeChecked();
    });

    for (const language of ['en', 'sv'] as const) {
      test(`the scope chips offer the root searched; choosing All sites searches again (${language})`, async ({ page }) => {
        await login(page, state(), '/search?q=ideas&root=shared');
        if (language === 'sv') {
          await banner(page).getByRole('button', { name: 'Menu' }).click();
          await setLanguage(page.getByRole('dialog', { name: 'Menu' }), 'Svenska');
          await page.getByRole('dialog', { name: 'Meny' }).getByRole('button', { name: 'Stäng' }).click();
        }
        const label = language === 'sv' ? 'Delade filer' : 'Shared Files';
        await expect(chips(page).getByRole('radio')).toHaveText([language === 'sv' ? 'Alla samarbetsytor' : 'All sites', label]);
        await expect(chips(page).getByRole('radio', { name: label })).toBeChecked();
        await expect(hitRows(page)).toHaveCount(2);
        await checkView(page);
        await chips(page).getByRole('radio').first().click();
        await expect(page).toHaveURL(/\/search\?q=ideas$/);
        await expect(chips(page).getByRole('radio')).toHaveCount(1);
      });
    }
  });
});

test.describe('a root that could not be asked for', () => {
  test('a failing root is no other scope: no search is sent, the error state shows, and the next load asks again', async ({ page }) => {
    await mockBackend(page, state());
    const my = controlRoot(page, 'my', 500);
    const seen = searches(page);
    await page.goto('/search?q=plan&root=my');
    await signIn(page, 'admin');
    await expect(main(page).getByRole('alert')).toContainText('The search could not be run');
    await expect(main(page)).not.toContainText('in all sites');
    // A late request (a retry, a second observer) would come within a moment of the alert.
    await page.waitForTimeout(1500);
    expect(seen).toEqual([]);
    // The failure is not kept: the root is asked for again (the row and the search work once it answers).
    const asked = my.asked;
    my.mode = 'ok';
    await page.reload();
    await expect(summary(page)).toContainText('1 result for “plan” in My Files');
    await expect(hitRows(page).locator('.hit-name')).toHaveText(['plan.txt']);
    expect(my.asked).toBeGreaterThan(asked);
    expect(seen).toHaveLength(1);
    expect(seen[0].filterQueries[0].query).toBe('ANCESTOR:"workspace://SpacesStore/home-admin"');
    await expect(scope(page).getByRole('option')).toHaveText(['All sites', 'My Files']);
  });

  test('a failing root is asked for again when a component that wants it mounts, within the session', async ({ page }) => {
    await mockBackend(page, state());
    const my = controlRoot(page, 'my', 503);
    await page.goto('/search?q=plan&root=my');
    await signIn(page, 'admin');
    await expect(main(page).getByRole('alert')).toContainText('The search could not be run');
    await expect(scope(page).getByRole('option')).toHaveText(['All sites', 'My Files']);
    const asked = my.asked;
    my.mode = 'ok';
    await main(page).getByRole('link', { name: 'Close search' }).click();
    await expect(page).toHaveURL(/\/browse\/home-admin$/);
    await expect(heading(page)).toHaveText('My Files');
    expect(my.asked).toBeGreaterThan(asked);
  });

  test('Enter in the header keeps the failed root as the scope: the same URL, the error state again, no search', async ({ page }) => {
    await mockBackend(page, state());
    controlRoot(page, 'my', 500);
    const seen = searches(page);
    await page.goto('/search?q=plan&root=my');
    await signIn(page, 'admin');
    await expect(main(page).getByRole('alert')).toContainText('The search could not be run');
    await expect(scope(page)).toHaveValue('root:my');
    await searchbox(page).fill('plan b');
    await searchbox(page).press('Enter');
    // The new URL first: the alert of the first load is still there until then.
    await expect(page).toHaveURL(/\/search\?q=plan%20b&root=my$/);
    await expect(searchbox(page)).toHaveValue('plan b');
    await expect(main(page).getByRole('alert')).toContainText('The search could not be run');
    await expect(scope(page)).toHaveValue('root:my');
    // A late request (an all-sites search sent on Enter) would come within a moment.
    await page.waitForTimeout(1500);
    expect(seen).toEqual([]);
    // The user can still widen it themselves.
    await scope(page).selectOption('');
    await searchbox(page).press('Enter');
    await expect(page).toHaveURL(/\/search\?q=plan%20b$/);
    await expect(summary(page)).toContainText('in all sites');
    // The scope text shows before the search is sent.
    await expect.poll(() => seen.length).toBe(1);
    expect(seen[0].filterQueries.map((f) => f.query).join(' ')).not.toContain('ANCESTOR');
  });

  test('a root the user cannot read (403) is still no scope: all sites are searched, without an error', async ({ page }) => {
    const seen = searches(page);
    await login(page, state({ unreadable: ['home-admin'] }), '/search?q=plan&root=my');
    await expect(summary(page)).toContainText('in all sites');
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(seen.length).toBeGreaterThan(0);
    for (const body of seen) expect(body.filterQueries.map((f) => f.query).join(' ')).not.toContain('ANCESTOR');
  });
});

test.describe('destinations', () => {
  test('the picker lists Shared Files and My Files above the sites, and starts in the site of the item', async ({ page }) => {
    await login(page, state());
    await rowMenu(page, 'report.pdf', 'Copy to…');
    await expect(rootList(page).getByRole('option')).toHaveText(['Shared Files', 'My Files']);
    await expect(siteList(page).getByRole('option', { name: 'Demo Site' })).toHaveAttribute('aria-selected', 'true');
    await expect(rootList(page).getByRole('option', { selected: true })).toHaveCount(0);
    const roots = (await rootList(page).boundingBox())!;
    const sites = (await siteList(page).boundingBox())!;
    expect(roots.y).toBeLessThan(sites.y);
    // Choosing a root shows its folders, the root first, named as the root; the site is no longer chosen.
    await rootList(page).getByRole('option', { name: 'My Files' }).click();
    await expect(treeItem(page, 'My Files')).toBeVisible();
    await expect(tree(page).getByRole('treeitem')).toHaveText(['My Files', 'Projects']);
    await expect(siteList(page).getByRole('option', { selected: true })).toHaveCount(0);
    await expect(picker(page).getByRole('heading', { name: 'Folder' })).toBeVisible();
    await siteList(page).getByRole('option', { name: 'Demo Site' }).click();
    await expect(rootList(page).getByRole('option', { selected: true })).toHaveCount(0);
    await expect(treeItem(page, 'Demo Site')).toBeVisible();
  });

  test('copy from a site into My Files itself: the notice names My Files', async ({ page }) => {
    const s = state();
    await login(page, s);
    await rowMenu(page, 'report.pdf', 'Copy to…');
    await rootList(page).getByRole('option', { name: 'My Files' }).click();
    await expect(picker(page).getByRole('button', { name: 'Copy here' })).toBeDisabled();
    await expect(chosen(page)).toHaveText('No folder chosen yet.');
    await treeItem(page, 'My Files').click();
    await expect(chosen(page)).toHaveText('Destination: “My Files”.');
    await picker(page).getByRole('button', { name: 'Copy here' }).click();
    await expect(picker(page)).toHaveCount(0);
    expect(writes(s)).toEqual(['POST /nodes/report/copy {"targetParentId":"home-admin"}']);
    await expect(notices(page).getByRole('status')).toHaveText('“report.pdf” was copied to “My Files”.');
    expect(s.nodes!.filter((n) => n.parentId === 'home-admin').map((n) => n.name)).toContain('report.pdf');
  });

  test('move from My Files into a folder of Shared Files; the picker starts in My Files', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/home-admin-projects');
    await rowMenu(page, 'plan.txt', 'Move to…');
    await expect(rootList(page).getByRole('option', { name: 'My Files' })).toHaveAttribute('aria-selected', 'true');
    await expect(tree(page).getByRole('treeitem')).toHaveText(['My Files', /^Projects/]);
    // The folder it is in now is refused, as in a site.
    await expect(treeItem(page, 'Projects')).toHaveAttribute('aria-disabled', 'true');
    await expect(treeItem(page, 'Projects')).toContainText('(the items are here now)');
    await rootList(page).getByRole('option', { name: 'Shared Files' }).click();
    await expect(chosen(page)).toHaveText('No folder chosen yet.');
    await treeItem(page, 'Policies').click();
    await picker(page).getByRole('button', { name: 'Move here' }).click();
    await expect(picker(page)).toHaveCount(0);
    expect(writes(s)).toEqual(['POST /nodes/home-admin-plan/move {"targetParentId":"shared-policies"}']);
    await expect(notices(page).getByRole('status')).toContainText('“plan.txt” was moved to “Policies”.');
  });

  test('copy within Shared Files; a folder without create, the folder itself and the root as the current folder are refused', async ({ page }) => {
    const s = state({ ops: { 'shared-ideas': [] } });
    await login(page, s, '/browse/shared-policies');
    await rowMenu(page, 'security-policy.txt', 'Copy to…');
    await expect(rootList(page).getByRole('option', { name: 'Shared Files' })).toHaveAttribute('aria-selected', 'true');
    // The root is not the folder it is in: allowed (create), the folder it is in is not.
    await expect(treeItem(page, 'Policies')).toContainText('(the items are here now)');
    await expect(treeItem(page, 'Cora Ideas')).toHaveAttribute('aria-disabled', 'true');
    await expect(treeItem(page, 'Cora Ideas')).toContainText('(you may not add items here)');
    await treeItem(page, 'Shared Files').click();
    await expect(chosen(page)).toHaveText('Destination: “Shared Files”.');
    await picker(page).getByRole('button', { name: 'Copy here' }).click();
    await expect(picker(page)).toHaveCount(0);
    expect(writes(s)).toEqual(['POST /nodes/shared-policy/copy {"targetParentId":"shared-files"}']);
    await expect(notices(page).getByRole('status')).toHaveText('“security-policy.txt” was copied to “Shared Files”.');
  });

  test('a folder is not moved into itself, and a folder holding it is refused too', async ({ page }) => {
    await login(page, state(), '/browse/shared-files');
    await rowMenu(page, 'Policies', 'Move to…');
    await expect(treeItem(page, 'Shared Files')).toContainText('(the items are here now)');
    await expect(treeItem(page, 'Policies')).toContainText('(is being moved)');
    await expect(treeItem(page, 'Cora Ideas')).not.toHaveAttribute('aria-disabled', 'true');
  });

  test('Restore to… offers the roots, and restoring into a root names it and links to it', async ({ page }) => {
    const s = state({ deleted: [{ node: { id: 't-report', name: 'old-report.pdf', parentId: 'lib', isFolder: false, mime: 'application/pdf', size: 10 }, at: '2024-06-05T10:00:00.000Z' }] });
    await mockBackend(page, s);
    await page.goto('/trashcan');
    await signIn(page, 'admin');
    await page.getByRole('button', { name: 'More actions for old-report.pdf', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Restore to…', exact: true }).click();
    await expect(rootList(page).getByRole('option')).toHaveText(['Shared Files', 'My Files']);
    await rootList(page).getByRole('option', { name: 'Shared Files' }).click();
    await treeItem(page, 'Shared Files').click();
    await picker(page).getByRole('button', { name: 'Restore here' }).click();
    await expect(picker(page)).toHaveCount(0);
    expect(writes(s)).toEqual(['POST /deleted-nodes/t-report/restore {"targetParentId":"shared-files","assocType":"cm:contains"}']);
    await expect(notices(page).getByRole('status')).toContainText('“old-report.pdf” was restored to Shared Files.');
    await notices(page).getByRole('link', { name: 'Open folder' }).click();
    await expect(page).toHaveURL(/\/browse\/shared-files$/);
  });

  test('a user with no writer role in any site still has Copy to…, and can file into My Files', async ({ page }) => {
    const s = state();
    await mockBackend(page, s);
    await page.goto('/browse/lib');
    await signIn(page, 'rita');
    await expect(heading(page)).toHaveText('Demo Site');
    await page.getByRole('button', { name: 'More actions for report.pdf', exact: true }).click();
    const items = await page.getByRole('menu').getByRole('menuitem').allTextContents();
    expect(items).toContain('Copy to…');
    // A consumer may not move it away.
    expect(items).not.toContain('Move to…');
    await page.getByRole('menuitem', { name: 'Copy to…' }).click();
    await expect(siteList(page).getByRole('option')).toHaveCount(0);
    await expect(picker(page)).toContainText('No sites match the filter.');
    await rootList(page).getByRole('option', { name: 'My Files' }).click();
    await treeItem(page, 'My Files').click();
    await picker(page).getByRole('button', { name: 'Copy here' }).click();
    await expect(notices(page).getByRole('status')).toHaveText('“report.pdf” was copied to “My Files”.');
    expect(writes(s)).toEqual(['POST /nodes/report/copy {"targetParentId":"home-rita"}']);
  });

  test('without the roots the same user has no Copy to… (as before)', async ({ page }) => {
    await configure(page, { sharedFiles: false, myFiles: false });
    await mockBackend(page, state());
    await page.goto('/browse/lib');
    await signIn(page, 'rita');
    await expect(heading(page)).toHaveText('Demo Site');
    await page.getByRole('button', { name: 'More actions for report.pdf', exact: true }).click();
    expect(await page.getByRole('menu').getByRole('menuitem').allTextContents()).not.toContain('Copy to…');
  });

  test('with only My Files on, the picker lists it alone', async ({ page }) => {
    await configure(page, { sharedFiles: false });
    await login(page, state());
    await rowMenu(page, 'report.pdf', 'Copy to…');
    // The list is named for what it is, not after its rows (which would be wrong with one of them off), and the column says Place.
    await expect(rootList(page).getByRole('option')).toHaveText(['My Files']);
    await expect(picker(page).getByRole('heading', { name: 'Place' })).toBeVisible();
    await expect(picker(page).getByRole('heading', { name: 'Site', exact: true })).toHaveCount(0);
  });

  test('with both roots off the picker has the Place heading and asks to choose a place', async ({ page }) => {
    await configure(page, { sharedFiles: false, myFiles: false });
    await login(page, state());
    await rowMenu(page, 'report.pdf', 'Copy to…');
    await expect(picker(page).getByRole('listbox')).toHaveCount(1);
    await expect(picker(page).getByRole('heading', { name: 'Place' })).toBeVisible();
    await expect(siteList(page)).toBeVisible();
  });

  test('both roots on: the list is named Other places (Andra platser), the column heading Place (Plats)', async ({ page }) => {
    await login(page, state());
    await rowMenu(page, 'report.pdf', 'Copy to…');
    await expect(picker(page).getByRole('listbox')).toHaveCount(2);
    await expect(rootList(page).getByRole('option')).toHaveText(['Shared Files', 'My Files']);
    await expect(picker(page).getByRole('heading', { name: 'Place' })).toBeVisible();
    await expect(siteList(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await toSwedish(page);
    await page.getByRole('button', { name: 'Fler åtgärder för report.pdf', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Kopiera till…' }).click();
    await expect(picker(page).getByRole('listbox', { name: 'Andra platser', exact: true }).getByRole('option')).toHaveText(['Delade filer', 'Mina filer']);
    await expect(picker(page).getByRole('heading', { name: 'Plats' })).toBeVisible();
    await expect(siteList(page)).toBeVisible();
  });

  for (const language of ['en', 'sv'] as const) {
    test(`axe: the destination picker in a root (${language})`, async ({ page }) => {
      await login(page, state(), '/browse/home-admin-projects');
      if (language === 'sv') await toSwedish(page);
      await page.getByRole('button', { name: new RegExp(`^(More actions for|Fler åtgärder för) plan\\.txt$`) }).click();
      await page.getByRole('menuitem', { name: language === 'sv' ? 'Kopiera till…' : 'Copy to…' }).click();
      await expect(tree(page).getByRole('treeitem')).toHaveCount(2);
      expect((await axe(page)).violations).toEqual([]);
      await rootList(page).getByRole('option', { name: language === 'sv' ? 'Delade filer' : 'Shared Files' }).click();
      await expect(tree(page).getByRole('treeitem').first()).toHaveText(language === 'sv' ? 'Delade filer' : 'Shared Files');
      expect((await axe(page)).violations).toEqual([]);
    });
  }

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test('the picker with the roots: no overflow, touch targets, axe', async ({ page }) => {
      await login(page, state(), '/browse/home-admin-projects');
      await page.getByRole('button', { name: 'Details for plan.txt', exact: true }).click();
      const sheet = page.getByRole('dialog', { name: 'Details' });
      await sheet.getByRole('button', { name: 'More…', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Copy to…' }).click();
      await expect(rootList(page).getByRole('option')).toHaveText(['Shared Files', 'My Files']);
      await checkView(page);
      await rootList(page).getByRole('option', { name: 'Shared Files' }).click();
      await expect(treeItem(page, 'Shared Files')).toBeVisible();
      await checkView(page);
    });
  });
});
