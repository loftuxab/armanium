import { expect, test, type Page } from '@playwright/test';
import { pdf } from './fixtures/make-fixtures.mjs';
import { axe, BIG_PDF, contentReads, fulfillPdf, login, setLanguage } from './helpers';

test.use({ timezoneId: 'UTC', locale: 'en-US' });

const details = (page: Page) => page.getByRole('complementary');
const preview = (page: Page) => page.getByRole('region', { name: /^(Preview|Förhandsvisning)$/ });
const pdfPage = (page: Page, n: number) => page.locator(`.pdfViewer .page[data-page-number="${n}"]`);
const canvas = (page: Page, n = 1) => pdfPage(page, n).locator('canvas').first();
const canvasWidth = (page: Page) => canvas(page).evaluate((c) => c.getBoundingClientRect().width);
const pageInput = (page: Page) => page.getByRole('textbox', { name: 'Page' });

async function expectPdfShown(page: Page) {
  await expect(preview(page).getByText('of 3')).toBeVisible();
  await expect(canvas(page)).toBeVisible();
  expect(await canvasWidth(page)).toBeGreaterThan(100);
  expect(await canvas(page).evaluate((c: HTMLCanvasElement) => c.width * c.height)).toBeGreaterThan(0);
}

test('a PDF opens with breadcrumb, heading, title, preview and details', async ({ page }) => {
  const reads = contentReads(page);
  await login(page, undefined, '/document/report');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1 })).toHaveText('report.pdf');
  await expect(page).toHaveTitle(/^report\.pdf – /);
  const crumbs = main.getByRole('navigation', { name: 'Breadcrumb' });
  await expect(crumbs.getByRole('link', { name: 'Demo Site' })).toHaveAttribute('href', /\/browse\/lib$/);
  await expect(crumbs.locator('[aria-current="page"]')).toHaveText('report.pdf');
  await expect(main.getByRole('link', { name: 'Show in folder' })).toHaveAttribute('href', /\/browse\/lib\?sel=report$/);

  await expectPdfShown(page);
  await expect(page.locator('.textLayer').first()).toContainText('Fixture page 1');
  // pdf.js reads the content with the ticket in the header, never in the address.
  const pdfReads = reads.filter((r) => r.path.endsWith('/nodes/report/content'));
  expect(pdfReads.length).toBeGreaterThan(0);
  expect(pdfReads.every((r) => r.header && !r.inUrl)).toBe(true);

  // The right panel: header, favourite, actions without View, details.
  const panel = details(page);
  await expect(panel.getByRole('heading', { level: 3 })).toHaveText('report.pdf');
  await expect(panel.getByRole('button', { name: 'Favourite', exact: true })).toBeVisible();
  await expect(panel.getByRole('list', { name: 'Document actions' }).getByRole('link')).toHaveCount(0);
  await expect(panel.getByText('Annual report')).toBeVisible();
  await expect(panel.getByText('application/pdf')).toBeVisible();

  await main.getByRole('link', { name: 'Show in folder' }).click();
  await expect(page).toHaveURL(/\/browse\/lib\?sel=report$/);
  await expect(details(page).getByRole('heading', { level: 3 })).toHaveText('report.pdf');
});

test('opening a document from the list moves focus to its heading', async ({ page }) => {
  await login(page, undefined, '/browse/lib?sel=report');
  await details(page).getByRole('link', { name: 'View', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'report.pdf' })).toBeFocused();
});

