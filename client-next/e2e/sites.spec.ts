import { expect, test, type Page } from '@playwright/test';
import { axe, login, MANY_SITES, signIn, type MockState, setLanguage } from './helpers';

// admin sees 26 of MANY_SITES: Site 05 and 25 (moderated) and 08 and 28 (private) are not theirs, see helpers.ts.
const state = (extra: Partial<MockState> = {}): MockState => ({ expired: false, sites: MANY_SITES, ...extra });

const nav = (page: Page) => page.getByRole('navigation', { name: /^(Browse|Bläddra)$/ });
/** The sites below the pinned ones. */
const others = (page: Page, name = 'Sites') => nav(page).getByRole('list', { name, exact: true });
const pinned = (page: Page, name = 'Pinned') => nav(page).getByRole('list', { name });
const filter = (page: Page) => nav(page).getByRole('searchbox', { name: 'Filter sites' });
const status = (page: Page) => nav(page).getByRole('region', { name: 'Sites', exact: true }).getByRole('status');
const titles = (list: ReturnType<typeof others>) => list.getByRole('listitem');

test('shows the pinned sites first, then the first five others, none twice', async ({ page }) => {
  await login(page, state({ pinned: { admin: ['s12', 's03'] } }));
  // Site 02 is listed twice by the server, Site 05 is moderated and not admin's.
  await expect(titles(pinned(page))).toHaveText(['Site 03', 'Site 12']);
  await expect(titles(others(page))).toHaveText(['Site 01', 'Site 02', 'Site 04', 'Site 06', 'Site 07']);
  await expect(page.getByRole('button', { name: 'Show more' })).toBeVisible();
  // Pinned sites lead the list, so they are also where "/" lands (nothing visited yet).
  await expect(page).toHaveURL(/\/browse\/lib-s03$/);
  await expect(nav(page).getByRole('link', { name: 'Site 03' })).toHaveAttribute('aria-current', 'true');
  await expect(nav(page).getByRole('link', { name: 'Site 01' })).not.toHaveAttribute('aria-current', /.*/);
});

test('"Show more" loads the next page, announces it and focuses the first new site', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (r) => /\/versions\/1\/sites\?/.test(r.url()) && requests.push(new URL(r.url()).search));
  await login(page, state());
  await expect(titles(others(page))).toHaveCount(5);
  expect(requests).toEqual(['?skipCount=0&maxItems=25&orderBy=title']);
  await expect(status(page)).toHaveText('Sites shown: 5');

  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/versions\/1\/sites\?.*skipCount=25/, async (route) => {
    await held;
    await route.fallback();
  });
  await page.getByRole('button', { name: 'Show more' }).click();
  // The loaded page is shown at once; the focus is on the first site that was added.
  await expect(nav(page).getByRole('link', { name: 'Site 07' })).toBeFocused();
  await expect(status(page)).toHaveText('Loading…');
  release();
  await expect(titles(others(page))).toHaveCount(26);
  expect(requests[1]).toBe('?skipCount=25&maxItems=25&orderBy=title');
  await expect(status(page)).toHaveText('Sites shown: 26');
  await expect(page.getByRole('button', { name: 'Show more' })).toHaveCount(0);
  await expect(nav(page).getByRole('link', { name: 'Site 07' })).toBeFocused();
  // Site 15 (moderated, a member) and Site 18 (private, a member) are there; the other moderated and private ones are not.
  for (const name of ['Site 15', 'Site 18']) await expect(nav(page).getByRole('link', { name, exact: true })).toBeVisible();
  for (const name of ['Site 05', 'Site 08', 'Site 25', 'Site 28']) await expect(nav(page).getByRole('link', { name })).toHaveCount(0);
});

test('"Show more" by keyboard keeps working and focus lands on the first new site', async ({ page }) => {
  await login(page, state());
  const more = page.getByRole('button', { name: 'Show more' });
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(nav(page).getByRole('link', { name: 'Site 07' })).toBeFocused();
  await expect(titles(others(page))).toHaveCount(26);
});

