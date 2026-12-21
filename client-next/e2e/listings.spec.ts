import { expect, test, type Locator, type Page } from '@playwright/test';
import { axe, dir, file, login, type MockNode, type MockState, setLanguage } from './helpers';
import { expectNoOverflow } from './mobile-helpers';

// Property columns and status indicators from `listings` in app.config.json.
test.use({ timezoneId: 'UTC', locale: 'en-US' });

const chip = (en: string, tone: string) => ({ label: { en }, tone });
const LISTINGS = {
  columns: [
    { property: 'cm:author', label: { en: 'Author', sv: 'Författare' }, views: ['list', 'grid', 'preview'] },
    { property: 'my:due', label: { en: 'Due', sv: 'Förfaller' }, appliesTo: ['my:reviewable'], views: ['list', 'grid'], format: 'date' },
    // No loaded node matches: never a column.
    { property: 'my:ghost', label: { en: 'Ghost' }, appliesTo: ['my:none'], views: ['list', 'grid', 'preview'] },
    { property: 'my:pages', label: { en: 'Pages' }, views: ['grid'] },
    { property: 'cm:created', label: { en: 'Created', sv: 'Skapad' }, views: ['list'], format: 'date' },
  ],
  indicators: [
    {
      property: 'my:status', appliesTo: ['my:reviewable'], views: ['list', 'grid', 'preview'],
      values: {
        approved: { label: { en: 'Approved', sv: 'Godkänd' }, icon: 'check', tone: 'success' },
        rejected: { label: { en: 'Rejected' }, icon: 'cross', tone: 'danger' },
        pending: { label: { en: 'Pending' }, icon: 'clock', tone: 'warning' },
        draft: { label: { en: 'Draft', sv: 'Utkast' } },
      },
    },
    {
      property: 'my:priority', views: ['list', 'grid'],
      values: { low: chip('Low', 'neutral'), normal: chip('Normal', 'info'), ok: chip('Fine', 'success'), high: chip('High', 'warning'), urgent: chip('Urgent', 'danger') },
    },
  ],
};

const reviewable = ['my:reviewable'];
const txt = (id: string, name: string, rest: Partial<MockNode>) => file(id, name, 'lst', { mime: 'text/plain', size: 10, version: '1.0', ...rest });
// Properties as the children listing sends them (include=properties,aspectNames): dates as ISO strings, numbers as numbers.
const NODES: MockNode[] = [
  dir('lst', 'Listed', 'lib'),
  { ...dir('l-case', 'Case', 'lst'), aspects: reviewable, props: { 'my:status': 'approved', 'cm:author': 'Dee', 'my:pages': 3 } },
  dir('l-plain', 'Plain', 'lst'),
  file('l-a', 'a.pdf', 'lst', {
    mime: 'application/pdf', size: 100, version: '1.0', aspects: reviewable,
    props: { 'my:status': 'approved', 'cm:author': 'Ann', 'my:due': '2011-01-27T00:00:00.000+0000', 'my:priority': 'low', 'my:pages': 12 },
  }),
  txt('l-b', 'b.txt', { aspects: reviewable, props: { 'my:status': 'draft', 'cm:author': 'Bo', 'my:priority': 'normal' } }),
  // Has the properties but not the aspect: no status, no due date.
  txt('l-c', 'c.txt', { props: { 'my:status': 'approved', 'cm:author': 'Cy', 'my:due': '2012-02-02T00:00:00.000+0000', 'my:priority': 'ok' } }),
  txt('l-d', 'd.txt', { aspects: reviewable, props: { 'my:status': 'rejected', 'my:priority': 'high' } }),
  txt('l-e', 'e.txt', { aspects: reviewable, props: { 'my:status': 'pending', 'my:priority': 'urgent' } }),
];
const state = (extra: MockNode[] = []): MockState => ({ expired: false, extraNodes: [...NODES, ...extra] });

/** `listings` null: an app.config.json without the key. */
async function open(page: Page, listings: unknown = LISTINGS, extra: MockNode[] = [], path = '/browse/lst') {
  await page.context().route('**/app.config.json', (route) => route.fulfill({ json: listings === null ? {} : { listings } }));
  await login(page, state(extra), path);
}