test('next, previous and a typed page number scroll to that page', async ({ page }) => {
  await login(page, undefined, '/document/report');
  await expectPdfShown(page);
  const prev = page.getByRole('button', { name: 'Previous page' });
  const next = page.getByRole('button', { name: 'Next page' });
  await expect(pageInput(page)).toHaveValue('1');
  await expect(prev).toHaveAttribute('aria-disabled', 'true');

  await next.click();
  await expect(pageInput(page)).toHaveValue('2');
  // Page 2 starts at the top of the page area (without the left panel a page is taller than the area).
  const offsetFromTop = (n: number) =>
    pdfPage(page, n).evaluate((p) => Math.abs(p.getBoundingClientRect().top - p.closest('.pdf-container')!.getBoundingClientRect().top));
  await expect.poll(() => offsetFromTop(2)).toBeLessThan(20);
  await prev.click();
  await expect(pageInput(page)).toHaveValue('1');

  await pageInput(page).fill('3');
  await pageInput(page).press('Enter');
  await expect.poll(() => offsetFromTop(3)).toBeLessThan(20);
  await expect(pageInput(page)).toHaveValue('3');
  await expect(next).toHaveAttribute('aria-disabled', 'true');
  await expect(canvas(page, 3)).toBeVisible();

  // Out of range: the field goes back to the current page.
  await pageInput(page).fill('9');
  await pageInput(page).press('Enter');
  await expect(pageInput(page)).toHaveValue('3');

  // Scrolling moves the current page.
  await page.locator('.pdf-container').evaluate((c) => (c.scrollTop = 0));
  await expect(pageInput(page)).toHaveValue('1');
});

test('zoom in, out and fit width change the page size', async ({ page }) => {
  await login(page, undefined, '/document/report');
  await expectPdfShown(page);
  const fit = await canvasWidth(page);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect.poll(() => canvasWidth(page)).toBeGreaterThan(fit + 10);
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await expect.poll(() => canvasWidth(page)).toBeLessThan(fit - 10);
  await page.getByRole('button', { name: 'Fit width' }).click();
  await expect.poll(() => canvasWidth(page)).toBeCloseTo(fit, 0);
});

test('a page or zoom change is said in a live region, nothing while the PDF opens; focus stays on the button', async ({ page }) => {
  await login(page, undefined, '/document/report');
  await expectPdfShown(page);
  const toolbar = page.getByRole('group', { name: 'Page and zoom' });
  const said = toolbar.getByRole('status');
  const zoom = toolbar.locator('.pdf-zoom');
  // Fitted to the width by now, which nobody asked for: nothing is said.
  await expect(said).toHaveText(['', '']);
  const next = page.getByRole('button', { name: 'Next page' });
  await next.click();
  await expect(said).toHaveText(['Page 2', '']);
  await expect(next).toBeFocused();
  const before = await zoom.textContent();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(zoom).not.toHaveText(before!);
  await expect(said).toHaveText(['Page 2', (await zoom.textContent())!]);
});

test('the page area is focusable and scrolls with the keyboard', async ({ page }) => {
  await login(page, undefined, '/document/report');
  await expectPdfShown(page);
  const pages = page.getByRole('region', { name: 'Document pages' });
  await pages.focus();
  await page.keyboard.press('End');
  await expect.poll(() => pages.evaluate((c) => c.scrollTop)).toBeGreaterThan(0);
  await expect(pageInput(page)).toHaveValue('3');
});

test('an image is shown with its name as alt text', async ({ page }) => {
  await login(page, undefined, '/document/photo');
  const img = preview(page).getByRole('img', { name: 'photo.png' });
  await expect(img).toHaveAttribute('src', /^blob:/);
  await expect(img).toHaveJSProperty('naturalWidth', 4);
});

test('an Office document is previewed through its pdf rendition', async ({ page }) => {
  const reads = contentReads(page);
  const created = page.waitForRequest((r) => r.method() === 'POST' && r.url().includes('/nodes/minutes/renditions'));
  await login(page, undefined, '/document/minutes');
  await expect(preview(page).getByRole('status')).toHaveText('Preparing preview…');
  expect((await created).postDataJSON()).toEqual({ id: 'pdf' });
  await expectPdfShown(page);
  await expect(canvas(page)).toBeVisible();
  const pdfReads = reads.filter((r) => r.path.endsWith('/nodes/minutes/renditions/pdf/content'));
  expect(pdfReads.length).toBeGreaterThan(0);
  expect(pdfReads.every((r) => r.header && !r.inUrl)).toBe(true);
});

test('without a rendition: a message and a Download button', async ({ page }) => {
  await login(page, undefined, '/document/budget');
  const message = preview(page).getByRole('status');
  await expect(message).toContainText('No preview available');
  const download = page.waitForEvent('download');
  await message.getByRole('button', { name: 'Download', exact: true }).click();
  expect((await download).suggestedFilename()).toBe('budget.xlsx');
});