test('the filter shows server matches, hides moderated sites of others, and clears', async ({ page }) => {
  const terms: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.pathname.endsWith('/queries/sites')) terms.push(u.searchParams.get('term')!);
  });
  await login(page, state({ pinned: { admin: ['s22'] } }));
  await expect(titles(others(page))).toHaveCount(5);

  // One character: the normal list stays and nothing is requested.
  await filter(page).fill('s');
  await page.waitForTimeout(500);
  expect(terms).toEqual([]);
  await expect(titles(others(page))).toHaveCount(5);

  await filter(page).fill('site 2');
  // Site 25 is moderated and 28 private, neither is admin's; 22 is pinned and still shown, and shows it.
  await expect(titles(others(page))).toHaveText(['Site 20', 'Site 21', 'Site 22', 'Site 23', 'Site 24', 'Site 26', 'Site 27', 'Site 29']);
  expect(terms).toEqual(['site 2']);
  await expect(status(page)).toHaveText('Sites found: 8');
  await expect(pinned(page)).toHaveCount(0);
  await expect(others(page).getByRole('button', { name: 'Pin Site 22', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(others(page).getByRole('button', { name: 'Pin Site 20', exact: true })).toHaveAttribute('aria-pressed', 'false');

  // The match is on the title, id and description (the server decides); no match is said so.
  await filter(page).fill('zzz');
  await expect(status(page)).toHaveText('No sites match the filter.');
  await expect(others(page)).toHaveCount(0);

  await filter(page).fill('site 2');
  await expect(titles(others(page))).toHaveCount(8);
  await nav(page).getByRole('button', { name: 'Clear filter' }).click();
  await expect(filter(page)).toHaveValue('');
  await expect(filter(page)).toBeFocused();
  await expect(titles(pinned(page))).toHaveText(['Site 22']);
  await expect(titles(others(page))).toHaveText(['Site 01', 'Site 02', 'Site 03', 'Site 04', 'Site 06']);
  await expect(page.getByRole('button', { name: 'Clear filter' })).toBeHidden();
});

test('a filter that matches only hidden sites finds nothing; Escape clears the filter', async ({ page }) => {
  await login(page, state());
  await filter(page).fill('site 05');
  await expect(status(page)).toHaveText('No sites match the filter.');
  await expect(nav(page).getByRole('link', { name: 'Site 05' })).toHaveCount(0);
  await filter(page).fill('site 15');
  await expect(titles(others(page))).toHaveText(['Site 15']);
  await filter(page).press('Escape');
  await expect(filter(page)).toHaveValue('');
  await expect(titles(others(page))).toHaveCount(5);
});

test('a long result list has its own "Show more"', async ({ page }) => {
  await login(page, state());
  await filter(page).fill('site');
  await expect(titles(others(page))).toHaveCount(25);
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(titles(others(page))).toHaveCount(26);
  await expect(nav(page).getByRole('link', { name: 'Site 05' })).toHaveCount(0);
});

test('the current site is marked in the list and in the filter results', async ({ page }) => {
  await login(page, state());
  await expect(nav(page).getByRole('link', { name: 'Site 01' })).toHaveAttribute('aria-current', 'true');
  await filter(page).fill('site 0');
  await expect(status(page)).toHaveText(/^Sites found/);
  await expect(nav(page).getByRole('link', { name: 'Site 01' })).toHaveAttribute('aria-current', 'true');
  await expect(nav(page).getByRole('link', { name: 'Site 02' })).not.toHaveAttribute('aria-current', /.*/);
  // Choosing a result moves the mark and keeps the filter.
  await nav(page).getByRole('link', { name: 'Site 02' }).click();
  await expect(page).toHaveURL(/\/browse\/lib-s02$/);
  await expect(nav(page).getByRole('link', { name: 'Site 02' })).toHaveAttribute('aria-current', 'true');
  await expect(filter(page)).toHaveValue('site 0');
});

test('pinning and unpinning move a site between the groups and send the right requests', async ({ page }) => {
  const calls: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.pathname.endsWith('/favorites') && r.method() === 'POST') calls.push(`POST ${r.postData()}`);
    if (/\/favorites\/[^/]+$/.test(u.pathname) && r.method() === 'DELETE') calls.push(`DELETE ${u.pathname.split('/').pop()}`);
  });
  await login(page, state());
  await expect(pinned(page)).toHaveCount(0);

  const pin = nav(page).getByRole('button', { name: 'Pin Site 06', exact: true });
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await pin.click();
  await expect(titles(pinned(page))).toHaveText(['Site 06']);
  // Not repeated below, and the next site fills the five.
  await expect(titles(others(page))).toHaveText(['Site 01', 'Site 02', 'Site 03', 'Site 04', 'Site 07']);
  // The name stays; the pressed state says it is pinned.
  const pinnedButton = pinned(page).getByRole('button', { name: 'Pin Site 06', exact: true });
  await expect(pinnedButton).toHaveAttribute('aria-pressed', 'true');
  await expect(pinnedButton).toBeFocused();
  expect(calls).toEqual(['POST {"target":{"site":{"guid":"site-s06"}}}']);

  await pinnedButton.click();
  await expect(pinned(page)).toHaveCount(0);
  await expect(titles(others(page))).toHaveText(['Site 01', 'Site 02', 'Site 03', 'Site 04', 'Site 06']);
  await expect(nav(page).getByRole('button', { name: 'Pin Site 06', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await expect(nav(page).getByRole('button', { name: 'Pin Site 06', exact: true })).toBeFocused();
  expect(calls).toEqual(['POST {"target":{"site":{"guid":"site-s06"}}}', 'DELETE site-s06']);

  // The pin survives a reload: it is stored as a favourite on the server.
  await nav(page).getByRole('button', { name: 'Pin Site 03', exact: true }).click();
  await expect(titles(pinned(page))).toHaveText(['Site 03']);
  await page.reload();
  await expect(titles(pinned(page))).toHaveText(['Site 03']);
});

test('pinned sites are sorted by title and always all shown', async ({ page }) => {
  const ids = ['s30', 's29', 's27', 's26', 's24', 's23', 's22', 's21', 's20', 's19', 's17', 's16', 's14'];
  await login(page, state({ pinned: { admin: ids } }));
  await expect(titles(pinned(page))).toHaveCount(13);
  await expect(titles(pinned(page)).first()).toHaveText('Site 14');
  await expect(titles(pinned(page)).last()).toHaveText('Site 30');
  await expect(titles(others(page))).toHaveText(['Site 01', 'Site 02', 'Site 03', 'Site 04', 'Site 06']);
});

test('pinning in the filter results shows in the pinned group when the filter is cleared', async ({ page }) => {
  await login(page, state());
  await filter(page).fill('site 2');
  await nav(page).getByRole('button', { name: 'Pin Site 24', exact: true }).click();
  await expect(nav(page).getByRole('button', { name: 'Pin Site 24', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(nav(page).getByRole('button', { name: 'Pin Site 24', exact: true })).toBeFocused();
  await nav(page).getByRole('button', { name: 'Clear filter' }).click();
  await expect(titles(pinned(page))).toHaveText(['Site 24']);
});

test('a failing pin is rolled back and reported', async ({ page }) => {
  await login(page, state());
  await page.route(/\/people\/-me-\/favorites$/, (route) =>
    route.request().method() === 'POST' ? route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }) : route.fallback(),
  );
  await nav(page).getByRole('button', { name: 'Pin Site 06', exact: true }).click();
  await expect(nav(page).getByRole('alert')).toHaveText('Could not update the pinned sites. Try again.');
  await expect(pinned(page)).toHaveCount(0);
  await expect(nav(page).getByRole('button', { name: 'Pin Site 06', exact: true })).toHaveAttribute('aria-pressed', 'false');
});

test('after a failed pin or unpin, focus is on that site\'s pin button and the error is announced', async ({ page }) => {
  await login(page, state({ pinned: { admin: ['s03'] } }));
  await page.route(/\/people\/-me-\/favorites(\/[^/?]+)?$/, (route) =>
    route.request().method() === 'GET' ? route.fallback() : route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }),
  );
  const alert = nav(page).getByRole('alert');
  // Pinning moves the row up at once; the failure moves it back.
  await nav(page).getByRole('button', { name: 'Pin Site 06', exact: true }).focus();
  await page.keyboard.press('Space');
  await expect(alert).toHaveText('Could not update the pinned sites. Try again.');
  await expect(titles(pinned(page))).toHaveText(['Site 03']);
  const pin06 = others(page).getByRole('button', { name: 'Pin Site 06', exact: true });
  await expect(pin06).toHaveAttribute('aria-pressed', 'false');
  await expect(pin06).toBeFocused();
  // Unpinning moves it down at once; the failure moves it back.
  await pinned(page).getByRole('button', { name: 'Pin Site 03', exact: true }).focus();
  await page.keyboard.press('Space');
  await expect(alert).toHaveText('Could not update the pinned sites. Try again.');
  await expect(titles(pinned(page))).toHaveText(['Site 03']);
  const pin03 = pinned(page).getByRole('button', { name: 'Pin Site 03', exact: true });
  await expect(pin03).toHaveAttribute('aria-pressed', 'true');
  await expect(pin03).toBeFocused();
});

