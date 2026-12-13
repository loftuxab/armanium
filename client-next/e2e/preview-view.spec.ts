import { expect, test, type Page } from '@playwright/test';
import { axe, file, login, type MockState, setLanguage } from './helpers';
import { checkView } from './mobile-helpers';

// The large preview view of the Documents section: one document at a time as its imgpreview rendition.
test.use({ timezoneId: 'UTC', locale: 'en-US' });

// The mock makes an imgpreview when it is asked for and the first status poll is after 0.5 s: wait generously.
const SLOW = { timeout: 20_000 };

const viewButton = (page: Page) => page.getByRole('button', { name: /^(Large preview|Stor förhandsvisning)$/ });
const view = (page: Page) => page.getByRole('group', { name: /^(Large preview|Stor förhandsvisning)$/ });
const next = (page: Page) => view(page).getByRole('button', { name: /^(Next document|Nästa dokument)$/ });
const previous = (page: Page) => view(page).getByRole('button', { name: /^(Previous document|Föregående dokument)$/ });
const image = (page: Page) => view(page).locator('img');
const caption = (page: Page) => view(page).locator('.preview-caption');
const details = (page: Page) => page.getByRole('complementary');

/** Signs in, opens `path` and switches to the large preview. */
async function open(page: Page, path = '/', state?: MockState) {
  await login(page, state, path);
  await viewButton(page).click();
  await expect(view(page)).toBeVisible();
}

test('the third toggle shows one document at a time and Next and Previous move through them', async ({ page }) => {
  const asked = new Set<string>();
  page.on('request', (r) => {
    const m = new URL(r.url()).pathname.match(/\/nodes\/([^/]+)\/renditions\/imgpreview/);
    if (m) asked.add(m[1]);
  });
  await login(page);
  const toggle = viewButton(page);
  await expect(page.getByRole('button', { name: 'List view' })).toHaveAttribute('aria-pressed', 'true');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'List view' })).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('button', { name: 'Grid view' })).toHaveAttribute('aria-pressed', 'false');

  // Sorted by name, the first is shown without changing the URL; the Folders section is as in every view.
  await expect(page.getByRole('main').getByRole('region', { name: /^Folders/ }).getByRole('link')).toHaveText(['Alpha', 'Beta', 'Big']);
  await expect(image(page)).toHaveAttribute('alt', 'budget.xlsx');
  await expect(image(page)).toHaveAttribute('src', /^blob:/, SLOW);
  await expect(image(page)).toHaveJSProperty('naturalWidth', 1, SLOW);
  await expect(caption(page)).toContainText('budget.xlsx');
  await expect(caption(page).locator('.preview-count')).toHaveText('1 / 5');
  await expect(view(page).getByRole('status')).toHaveText('Document 1 of 5');
  await expect(page).not.toHaveURL(/sel=/);
  await expect(previous(page)).toBeDisabled();
  await expect(next(page)).toBeEnabled();
  await expect(view(page).getByRole('button', { name: 'Open budget.xlsx' })).toBeVisible();

  await next(page).click();
  await expect(page).toHaveURL(/sel=deck$/);
  await expect(details(page).locator('h3')).toHaveText('deck.pptx');
  await expect(caption(page)).toContainText('deck.pptx');
  await expect(caption(page).locator('.preview-count')).toHaveText('2 / 5');
  await expect(view(page).getByRole('status')).toHaveText('Document 2 of 5');
  await expect(image(page)).toHaveAttribute('alt', 'deck.pptx');
  await expect(image(page)).toHaveAttribute('src', /^blob:/, SLOW);
  await expect(previous(page)).toBeEnabled();

  // Title and lock badge of the shown document are in the caption.
  await next(page).click();
  await expect(caption(page)).toContainText('minutes.docx');
  await expect(caption(page)).toContainText('Board minutes');
  await expect(caption(page)).toContainText('Locked');
  await previous(page).click();
  await expect(page).toHaveURL(/sel=deck$/);

  // Only the shown documents were asked for.
  expect([...asked].sort()).toEqual(['budget', 'deck', 'minutes']);
});