test('a PDF that cannot be loaded shows an error', async ({ page }) => {
  await login(page);
  await page.route(/\/nodes\/report\/content/, (route) => route.fulfill({ status: 200, contentType: 'application/pdf', body: 'not a pdf' }));
  await page.goto('/document/report');
  await expect(preview(page).getByRole('alert')).toContainText('The document could not be loaded.');
});

test('a folder id redirects to browse; an unknown id is not found', async ({ page }) => {
  await login(page, undefined, '/document/alpha');
  await expect(page).toHaveURL(/\/browse\/alpha$/);
  await page.goto('/document/gone');
  await expect(page.getByRole('alert')).toContainText('Not found or no access');
  await expect(page.getByRole('alert')).toContainText('This document does not exist');
});

for (const language of ['en', 'sv'] as const) {
  test.describe(`axe, ${language}`, () => {
    const prepare = async (page: Page, path: string) => {
      await login(page, undefined, path);
      if (language === 'sv') await setLanguage(page, 'Svenska');
      await expect(page.locator('html')).toHaveAttribute('lang', language);
    };
    const clean = async (page: Page) => expect((await axe(page)).violations).toEqual([]);

    test('PDF view', async ({ page }) => {
      await prepare(page, '/document/report');
      await expect(preview(page).getByText(language === 'sv' ? 'av 3' : 'of 3')).toBeVisible();
      await expect(page.locator('.textLayer').first()).toContainText('Fixture page 1');
      await clean(page);
    });
    test('image view', async ({ page }) => {
      await prepare(page, '/document/photo');
      await expect(preview(page).getByRole('img')).toBeVisible();
      await clean(page);
    });
    test('no preview available', async ({ page }) => {
      await prepare(page, '/document/budget');
      await expect(preview(page).getByRole('button', { name: /^(Download|Ladda ner)$/ })).toBeVisible();
      await clean(page);
    });
  });
}

