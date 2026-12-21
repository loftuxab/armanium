import { expect, test, type Page } from './test';
import { axe, dir, login, type MockState, setLanguage } from './helpers';

// Descriptions are markdown: the folder page heading and description, the list tooltips, the Properties tab.
const main = (page: Page) => page.getByRole('main');
const heading = (page: Page) => main(page).getByRole('heading', { level: 1 });
const description = (page: Page) => main(page).locator('.page-description');
const tooltip = (page: Page) => page.getByRole('tooltip');
/** What the tooltip shows (its markdown); the trigger's accessible description is plain text. */
const shown = (page: Page) => tooltip(page).locator('.markdown');
const folderCard = (page: Page, name: string) => main(page).getByRole('region', { name: /^(Folders|Mappar)/ }).getByRole('link', { name });
const row = (page: Page, name: string) => main(page).locator('table.doc-table').getByRole('row', { name: new RegExp(name.replace('.', '\\.')) });

const ATTACK = '<script>window.pwned=1</script>\n\n<img src=x onerror="window.pwned=1"> [click me](javascript:window.pwned=1) ![tracker](https://example.com/t.png)';
const MARKDOWN = `# Goals\n\nSome **bold** text and [the plan](https://example.com/plan).\n\n- first\n- second\n\n${ATTACK}`;
const LONG = Array.from({ length: 20 }, (_, i) => `Line ${i + 1} of a long description.`).join('\n\n');

const state = (): MockState => ({
  expired: false,
  extraNodes: [
    { ...dir('plans', 'Plans', 'lib'), title: 'Plans for 2027', description: MARKDOWN },
    { ...dir('same', 'Same', 'lib'), title: 'Same', description: 'Short.' },
    { ...dir('long', 'Long', 'lib'), description: LONG },
  ],
});

test.describe('folder page', () => {
  test('the heading is "name (title)", the description is markdown under it; the tab title stays the name', async ({ page }) => {
    await login(page, state(), '/browse/plans');
    await expect(heading(page)).toHaveText('Plans (Plans for 2027)');
    await expect(page).toHaveTitle(/^Plans – /);
    await expect(description(page).locator('strong')).toHaveText('bold');
    await expect(description(page).getByRole('listitem')).toHaveText(['first', 'second']);
    const link = description(page).getByRole('link', { name: 'the plan' });
    await expect(link).toHaveAttribute('href', 'https://example.com/plan');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    // The description's heading does not join the page outline.
    await expect(description(page).getByRole('heading')).toHaveCount(0);
    await expect(description(page).getByText('Goals')).toBeVisible();
  });

  test('an injection attempt in a description is shown as text and runs nothing', async ({ page }) => {
    await login(page, state(), '/browse/plans');
    await expect(heading(page)).toHaveText('Plans (Plans for 2027)');
    // Open, so the whole description is on screen.
    await description(page).getByRole('button', { name: 'Show more' }).click();
    await expect(description(page)).toContainText('<script>window.pwned=1</script>');
    await expect(description(page)).toContainText('<img src=x onerror="window.pwned=1">');
    await expect(description(page).locator('script, img')).toHaveCount(0);
    await expect(description(page).getByRole('link', { name: 'click me' })).toHaveCount(0);
    await expect(description(page).getByText('click me')).toBeVisible();
    // An image shows its alt text and is not loaded.
    await expect(description(page).getByText('tracker')).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { pwned?: number }).pwned)).toBeUndefined();
  });

  test('a title equal to the name is not repeated; no description, no block', async ({ page }) => {
    await login(page, state(), '/browse/same');
    await expect(heading(page)).toHaveText('Same');
    await expect(description(page)).toHaveText('Short.');
    await expect(description(page).getByRole('button')).toHaveCount(0);
    await page.goto('/browse/beta');
    await expect(heading(page)).toHaveText('Beta');
    await expect(description(page)).toHaveCount(0);
  });

  test('a long description is cut after about five lines; Show more / Show less toggle it', async ({ page }) => {
    await login(page, state(), '/browse/long');
    // Its own name: the sites list has a "Show more" too.
    const more = description(page).getByRole('button', { name: 'Show more of the description', exact: true });
    await expect(more).toHaveText('Show more');
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    const box = description(page).locator('.collapsible');
    const collapsed = (await box.boundingBox())!.height;
    expect(collapsed).toBeLessThan(150);
    await expect(description(page).getByText('Line 20 of a long description.')).not.toBeInViewport();
    await more.click();
    const less = description(page).getByRole('button', { name: 'Show less of the description', exact: true });
    await expect(less).toHaveAttribute('aria-expanded', 'true');
    await expect(less).toBeFocused();
    expect((await box.boundingBox())!.height).toBeGreaterThan(collapsed * 3);
    await less.click();
    await expect(more).toHaveAttribute('aria-expanded', 'false');
  });

  test('the site page shows the site description under the site title', async ({ page }) => {
    await login(page, state(), '/browse/lib');
    await expect(heading(page)).toHaveText('Demo Site');
    await expect(description(page)).toHaveText('A sample site');
  });
});

