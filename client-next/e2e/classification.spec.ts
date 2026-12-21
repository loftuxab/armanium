import { expect, test, type Page } from './test';
import { axe, dir, file, mockBackend, signIn, type MockNode, type MockState, setLanguage } from './helpers';
import { checkView } from './mobile-helpers';

// Tags and categories in the Properties tab, against the mock (which answers as ACS 26.1 did with non-admin users).
// admin is the demo site's manager (update on everything), rita a consumer (no update).

const details = (page: Page) => page.getByRole('complementary');
const props = (page: Page) => details(page).getByRole('tabpanel');
const tagsPart = (page: Page) => props(page).getByRole('region', { name: /^(Tags|Taggar)$/ });
const categoriesPart = (page: Page) => props(page).getByRole('region', { name: /^(Categories|Kategorier)$/ });
const tagChips = (page: Page) => tagsPart(page).getByRole('list', { name: 'Tags' }).getByRole('listitem');
const categoryChips = (page: Page) => categoriesPart(page).getByRole('list', { name: 'Categories' }).getByRole('listitem');
const tagField = (page: Page) => tagsPart(page).getByRole('textbox', { name: 'Add tag' });
const dialog = (page: Page) => page.getByRole('dialog');
const tree = (page: Page) => dialog(page).getByRole('tree', { name: 'Categories' });
const item = (page: Page, name: string) => tree(page).getByRole('treeitem', { name: new RegExp(`^${name}`) });
const notices = (page: Page) => page.getByRole('region', { name: /^(Notifications|Aviseringar)$/ });
const writes = (s: MockState, part: string) => s.writes!.filter((w) => w.path.includes(part));

/** A tagged document and a folder in the demo site, and a document with nothing. */
const nodes = (): MockNode[] => [
  file('tagged', 'plan.txt', 'lib', { mime: 'text/plain', size: 10, version: '1.0', tags: ['q1 plan', 'draft'], categories: ['cat-africa'] }),
  { ...dir('cases', 'Cases', 'lib'), tags: ['legal'], categories: ['cat-sweden'] },
  file('bare', 'bare.txt', 'lib', { mime: 'text/plain', size: 10, version: '1.0' }),
];

async function open(page: Page, path: string, { user = 'admin', ...extra }: Partial<MockState> & { user?: string } = {}) {
  const s: MockState = { expired: false, extraNodes: nodes(), ...extra };
  await mockBackend(page, s);
  await page.goto(path);
  await signIn(page, user);
  await expect(props(page)).toBeVisible();
  return s;
}

test('a document and a folder show their tags as links and their categories with the path', async ({ page }) => {
  await open(page, '/browse/lib?sel=tagged');
  await expect(tagChips(page)).toHaveText(['q1 plan', 'draft']);
  await expect(tagChips(page).getByRole('link', { name: 'q1 plan' })).toHaveAttribute('href', /\/search\?q=&site=demo&tag=q1\+plan$/);
  await expect(categoryChips(page)).toHaveText(['AFRICA in General / Regions']);
  await expect(categoryChips(page).locator('.class-chip-path')).toHaveAttribute('title', 'General / Regions / AFRICA');
  await expect(categoryChips(page).getByRole('link', { name: 'AFRICA', exact: true })).toHaveAccessibleDescription('in General / Regions');
  await expect(categoryChips(page).getByRole('link', { name: 'AFRICA', exact: true })).toHaveAttribute('href', /\/search\?q=&site=demo&category=cat-africa$/);
  // Above the property groups, below the summary.
  await expect(props(page).locator('h4')).toHaveText(['Summary', 'Tags', 'Categories', 'General']);

  await page.goto('/browse/cases');
  await expect(tagChips(page)).toHaveText(['legal']);
  await expect(categoryChips(page)).toHaveText(['Sweden in General / Regions / EUROPE']);
});