test('arrow keys move while focus is inside the view; the last document has no Next; reload keeps view and document', async ({ page }) => {
  await open(page);
  await next(page).focus();
  // Wait for the counter, which shows the render, before the next key: the keys read what was rendered.
  const at = (n: number) => expect(caption(page).locator('.preview-count')).toHaveText(`${n} / 5`);
  await page.keyboard.press('ArrowRight');
  await at(2);
  await page.keyboard.press('ArrowRight');
  await at(3);
  await page.keyboard.press('ArrowLeft');
  await at(2);
  await expect(page).toHaveURL(/sel=deck$/);
  await expect(next(page)).toBeFocused();
  for (const n of [3, 4, 5]) {
    await page.keyboard.press('ArrowRight');
    await at(n);
  }
  await expect(caption(page).locator('.preview-count')).toHaveText('5 / 5');
  await expect(next(page)).toBeDisabled();
  // The focus did not fall out of the view when Next became disabled.
  await expect(previous(page)).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page).toHaveURL(/sel=photo$/);

  await page.reload();
  await expect(viewButton(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(caption(page)).toContainText('photo.png');
  await expect(caption(page).locator('.preview-count')).toHaveText('4 / 5');
  await expect(details(page).locator('h3')).toHaveText('photo.png');
});

test('arrow keys do nothing in an open menu', async ({ page }) => {
  await open(page);
  await caption(page).getByRole('button', { name: /^More actions for budget\.xlsx$/ }).click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page).not.toHaveURL(/sel=/);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
});

test('a current document that is not in the list shows the first one without writing ?sel=', async ({ page }) => {
  await login(page, undefined, '/browse/lib?sel=nowhere');
  await viewButton(page).click();
  await expect(caption(page)).toContainText('budget.xlsx');
  await expect(page).toHaveURL(/sel=nowhere$/);
  await next(page).click();
  await expect(page).toHaveURL(/sel=deck$/);
});

test('activating the image opens the document; the caption has the actions menu', async ({ page }) => {
  await open(page);
  await expect(caption(page).getByRole('button', { name: 'More actions for budget.xlsx' })).toBeVisible();
  await view(page).getByRole('button', { name: 'Open budget.xlsx' }).click();
  await expect(page).toHaveURL(/\/document\/budget$/);

  await page.goBack();
  await next(page).click();
  await view(page).getByRole('button', { name: 'Open deck.pptx' }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/document\/deck$/);
});

test('a document without a preview shows its file-type chip and says so', async ({ page }) => {
  // application/octet-stream cannot have an imgpreview (404 for its status).
  const blob = file('blob', 'a-blob.bin', 'lib', { mime: 'application/octet-stream', size: 10, version: '1.0' });
  await open(page, '/', { expired: false, extraNodes: [blob] });
  await expect(caption(page)).toContainText('a-blob.bin');
  await expect(view(page).locator('.chip-large')).toBeVisible(SLOW);
  await expect(view(page).locator('.preview-note')).toContainText('No preview available');
  await expect(image(page)).toHaveCount(0);
  await expect(view(page).getByRole('button', { name: /^Open / })).toHaveCount(0);
  await next(page).click();
  await expect(image(page)).toHaveAttribute('alt', 'budget.xlsx', SLOW);
});

