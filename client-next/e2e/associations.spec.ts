import { expect, test, type Locator, type Page } from './test';
import { axe, file, login, mockBackend, signIn, type MockState } from './helpers';
import { expectNoOverflow, expectTouchTargets } from './mobile-helpers';

// Peer associations in the Properties tab, against the test model's loftux:related aspect (see MODEL in helpers.ts).
const details = (page: Page) => page.getByRole('complementary');
const tabPanel = (page: Page) => details(page).getByRole('tabpanel');
const group = (page: Page, name: string) => tabPanel(page).getByRole('region', { name, exact: true });
const related = (page: Page) => group(page, 'Related items');
const dialog = (page: Page) => page.getByRole('dialog');
const notices = (page: Page) => page.getByRole('region', { name: 'Notifications' });
const writes = (s: MockState) => s.writes!.map((w) => `${w.method} ${w.path.replace('/repository/api/-default-/public/alfresco/versions/1', '')} ${w.body ?? ''}`.trim());

/** `dt: dd` pairs of a view group, an association's value as the names it links to (without icons and buttons). */
async function pairs(list: Locator): Promise<string[]> {
  await expect(list).toBeVisible();
  return list.locator('dt').evaluateAll((dts) => dts.map((dt) => {
    const dd = dt.nextElementSibling!;
    const names = [...dd.querySelectorAll('a, .user-link')].map((el) => el.textContent);
    return `${dt.textContent}: ${names.length ? names.join(', ') : dd.textContent?.replace(/Add…$/, '')}`;
  }));
}

/** The first link or name in the row that has focus. */
const focusedRow = (page: Page) => page.evaluate(() => document.activeElement?.closest('dd')?.querySelector('a, .user-link')?.textContent ?? null);

/** plan.txt has the aspect, a related document and a reviewer; budget.xlsx links to it. */
const state = (extra: Partial<MockState> = {}): MockState => ({
  expired: false,
  extraNodes: [file('plan', 'plan.txt', 'beta', { mime: 'text/plain', size: 10, aspects: ['loftux:related'] })],
  assocs: [
    { source: 'plan', target: 'report', type: 'loftux:relatedDocuments' },
    { source: 'plan', target: 'person-ann', type: 'loftux:reviewers' },
    { source: 'budget', target: 'plan', type: 'loftux:relatedDocuments' },
  ],
  ...extra,
});

async function open(page: Page, s: MockState, user?: string) {
  if (user) {
    await mockBackend(page, s);
    await page.goto('/browse/beta?sel=plan');
    await signIn(page, user);
  } else {
    await login(page, s, '/browse/beta?sel=plan');
  }
  await expect(related(page).locator('dd').first()).not.toHaveText('Loading…');
}