test.describe('tooltips in the lists', () => {
  test('a folder card shows its description as markdown on hover, links as text; it stays while hovered; it is the link description', async ({ page }) => {
    await login(page, state(), '/browse/lib');
    const card = folderCard(page, 'Plans');
    await card.hover();
    await expect(tooltip(page)).toBeVisible();
    await expect(shown(page).locator('strong')).toHaveText('bold');
    await expect(shown(page).locator('li')).toHaveText(['first', 'second']);
    await expect(shown(page)).toContainText('<script>window.pwned=1</script>');
    // Nothing in it can be focused or followed: the link is its text; no image, no script.
    await expect(shown(page).getByText('the plan')).toBeVisible();
    await expect(tooltip(page).locator('a, button, input, [tabindex], img, script')).toHaveCount(0);
    await expect(card).toHaveAccessibleDescription(/^Goals Some bold text and the plan\. first second <script>/);
    // Hoverable: the pointer may move onto it.
    await tooltip(page).hover();
    await page.waitForTimeout(700);
    await expect(tooltip(page)).toBeVisible();
    await heading(page).hover();
    await expect(tooltip(page)).toHaveCount(0);
    // A folder without a description has none.
    await folderCard(page, 'Alpha').hover();
    await page.waitForTimeout(800);
    await expect(tooltip(page)).toHaveCount(0);
  });

  test('keyboard focus shows it at once; Escape closes it and leaves focus where it was', async ({ page }) => {
    await login(page, state(), '/browse/lib');
    // Out of the way: a folder card under a resting pointer would show its own tooltip once this one closes.
    await page.mouse.move(0, 0);
    await folderCard(page, 'Long').focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(folderCard(page, 'Long')).toBeFocused();
    await expect(shown(page).locator('p').first()).toHaveText('Line 1 of a long description.');
    // Cut by height, at whole lines of markdown; the accessible description by length.
    const text = tooltip(page).locator('.tooltip-text');
    expect(await text.evaluate((el) => [el.scrollHeight > el.clientHeight, el.clientHeight <= 15 * 12 + 1])).toEqual([true, true]);
    // The cut is visible: the bottom edge fades out instead of ending in a sliced line.
    await expect(text).toHaveAttribute('data-cut', '');
    expect(await text.evaluate((el) => getComputedStyle(el).maskImage)).toContain('linear-gradient');
    await expect(folderCard(page, 'Long')).toHaveAccessibleDescription(/^Line 1 of a long description\. Line 2 .*…$/);
    await page.keyboard.press('Escape');
    await expect(tooltip(page)).toHaveCount(0);
    await expect(folderCard(page, 'Long')).toBeFocused();
    expect(page.url()).toMatch(/\/browse\/lib$/);
  });

  test('a document row: on hover and on keyboard focus, Escape closes it', async ({ page }) => {
    await login(page, state(), '/browse/lib');
    await row(page, 'report.pdf').hover();
    await expect(shown(page)).toHaveText('Draft for review');
    // Not cut: no fade.
    await expect(tooltip(page).locator('.tooltip-text')).not.toHaveAttribute('data-cut');
    await heading(page).hover();
    await expect(tooltip(page)).toHaveCount(0);
    // Out of the way: the list scrolls under a resting pointer, and a hovered folder card would show its own tooltip.
    await page.mouse.move(0, 0);
    // Arrow keys move focus to the row.
    await row(page, 'photo.png').focus();
    await page.keyboard.press('ArrowDown');
    await expect(row(page, 'report.pdf')).toBeFocused();
    await expect(shown(page)).toHaveText('Draft for review');
    await expect(row(page, 'report.pdf')).toHaveAccessibleDescription('Draft for review');
    await page.keyboard.press('Escape');
    await expect(tooltip(page)).toHaveCount(0);
    await expect(row(page, 'report.pdf')).toBeFocused();
  });

  test('Escape closes a tooltip opened by hover, while the pointer stays on the row or card', async ({ page }) => {
    await login(page, state(), '/browse/lib');
    await row(page, 'report.pdf').hover();
    await expect(shown(page)).toHaveText('Draft for review');
    await page.keyboard.press('Escape');
    await expect(tooltip(page)).toHaveCount(0);
    await page.waitForTimeout(700); // longer than the hover delay: it does not come back by itself
    await expect(tooltip(page)).toHaveCount(0);
    await folderCard(page, 'Plans').hover();
    await expect(tooltip(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tooltip(page)).toHaveCount(0);
  });

  test('a document card in the grid view', async ({ page }) => {
    await login(page, state(), '/browse/lib');
    await main(page).getByRole('radio', { name: 'Grid' }).or(main(page).getByRole('button', { name: 'Grid' })).click();
    const card = main(page).locator('.doc-grid').getByRole('row', { name: /report\.pdf/ });
    await card.hover();
    await expect(shown(page)).toHaveText('Draft for review');
  });
});

test('Properties tab: the description is rendered markdown; the form says markdown can be used', async ({ page }) => {
  await login(page, state(), '/browse/lib?sel=plans');
  const panel = page.getByRole('complementary').getByRole('tabpanel');
  const general = panel.getByRole('region', { name: 'General', exact: true });
  await expect(general.locator('dd strong')).toHaveText('bold');
  await expect(general.getByRole('link', { name: 'the plan' })).toHaveAttribute('href', 'https://example.com/plan');
  await expect(general.locator('script, img')).toHaveCount(0);
  await page.getByRole('complementary').getByRole('button', { name: 'Edit properties' }).click();
  const field = panel.getByRole('textbox', { name: 'Description (English version)' });
  await expect(field).toHaveValue(MARKDOWN);
  await expect(field).toHaveAccessibleDescription(/Markdown can be used/);
  await expect(panel.getByRole('textbox', { name: 'Title (English version)' })).toBeVisible();
});

for (const language of ['en', 'sv']) {
  test(`axe: folder page with description, tooltip open, expanded (${language})`, async ({ page }) => {
    await login(page, state(), '/browse/plans');
    if (language === 'sv') await setLanguage(page, 'Svenska');
    await description(page).getByRole('button', { name: language === 'sv' ? 'Visa mer av beskrivningen' : 'Show more of the description', exact: true }).click();
    expect((await axe(page)).violations).toEqual([]);
    await page.goto('/browse/lib');
    await folderCard(page, 'Plans').hover();
    await expect(tooltip(page)).toBeVisible();
    expect((await axe(page)).violations).toEqual([]);
  });
}