test('Next on the last loaded document fetches the next page and moves on', async ({ page }) => {
  // 60 documents, 50 to a page; the 50th is current.
  await login(page, undefined, '/browse/alpha-deep?sel=many-49');
  const second: string[] = [];
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/nodes\/alpha-deep\/children\?.*skipCount=50/, async (route) => {
    second.push(route.request().url());
    await held;
    await route.fallback();
  });
  await viewButton(page).click();
  await expect(caption(page).locator('.preview-count')).toHaveText('50 / 60', SLOW);
  await expect(caption(page)).toContainText('doc-49.txt');
  await expect(next(page)).toBeEnabled();

  await next(page).click();
  // Busy while the page loads: still on the 50th, and Next does nothing more.
  await expect(next(page)).toHaveAttribute('aria-disabled', 'true');
  // It looks busy, not like an enabled or a disabled button.
  await expect(next(page)).toHaveAttribute('data-pending', 'true');
  await expect(next(page)).toHaveCSS('cursor', 'progress');
  await expect(next(page)).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(caption(page).locator('.preview-count')).toHaveText('50 / 60');
  release();
  await expect(caption(page).locator('.preview-count')).toHaveText('51 / 60', SLOW);
  await expect(page).toHaveURL(/sel=many-50$/);
  await expect(caption(page)).toContainText('doc-50.txt');
  expect(second).toHaveLength(1);
  await expect(next(page)).toBeEnabled();

  for (let i = 51; i < 60; i++) {
    await page.keyboard.press('ArrowRight');
    await expect(caption(page).locator('.preview-count')).toHaveText(`${i + 1} / 60`);
  }
  await expect(caption(page).locator('.preview-count')).toHaveText('60 / 60', SLOW);
  await expect(next(page)).toBeDisabled();
  await expect(previous(page)).toBeFocused();
});

// Presses handled in one task still see the state of the last render: the next page is asked for once.
for (const how of ['clicks', 'ArrowRight keydowns'] as const) {
  test(`${how} in one task at the last loaded document ask for the next page once`, async ({ page }) => {
    await login(page, undefined, '/browse/alpha-deep?sel=many-49');
    const second: string[] = [];
    page.on('request', (r) => {
      if (/\/nodes\/alpha-deep\/children\?.*skipCount=50/.test(r.url())) second.push(r.url());
    });
    await viewButton(page).click();
    await expect(caption(page).locator('.preview-count')).toHaveText('50 / 60', SLOW);
    await next(page).focus();
    await next(page).evaluate((button, kind) => {
      for (let i = 0; i < (kind === 'clicks' ? 5 : 4); i++) {
        if (kind === 'clicks') button.click();
        else button.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
      }
    }, how === 'clicks' ? 'clicks' : 'keys');
    await expect(caption(page).locator('.preview-count')).toHaveText('51 / 60', SLOW);
    await expect(page).toHaveURL(/sel=many-50$/);
    // Give a late second request time to show.
    await page.waitForTimeout(500);
    expect(second).toHaveLength(1);
    await expect(caption(page).locator('.preview-count')).toHaveText('51 / 60');
  });
}

// Focus must stay inside the view whatever the slide does: the key handler lives there.
const focusInView = (page: Page) => expect(view(page).locator(':focus')).toHaveCount(1);

test('focus on the image stays in the view over moves and over a slide that is preparing, ready or unavailable', async ({ page }) => {
  const blob = file('blob', 'a-blob.bin', 'lib', { mime: 'application/octet-stream', size: 10, version: '1.0' });
  await open(page, '/', { expired: false, extraNodes: [blob] });
  const open_ = view(page).locator('.preview-open');
  // a-blob.bin has no preview: its button takes the focus all the same.
  await expect(view(page).locator('.preview-note')).toContainText('No preview available', SLOW);
  await open_.focus();
  const at = (n: number) => expect(caption(page).locator('.preview-count')).toHaveText(`${n} / 6`);
  // budget.xlsx: preparing at first (its rendition is asked for), then ready, with the focus on the same button.
  await page.keyboard.press('ArrowRight');
  await at(2);
  await focusInView(page);
  await expect(open_).toBeFocused();
  await expect(view(page).locator('.preview-note')).toContainText('Preparing preview');
  await expect(image(page)).toHaveJSProperty('naturalWidth', 1, SLOW);
  await expect(open_).toBeFocused();
  // Three more in a row, each a preparing slide at first.
  for (const n of [3, 4, 5]) {
    await page.keyboard.press('ArrowRight');
    await at(n);
    await focusInView(page);
    await expect(open_).toBeFocused();
  }
  // And back through ready ones to the one without a preview.
  for (const n of [4, 3, 2, 1]) {
    await page.keyboard.press('ArrowLeft');
    await at(n);
    await expect(open_).toBeFocused();
  }
  await expect(view(page).locator('.preview-note')).toContainText('No preview available', SLOW);
  await expect(open_).toBeFocused();
});