const main = (page: Page) => page.getByRole('main');
const table = (page: Page) => page.getByRole('grid', { name: /^(Documents|Dokument)$/ }).and(page.locator('table'));
const row = (page: Page, name: string) => table(page).getByRole('row', { name: new RegExp(name.replace('.', '\\.')) });
const cards = (page: Page) => page.locator('.doc-grid');
const card = (page: Page, name: string) => cards(page).getByRole('row', { name: new RegExp(name.replace('.', '\\.')) });
const folderTable = (page: Page) => main(page).getByRole('table', { name: 'Folders' });
const caption = (page: Page) => page.getByRole('group', { name: 'Large preview' }).locator('.preview-caption');
const check = async (page: Page) => expect((await axe(page)).violations).toEqual([]);

test('without listings config the tables have exactly their own columns', async ({ page }) => {
  await open(page, null);
  await expect(table(page).getByRole('columnheader')).toHaveText(['', 'Type', 'Name', 'Modified', 'Version', 'Size', 'Actions']);
  await expect(main(page).locator('.indicators, .indicator, .indicator-chip')).toHaveCount(0);
  await page.getByRole('button', { name: 'Folder list' }).click();
  await expect(folderTable(page).getByRole('columnheader')).toHaveText(['Select', 'Type', 'Name', 'Modified', 'Actions']);
});

test('list: the indicator column right of Type, property columns after Size, empty where they do not apply', async ({ page }) => {
  await open(page);
  await expect(table(page).getByRole('columnheader')).toHaveText(['', 'Type', 'Status', 'Name', 'Modified', 'Version', 'Size', 'Author', 'Due', 'Created', 'Actions']);
  // The indicator column's heading is for assistive technology only.
  await expect(table(page).locator('th.indicator-col .visually-hidden')).toHaveText('Status');
  const cells = (name: string) => row(page, name).getByRole('gridcell');
  // check, type, status, (name is the rowheader), modified, version, size, author, due, actions
  await expect(cells('a.pdf').nth(2)).toHaveText('ApprovedLow');
  await expect(cells('a.pdf').nth(6)).toHaveText('Ann');
  await expect(cells('a.pdf').nth(7)).toHaveText('Jan 27, 2011');
  // cm:created is a top-level field of the node (createdAt), not in its properties.
  await expect(cells('a.pdf').nth(8)).toHaveText('Jan 1, 2024');
  // c.txt has my:status and my:due but not the aspect.
  await expect(cells('c.txt').nth(2)).toHaveText('Fine');
  await expect(cells('c.txt').nth(7)).toHaveText('');
  await expect(cells('d.txt').nth(6)).toHaveText('');

  const approved = row(page, 'a.pdf').locator('.indicator');
  await expect(approved).toHaveAttribute('title', 'Approved');
  await expect(approved).toHaveClass(/tone-success/);
  await expect(approved.locator('svg')).toHaveAttribute('aria-hidden', 'true');
  await expect(row(page, 'b.txt').locator('.indicator-chip')).toHaveText(['Draft', 'Normal']);
  // The row's name is its name cell, as before; the status is a cell of its own.
  await expect(row(page, 'a.pdf')).toHaveAccessibleName('a.pdf');
  await expect(row(page, 'a.pdf').getByRole('gridcell').nth(2)).toHaveAccessibleName('Approved Low');
  await check(page);

  await setLanguage(page, 'Svenska');
  await expect(table(page).getByRole('columnheader')).toHaveText(['', 'Typ', 'Status', 'Namn', 'Ändrad', 'Version', 'Storlek', 'Författare', 'Förfaller', 'Skapad', 'Åtgärder']);
  await expect(row(page, 'a.pdf').locator('.indicator')).toHaveAttribute('title', 'Godkänd');
  await expect(row(page, 'b.txt').locator('.indicator-chip').first()).toHaveText('Utkast');
  // A text only in English shows in Swedish too.
  await expect(row(page, 'd.txt').locator('.indicator')).toHaveAttribute('title', 'Rejected');
  await check(page);
});

