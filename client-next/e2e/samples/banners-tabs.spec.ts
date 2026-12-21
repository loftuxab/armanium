import { expect, test, type Locator, type Page } from '@playwright/test';
import { axe, mockBackend, signIn } from '../helpers';
import { expectNoOverflow } from '../mobile-helpers';

// Folder banners and details panel tabs (issue 23): src/extension-samples/SampleSharedBanner.tsx (one line above the
// listing of a folder shared with outside users) and SampleEventsTab.tsx (the tab "Sample: events", for folders and for
// documents with cm:titled), with the two invented webscripts they read mocked here.

const SHARES: Record<string, object> = {
  alpha: { users: [{ id: 'u1', name: 'Pat Partner' }, { id: 'u2', name: 'Sam Supplier' }] },
  'alpha-one': { users: [{ id: 'u3', name: 'Olga Outside' }] },
  'shared-files': { users: [{ id: 'u4', name: 'Sam Supplier' }] },
  'home-admin-projects': { users: [{ id: 'u5', name: 'Pat Partner' }] },
};
const EVENTS: Record<string, object> = {
  report: { events: [{ id: 'e1', time: '2026-03-02T09:30:00.000Z', user: 'Ann Author', event: 'Reviewed' }, { id: 'e2', time: '2026-03-04T14:05:00.000Z', user: 'Carl Creator', event: 'Sent' }] },
  minutes: { events: [] },
};
const TAB = 'Sample: events';
const FAILED = 'This part could not be shown because of an error.';

/** Core's mocked backend and the two webscripts (others answer 404), then `path` signed in as admin; what was asked. */
async function open(page: Page, path: string, { shares = SHARES, events = EVENTS } = {}) {
  const asked = { shares: [] as string[], events: [] as string[] };
  await mockBackend(page, { expired: false });
  await page.route('**/repository/s/sample/**', (route) => route.fulfill({ status: 404, body: 'not here' }));
  await page.route('**/repository/s/sample/shares/*', (route) => {
    const id = decodeURIComponent(new URL(route.request().url()).pathname.split('/').at(-1)!);
    asked.shares.push(id);
    return route.fulfill({ json: shares[id] ?? { users: [] } });
  });
  await page.route('**/repository/s/sample/nodes/*/events', (route) => {
    const id = decodeURIComponent(new URL(route.request().url()).pathname.split('/').at(-2)!);
    asked.events.push(id);
    return route.fulfill({ json: events[id] ?? { events: [] } });
  });
  await page.goto(path);
  await signIn(page, 'admin');
  return asked;
}

const main = (page: Page) => page.getByRole('main');
const heading = (page: Page) => main(page).getByRole('heading', { level: 1 });
const banners = (page: Page) => main(page).locator('.folder-banner');
const panel = (page: Page) => page.getByRole('complementary', { name: 'Details' });
const sheet = (page: Page) => page.getByRole('dialog', { name: 'Details' });
const folderLink = (page: Page, name: string) => main(page).locator('.folder-card', { hasText: name });
const row = (page: Page, name: string) => main(page).getByRole('row', { name: new RegExp(name.replace('.', '\\.')) });
/**
 * Puts a label far wider than the row in place of the fork tab's (as a long translation would be, set in the DOM: no
 * sample tab has one), then checks the tab stays inside its row, the label ends in an ellipsis, the tab's name is the
 * whole label, and nothing in `scope` scrolls sideways.
 */
async function expectLongLabelFits(scope: Locator) {
  const text = Array.from({ length: 12 }, () => 'a very long label').join(' ');
  await scope.locator('.tab-label').evaluate((el, label) => (el.textContent = label), text);
  const tab = scope.getByRole('tab', { name: text, exact: true });
  await expect(tab).toBeVisible();
  const fit = await tab.evaluate((el) => {
    const row = el.parentElement!.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    const label = el.querySelector('.tab-label')!;
    return { inside: box.left >= row.left - 0.5 && box.right <= row.right + 0.5, cut: label.scrollWidth > label.clientWidth, overflow: getComputedStyle(label).textOverflow };
  });
  expect(fit).toEqual({ inside: true, cut: true, overflow: 'ellipsis' });
  const sideways = await scope.evaluate((root) =>
    [root, ...root.querySelectorAll('*')].filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowX) && e.scrollWidth > e.clientWidth).length,
  );
  expect(sideways).toBe(0);
}

/** Settles once the banner of `id` has its answer (the request was made and answered). */
const sharesAnswered = (page: Page, id: string) => page.waitForResponse((r) => r.url().endsWith(`/s/sample/shares/${id}`));