test('add a tag by typing a new one and by picking a suggestion; a duplicate is not sent', async ({ page }) => {
  const s = await open(page, '/browse/lib?sel=tagged');
  await tagField(page).fill('  New Tag ');
  await tagField(page).press('Enter');
  await expect(notices(page).getByRole('status')).toContainText('The tag “New Tag” was added to “plan.txt”.');
  await expect(tagChips(page)).toHaveText(['q1 plan', 'draft', 'new tag']);
  await expect(tagField(page)).toBeFocused();
  await expect(tagField(page)).toHaveValue('');
  expect(writes(s, '/tags').map((w) => JSON.parse(w.body!))).toEqual([[{ tag: 'New Tag' }]]);

  // Existing tags as suggestions, without the ones the node has.
  await page.keyboard.type('fi');
  const suggestions = tagsPart(page).getByRole('list', { name: 'Suggested tags' });
  await expect(suggestions.getByRole('button')).toHaveText(['finance']);
  await suggestions.getByRole('button', { name: 'finance' }).click();
  await expect(tagChips(page)).toHaveText(['q1 plan', 'draft', 'new tag', 'finance']);
  await expect(tagField(page)).toBeFocused();
  await expect(suggestions).toHaveCount(0);

  // Compared without letter case, as the repository lower-cases.
  await tagField(page).fill('Q1 PLAN');
  await tagField(page).press('Enter');
  await expect(tagsPart(page).getByRole('alert')).toHaveText('“Q1 PLAN” is already a tag of this item.');
  await expect(tagField(page)).toHaveAttribute('aria-invalid', 'true');
  // Nothing typed: nothing sent either.
  await tagField(page).fill('   ');
  await tagField(page).press('Enter');
  expect(writes(s, '/tags')).toHaveLength(2);
});

test('removing a tag focuses the next remove button, then the Add tag field', async ({ page }) => {
  const s = await open(page, '/browse/lib?sel=tagged');
  await tagsPart(page).getByRole('button', { name: 'Remove tag q1 plan' }).click();
  await expect(tagChips(page)).toHaveText(['draft']);
  await expect(tagsPart(page).getByRole('button', { name: 'Remove tag draft' })).toBeFocused();
  await expect(notices(page).getByRole('status')).toContainText('The tag “q1 plan” was removed from “plan.txt”.');
  await page.keyboard.press('Enter');
  await expect(tagsPart(page).getByText('No tags')).toBeVisible();
  await expect(tagField(page)).toBeFocused();
  expect(writes(s, '/tags').map((w) => w.method)).toEqual(['DELETE', 'DELETE']);
});