test('grid and preview show the lines and indicators of their own views', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Grid view' }).click();
  const a = card(page, 'a.pdf');
  await expect(a.locator('.doc-sub')).toHaveText(['Author: Ann', 'Due: Jan 27, 2011', 'Pages: 12']);
  await expect(a.locator('.indicators')).toHaveText('ApprovedLow');
  // Read with the card, as the badges are.
  await expect(a).toHaveAccessibleName('a.pdf Author: Ann Due: Jan 27, 2011 Pages: 12 Approved Low');
  await expect(card(page, 'c.txt').locator('.doc-sub')).toHaveText(['Author: Cy']);
  await expect(card(page, 'c.txt').locator('.indicator')).toHaveCount(0);
  await page.mouse.move(0, 0);
  await check(page);

  await page.getByRole('button', { name: 'Large preview' }).click();
  // my:due and my:pages are not for the preview, nor is my:priority.
  await expect(caption(page).locator('.doc-sub')).toHaveText(['Author: Ann']);
  await expect(caption(page).locator('.indicators')).toHaveText('Approved');
  await expect(caption(page).locator('.indicator-chip')).toHaveCount(0);
  await check(page);
});

test('folders: list columns and indicator, compact cards with lines', async ({ page }) => {
  await open(page);
  await expect(main(page).locator('ul.folder-grid li').filter({ hasText: 'Case' }).locator('.doc-sub')).toHaveText(['Author: Dee', 'Pages: 3']);
  const caseLink = main(page).getByRole('link', { name: /^Case/ });
  await expect(caseLink).toHaveAccessibleName('Case Author: Dee Pages: 3 Approved');
  await expect(main(page).getByRole('link', { name: 'Plain', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Folder list' }).click();
  await expect(folderTable(page).getByRole('columnheader')).toHaveText(['Select', 'Type', 'Status', 'Name', 'Modified', 'Author', 'Due', 'Created', 'Actions']);
  const cells = (name: string) => folderTable(page).getByRole('row', { name: new RegExp(name) }).getByRole('cell');
  await expect(cells('Case').nth(2)).toHaveText('Approved');
  await expect(cells('Case').nth(5)).toHaveText('Dee');
  await expect(cells('Plain').nth(2)).toHaveText('');
  await expect(cells('Plain').nth(5)).toHaveText('');
  await expect(cells('Case').nth(6)).toHaveText('');
  await check(page);
});

test('an indicator keyed on an aspect shows on the nodes that have it, in the list and the grid, and on no others', async ({ page }) => {
  const shared = { aspect: 'acme:shared', label: { en: 'Shared externally', sv: 'Delad externt' }, icon: 'flag', tone: 'warning', views: ['list', 'grid'] };
  await open(page, { indicators: [shared] }, [
    txt('l-s', 's.txt', { aspects: ['acme:shared'] }),
    { ...dir('l-sf', 'Outside', 'lst'), aspects: ['acme:shared'] },
  ]);
  // Documents, list: one indicator, on s.txt only, as a property indicator is drawn.
  await expect(table(page).locator('.indicator, .indicator-chip')).toHaveCount(1);
  const flag = row(page, 's.txt').locator('.indicator');
  await expect(flag).toHaveAttribute('title', 'Shared externally');
  await expect(flag).toHaveClass(/tone-warning/);
  await expect(flag.locator('svg')).toHaveAttribute('aria-hidden', 'true');
  await expect(row(page, 's.txt').getByRole('gridcell').nth(2)).toHaveAccessibleName('Shared externally');
  // Folders, compact cards (the grid entries).
  const folderCards = main(page).locator('ul.folder-grid > li');
  await expect(folderCards.locator('.indicator')).toHaveCount(1);
  await expect(folderCards.filter({ hasText: 'Outside' }).locator('.indicator')).toHaveAttribute('title', 'Shared externally');
  await check(page);

  await page.getByRole('button', { name: 'Folder list' }).click();
  await expect(folderTable(page).getByRole('row', { name: /Outside/ }).getByRole('cell').nth(2)).toHaveAccessibleName('Shared externally');
  await expect(folderTable(page).locator('.indicator')).toHaveCount(1);

  await page.getByRole('button', { name: 'Grid view' }).click();
  await expect(cards(page).locator('.indicator')).toHaveCount(1);
  await expect(card(page, 's.txt').locator('.indicator')).toHaveAttribute('title', 'Shared externally');
  await page.mouse.move(0, 0);
  await check(page);

  await setLanguage(page, 'Svenska');
  await expect(card(page, 's.txt').locator('.indicator')).toHaveAttribute('title', 'Delad externt');
});

const IN_DETAILS = {
  indicators: [
    { aspect: 'acme:shared', label: { en: 'Shared externally', sv: 'Delad externt' }, icon: 'flag', tone: 'warning', views: ['list', 'details'] },
    { property: 'my:status', appliesTo: ['my:reviewable'], views: ['list', 'details'], values: { approved: { label: { en: 'Approved' }, icon: 'check', tone: 'success' } } },
  ],
};
const SHARED = txt('l-s', 's.txt', { aspects: ['acme:shared', 'my:reviewable'], props: { 'my:status': 'approved' } });
const panelIndicators = (scope: Locator) => scope.locator('.details-title .indicators').locator('.indicator, .indicator-chip');

test('indicators with the view "details" show under the name in the details panel of the selected node, and on the document page', async ({ page }) => {
  await open(page, IN_DETAILS, [SHARED], '/browse/lst?sel=l-s');
  const panel = page.getByRole('complementary');
  await expect(panel.getByRole('heading', { name: 's.txt' })).toBeVisible();
  await expect(panelIndicators(panel)).toHaveCount(2);
  await expect(panelIndicators(panel).nth(0)).toHaveAttribute('title', 'Shared externally');
  await expect(panelIndicators(panel).nth(1)).toHaveAttribute('title', 'Approved');
  await expect(panel.locator('.details-title .indicators .visually-hidden')).toHaveText(['Shared externally', 'Approved']);
  await check(page);

  // c.txt has my:status but neither aspect: nothing in the panel; nor for the folder itself.
  await page.goto('/browse/lst?sel=l-c');
  await expect(panel.getByRole('heading', { name: 'c.txt' })).toBeVisible();
  await expect(panel.locator('.details-title .indicators')).toHaveCount(0);
  await page.goto('/browse/lst');
  await expect(panel.getByRole('heading', { name: 'Listed' })).toBeVisible();
  await expect(panel.locator('.details-title .indicators')).toHaveCount(0);

  await page.goto('/document/l-s');
  await expect(panel.getByRole('heading', { name: 's.txt' })).toBeVisible();
  await expect(panelIndicators(panel)).toHaveCount(2);
  await check(page);
});

test('a column with no matching node in the folder is left out', async ({ page }) => {
  await open(page, { columns: [{ property: 'my:due', label: { en: 'Due' }, appliesTo: ['my:none'] }], indicators: [{ property: 'my:status', appliesTo: ['my:none'], values: { approved: chip('Approved', 'success') } }] });
  await expect(table(page).getByRole('columnheader')).toHaveText(['', 'Type', 'Name', 'Modified', 'Version', 'Size', 'Actions']);
});

test('no page overflow with six extra columns at 1280px', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const columns = ['a', 'b', 'c', 'd', 'e', 'f'].map((k) => ({ property: `my:${k}`, label: { en: `Column ${k}` } }));
  const long = 'A long value without much room '.repeat(3);
  await open(page, { columns, indicators: LISTINGS.indicators }, [
    txt('l-wide', 'wide.txt', { props: Object.fromEntries(columns.map((c) => [c.property, long])) }),
  ]);
  await expect(table(page).getByRole('columnheader')).toHaveCount(14);
  expect(await page.evaluate(() => [document.documentElement, document.querySelector('#main')!].map((el) => el.scrollWidth - el.clientWidth))).toEqual([0, 0]);
  // The table scrolls inside its own wrapper.
  expect(await table(page).evaluate((el) => el.closest('.table-wrap')!.scrollWidth > el.closest('.table-wrap')!.clientWidth)).toBe(true);
});

const LONG_CHIPS = {
  columns: [],
  indicators: [
    { property: 'my:status', views: ['list', 'grid'], values: { approved: chip('Awaiting approval by the board', 'warning') } },
    { property: 'my:priority', views: ['list', 'grid'], values: { low: chip('High priority for the whole team', 'danger'), urgent: chip('Urgent', 'danger') } },
  ],
};
const inside = (inner: { x: number; width: number } | null, outer: { x: number; width: number } | null) => {
  expect(inner!.x).toBeGreaterThanOrEqual(outer!.x - 0.5);
  expect(inner!.x + inner!.width).toBeLessThanOrEqual(outer!.x + outer!.width + 0.5);
};

test('long indicators stay inside a compact folder card', async ({ page }) => {
  await open(page, LONG_CHIPS, [{ ...dir('l-long', 'Long', 'lst'), props: { 'my:status': 'approved', 'my:priority': 'low' } }]);
  const card = main(page).locator('ul.folder-grid > li').filter({ hasText: 'Long' });
  await expect(card.locator('.indicator-chip')).toHaveCount(2);
  const menu = await card.getByRole('button', { name: /^More actions for/ }).boundingBox();
  const li = await card.boundingBox();
  for (const c of await card.locator('.indicator-chip').all()) {
    const box = await c.boundingBox();
    inside(box, li);
    expect(box!.x + box!.width).toBeLessThanOrEqual(menu!.x);
  }
  expect(await page.evaluate(() => [document.documentElement, document.querySelector('#main')!].map((el) => el.scrollWidth - el.clientWidth))).toEqual([0, 0]);
});

// Indicators beside a long name: the name gives way, never the indicators.
const LONG_NAME = 'Board meeting minutes 2026-11-30 final version.pdf';
const icon = (en: string, name: string) => ({ label: { en }, icon: name, tone: 'success' });
const TWO_ICONS = { columns: [], indicators: [
  { property: 'my:status', views: ['list', 'preview'], values: { approved: icon('Approved', 'check') } },
  { property: 'my:flag', views: ['list', 'preview'], values: { yes: icon('Flagged', 'flag') } },
] };
const CHIP_AND_ICON = { columns: [], indicators: [
  { property: 'my:status', views: ['list', 'preview'], values: { approved: icon('Approved', 'check') } },
  { property: 'my:wait', views: ['list', 'preview'], values: { yes: chip('Awaiting approval', 'warning') } },
] };
const besideName = (id: string, name: string) =>
  file(id, name, 'lst', { mime: 'application/pdf', size: 10, version: '1.0', props: { 'my:status': 'approved', 'my:flag': 'yes', 'my:wait': 'yes' } });
const LONG_DOCS = [besideName('l-long', LONG_NAME), besideName('l-short', 'Short.pdf')];

/** Every indicator inside `box`, side by side on one line, icons at the size of `ref` (the same icon beside a short name), chips not cut. */
async function expectIndicatorsFit(indicators: Locator, box: Locator, ref: Locator) {
  const outer = (await box.boundingBox())!;
  const size = (await ref.locator('svg').first().boundingBox())!;
  const tops: number[] = [];
  for (const el of await indicators.locator('.indicator, .indicator-chip').all()) {
    const b = (await el.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(outer.x - 0.5);
    expect(b.x + b.width).toBeLessThanOrEqual(outer.x + outer.width + 0.5);
    expect(b.y + b.height).toBeLessThanOrEqual(outer.y + outer.height + 0.5);
    tops.push(b.y);
    if (await el.evaluate((e) => e.classList.contains('indicator'))) {
      const svg = (await el.locator('svg').boundingBox())!;
      expect([svg.width, svg.height]).toEqual([size.width, size.height]);
    } else {
      expect(await el.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
    }
  }
  expect(tops.length).toBeGreaterThan(1);
  for (const top of tops) expect(Math.abs(top - tops[0])).toBeLessThanOrEqual(1);
}

for (const [what, listings] of [['two icons', TWO_ICONS], ['a chip and an icon', CHIP_AND_ICON]] as const) {
  test(`${what} beside a long name in the desktop table keep their size in their cell`, async ({ page }) => {
    await open(page, listings, LONG_DOCS);
    const cell = (name: string) => row(page, name).getByRole('gridcell').nth(2);
    await expectIndicatorsFit(cell(LONG_NAME), cell(LONG_NAME), cell('Short.pdf'));
    expect(await page.evaluate(() => [document.documentElement, document.querySelector('#main')!].map((el) => el.scrollWidth - el.clientWidth))).toEqual([0, 0]);
  });

  test(`${what} beside a long name in the large preview caption at 800px keep their size`, async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 900 });
    await open(page, listings, LONG_DOCS, '/browse/lst?sel=l-short');
    await page.getByRole('button', { name: 'Large preview' }).click();
    await expect(caption(page).locator('.doc-name-text')).toHaveText('Short.pdf');
    const ref = await caption(page).locator('.indicator svg').first().boundingBox();
    await page.goto('/browse/lst?sel=l-long');
    await expect(caption(page).locator('.doc-name-text')).toHaveText(LONG_NAME);
    expect((await caption(page).locator('.indicator svg').first().boundingBox())!.width).toBe(ref!.width);
    await expectIndicatorsFit(caption(page).locator('.indicators'), caption(page), caption(page));
    // Nothing in the caption extends past it, and the page does not scroll sideways. (#main itself already scrolls at
    // this width with both side panels open, from the 210px folder cards, with or without listings.)
    expect(await caption(page).evaluate((c) => [...c.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > c.getBoundingClientRect().right + 0.5).length)).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  });
}

test.describe('mobile', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('the compact list has no extra columns; lines under the name and indicators beside it', async ({ page }) => {
    await open(page);
    await expect(table(page).getByRole('columnheader')).toHaveCount(4);
    const a = row(page, 'a.pdf');
    await expect(a.locator('.doc-sub')).toHaveText([/^Jan/, 'Author: Ann', 'Due: Jan 27, 2011', 'Created: Jan 1, 2024']);
    await expect(a.locator('.doc-name .indicators')).toHaveText('ApprovedLow');
    await expect(row(page, 'c.txt').locator('.doc-sub')).toHaveText([/^Jan/, 'Author: Cy', 'Created: Jan 1, 2024']);
    await expectNoOverflow(page);
    await check(page);
  });
  for (const [what, listings] of [['two icons', TWO_ICONS], ['a chip and an icon', CHIP_AND_ICON]] as const) {
    test(`${what} beside a long name: the name gives way`, async ({ page }) => {
      await open(page, listings, LONG_DOCS);
      const cell = (name: string) => row(page, name).getByRole('rowheader');
      await expect(cell(LONG_NAME).locator('.indicators > *')).toHaveCount(2);
      await expectIndicatorsFit(cell(LONG_NAME).locator('.indicators'), cell(LONG_NAME), cell('Short.pdf').locator('.indicators'));
      // The name is cut, not hidden.
      expect((await cell(LONG_NAME).locator('.doc-name-text').boundingBox())!.width).toBeGreaterThan(40);
      await expectNoOverflow(page);
    });
  }

  test('the document page\'s Details sheet shows the indicators with the view "details"', async ({ page }) => {
    await open(page, IN_DETAILS, [SHARED], '/document/l-s');
    await page.getByRole('group', { name: 'Document actions' }).getByRole('button', { name: 'Details' }).click();
    const sheet = page.getByRole('dialog', { name: 'Details' });
    await expect(panelIndicators(sheet)).toHaveCount(2);
    await expect(sheet.locator('.details-title .indicators .visually-hidden')).toHaveText(['Shared externally', 'Approved']);
    await expectNoOverflow(page);
    // Axe once the sheet has slid in (half-faded text fails the contrast rule).
    await expect(page.locator('.sheet[data-entering]')).toHaveCount(0);
    await check(page);
  });

  test('long indicators stay inside the name cell', async ({ page }) => {
    await open(page, LONG_CHIPS);
    const cell = row(page, 'a.pdf').getByRole('rowheader');
    await expect(cell.locator('.indicator-chip')).toHaveCount(2);
    const box = await cell.boundingBox();
    for (const c of await cell.locator('.indicator-chip').all()) inside(await c.boundingBox(), box);
    await expectNoOverflow(page);
  });
});