test.describe('a folder banner', () => {
  test('shows for a shared folder only and follows the folder shown, forward and back', async ({ page }) => {
    const asked = await open(page, '/browse/alpha');
    await expect(heading(page)).toHaveText('Alpha');
    await expect(banners(page)).toHaveText(['Shared with 2 outside users: Pat Partner, Sam Supplier']);
    // Above the listing: right after the heading, before the toolbar.
    const above = await page.evaluate(() => document.querySelector('.folder-banner')!.compareDocumentPosition(document.querySelector('.toolbar')!) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(above).toBeTruthy();
    expect((await axe(page)).violations).toEqual([]);

    await folderLink(page, 'Alpha One').click();
    await expect(heading(page)).toHaveText('Alpha One');
    await expect(banners(page)).toHaveText(['Shared with 1 outside user: Olga Outside']);

    const deep = sharesAnswered(page, 'alpha-deep');
    await folderLink(page, 'Alpha Deep').click();
    await expect(heading(page)).toHaveText('Alpha Deep');
    await deep;
    await expect(banners(page)).toHaveCount(0);

    await page.goBack();
    await expect(heading(page)).toHaveText('Alpha One');
    await expect(banners(page)).toHaveText(['Shared with 1 outside user: Olga Outside']);
    await page.goBack();
    await expect(heading(page)).toHaveText('Alpha');
    await expect(banners(page)).toHaveText(['Shared with 2 outside users: Pat Partner, Sam Supplier']);
    expect(asked.shares).toEqual(['alpha', 'alpha-one', 'alpha-deep']);
  });

  test('stays in grid view and the large preview, and is not on search, favourites or the trashcan', async ({ page }) => {
    const asked = await open(page, '/browse/alpha');
    await main(page).getByRole('button', { name: 'Grid view' }).click();
    await expect(banners(page)).toHaveText(['Shared with 2 outside users: Pat Partner, Sam Supplier']);
    await expect(main(page).locator('.doc-grid, .folder-grid').first()).toBeVisible();
    expect((await axe(page)).violations).toEqual([]);
    await main(page).getByRole('button', { name: 'Large preview' }).click();
    await expect(banners(page)).toHaveText(['Shared with 2 outside users: Pat Partner, Sam Supplier']);

    for (const path of ['/search?q=annual', '/favourites', '/trashcan']) {
      await page.goto(path);
      await expect(heading(page)).toBeVisible();
      await expect(banners(page)).toHaveCount(0);
    }
    expect(asked.shares).toEqual(['alpha']);
  });

  test('is above Shared Files and the folders of My Files too', async ({ page }) => {
    await open(page, '/shared');
    await expect(heading(page)).toHaveText('Shared Files');
    await expect(banners(page)).toHaveText(['Shared with 1 outside user: Sam Supplier']);
    await page.goto('/my');
    await expect(heading(page)).toHaveText('My Files');
    await folderLink(page, 'Projects').click();
    await expect(heading(page)).toHaveText('Projects');
    await expect(banners(page)).toHaveText(['Shared with 1 outside user: Pat Partner']);
  });

  test('that renders nothing leaves no element and no gap', async ({ page }) => {
    // The same folder twice: shared (a banner), then, after a reload, not shared (the banner renders nothing).
    const shares = { ...SHARES };
    await open(page, '/browse/alpha', { shares });
    await expect(banners(page)).toHaveCount(1);
    const listing = () => main(page).locator('.folder-contents');
    const shared = (await listing().boundingBox())!;
    const banner = (await banners(page).boundingBox())!;

    shares.alpha = { users: [] };
    const answered = sharesAnswered(page, 'alpha');
    await page.reload();
    await expect(heading(page)).toHaveText('Alpha');
    await answered;
    await expect(listing()).toBeVisible();
    await expect(banners(page)).toHaveCount(0);
    const notShared = (await listing().boundingBox())!;
    // Nothing between the heading and the listing (the drop zone around it comes right after the heading) ...
    expect(await page.evaluate(() => !!document.querySelector('.page-heading')!.nextElementSibling!.querySelector(':scope > .folder-contents'))).toBe(true);
    // ... and the listing moved up by exactly the banner and its 12px margin, otherwise the same box.
    expect(shared.y - notShared.y).toBeCloseTo(banner.height + 12, 0);
    expect([notShared.x, notShared.width]).toEqual([shared.x, shared.width]);
  });

  test('that fails renders nothing, logs the error, and the listing stays usable', async ({ page }) => {
    const errors: string[] = [];
    const logged: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && logged.push(m.text()));
    // An answer the sample does not expect: it fails while rendering, not in its query.
    await open(page, '/browse/alpha', { shares: { ...SHARES, alpha: { users: 'not a list' } } });
    await expect(main(page).locator('.folder-card')).toHaveCount(1);
    await expect.poll(() => logged.filter((m) => m.includes('SampleSharedBanner')).length).toBeGreaterThan(0);
    await expect(banners(page)).toHaveCount(0);
    await expect(main(page).getByRole('alert')).toHaveCount(0);
    await expect(main(page).getByText(FAILED)).toHaveCount(0);
    expect((await axe(page)).violations).toEqual([]);

    // The listing works: a document is selected, a folder opened (whose banner works).
    await row(page, 'notes.txt').click();
    await expect(page).toHaveURL(/sel=notes/);
    await folderLink(page, 'Alpha One').click();
    await expect(banners(page)).toHaveText(['Shared with 1 outside user: Olga Outside']);
    expect(errors).toEqual([]);
  });

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test('shows above the listing without sideways scrolling', async ({ page }) => {
      await open(page, '/browse/alpha');
      await expect(banners(page)).toHaveText(['Shared with 2 outside users: Pat Partner, Sam Supplier']);
      await expectNoOverflow(page);
      expect((await axe(page)).violations).toEqual([]);
      await folderLink(page, 'Alpha One').click();
      await expect(banners(page)).toHaveText(['Shared with 1 outside user: Olga Outside']);
    });
  });
});