test('pdf.js page labels follow the UI language, also after a switch', async ({ page }) => {
  await login(page, undefined, '/document/report');
  await expectPdfShown(page);
  await expect(page.getByRole('region', { name: 'Page 1', exact: true })).toBeVisible();
  await setLanguage(page, 'Svenska');
  await expect(page.getByRole('region', { name: 'Sida 1', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Sida 3', exact: true })).toBeAttached();
  await expect(page.getByRole('region', { name: /^Page \d/ })).toHaveCount(0);
  // A fresh load in Swedish.
  await page.reload();
  await expect(page.getByRole('region', { name: 'Sida 2', exact: true })).toBeAttached();
  await expect(page.getByRole('region', { name: /^Page \d/ })).toHaveCount(0);
});

test('the PDF viewer has one tab stop for its pages; the text stays selectable', async ({ page }) => {
  await login(page, undefined, '/document/report');
  await expectPdfShown(page);
  await expect(page.locator('.textLayer').first()).toContainText('Fixture page 1');
  await page.locator('.pdf-container').evaluate((c) => (c.scrollTop = c.scrollHeight));
  await expect(page.locator('.textLayer').nth(2)).toContainText('Fixture page 3');
  // Tab from the last toolbar control: the pages region, then out of the viewer.
  await page.getByRole('button', { name: 'Fit width' }).focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('region', { name: 'Document pages' })).toBeFocused();
  await page.keyboard.press('Tab');
  const outside = await page.evaluate(() => !document.activeElement?.closest('.pdf-viewer'));
  expect(outside).toBe(true);
  // pdf.js also adds hidden (so unfocusable) annotation editor layers with tabindex 0.
  await expect(page.locator('.pdf-viewer [tabindex="0"]:not([hidden])')).toHaveCount(1);
  await expect(page.locator('.textLayer[tabindex]')).toHaveCount(0);
  // Text can still be selected.
  const selected = await page.locator('.textLayer').first().evaluate((layer) => {
    const range = document.createRange();
    range.selectNodeContents(layer);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
    return getSelection()!.toString();
  });
  expect(selected).toContain('Fixture page 1');
});

test('switching documents while a PDF loads or renders raises no error and never shows the old one', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  // Delay every message from the pdf.js worker, so leaving the page reliably lands mid-load and mid-render.
  await page.addInitScript(() => {
    const w = window as unknown as { Worker: typeof Worker; workerDelay: number };
    w.workerDelay = 250;
    w.Worker = class extends w.Worker {
      addEventListener(type: string, fn: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) {
        if (type !== 'message' || typeof fn !== 'function') return super.addEventListener(type, fn, options);
        super.addEventListener(type, (e) => setTimeout(() => fn.call(this, e), w.workerDelay), options);
      }
    };
  });
  await login(page, undefined, '/browse/lib');
  const open = (name: RegExp) => page.getByRole('row', { name }).dblclick();
  const h1 = page.getByRole('heading', { level: 1 });

  await open(/report\.pdf/); // left right after the document opened, while the viewer initialises
  await expect(preview(page).getByText('of 3')).toBeVisible();
  await page.goBack();
  await open(/report\.pdf/); // left while the first page renders
  await expect(pdfPage(page, 1)).toBeAttached();
  await page.goBack();
  await open(/report\.pdf/); // left while loading
  await page.goBack();
  await expect(h1).toHaveText('Demo Site');

  await page.evaluate(() => ((window as unknown as { workerDelay: number }).workerDelay = 0));
  await open(/minutes\.docx/);
  await expect(h1).toHaveText('minutes.docx');
  await expectPdfShown(page);
  await expect(page.locator('.pdfViewer .page')).toHaveCount(3);
  await page.waitForTimeout(1000); // late worker replies of the abandoned documents
  expect(errors).toEqual([]);
});

// Requests after the first `answered` ones are never answered: none at all, or the load stops half way.
for (const answered of [0, 5]) {
  test(`leaving a PDF whose requests stop being answered (after ${answered}) terminates the worker without an error`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => {
      const w = window as unknown as { Worker: typeof Worker; workers: number };
      w.workers = 0; // created and not terminated
      w.Worker = class extends w.Worker {
        constructor(...args: ConstructorParameters<typeof Worker>) {
          super(...args);
          w.workers++;
        }
        terminate() {
          w.workers--;
          super.terminate();
        }
      };
    });
    const workers = () => page.evaluate(() => (window as unknown as { workers: number }).workers);
    await login(page, { expired: false, pdf: BIG_PDF }, '/browse/lib');
    let requests = 0;
    await page.route(/\/nodes\/report\/content/, (route) => (++requests <= answered ? fulfillPdf(route, BIG_PDF) : undefined));
    await page.getByRole('row', { name: /report\.pdf/ }).dblclick();
    await expect.poll(workers).toBeGreaterThan(0);
    await expect.poll(() => requests).toBeGreaterThan(answered); // the stalled request has been made
    await page.goBack();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Demo Site');
    // The viewer waits a few seconds for the pending work, then terminates the worker anyway.
    await expect.poll(workers, { timeout: 8000 }).toBe(0);
    await page.waitForTimeout(500); // errors of the termination surface a moment later
    expect(errors).toEqual([]);
  });
}

