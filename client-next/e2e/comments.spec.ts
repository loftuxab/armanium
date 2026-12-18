import { expect, test, type Page } from '@playwright/test';
import { axe, login, mockBackend, signIn, type MockState, setLanguage } from './helpers';

const details = (page: Page) => page.getByRole('complementary');
const notices = (page: Page) => page.getByRole('region', { name: /^(Notifications|Aviseringar)$/ });
const commentsTab = (page: Page) => details(page).getByRole('tab', { name: /^(Comments|Kommentarer)/ });
const list = (page: Page) => details(page).getByRole('list', { name: /^(Comments|Kommentarer)$/ });
const comments = (page: Page) => list(page).getByRole('listitem');
const addField = (page: Page) => details(page).getByRole('textbox', { name: /^(Add a comment|Skriv en kommentar)$/ });

const state = (extra: Partial<MockState> = {}): MockState => ({ expired: false, ...extra });
const writes = (s: MockState) => s.writes!.map((w) => `${w.method} ${w.path.replace('/repository/api/-default-/public/alfresco/versions/1', '')} ${w.body ?? ''}`.trim());

async function openComments(page: Page) {
  await commentsTab(page).click();
  await expect(commentsTab(page)).toHaveAttribute('aria-selected', 'true');
}

test.describe('comments', () => {
  test('listed newest first with author and date, as plain text; the count is on the tab; edit and delete per comment', async ({ page }) => {
    await login(page, state(), '/browse/lib?sel=report');
    await expect(commentsTab(page)).toHaveText('Comments (2)');
    await openComments(page);
    await expect(comments(page).locator('.comment-author')).toHaveText(['Administrator', 'Carl Creator']);
    await expect(comments(page).locator('.comment-text')).toHaveText(['Please check the figures.\nThanks', 'Looks good & ready\ndone']);
    // HTML from another client is never rendered as markup.
    await expect(list(page).locator('img, b')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { pwned?: number }).pwned)).toBeUndefined();
    // The repository's canEdit/canDelete: the own comment only.
    await expect(comments(page).nth(0).locator('button:not(.user-link)')).toHaveText(['Edit', 'Delete']);
    await expect(comments(page).nth(0).getByRole('button', { name: /^Edit the comment by Administrator, / })).toBeVisible();
    await expect(comments(page).nth(1).locator('button:not(.user-link)')).toHaveCount(0);
  });

  test('add: an empty comment is refused; the comment is sent as typed and shown as text', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await openComments(page);
    await details(page).getByRole('button', { name: 'Add comment' }).click();
    await expect(addField(page)).toBeFocused();
    await expect(addField(page)).toHaveAttribute('aria-invalid', 'true');
    await expect(addField(page)).toHaveAccessibleDescription('Write a comment first.');
    await addField(page).fill('A remark with <b>tags</b> kept');
    await details(page).getByRole('button', { name: 'Add comment' }).click();
    await expect(notices(page).getByRole('status')).toContainText('Your comment was added.');
    await expect(commentsTab(page)).toHaveText('Comments (3)');
    await expect(comments(page).first().locator('.comment-text')).toHaveText('A remark with <b>tags</b> kept');
    await expect(addField(page)).toHaveValue('');
    expect(writes(s)).toEqual(['POST /nodes/report/comments {"content":"A remark with <b>tags</b> kept"}']);
  });

  test('edit and delete by keyboard; focus stays in the list', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await openComments(page);
    const edit = comments(page).nth(0).getByRole('button', { name: /^Edit the comment/ });
    await edit.focus();
    await page.keyboard.press('Enter');
    const field = details(page).getByRole('textbox', { name: 'Comment', exact: true });
    await expect(field).toBeFocused();
    await expect(field).toHaveValue('Please check the figures.\nThanks');
    // Escape leaves the comment as it was.
    await page.keyboard.press('Escape');
    await expect(field).toHaveCount(0);
    await expect(edit).toBeFocused();
    await page.keyboard.press('Enter');
    await field.fill('Figures checked.');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(details(page).getByRole('button', { name: 'Save' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(notices(page).getByRole('status')).toContainText('The comment was saved.');
    await expect(comments(page).nth(0).locator('.comment-text')).toHaveText('Figures checked.');
    await expect(comments(page).nth(0)).toContainText('edited');
    await expect(edit).toBeFocused();

    await page.keyboard.press('Tab');
    await expect(comments(page).nth(0).getByRole('button', { name: /^Delete the comment/ })).toBeFocused();
    await page.keyboard.press('Enter');
    const confirm = page.getByRole('alertdialog');
    await expect(confirm.getByRole('heading')).toHaveText('Delete the comment by Administrator?');
    await expect(confirm).toContainText('The comment is removed for everyone who can see “report.pdf”.');
    await confirm.getByRole('button', { name: 'Delete' }).click();
    await expect(notices(page).getByRole('status')).toContainText('The comment was deleted.');
    await expect(commentsTab(page)).toHaveText('Comments (1)');
    await expect(comments(page).locator('.comment-author')).toHaveText(['Carl Creator']);
    await expect(comments(page).first()).toBeFocused();
    expect(writes(s)).toEqual([
      'PUT /nodes/report/comments/c2 {"content":"Figures checked."}',
      'DELETE /nodes/report/comments/c2',
    ]);
  });

  test('per-comment rights: delete without edit; a refusal is reported and the list reloaded', async ({ page }) => {
    const s = state({
      comments: { report: [{ id: 'k1', content: 'Moderated', author: 'carl', canEdit: false, canDelete: true }, { id: 'k2', content: 'Mine', author: 'admin' }] },
    });
    await login(page, s, '/browse/lib?sel=report');
    await openComments(page);
    await expect(comments(page).nth(0).locator('button:not(.user-link)')).toHaveText(['Delete']);
    // Taken away meanwhile: the server refuses.
    s.comments!.report[1].canEdit = false;
    await comments(page).nth(1).getByRole('button', { name: /^Edit/ }).click();
    await details(page).getByRole('textbox', { name: 'Comment', exact: true }).fill('Changed');
    await details(page).getByRole('button', { name: 'Save' }).click();
    await expect(notices(page).getByRole('alert')).toContainText('The comment could not be saved: not allowed.');
    await expect(comments(page).nth(1).locator('button:not(.user-link)')).toHaveText(['Delete']);
    await expect(comments(page).nth(1).locator('.comment-text')).toHaveText('Mine');
  });

  test('editing a comment someone deleted meanwhile says the comment is gone', async ({ page }) => {
    const s = state({ comments: { report: [{ id: 'k2', content: 'Mine', author: 'admin' }] } });
    await login(page, s, '/browse/lib?sel=report');
    await openComments(page);
    await comments(page).nth(0).getByRole('button', { name: /^Edit/ }).click();
    s.comments!.report.splice(0, 1);
    await details(page).getByRole('textbox', { name: 'Comment', exact: true }).fill('Changed');
    await details(page).getByRole('button', { name: 'Save' }).click();
    await expect(notices(page).getByRole('alert')).toContainText('The comment could not be saved: the comment no longer exists.');
    // The comment and its Edit button are gone: focus is in the comments, not on <body>.
    await expect(details(page).getByText('No comments yet.')).toBeVisible();
    await expect(addField(page)).toBeFocused();
  });

  test('saving an edit to a comment deleted meanwhile: focus goes to the next comment', async ({ page }) => {
    const s = state({ comments: { report: [{ id: 'k2', content: 'Mine', author: 'admin' }, { id: 'k1', content: 'Older', author: 'admin' }] } });
    await login(page, s, '/browse/lib?sel=report');
    await openComments(page);
    await comments(page).nth(0).getByRole('button', { name: /^Edit/ }).click();
    s.comments!.report.splice(0, 1);
    await details(page).getByRole('textbox', { name: 'Comment', exact: true }).fill('Changed');
    await details(page).getByRole('button', { name: 'Save' }).click();
    await expect(comments(page)).toHaveCount(1);
    await expect(comments(page).nth(0)).toBeFocused();
    await expect(comments(page).nth(0)).toContainText('Older');
  });

  test('a reader reads comments but is offered nothing to change', async ({ page }) => {
    const s = state();
    await mockBackend(page, s);
    await page.goto('/browse/lib?sel=report');
    await signIn(page, 'rita');
    await openComments(page);
    await expect(comments(page)).toHaveCount(2);
    await expect(details(page).getByRole('tabpanel')).toContainText('You may read the comments but not add any.');
    await expect(addField(page)).toHaveCount(0);
    await expect(list(page).locator('button:not(.user-link)')).toHaveCount(0);
    expect(writes(s)).toEqual([]);
  });

  test('a refused add (rights taken away) is reported; the form goes away', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=report');
    await openComments(page);
    s.ops = { report: [] };
    await addField(page).fill('Too late');
    await details(page).getByRole('button', { name: 'Add comment' }).click();
    await expect(notices(page).getByRole('alert')).toContainText('The comment could not be added: not allowed.');
    await expect(addField(page)).toHaveCount(0);
    await expect(commentsTab(page)).toHaveText('Comments (2)');
  });

  test('folders have comments, the site library not; the document page has the tab', async ({ page }) => {
    const s = state();
    await login(page, s, '/browse/lib?sel=alpha');
    await expect(details(page).getByRole('heading', { level: 3 })).toHaveText('Alpha');
    await expect(commentsTab(page)).toHaveText('Comments (0)');
    await openComments(page);
    await expect(details(page).getByRole('tabpanel')).toContainText('No comments yet.');
    await addField(page).fill('About this folder');
    await details(page).getByRole('button', { name: 'Add comment' }).click();
    await expect(comments(page).locator('.comment-text')).toHaveText(['About this folder']);
    // Deleting the last one: focus goes to the add field.
    await comments(page).first().getByRole('button', { name: /^Delete/ }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
    await expect(details(page).getByRole('tabpanel')).toContainText('No comments yet.');
    await expect(addField(page)).toBeFocused();

    await page.goto('/browse/lib');
    await expect(details(page).getByRole('heading', { level: 3 })).toHaveText('Demo Site');
    await expect(commentsTab(page)).toHaveCount(0);

    await page.goto('/document/report');
    await expect(commentsTab(page)).toHaveText('Comments (2)');
  });

  test('Swedish', async ({ page }) => {
    await login(page, state(), '/browse/lib?sel=report');
    await setLanguage(page, 'Svenska');
    await expect(commentsTab(page)).toHaveText('Kommentarer (2)');
    await openComments(page);
    await expect(comments(page).nth(0).locator('button:not(.user-link)')).toHaveText(['Redigera', 'Ta bort']);
    await details(page).getByRole('button', { name: 'Lägg till kommentar' }).click();
    await expect(addField(page)).toHaveAccessibleDescription('Skriv en kommentar först.');
    await addField(page).fill('Hej');
    await details(page).getByRole('button', { name: 'Lägg till kommentar' }).click();
    await expect(notices(page).getByRole('status')).toContainText('Din kommentar har lagts till.');
    await expect(commentsTab(page)).toHaveText('Kommentarer (3)');
  });
});

for (const lang of ['en', 'sv'] as const) {
  test(`axe: the comments tab (${lang})`, async ({ page }) => {
    await login(page, state(), '/browse/lib?sel=report');
    if (lang === 'sv') await setLanguage(page, 'Svenska');
    await openComments(page);
    await expect(comments(page)).toHaveCount(2);
    await comments(page).nth(0).getByRole('button', { name: lang === 'sv' ? /^Redigera/ : /^Edit/ }).click();
    await details(page).getByRole('button', { name: lang === 'sv' ? 'Lägg till kommentar' : 'Add comment' }).click();
    const results = await axe(page);
    expect(results.violations).toEqual([]);
  });
}