test('while this view is shown, Select all counts the folders only and no document is checked', async ({ page }) => {
  const bar = page.getByRole('group', { name: 'Actions for the checked items' });
  const folderCheck = (name: string) =>
    page.getByRole('main').locator('.folder-grid > li').filter({ has: page.getByRole('link', { name, exact: true }) }).locator('label.check');
  await open(page);
  await folderCheck('Alpha').click();
  await expect(bar).toContainText('1 selected');
  await bar.getByRole('button', { name: 'Select all 3' }).click();
  await expect(bar).toContainText('3 selected');
  await expect(page.getByRole('main').getByRole('status').filter({ hasText: '3 selected' })).toHaveCount(1);
  // The toolbar, and with it the view switch, is gone while anything is checked.
  await expect(viewButton(page)).toHaveCount(0);
  await bar.getByRole('button', { name: 'Clear selection' }).click();
  await page.getByRole('button', { name: 'List view' }).click();
  await folderCheck('Alpha').click();
  await bar.getByRole('button', { name: 'Select all 8' }).click();
  await expect(bar).toContainText('8 selected');
});

test('presses before the re-render add up, also on a slow CPU', async ({ page }) => {
  await open(page);
  await expect(caption(page).locator('.preview-count')).toHaveText('1 / 5');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const at = (n: number) => expect(caption(page).locator('.preview-count')).toHaveText(`${n} / 5`, SLOW);
  // No waiting in between: the second and third press come before the page has shown the first.
  await next(page).click();
  await next(page).click();
  await next(page).click();
  await at(4);
  await expect(page).toHaveURL(/sel=photo$/);
  await next(page).focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
  await at(1);
  await expect(page).toHaveURL(/sel=budget$/);
  // Presses in one task, before React can render at all, stop at the end.
  await next(page).evaluate((button) => {
    for (let i = 0; i < 9; i++) button.click();
  });
  await at(5);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
});