test.describe('a details panel tab', () => {
  test('is offered after the core tabs for the nodes it applies to only', async ({ page }) => {
    await open(page, '/browse/lib?sel=report');
    await expect(panel(page).getByRole('tab')).toHaveText(['Properties', 'Permissions', 'Versions', /^Comments/, TAB]);
    await row(page, 'budget.xlsx').click();
    await expect(page).toHaveURL(/sel=budget/);
    await expect(panel(page).getByRole('tab')).toHaveText(['Properties', 'Permissions', 'Versions', /^Comments/]);
    await page.goto('/browse/lib?sel=alpha');
    await expect(panel(page).getByRole('tab')).toHaveText(['Properties', 'Permissions', 'Rules', /^Comments/, TAB]);
    // A document library too, which otherwise has Properties and Rules only.
    await page.goto('/browse/lib');
    await expect(panel(page).getByRole('tab')).toHaveText(['Properties', 'Rules', TAB]);
  });

  test('loads its content only when selected, by keyboard as the core tabs', async ({ page }) => {
    const asked = await open(page, '/browse/lib?sel=report');
    const tabs = panel(page).getByRole('tab');
    await expect(tabs).toHaveCount(5);
    await expect(panel(page).getByRole('tabpanel')).toBeVisible();
    expect(asked.events).toEqual([]);

    await tabs.first().focus();
    await page.keyboard.press('End');
    const fork = panel(page).getByRole('tab', { name: TAB });
    await expect(fork).toBeFocused();
    await expect(fork).toHaveAttribute('aria-selected', 'true');
    const tabpanel = panel(page).getByRole('tabpanel', { name: TAB });
    await expect(tabpanel).toHaveAttribute('id', (await fork.getAttribute('aria-controls'))!);
    await expect(tabpanel.getByRole('definition')).toHaveText(['Reviewed by Ann Author', 'Sent by Carl Creator']);
    expect(asked.events).toEqual(['report']);
    expect((await axe(page)).violations).toEqual([]);

    await page.keyboard.press('Home');
    await expect(tabs.first()).toBeFocused();
    await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowLeft');
    await expect(fork).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowRight');
    await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
    // Tab moves on from the tab list into the panel, as from a core tab.
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Tab');
    await expect(tabpanel).toBeFocused();
  });

  test('shows its empty state', async ({ page }) => {
    await open(page, '/browse/lib?sel=minutes');
    await panel(page).getByRole('tab', { name: TAB }).click();
    await expect(panel(page).getByRole('tabpanel', { name: TAB }).getByRole('status')).toHaveText('No events for this item.');
    expect((await axe(page)).violations).toEqual([]);
  });

  test('that fails shows the message in its panel; the other tabs keep working', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await open(page, '/browse/lib?sel=report', { events: { report: { events: null } } });
    await panel(page).getByRole('tab', { name: TAB }).click();
    await expect(panel(page).getByRole('tabpanel', { name: TAB }).getByRole('alert')).toHaveText(FAILED);
    expect((await axe(page)).violations).toEqual([]);

    await panel(page).getByRole('tab', { name: 'Properties' }).click();
    await expect(panel(page).getByRole('tabpanel', { name: 'Properties' }).getByRole('button', { name: 'Edit properties' })).toBeVisible();
    await panel(page).getByRole('tab', { name: 'Versions' }).click();
    await expect(panel(page).getByRole('tabpanel', { name: 'Versions' })).toContainText('1.2');
    await expect(main(page).getByRole('row')).not.toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('selected, then a node it does not apply to: the panel goes back to Properties', async ({ page }) => {
    // Each node once first: a node not loaded yet shows "Loading…" and a new panel, which opens on Properties anyway.
    await open(page, '/browse/lib?sel=minutes');
    const select = async (name: string, id: string) => {
      await row(page, name).click();
      await expect(page).toHaveURL(new RegExp(`sel=${id}`));
      await expect(panel(page).getByRole('heading', { level: 3 })).toHaveText(name);
    };
    await select('budget.xlsx', 'budget');
    await select('report.pdf', 'report');
    await panel(page).getByRole('tab', { name: TAB }).click();
    await expect(panel(page).getByRole('tabpanel', { name: TAB })).toBeVisible();
    // Kept for a node that has it, as a core tab is.
    await select('minutes.docx', 'minutes');
    await expect(panel(page).getByRole('tab', { name: TAB })).toHaveAttribute('aria-selected', 'true');
    await expect(panel(page).getByRole('tabpanel', { name: TAB }).getByRole('status')).toHaveText('No events for this item.');
    // Not for one without it: Properties, selected and shown.
    await select('budget.xlsx', 'budget');
    await expect(panel(page).getByRole('tab', { name: 'Properties' })).toHaveAttribute('aria-selected', 'true');
    await expect(panel(page).getByRole('tabpanel', { name: 'Properties' })).toBeVisible();
    // And stays there for the next node that has the tab.
    await select('report.pdf', 'report');
    await expect(panel(page).getByRole('tab', { name: 'Properties' })).toHaveAttribute('aria-selected', 'true');
    expect((await axe(page)).violations).toEqual([]);
  });

  test('with a label too long for its row: cut with an ellipsis at the panel\'s smallest width', async ({ page }) => {
    await open(page, '/browse/lib?sel=report');
    await page.getByRole('separator', { name: 'Resize Details' }).focus();
    await page.keyboard.press('Home');
    await expect.poll(async () => Math.round((await panel(page).boundingBox())!.width)).toBe(280);
    await expectLongLabelFits(panel(page));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });

  test('is on the document page', async ({ page }) => {
    await open(page, '/document/report');
    await panel(page).getByRole('tab', { name: TAB }).click();
    await expect(panel(page).getByRole('tabpanel', { name: TAB }).getByRole('definition')).toHaveText(['Reviewed by Ann Author', 'Sent by Carl Creator']);
    expect((await axe(page)).violations).toEqual([]);
  });

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test('is in the Details sheet of the listing and of the document page; the tabs wrap', async ({ page }) => {
      const asked = await open(page, '/browse/lib');
      await main(page).getByRole('button', { name: 'Details for report.pdf' }).click();
      await expect(sheet(page).getByRole('tab')).toHaveText(['Properties', 'Permissions', 'Versions', /^Comments/, TAB]);
      expect(asked.events).toEqual([]);
      await sheet(page).getByRole('tab', { name: TAB }).click();
      await expect(sheet(page).getByRole('tabpanel', { name: TAB }).getByRole('definition')).toHaveText(['Reviewed by Ann Author', 'Sent by Carl Creator']);
      await expectNoOverflow(page);
      expect((await axe(page)).violations).toEqual([]);
      await expectLongLabelFits(sheet(page));
      await expectNoOverflow(page);
      await sheet(page).getByRole('button', { name: 'Close' }).click();
      await expect(sheet(page)).toHaveCount(0);

      await page.goto('/document/report');
      await page.getByRole('group', { name: 'Document actions' }).getByRole('button', { name: 'Details' }).click();
      await sheet(page).getByRole('tab', { name: TAB }).click();
      await expect(sheet(page).getByRole('tabpanel', { name: TAB }).getByRole('definition')).toHaveText(['Reviewed by Ann Author', 'Sent by Carl Creator']);
      await expectNoOverflow(page);
      expect((await axe(page)).violations).toEqual([]);
    });
  });
});