test.describe('associations', () => {
  test('shown as links in the group of their aspect, people as names that open the pop-up; Linked from lists the sources', async ({ page }) => {
    await open(page, state());
    expect(await pairs(related(page))).toEqual(['Related documents: report.pdf', 'Main document: –', 'Reviewers: Ann Author', 'Responsible: –']);
    await expect(related(page).getByRole('link', { name: 'report.pdf' })).toHaveAttribute('href', '/document/report');
    await expect(group(page, 'Linked from').getByRole('link', { name: 'budget.xlsx' })).toHaveAttribute('href', '/document/budget');
    expect(await pairs(group(page, 'Linked from'))).toEqual(['Related documents: budget.xlsx']);
    // The manager may change it: Remove per target, Add for every association (none of the single ones has a target).
    await expect(related(page).getByRole('button', { name: /^Remove / })).toHaveCount(2);
    await expect(related(page).getByRole('button', { name: 'Remove report.pdf from Related documents' })).toBeVisible();
    await expect(related(page).getByRole('button', { name: 'Remove Ann Author from Reviewers' })).toBeVisible();
    await expect(related(page).getByRole('button', { name: /^Add to / })).toHaveCount(4);
    expect((await axe(page)).violations).toEqual([]);

    await related(page).getByRole('button', { name: 'Ann Author', exact: true }).click();
    await expect(dialog(page).getByRole('heading')).toHaveText('Ann Author');
    await expect(dialog(page)).toContainText('Editor');
  });

  test('add by browsing: only documents can be picked; a "many" association stays open for more', async ({ page }) => {
    const s = state();
    await open(page, s);
    await related(page).getByRole('button', { name: 'Add to Related documents' }).click();
    await expect(dialog(page).getByRole('heading', { level: 2 })).toHaveText('Add to Related documents of “plan.txt”');
    await dialog(page).getByRole('tab', { name: 'Browse' }).click();
    await dialog(page).getByRole('tree').getByRole('treeitem', { name: /^Alpha$/ }).click();
    const picks = dialog(page).getByRole('region', { name: 'In “Alpha”' }).getByRole('button');
    await expect(picks).toHaveCount(1);
    await expect(picks).toContainText('notes.txt');
    await picks.click();
    await expect(notices(page).getByRole('status')).toHaveText('“notes.txt” was added to Related documents of “plan.txt”.');
    await expect(picks).toContainText('(already added)');
    await expect(picks).toHaveAttribute('aria-disabled', 'true');
    expect((await axe(page)).violations).toEqual([]);
    await dialog(page).getByRole('button', { name: 'Close' }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(related(page).getByRole('list', { name: 'Related documents' }).getByRole('link')).toHaveText(['report.pdf', 'notes.txt']);
    expect(writes(s)).toEqual(['POST /nodes/plan/targets {"targetId":"notes","assocType":"loftux:relatedDocuments"}']);
  });

  test('add by quick search to a single association: it closes, and Add is gone while it has a target', async ({ page }) => {
    const s = state();
    await open(page, s);
    await related(page).getByRole('button', { name: 'Add to Main document' }).click();
    await expect(dialog(page).getByRole('searchbox', { name: 'Search by name or words' })).toBeFocused();
    await page.keyboard.type('budget');
    const pick = dialog(page).getByRole('button', { name: /^budget\.xlsx/ });
    await pick.click();
    await expect(dialog(page)).toHaveCount(0);
    expect(await pairs(related(page))).toEqual(expect.arrayContaining(['Main document: budget.xlsx']));
    await expect(related(page).getByRole('button', { name: 'Add to Main document' })).toHaveCount(0);
    await expect(related(page).getByRole('button', { name: 'Remove budget.xlsx from Main document' })).toBeVisible();
    // Add, which opened the dialog, is gone: focus stays in the row.
    await expect.poll(() => focusedRow(page)).toBe('budget.xlsx');
    expect(writes(s)).toEqual(['POST /nodes/plan/targets {"targetId":"budget","assocType":"loftux:mainDocument"}']);
  });

  test('a second press while the lists are read again adds nothing more', async ({ page }) => {
    const s = state();
    await open(page, s);
    // The targets are read again slowly.
    await page.route(/\/nodes\/plan\/targets\?/, async (route) => {
      if (route.request().method() === 'GET') await new Promise((done) => setTimeout(done, 1000));
      await route.fallback();
    });
    await related(page).getByRole('button', { name: 'Add to Main document' }).click();
    await page.keyboard.type('budget');
    const pick = dialog(page).getByRole('button', { name: /^budget\.xlsx/ });
    const posted = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('/targets'));
    await pick.click();
    await posted;
    // Playwright waits for an aria-disabled button: the press is sent as it is.
    await pick.dispatchEvent('click');
    await expect(dialog(page)).toHaveCount(0);
    expect(writes(s)).toEqual(['POST /nodes/plan/targets {"targetId":"budget","assocType":"loftux:mainDocument"}']);
    await expect(notices(page).getByRole('alert')).toHaveCount(0);
  });

  test('a refusal of the model (422) is an error notice, and the row shows what the repository has', async ({ page }) => {
    const s = state();
    await open(page, s);
    await related(page).getByRole('button', { name: 'Add to Main document' }).click();
    // Meanwhile someone else gave it its one main document.
    s.assocs!.push({ source: 'plan', target: 'report', type: 'loftux:mainDocument' });
    await page.keyboard.type('budget');
    await dialog(page).getByRole('button', { name: /^budget\.xlsx/ }).click();
    await expect(notices(page).getByRole('alert')).toHaveText('The change to “plan.txt” could not be saved. Try again later.');
    await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    expect(await pairs(related(page))).toEqual(expect.arrayContaining(['Main document: report.pdf']));
  });

  test('remove pressed twice sends one DELETE', async ({ page }) => {
    const s = state();
    await open(page, s);
    await related(page).getByRole('button', { name: 'Remove report.pdf from Related documents' }).dblclick();
    await expect(notices(page).getByRole('status')).toHaveText('“report.pdf” was removed from Related documents of “plan.txt”.');
    expect(await pairs(related(page))).toEqual(expect.arrayContaining(['Related documents: –']));
    await expect(notices(page).getByRole('alert')).toHaveCount(0);
    expect(writes(s)).toEqual(['DELETE /nodes/plan/targets/report?assocType=loftux%3ArelatedDocuments']);
  });

  test('Linked from names the association by the source\'s model; the node itself is "this item" in the picker', async ({ page }) => {
    await login(page, state(), '/browse/lib?sel=report');
    // report.pdf has no loftux:related; plan.txt (the source) does.
    expect(await pairs(group(page, 'Linked from'))).toEqual(['Related documents: plan.txt']);
    await page.goto('/browse/beta?sel=plan');
    await related(page).getByRole('button', { name: 'Add to Related documents' }).click();
    await page.keyboard.type('plan');
    // Another plan.txt (in My Files) can be picked.
    await expect(dialog(page).getByRole('button', { name: /^plan\.txt Demo Site/ })).toContainText('(this item)');
  });

  test('remove: written at once, focus stays in the row', async ({ page }) => {
    const s = state();
    await open(page, s);
    await related(page).getByRole('button', { name: 'Remove report.pdf from Related documents' }).click();
    await expect(notices(page).getByRole('status')).toHaveText('“report.pdf” was removed from Related documents of “plan.txt”.');
    expect(await pairs(related(page))).toEqual(expect.arrayContaining(['Related documents: –']));
    await expect(related(page).getByRole('button', { name: 'Add to Related documents' })).toBeFocused();
    expect(writes(s)).toEqual(['DELETE /nodes/plan/targets/report?assocType=loftux%3ArelatedDocuments']);
  });

  test('people: found by search with what is known about them, added by their node', async ({ page }) => {
    const s = state();
    await open(page, s);
    await related(page).getByRole('button', { name: 'Add to Responsible' }).click();
    const search = dialog(page).getByRole('searchbox', { name: 'Search people' });
    await search.fill('ann');
    const ann = dialog(page).getByRole('button', { name: /^Ann Author/ });
    await expect(ann).toContainText('ann · Editor · Example Publishing · Stockholm');
    // No groups in this picker.
    await expect(dialog(page).getByRole('heading', { name: 'Groups' })).toHaveCount(0);
    expect((await axe(page)).violations).toEqual([]);
    await ann.click();
    await expect(dialog(page)).toHaveCount(0);
    expect(await pairs(related(page))).toEqual(expect.arrayContaining(['Responsible: Ann Author']));
    expect(writes(s)).toEqual(['POST /nodes/plan/targets {"targetId":"person-ann","assocType":"loftux:responsible"}']);
  });

  test('a reader sees the links and no buttons to change them', async ({ page }) => {
    await open(page, state(), 'rita');
    expect(await pairs(related(page))).toEqual(['Related documents: report.pdf', 'Main document: –', 'Reviewers: Ann Author', 'Responsible: –']);
    await expect(related(page).getByRole('button', { name: /^(Add to|Remove) / })).toHaveCount(0);
  });

  test('read-only by the forms config: the links as they are, no Add or Remove; the other associations keep theirs', async ({ page }) => {
    await page.route('**/forms.config.json', (route) => route.fulfill({ json: { readOnlyAssociations: ['loftux:reviewers', 'loftux:mainDocument'] } }));
    await open(page, state());
    expect(await pairs(related(page))).toEqual(['Related documents: report.pdf', 'Main document: –', 'Reviewers: Ann Author', 'Responsible: –']);
    await expect(related(page).getByRole('button', { name: /^Add to / })).toHaveCount(2);
    await expect(related(page).getByRole('button', { name: /^(Add to|Remove .* from) (Reviewers|Main document)$/ })).toHaveCount(0);
    await expect(related(page).getByRole('button', { name: 'Remove report.pdf from Related documents' })).toBeVisible();
    expect((await axe(page)).violations).toEqual([]);
  });

  test('mobile: no overflow, touch-sized links and buttons', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page, state(), '/document/plan');
    await page.getByRole('group', { name: 'Document actions' }).getByRole('button', { name: 'Details' }).click();
    const sheet = page.getByRole('dialog', { name: 'Details' });
    await expect(sheet.getByRole('region', { name: 'Related items', exact: true }).getByRole('link', { name: 'report.pdf' })).toBeVisible();
    await expectNoOverflow(page);
    await expectTouchTargets(page);
  });
});