test('deleting the shown document shows and selects the one that takes its place, the new last one for the last', async ({ page }) => {
  await open(page);
  const remove = async (name: string) => {
    await caption(page).getByRole('button', { name: `More actions for ${name}` }).click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
  };
  await next(page).click();
  await expect(caption(page)).toContainText('deck.pptx');
  await remove('deck.pptx');
  await expect(caption(page).locator('.preview-count')).toHaveText('2 / 4');
  await expect(caption(page)).toContainText('minutes.docx');
  // The focus is in the view, on the replacement's menu button, so the arrow keys work without a click.
  await expect(caption(page).getByRole('button', { name: 'More actions for minutes.docx' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(caption(page).locator('.preview-count')).toHaveText('3 / 4');
  await page.keyboard.press('ArrowLeft');
  await expect(caption(page).locator('.preview-count')).toHaveText('2 / 4');
  // The details panel and the URL follow the one that took the place.
  await expect(page).toHaveURL(/sel=minutes$/);
  await expect(details(page).locator('h3')).toHaveText('minutes.docx');
  // minutes.docx is locked and cannot be deleted: go on to photo.png (3 / 4), the one before the last.
  await next(page).click();
  await expect(caption(page).locator('.preview-count')).toHaveText('3 / 4');
  await remove('photo.png');
  await expect(caption(page)).toContainText('report.pdf');
  await expect(page).toHaveURL(/sel=report$/);
  await expect(details(page).locator('h3')).toHaveText('report.pdf');
  await expect(caption(page).locator('.preview-count')).toHaveText('3 / 3');

  // A document that comes in before the shown one does not change which one is shown.
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('main').getByRole('button', { name: /^Upload$/ }).click();
  await (await chooser).setFiles([{ name: 'aaa-new.txt', mimeType: 'text/plain', buffer: Buffer.alloc(12, 'a') }]);
  await expect(caption(page).locator('.preview-count')).toHaveText('4 / 4', SLOW);
  await expect(caption(page)).toContainText('report.pdf');
  await expect(page).toHaveURL(/sel=report$/);

  // The last one deleted: the new last one is shown and selected.
  await remove('report.pdf');
  await expect(caption(page).locator('.preview-count')).toHaveText('3 / 3');
  await expect(caption(page)).toContainText('minutes.docx');
  await expect(page).toHaveURL(/sel=minutes$/);
  await expect(details(page).locator('h3')).toHaveText('minutes.docx');
});

test('opening another folder starts at its first document, not at the remembered position', async ({ page }) => {
  // Alpha is visited first, so that it is cached when it is opened again: the view must be reset by its `key`,
  // not by the loading state of a folder that is not there yet.
  await open(page);
  const alpha = page.getByRole('main').getByRole('region', { name: /^Folders/ }).getByRole('link', { name: 'Alpha', exact: true });
  await alpha.click();
  await expect(caption(page).locator('.preview-count')).toHaveText('1 / 1');
  await page.goBack();
  await expect(caption(page).locator('.preview-count')).toHaveText('1 / 5');
  await next(page).click();
  await next(page).click();
  await expect(caption(page).locator('.preview-count')).toHaveText('3 / 5');
  await alpha.click();
  await expect(page).toHaveURL(/\/browse\/alpha$/);
  await expect(caption(page).locator('.preview-count')).toHaveText('1 / 1');
  await expect(caption(page)).toContainText('notes.txt');
  // A view that kept its position would write `?sel=` for the document it then finds at that place, a moment later.
  await page.waitForTimeout(300);
  await expect(page).toHaveURL(/\/browse\/alpha$/);
  await expect(details(page).locator('h3')).toHaveText('Alpha');
});

for (const language of ['en', 'sv'] as const) {
  test(`axe, ${language}`, async ({ page }) => {
    await open(page);
    if (language === 'sv') await setLanguage(page, 'Svenska');
    await expect(page.locator('html')).toHaveAttribute('lang', language);
    await expect(image(page)).toHaveJSProperty('naturalWidth', 1, SLOW);
    await expect(view(page)).toHaveAccessibleName(language === 'sv' ? 'Stor förhandsvisning' : 'Large preview');
    await expect(next(page)).toHaveAccessibleName(language === 'sv' ? 'Nästa dokument' : 'Next document');
    await next(page).click();
    await expect(view(page).getByRole('status')).toHaveText(language === 'sv' ? 'Dokument 2 av 5' : 'Document 2 of 5');
    await expect(image(page)).toHaveJSProperty('naturalWidth', 1, SLOW);
    expect((await axe(page)).violations).toEqual([]);
  });
}

test('the unavailable state has no axe violations', async ({ page }) => {
  const blob = file('blob', 'a-blob.bin', 'lib', { mime: 'application/octet-stream', size: 10, version: '1.0' });
  await open(page, '/', { expired: false, extraNodes: [blob] });
  await expect(view(page).locator('.preview-note')).toContainText('No preview available', SLOW);
  expect((await axe(page)).violations).toEqual([]);
});

test.describe('mobile', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('touch targets, no overflow, axe', async ({ page }) => {
    await login(page, undefined, '/browse/lib');
    await viewButton(page).click();
    await expect(image(page)).toHaveJSProperty('naturalWidth', 1, SLOW);
    // On a phone the details button stands in for the ⋯ menu, as in the grid.
    await expect(caption(page).getByRole('button', { name: /^Details for budget\.xlsx$/ })).toBeVisible();
    await checkView(page);

    // The buttons stay inside the panel, the image is fully visible in it.
    const panel = (await view(page).locator('.preview-panel').boundingBox())!;
    for (const button of [previous(page), next(page)]) {
      const box = (await button.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(panel.x);
      expect(box.x + box.width).toBeLessThanOrEqual(panel.x + panel.width);
    }
    const picture = (await image(page).boundingBox())!;
    expect(picture.x).toBeGreaterThanOrEqual(panel.x);
    expect(picture.x + picture.width).toBeLessThanOrEqual(panel.x + panel.width);
    expect(picture.y + picture.height).toBeLessThanOrEqual(panel.y + panel.height);

    await next(page).tap();
    await expect(page).toHaveURL(/sel=deck$/);
    await expect(caption(page)).toContainText('deck.pptx');
  });
});