test('add two categories through the tree (a lazily loaded level and Show more), then remove one', async ({ page }) => {
  const s = await open(page, '/browse/lib?sel=tagged');
  const add = categoriesPart(page).getByRole('button', { name: 'Add category' });
  await add.click();
  await expect(dialog(page).getByRole('heading')).toHaveText('Add categories to “plan.txt”');
  await expect(tree(page)).toHaveAttribute('aria-multiselectable', 'true');
  await expect(tree(page).getByRole('treeitem')).toHaveText(['Regions', 'Languages', 'Software Document Classification']);
  // Opened from the keyboard: its subcategories load then.
  await item(page, 'Regions').focus();
  await page.keyboard.press('ArrowRight');
  await expect(item(page, 'Regions')).toHaveAttribute('aria-expanded', 'true');
  // Linked already: shown chosen, not offered again.
  await expect(item(page, 'AFRICA')).toHaveAttribute('aria-selected', 'true');
  await expect(item(page, 'AFRICA')).toHaveAttribute('aria-disabled', 'true');
  await item(page, 'AFRICA').click({ force: true });
  await expect(dialog(page).getByRole('status').last()).toHaveText('Choose one or more categories.');
  await expect(dialog(page).getByRole('button', { name: 'Add', exact: true })).toBeDisabled();

  await item(page, 'EUROPE').locator('.tree-chevron').click();
  await item(page, 'Sweden').click();
  await expect(item(page, 'Sweden')).toHaveAttribute('aria-selected', 'true');
  await tree(page).getByRole('treeitem', { name: 'Show more' }).click();
  await expect(item(page, 'Zone 24')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(dialog(page).getByText('Chosen: Sweden, Zone 24')).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Add', exact: true }).click();

  await expect(dialog(page)).toHaveCount(0);
  await expect(add).toBeFocused();
  await expect(notices(page).getByRole('status')).toContainText('Added to “plan.txt”: Sweden, Zone 24.');
  await expect(categoryChips(page)).toHaveText(['AFRICA in General / Regions', 'Zone 24 in General / Regions', 'Sweden in General / Regions / EUROPE']);
  const posts = writes(s, '/category-links');
  expect(posts.map((w) => [w.method, w.path.replace(/.*\/nodes/, '')])).toEqual([['POST', '/tagged/category-links?include=path']]);
  expect(JSON.parse(posts[0].body!)).toEqual([{ categoryId: 'cat-sweden' }, { categoryId: 'cat-zone-24' }]);

  await categoriesPart(page).getByRole('button', { name: 'Remove category Sweden' }).click();
  await expect(categoryChips(page)).toHaveText(['AFRICA in General / Regions', 'Zone 24 in General / Regions']);
  // The last one removed: focus goes to the one before it.
  await expect(categoriesPart(page).getByRole('button', { name: 'Remove category Zone 24' })).toBeFocused();
  await expect(notices(page).getByRole('status')).toContainText('The category “Sweden” was removed from “plan.txt”.');
});

test('a reader sees the chips without controls; a refusal is said with the repository’s reason', async ({ page }) => {
  const s = await open(page, '/browse/lib?sel=tagged', { user: 'rita' });
  await expect(tagChips(page)).toHaveText(['q1 plan', 'draft']);
  await expect(categoryChips(page)).toHaveText(['AFRICA in General / Regions']);
  await expect(tagsPart(page).getByRole('textbox')).toHaveCount(0);
  await expect(props(page).getByRole('button', { name: /^(Remove|Add)/ })).toHaveCount(0);
  await page.goto('/browse/lib?sel=bare');
  await expect(tagsPart(page).getByText('No tags')).toBeVisible();
  await expect(categoriesPart(page).getByText('No categories')).toBeVisible();

  // Offered (update allowed when read), refused when written (taken away meanwhile): the reason, and the controls go.
  s.ops = { bare: ['update'] };
  await page.reload();
  await tagField(page).fill('urgent');
  s.ops = { bare: [] };
  await tagField(page).press('Enter');
  await expect(notices(page).getByRole('alert')).toContainText('The tag “urgent” was not added to “bare.txt”: Permission was denied');
  await expect(tagsPart(page).getByRole('textbox')).toHaveCount(0);
});

test('a repository without the category endpoints (404) shows no categories, and tags still work', async ({ page }) => {
  await open(page, '/browse/lib?sel=tagged', { noCategories: true });
  await expect(tagChips(page)).toHaveText(['q1 plan', 'draft']);
  await expect(categoriesPart(page)).toHaveCount(0);
  await expect(props(page).getByRole('alert')).toHaveCount(0);
  await tagField(page).fill('more');
  await tagField(page).press('Enter');
  await expect(tagChips(page)).toHaveText(['q1 plan', 'draft', 'more']);
  await expect(categoriesPart(page)).toHaveCount(0);
});

for (const [classification, shown] of [[{ tags: false }, ['Categories']], [{ categories: false }, ['Tags']], [{ tags: false, categories: false }, []]] as const) {
  test(`config ${JSON.stringify(classification)}: that part is hidden and never requested`, async ({ page }) => {
    await page.context().route('**/app.config.json', (route) => route.fulfill({ json: { classification } }));
    const asked: string[] = [];
    page.on('request', (r) => {
      const path = new URL(r.url()).pathname;
      if (/\/(tags|category-links|subcategories)$/.test(path)) asked.push(path.replace(/.*\//, ''));
    });
    await open(page, '/browse/lib?sel=tagged');
    await expect(props(page).locator('.class-group > h4')).toHaveText(shown as unknown as string[]);
    await expect(props(page).locator('h4').last()).toHaveText('General');
    expect(asked.filter((a) => (a === 'tags' ? 'tags' in classification : 'categories' in classification))).toEqual([]);
  });
}

test('a closed group stays closed on other items and after a reload; editing opens every group', async ({ page }) => {
  await open(page, '/browse/lib?sel=tagged');
  const general = props(page).getByRole('button', { name: 'General' });
  await expect(general).toHaveAttribute('aria-expanded', 'true');
  await general.click();
  await expect(general).toHaveAttribute('aria-expanded', 'false');
  await expect(props(page).getByText('plan.txt', { exact: true })).toBeHidden();
  await tagsPart(page).getByRole('button', { name: 'Tags' }).click();
  await expect(tagChips(page).first()).toBeHidden();

  await page.goto('/browse/lib?sel=bare');
  await expect(props(page).getByRole('button', { name: 'General' })).toHaveAttribute('aria-expanded', 'false');
  await page.reload();
  await expect(props(page).getByRole('button', { name: 'General' })).toHaveAttribute('aria-expanded', 'false');
  await expect(tagsPart(page).getByRole('button', { name: 'Tags' })).toHaveAttribute('aria-expanded', 'false');
  await expect(categoriesPart(page).getByRole('button', { name: 'Categories' })).toHaveAttribute('aria-expanded', 'true');

  // The form has every group open, without toggles; tags and categories stay as they are.
  await props(page).getByRole('button', { name: 'Edit properties' }).click();
  await expect(props(page).getByRole('textbox', { name: /^Name/ })).toBeVisible();
  await expect(props(page).getByRole('button', { name: 'General' })).toHaveCount(0);
  await expect(tagsPart(page).getByRole('button', { name: 'Tags' })).toHaveAttribute('aria-expanded', 'false');
  await props(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(props(page).getByRole('button', { name: 'General' })).toHaveAttribute('aria-expanded', 'false');
});

test('a tag opens the search for exactly that tag in the site; its filter chip removes it', async ({ page }) => {
  await open(page, '/browse/lib?sel=report');
  await tagChips(page).getByRole('link', { name: 'finance' }).click();
  await expect(page).toHaveURL(/\/search\?q=&site=demo&tag=finance$/);
  const results = page.getByRole('grid', { name: 'Search results' });
  await expect(results.getByRole('row')).toHaveCount(2);
  await expect(results).toContainText('report.pdf');
  await expect(results).toContainText('budget.xlsx');
  const chip = page.getByRole('list', { name: 'Active filters' }).getByRole('listitem');
  await expect(chip).toHaveText('Tag: finance');
  await page.getByRole('button', { name: 'Remove filter Tag: finance' }).click();
  await expect(page).not.toHaveURL(/tag=/);
  await expect(results).toHaveCount(0);
});

test('Swedish texts', async ({ page }) => {
  await open(page, '/browse/lib?sel=bare');
  await setLanguage(page, 'Svenska');
  await expect(props(page).locator('.class-group > h4')).toHaveText(['Taggar', 'Kategorier']);
  await expect(tagsPart(page).getByText('Inga taggar')).toBeVisible();
  await expect(tagsPart(page).getByRole('textbox', { name: 'Lägg till tagg' })).toBeVisible();
  await categoriesPart(page).getByRole('button', { name: 'Lägg till kategori' }).click();
  await expect(dialog(page).getByRole('heading')).toHaveText('Lägg till kategorier på ”bare.txt”');
  await expect(dialog(page).getByText('Välj en eller flera kategorier.')).toBeVisible();
});

test('axe: the section with controls, and the category dialog', async ({ page }) => {
  await open(page, '/browse/lib?sel=tagged');
  await expect(tagChips(page)).toHaveCount(2);
  await page.keyboard.press('Shift');
  await tagField(page).fill('f');
  await expect(tagsPart(page).getByRole('list', { name: 'Suggested tags' })).toBeVisible();
  expect((await axe(page)).violations).toEqual([]);
  await categoriesPart(page).getByRole('button', { name: 'Add category' }).click();
  await item(page, 'Regions').locator('.tree-chevron').click();
  await expect(item(page, 'AFRICA')).toBeVisible();
  expect((await axe(page)).violations).toEqual([]);
});

test.describe('mobile', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('the details sheet has the section: overflow, touch targets and axe, also with the dialog open', async ({ page }) => {
    await mockBackend(page, { expired: false, extraNodes: nodes() });
    await page.goto('/browse/lib');
    await signIn(page, 'admin');
    const sheet = page.getByRole('dialog', { name: 'Details' });
    await page.getByRole('button', { name: 'Details for plan.txt' }).click();
    await expect(sheet.getByRole('region', { name: 'Tags' }).getByRole('listitem')).toHaveText(['q1 plan', 'draft']);
    await expect(sheet.getByRole('region', { name: 'Categories' }).getByRole('listitem')).toHaveText(['AFRICA in General / Regions']);
    await checkView(page);
    await sheet.getByRole('button', { name: 'Add category' }).click();
    await expect(tree(page).getByRole('treeitem').first()).toBeVisible();
    await checkView(page);
  });

  test('a very long tag or category name is cut, its remove button stays inside the chip', async ({ page }) => {
    const long = ['x'.repeat(200), 'long words '.repeat(30).trim()];
    await mockBackend(page, { expired: false, extraNodes: [file('long', 'long.txt', 'lib', { mime: 'text/plain', size: 1, tags: long, categories: ['cat-sweden'] })] });
    await page.goto('/browse/lib');
    await signIn(page, 'admin');
    const sheet = page.getByRole('dialog', { name: 'Details' });
    await page.getByRole('button', { name: 'Details for long.txt' }).click();
    const chips = sheet.getByRole('region', { name: /^(Tags|Categories)$/ }).getByRole('listitem');
    await expect(chips).toHaveCount(3);
    await expect(chips.first().getByRole('link')).toHaveAttribute('title', long[0]);
    for (const chip of await chips.all()) {
      const outer = (await chip.boundingBox())!;
      const remove = (await chip.getByRole('button').boundingBox())!;
      expect(remove.x).toBeGreaterThanOrEqual(outer.x);
      expect(remove.x + remove.width).toBeLessThanOrEqual(outer.x + outer.width + 0.5);
    }
    await checkView(page);
  });
});

test('a tag added while a removal is in flight waits for it and is then sent', async ({ page }) => {
  const s: MockState = { expired: false, extraNodes: nodes() };
  await mockBackend(page, s);
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route((url) => url.pathname.includes('/nodes/tagged/tags/'), async (route) => {
    if (route.request().method() === 'DELETE') await gate;
    await route.fallback();
  });
  await page.goto('/browse/lib?sel=tagged');
  await signIn(page, 'admin');
  const removing = page.waitForRequest((r) => r.method() === 'DELETE');
  await tagsPart(page).getByRole('button', { name: 'Remove tag draft' }).click();
  await removing;
  await tagField(page).fill('later');
  await tagField(page).press('Enter');
  await page.keyboard.type('more');
  release();
  await expect(tagChips(page)).toHaveText(['q1 plan', 'later']);
  // The user had moved on: focus is not taken to a remove button (where Enter would remove a tag).
  await expect(tagField(page)).toBeFocused();
  await expect(tagField(page)).toHaveValue('more');
  expect(writes(s, '/tags').map((w) => w.method)).toEqual(['DELETE', 'POST']);
});

test('categories that failed to load (5xx) are asked for again when the item is shown again', async ({ page }) => {
  await mockBackend(page, { expired: false, extraNodes: nodes() });
  let failures = 0;
  await page.route('**/nodes/tagged/category-links*', (route) =>
    route.request().method() === 'GET' && failures++ < 2
      ? route.fulfill({ status: 500, json: { error: { statusCode: 500, briefSummary: 'mock: failing' } } })
      : route.fallback());
  await page.goto('/browse/lib?sel=tagged');
  await signIn(page, 'admin');
  await expect(categoriesPart(page).getByText('The categories could not be loaded.')).toBeVisible();
  await page.getByRole('row', { name: /bare\.txt/ }).click();
  await expect(categoriesPart(page).getByText('No categories')).toBeVisible();
  await page.getByRole('row', { name: /plan\.txt/ }).click();
  await expect(categoryChips(page)).toHaveText(['AFRICA in General / Regions']);
});

test('suggestions follow the text typed now; a late answer for an earlier text does not replace a newer one', async ({ page }) => {
  await mockBackend(page, { expired: false, extraNodes: [...nodes(), file('fixer', 'fixer.txt', 'lib', { mime: 'text/plain', size: 1, tags: ['fixed'] })] });
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/versions\/1\/tags\?/, async (route) => {
    if (new URL(route.request().url()).searchParams.get('where') === "(tag MATCHES ('f*'))") await held;
    await route.fallback();
  });
  await page.goto('/browse/lib?sel=tagged');
  await signIn(page, 'admin');
  const suggested = tagsPart(page).getByRole('list', { name: 'Suggested tags' }).getByRole('button');
  await tagField(page).fill('fi');
  await expect(suggested).toHaveText(['finance', 'fixed']);
  // At once, before the debounced request for "fix": nothing that does not start with it.
  await page.keyboard.type('x');
  expect(await suggested.allTextContents()).toEqual(['fixed']);

  // "f" is asked and its answer held; "fix" (answered from the cache) is shown; then the answer for "f" arrives.
  await tagField(page).fill('');
  const slow = page.waitForRequest((r) => r.url().includes('MATCHES') && new URL(r.url()).searchParams.get('where') === "(tag MATCHES ('f*'))");
  await page.keyboard.type('f');
  await slow;
  await page.keyboard.type('ix');
  await expect(suggested).toHaveText(['fixed']);
  const answered = page.waitForResponse((r) => new URL(r.url()).searchParams.get('where') === "(tag MATCHES ('f*'))");
  release();
  await answered;
  await page.waitForTimeout(100);
  await expect(suggested).toHaveText(['fixed']);
});

test('a tag name the repository refuses (422) gets a short message; the text and focus stay in the field', async ({ page }) => {
  await open(page, '/browse/lib?sel=tagged');
  await tagField(page).fill('q3*draft');
  await tagField(page).press('Enter');
  const alert = notices(page).getByRole('alert');
  await expect(alert).toContainText('The tag “q3*draft” was not added to “plan.txt”: This tag name is not allowed. It cannot contain characters such as * ? : / \\ " < > |');
  await expect(alert).not.toContainText('integrity');
  await expect(tagField(page)).toHaveValue('q3*draft');
  await expect(tagField(page)).toBeFocused();
  await expect(tagChips(page)).toHaveText(['q1 plan', 'draft']);
});

for (const held of ['POST', 'GET'] as const) {
  test(`tags typed in a row while an earlier add is in flight (${held} held): none is lost, each is sent in turn`, async ({ page }) => {
    const s: MockState = { expired: false, extraNodes: nodes() };
    await mockBackend(page, s);
    let armed = false;
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    // The first add's request (POST), or the read of the node's tags that follows it (GET), waits for `release`.
    await page.route((url) => url.pathname.endsWith('/nodes/tagged/tags'), async (route) => {
      if (armed && route.request().method() === held) {
        armed = false;
        await gate;
      }
      await route.fallback();
    });
    await page.goto('/browse/lib?sel=tagged');
    await signIn(page, 'admin');
    await expect(tagChips(page)).toHaveText(['q1 plan', 'draft']);
    armed = true;
    const first = page.waitForRequest((r) => r.method() === held && new URL(r.url()).pathname.endsWith('/nodes/tagged/tags'));
    await tagField(page).fill('first');
    await tagField(page).press('Enter');
    await first;
    await expect(tagField(page)).toHaveValue('');
    // Entered while the first is in flight: queued, not dropped.
    await page.keyboard.type('second');
    await page.keyboard.press('Enter');
    await expect(tagField(page)).toHaveValue('');
    // Again, while still waiting or in flight: not sent a second time.
    await page.keyboard.type(' Second ');
    await page.keyboard.press('Enter');
    await page.keyboard.type('FIRST');
    await page.keyboard.press('Enter');
    await expect(tagField(page)).toHaveValue('');
    // Typed and not entered: still there when the earlier adds are done.
    await page.keyboard.type('third');
    release();
    await expect(tagChips(page)).toHaveText(['q1 plan', 'draft', 'first', 'second']);
    await expect(tagField(page)).toHaveValue('third');
    await expect(tagField(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(tagChips(page)).toHaveText(['q1 plan', 'draft', 'first', 'second', 'third']);
    expect(writes(s, '/tags').map((w) => JSON.parse(w.body!))).toEqual([[{ tag: 'first' }], [{ tag: 'second' }], [{ tag: 'third' }]]);
  });
}