test('a moderated site the user is not a member of is never shown, even when pinned', async ({ page }) => {
  await login(page, state({ pinned: { admin: ['s05', 's15'] } }));
  // Site 15 is moderated but admin is a member; Site 05 is not theirs.
  await expect(titles(pinned(page))).toHaveText(['Site 15']);
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(titles(others(page))).toHaveCount(25);
  await expect(nav(page).getByRole('link', { name: 'Site 05' })).toHaveCount(0);
  await filter(page).fill('site 05');
  await expect(status(page)).toHaveText('No sites match the filter.');
});

test('a site the user cannot see shows the not-found state, one they can opens', async ({ page }) => {
  await login(page, state());
  for (const id of ['s05', 's08', 'nope']) {
    await page.goto(`/site/${id}`);
    await expect(page.getByRole('alert')).toContainText('Not found or no access');
    await expect(page.getByRole('alert')).toContainText('This site does not exist, or you do not have access to it.');
    await expect(page.getByRole('alert')).not.toContainText('folder');
  }
  await setLanguage(page, 'Svenska');
  await expect(page.getByRole('alert')).toContainText('Samarbetsytan finns inte, eller så saknar du behörighet till den.');
  await setLanguage(page, 'English');
  await page.goto('/site/s15');
  await expect(page).toHaveURL(/\/browse\/lib-s15$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Site 15');
});

test('the site id is not shown in the list or the header', async ({ page }) => {
  await login(page, state({ pinned: { admin: ['s12'] } }));
  await expect(titles(others(page))).toHaveCount(5);
  await expect(nav(page).getByRole('region', { name: 'Sites', exact: true })).not.toContainText(/\bs\d\d\b/);
  await page.getByRole('navigation', { name: 'Browse' }).getByRole('link', { name: 'Site 12' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Site 12');
  const banner = page.getByRole('banner');
  await expect(banner).toContainText('Site 12');
  await expect(banner).toContainText('Generic site 12');
  await expect(banner).not.toContainText(/\bs12\b/);
  await expect(banner.locator('.site-id')).toHaveCount(0);
});

test.describe('landing on /', () => {
  const visit = async (page: Page, last: string | null, extra: Partial<MockState>) => {
    await login(page, state(extra));
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.evaluate((id) => (id ? localStorage.setItem('armanium.lastSite.admin', id) : localStorage.removeItem('armanium.lastSite.admin')), last);
    await page.goto('/');
  };

  test('goes to the site last visited, even a pinned one comes second', async ({ page }) => {
    await visit(page, 's20', { pinned: { admin: ['s03'] } });
    await expect(page).toHaveURL(/\/browse\/lib-s20$/);
  });

  test('visiting a site is what remembers it', async ({ page }) => {
    await login(page, state({ pinned: { admin: ['s03'] } }));
    await filter(page).fill('site 21');
    await nav(page).getByRole('link', { name: 'Site 21' }).click();
    await expect(page).toHaveURL(/\/browse\/lib-s21$/);
    // The site is stored once the page has resolved it; leaving earlier would remember nothing.
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Site 21');
    await page.goto('/');
    await expect(page).toHaveURL(/\/browse\/lib-s21$/);
  });

  test('goes to the first pinned site when the last one cannot be seen any more', async ({ page }) => {
    await visit(page, 's05', { pinned: { admin: ['s12', 's07'] } });
    await expect(page).toHaveURL(/\/browse\/lib-s07$/);
    await page.goto('/');
    await page.evaluate(() => localStorage.setItem('armanium.lastSite.admin', 'gone'));
    await page.goto('/');
    await expect(page).toHaveURL(/\/browse\/lib-s07$/);
  });

  test('goes to the first pinned site when nothing was visited', async ({ page }) => {
    await visit(page, null, { pinned: { admin: ['s12', 's07'] } });
    await expect(page).toHaveURL(/\/browse\/lib-s07$/);
  });

  test('goes to the first site of the list when nothing is pinned', async ({ page }) => {
    await visit(page, 's08', {});
    await expect(page).toHaveURL(/\/browse\/lib-s01$/);
  });

  test('keeps looking when the first page holds no site the user may see', async ({ page }) => {
    // 25 moderated sites of others come before the one site the user can see.
    const hidden = Array.from({ length: 25 }, (_, i) => ({ ...MANY_SITES[4], id: `h${i}`, guid: `site-h${i}`, title: `Hidden ${String(i).padStart(2, '0')}` }));
    await login(page, state({ sites: [...hidden, { ...MANY_SITES[0], title: 'Visible' }] }));
    await expect(page).toHaveURL(/\/browse\/lib-s01$/);
    await expect(titles(others(page))).toHaveText(['Visible']);
  });
});

test('another user after logout sees their own list and pins', async ({ page }) => {
  await login(page, state({ pinned: { admin: ['s03'], bob: ['s06'] } }));
  await expect(titles(pinned(page))).toHaveText(['Site 03']);
  await filter(page).fill('site 15');
  await expect(titles(others(page))).toHaveText(['Site 15']);

  await page.getByRole('button', { name: 'Log out' }).click();
  await signIn(page, 'bob');
  await expect(titles(pinned(page))).toHaveText(['Site 06']);
  await expect(filter(page)).toHaveValue('');
  await expect(titles(others(page))).toHaveText(['Site 01', 'Site 02', 'Site 03', 'Site 04', 'Site 07']);
  // Site 15 is moderated and Site 18 private, and only admin is a member.
  await filter(page).fill('site 15');
  await expect(status(page)).toHaveText('No sites match the filter.');
  await filter(page).fill('site 18');
  await expect(status(page)).toHaveText('No sites match the filter.');
});

test('Favourites lists files and folders only, never pinned sites', async ({ page }) => {
  await login(page, state({ pinned: { admin: ['s03', 's12'] } }));
  await nav(page).getByRole('button', { name: /Favourites/ }).click();
  const favourites = nav(page).getByRole('region', { name: /Favourites/ });
  await expect(favourites.getByRole('link')).toHaveText(['Beta', 'notes.txt']);
});

test('keyboard only: filter, tab to a site, pin it, open it', async ({ page }) => {
  await login(page, state());
  await filter(page).focus();
  await page.keyboard.type('site 2');
  await expect(status(page)).toHaveText('Sites found: 8');
  await page.keyboard.press('Tab');
  await expect(nav(page).getByRole('link', { name: 'Site 20' })).toBeFocused();
  await page.keyboard.press('Tab');
  const pin = nav(page).getByRole('button', { name: 'Pin Site 20', exact: true });
  await expect(pin).toBeFocused();
  await page.keyboard.press('Space');
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await expect(pin).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(nav(page).getByRole('link', { name: 'Site 20' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/browse\/lib-s20$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Site 20');
  // The pin is there when the filter is gone.
  await filter(page).press('Escape');
  await expect(titles(pinned(page))).toHaveText(['Site 20']);
});

test('the pin buttons are at least 24px and have room between them', async ({ page }) => {
  await login(page, state());
  await expect(nav(page).getByRole('button', { name: /^Pin Site/ })).toHaveCount(5); // the list loads after login
  const boxes = await nav(page).getByRole('button', { name: /^Pin Site/ }).evaluateAll((els) =>
    els.map((el) => el.getBoundingClientRect()).map((r) => ({ w: r.width, h: r.height, top: r.top, bottom: r.bottom })),
  );
  expect(boxes).toHaveLength(5);
  for (const b of boxes) expect(Math.min(b.w, b.h)).toBeGreaterThanOrEqual(24);
  for (let i = 1; i < boxes.length; i++) expect(boxes[i].top - boxes[i - 1].bottom).toBeGreaterThanOrEqual(2);
});

test('a failed "Show more" page is reported, and pressing again retries it', async ({ page }) => {
  await login(page, state());
  await expect(titles(others(page))).toHaveCount(5);
  let fail = true;
  let requests = 0;
  await page.route(/\/versions\/1\/sites\?.*skipCount=25/, (route) => {
    requests++;
    return fail ? route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }) : route.fallback();
  });
  const more = page.getByRole('button', { name: 'Show more' });
  await more.click();
  await expect(nav(page).getByRole('alert')).toHaveText('Could not load this. Try again later.');
  const failed = requests; // the query retries once on its own
  fail = false;
  await more.click();
  await expect(titles(others(page))).toHaveCount(26);
  expect(requests).toBe(failed + 1);
  await expect(nav(page).getByRole('alert')).toHaveCount(0);
});

test('typing a filter quickly sends one search, and its results come soon after typing stops', async ({ page }) => {
  const terms: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.pathname.endsWith('/queries/sites')) terms.push(u.searchParams.get('term')!);
  });
  await login(page, state());
  await expect(titles(others(page))).toHaveCount(5);
  await filter(page).pressSequentially('site 1', { delay: 80 });
  const stopped = Date.now();
  await expect(status(page)).toHaveText('Sites found: 10');
  expect(Date.now() - stopped).toBeLessThan(1500);
  await page.waitForTimeout(500);
  expect(terms).toEqual(['site 1']);
});

test('each page of the sites list is requested once, also when most sites are hidden', async ({ page }) => {
  // 290 moderated sites of others come before the ten generic ones; landing and the list both page through them.
  const hidden = Array.from({ length: 290 }, (_, i) => ({ ...MANY_SITES[4], id: `h${i}`, guid: `site-h${i}`, title: `Hidden ${String(i).padStart(3, '0')}` }));
  const skips: string[] = [];
  page.on('request', (r) => /\/versions\/1\/sites\?/.test(r.url()) && skips.push(new URL(r.url()).searchParams.get('skipCount')!));
  await login(page, state({ sites: [...hidden, ...MANY_SITES.slice(0, 10)] }));
  await expect(page).toHaveURL(/\/browse\/lib-s01$/);
  await expect(titles(others(page))).toHaveText(['Site 01', 'Site 02', 'Site 03', 'Site 04', 'Site 06']);
  await page.waitForTimeout(500);
  expect(skips).toEqual(Array.from({ length: 12 }, (_, i) => String(i * 25)));
});

test('the current site is always in the list and marked, and listed once when paging reaches it', async ({ page }) => {
  // Site 07 is the sixth site admin may see, so not among the first five.
  await login(page, state(), '/site/s07');
  await expect(page).toHaveURL(/\/browse\/lib-s07$/);
  await expect(titles(others(page))).toHaveText(['Site 01', 'Site 02', 'Site 03', 'Site 04', 'Site 06', 'Site 07']);
  await expect(nav(page).getByRole('link', { name: 'Site 07' })).toHaveAttribute('aria-current', 'true');
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(titles(others(page))).toHaveCount(26);
  await expect(nav(page).getByRole('link', { name: 'Site 07' })).toHaveCount(1);
  await expect(nav(page).getByRole('link', { name: 'Site 07' })).toHaveAttribute('aria-current', 'true');
  await expect(nav(page).getByRole('link', { name: 'Site 07' })).toBeFocused(); // the first one "Show more" added
  // Filter results are only the matches.
  await filter(page).fill('site 2');
  await expect(status(page)).toHaveText('Sites found: 8');
  await expect(nav(page).getByRole('link', { name: 'Site 07' })).toHaveCount(0);
});

test('the site id is never shown while the site title loads', async ({ page }) => {
  await login(page, state(), '/browse/lib-s12');
  const h1 = page.getByRole('heading', { level: 1 });
  await expect(h1).toHaveText('Site 12');
  // Every value the heading, the breadcrumb and the browser title take during a reload.
  await page.addInitScript(() => {
    const seen: string[] = ((window as unknown as { seen: string[] }).seen = []);
    new MutationObserver(() => {
      seen.push(`h1:${document.querySelector('h1')?.textContent ?? ''}`, `title:${document.title}`);
      seen.push(`crumbs:${document.querySelector('nav.breadcrumb')?.textContent ?? ''}`);
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  await page.route(/\/sites\/s12$/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 800));
    await route.fallback();
  });
  await page.reload();
  await expect(h1).toHaveText('Site 12');
  await expect(page).toHaveTitle(/^Site 12 – /);
  const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
  expect(seen).toContain('h1:Site 12');
  expect(seen.filter((v) => /\bs12\b|documentLibrary/.test(v))).toEqual([]);
});

test('after a language switch nothing fetched in the other language is shown', async ({ page }) => {
  await login(page, state({ localised: true }));
  const h1 = page.getByRole('heading', { level: 1 });
  await expect(h1).toHaveText('Site 01');
  await filter(page).fill('site 2');
  await expect(titles(others(page)).first()).toHaveText('Site 20');
  await setLanguage(page, 'Svenska');
  // The search results (cached for minutes), the folder's site and the header all come again in Swedish.
  const svList = others(page, 'Samarbetsytor');
  await expect(titles(svList).first()).toHaveText('Site 20 (sv)');
  await expect(titles(svList)).toHaveCount(8);
  for (const title of await titles(svList).allTextContents()) expect(title).toMatch(/ \(sv\)$/);
  await expect(h1).toHaveText('Site 01 (sv)');
  await expect(page.getByRole('banner')).toContainText('Site 01 (sv)');
  await nav(page).getByRole('searchbox', { name: 'Filtrera samarbetsytor' }).fill('');
  await expect(titles(svList)).toHaveText(['Site 01 (sv)', 'Site 02 (sv)', 'Site 03 (sv)', 'Site 04 (sv)', 'Site 06 (sv)']);
  // And back: nothing Swedish is left.
  await setLanguage(page, 'English');
  await expect(titles(others(page))).toHaveText(['Site 01', 'Site 02', 'Site 03', 'Site 04', 'Site 06']);
  await expect(h1).toHaveText('Site 01');
});

for (const language of ['en', 'sv'] as const) {
  test.describe(`axe, ${language}`, () => {
    const prepare = async (page: Page) => {
      await login(page, state({ pinned: { admin: ['s03', 's12'] } }));
      if (language === 'sv') await setLanguage(page, 'Svenska');
      await expect(page.locator('html')).toHaveAttribute('lang', language);
      await expect(titles(pinned(page, language === 'sv' ? 'Fästa' : 'Pinned'))).toHaveCount(2);
    };
    const clean = async (page: Page) => expect((await axe(page)).violations).toEqual([]);

    test('pinned sites and the first five', async ({ page }) => {
      await prepare(page);
      await expect(page.getByRole('button', { name: language === 'sv' ? 'Fäst Site 03' : 'Pin Site 03', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await clean(page);
    });

    test('the filter with results, none, and after "Show more"', async ({ page }) => {
      await prepare(page);
      const box = page.getByRole('searchbox', { name: language === 'sv' ? 'Filtrera samarbetsytor' : 'Filter sites' });
      await box.fill('site 2');
      await expect(page.getByRole('status').filter({ hasText: language === 'sv' ? 'Träffar: 8' : 'Sites found: 8' })).toBeVisible();
      await clean(page);
      await box.fill('zzz');
      await expect(page.getByRole('status').filter({ hasText: language === 'sv' ? 'Inga samarbetsytor matchar filtret.' : 'No sites match the filter.' })).toBeVisible();
      await clean(page);
      await box.fill('');
      await page.getByRole('button', { name: language === 'sv' ? 'Visa fler' : 'Show more' }).click();
      await expect(titles(page.getByRole('list', { name: language === 'sv' ? 'Samarbetsytor' : 'Sites', exact: true }))).toHaveCount(24);
      await clean(page);
    });
  });
}

test('the site filter has its own size: a row with the clear button, not the Filter section\'s column', async ({ page }) => {
  await login(page, state(), '/browse/lib-s01');
  const input = filter(page);
  await input.fill('Site 1');
  const field = await input.boundingBox();
  const region = await nav(page).getByRole('region', { name: 'Sites', exact: true }).boundingBox();
  expect(field!.height).toBe(32);
  // The width of the section, less the clear button's room inside the field.
  expect(field!.width).toBeGreaterThan(region!.width - 20);
  const clear = await nav(page).getByRole('button', { name: 'Clear filter' }).boundingBox();
  expect(clear!.y).toBeGreaterThan(field!.y);
  expect(clear!.y + clear!.height).toBeLessThan(field!.y + field!.height);
  expect(clear!.x + clear!.width).toBeLessThanOrEqual(field!.x + field!.width);
  // The Filter section keeps its search field and button in one row above the quick filters.
  const search = nav(page).getByRole('search', { name: 'Search in the site' });
  await expect(search.getByRole('searchbox')).toHaveCSS('height', '32px');
});