test('leaving or replacing a large PDF at any point of loading or rendering raises no error and never shows the old one', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // The mock answers 404 for thumbnails and the missing rendition of budget.xlsx.
  page.on('console', (m) => m.type() === 'error' && !m.text().startsWith('Failed to load resource') && errors.push(m.text()));
  await page.addInitScript(() => {
    const w = window as unknown as { Worker: typeof Worker; workerDelay: number };
    w.workerDelay = 0;
    w.Worker = class extends w.Worker {
      addEventListener(type: string, fn: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) {
        if (type !== 'message' || typeof fn !== 'function') return super.addEventListener(type, fn, options);
        super.addEventListener(type, (e) => (w.workerDelay ? setTimeout(() => fn.call(this, e), w.workerDelay) : fn.call(this, e)), options);
      }
    };
  });
  const workerDelay = (ms: number) => page.evaluate((v) => ((window as unknown as { workerDelay: number }).workerDelay = v), ms);
  await login(page, { expired: false, pdf: BIG_PDF }, '/browse/lib');

  // The rendition of minutes.docx is another, shorter document, so a stale one shows as the wrong page count.
  const MINUTES = pdf(40, 500);
  let holdRanges = false;
  const held: (() => void)[] = [];
  const ranges: string[] = [];
  await page.route(/\/nodes\/(report\/content|minutes\/renditions\/pdf\/content)/, async (route) => {
    if (route.request().headers().range) {
      ranges.push(route.request().url());
      if (holdRanges) await new Promise<void>((resolve) => held.push(resolve));
    }
    if (route.request().url().includes('/minutes/')) return fulfillPdf(route, MINUTES);
    return route.fallback();
  });
  const release = () => {
    holdRanges = false;
    held.splice(0).forEach((resolve) => resolve());
  };
  // Client-side navigation, as by a link.
  const go = (id: string) =>
    page.evaluate((path) => {
      history.pushState({}, '', path);
      dispatchEvent(new PopStateEvent('popstate'));
    }, `/document/${id}`);
  const h1 = page.getByRole('heading', { level: 1 });
  const away = async (id = 'photo') => {
    await go(id);
    await expect(h1).toHaveText(id === 'photo' ? 'photo.png' : id === 'budget' ? 'budget.xlsx' : /./);
  };

  // Rendition of minutes.docx is made first, so later visits find it ready.
  await go('minutes');
  await expect(preview(page).getByText('of 40')).toBeVisible();
  await away();

  for (let round = 0; round < 2; round++) {
    // 1. Left at once: the loading task has not reached the worker yet.
    await go('report');
    await away();
    // 2. Left while the worker loads the document with range requests (they are held).
    holdRanges = true;
    await go('report');
    await expect.poll(() => held.length).toBeGreaterThan(0);
    await away('budget');
    release();
    // 3. Left while the first page is fetched (the worker answers late).
    await workerDelay(150);
    await go('report');
    await expect(preview(page).getByText('of 60')).toBeVisible();
    await away();
    // 4. Replaced by another PDF while page 1, its text layer and annotations are under way.
    await go('report');
    await expect(pdfPage(page, 1).locator('canvas')).toBeAttached();
    await go('minutes');
    await expect(preview(page).getByText('of 40')).toBeVisible();
    // 5. Replaced while later pages are fetched and rendered lazily.
    await page.locator('.pdf-container').evaluate((c) => (c.scrollTop = c.scrollHeight / 2));
    await page.waitForTimeout(100);
    await go('report');
    await expect(preview(page).getByText('of 60')).toBeVisible();
    await page.locator('.pdf-container').evaluate((c) => (c.scrollTop = c.scrollHeight / 3));
    await page.waitForTimeout(50);
    await away();
    // 6. Left while the worker still has requests of the viewer (no delay: they are many and quick).
    await workerDelay(0);
    await go('minutes');
    await expect(pdfPage(page, 1).locator('canvas')).toBeAttached();
    await page.locator('.pdf-container').evaluate((c) => (c.scrollTop = c.scrollHeight));
    await away('budget');
  }

  // 7. The language changes while a page renders (the viewer re-translates), then the document is left.
  await workerDelay(150);
  await go('report');
  await expect(pdfPage(page, 1)).toBeAttached();
  await setLanguage(page, 'Svenska');
  await away();
  await setLanguage(page, 'English');

  await workerDelay(0);
  await go('report');
  await expect(h1).toHaveText('report.pdf');
  await expect(preview(page).getByText('of 60')).toBeVisible();
  await expect(page.locator('.textLayer').first()).toContainText('Fixture page 1');
  expect(ranges.length).toBeGreaterThan(0); // the document really was loaded in ranges
  await page.waitForTimeout(2000); // late worker replies of the abandoned documents
  await expect(page.locator('.pdf-viewer')).toHaveCount(1);
  await expect(page.locator('.pdfViewer .page')).toHaveCount(60);
  await expect(preview(page).getByText('of 60')).toBeVisible();
  expect(errors).toEqual([]);
});

test('the document route has no left panel and shows the site in the header', async ({ page }) => {
  await login(page, undefined, '/document/report');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('report.pdf');
  await expect(page.getByRole('navigation', { name: 'Browse' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Browse$/ })).toHaveCount(0);
  await expect(page.getByText('Nothing selected.')).toHaveCount(0);
  const banner = page.getByRole('banner');
  await expect(banner).toContainText('Demo Site');
  await expect(banner).toContainText('A sample site');
  await expect(details(page).getByRole('heading', { level: 3 })).toHaveText('report.pdf');
  expect((await axe(page)).violations).toEqual([]);
});

test('an unavailable rendition is checked again when the document is opened again', async ({ page }) => {
  let checks = 0;
  page.on('request', (r) => r.url().includes('/nodes/budget/renditions/pdf') && checks++);
  await login(page, undefined, '/browse/lib');
  await page.getByRole('row', { name: /budget\.xlsx/ }).dblclick();
  await expect(preview(page).getByRole('status')).toContainText('No preview available');
  const first = checks;
  expect(first).toBeGreaterThan(0);
  await page.goBack();
  await page.getByRole('row', { name: /budget\.xlsx/ }).dblclick();
  await expect(preview(page).getByRole('status')).toContainText('No preview available');
  await expect.poll(() => checks).toBeGreaterThan(first);
  // A ready rendition is reused.
  await page.goBack();
  await page.getByRole('row', { name: /minutes\.docx/ }).dblclick();
  await expectPdfShown(page);
  let minutesChecks = 0;
  page.on('request', (r) => r.url().endsWith('/nodes/minutes/renditions/pdf') && minutesChecks++);
  await page.goBack();
  await page.getByRole('row', { name: /minutes\.docx/ }).dblclick();
  await expectPdfShown(page);
  expect(minutesChecks).toBe(0);
});

// pdf.js's pdf_viewer.css is unlayered and styles any `.dialog` (font, padding, border, light-dark() colours), so it
// beats the app's layered rules whatever their specificity; the app's dialog has its own class.
test('a dialog looks the same on a page where the PDF viewer has loaded its stylesheet, also in a dark colour scheme', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  const look = async (path: string, viewer: boolean) => {
    await page.goto(path);
    // The viewer's stylesheet comes with its chunk: the dialog is opened only once a page is drawn.
    if (viewer) await expectPdfShown(page);
    await details(page).getByRole('tab', { name: 'Versions' }).click();
    await page.getByRole('list', { name: 'Version history' }).getByRole('button', { name: 'Delete version 1.1' }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toBeVisible();
    const dialogLook = await dialog.evaluate((el) => {
      const s = getComputedStyle(el);
      return Object.fromEntries(
        ['fontFamily', 'fontSize', 'lineHeight', 'color', 'backgroundColor', 'padding', 'borderTopWidth', 'borderTopStyle', 'borderRadius', 'boxShadow'].map((k) => [k, s[k as 'color']]),
      );
    });
    // pdf.js's unlayered `:root { color-scheme: light dark }` must not win: the app has no dark theme, so native controls stay light.
    const native = await page.evaluate(() => {
      const button = document.body.appendChild(document.createElement('button'));
      const s = getComputedStyle(button);
      const look = { colorScheme: getComputedStyle(document.documentElement).colorScheme, buttonColor: s.color, buttonBackground: s.backgroundColor };
      button.remove();
      return look;
    });
    return { ...dialogLook, ...native };
  };
  await login(page, undefined, '/document/report');
  const withViewer = await look('/document/report', true);
  expect(await page.evaluate(() => [...document.styleSheets].some((sheet) => [...sheet.cssRules].some((r) => 'selectorText' in r && r.selectorText === '.dialog')))).toBe(true);
  // A page that never loads the viewer.
  const without = await look('/browse/lib?sel=report', false);
  expect(withViewer).toEqual(without);
  expect(withViewer).toMatchObject({ padding: '20px 22px', borderTopStyle: 'none', backgroundColor: 'rgba(0, 0, 0, 0)', colorScheme: 'light only', buttonColor: 'rgb(0, 0, 0)' });
});
