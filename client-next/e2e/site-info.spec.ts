import { expect, test, type Page } from './test';
import { axe, login, mockBackend, signIn, type MockState, setLanguage } from './helpers';

// Editing a site's name (title) and description from the pen next to its heading.
const main = (page: Page) => page.getByRole('main');
const heading = (page: Page) => main(page).getByRole('heading', { level: 1 });
const pen = (page: Page, name = 'Edit site information') => main(page).getByRole('button', { name, exact: true });
const dialog = (page: Page) => page.getByRole('dialog');
const nameField = (page: Page) => dialog(page).getByRole('textbox', { name: /^Name/ });
const descriptionField = (page: Page) => dialog(page).getByRole('textbox', { name: /^Description/ });
const save = (page: Page) => dialog(page).getByRole('button', { name: 'Save' });
const notices = (page: Page) => page.getByRole('region', { name: 'Notifications' });
const nav = (page: Page) => page.getByRole('navigation', { name: 'Browse' });
const sitePuts = (s: MockState) => s.writes!.filter((w) => w.method === 'PUT' && w.path.includes('/sites/')).map((w) => JSON.parse(w.body!));
const demo = (s: MockState) => s.sites!.find((x) => x.id === 'demo')!;

async function as(page: Page, user: string, path: string, s: MockState = { expired: false }) {
  await mockBackend(page, s);
  await page.goto(path);
  await signIn(page, user);
  await expect(heading(page)).toBeVisible();
  return s;
}

test.describe('who sees the pen', () => {
  test('a site manager', async ({ page }) => {
    await login(page, { expired: false }, '/browse/lib');
    await expect(heading(page)).toHaveText('Demo Site');
    await expect(pen(page)).toBeVisible();
  });

  test('a repository administrator who is no member of the site', async ({ page }) => {
    await as(page, 'sam', '/browse/lib2');
    await expect(heading(page)).toHaveText('Zeta Site');
    await expect(pen(page)).toBeVisible();
  });

  for (const user of ['cora', 'rita']) {
    test(`not a ${user === 'cora' ? 'collaborator' : 'consumer'}, although the repository would accept it from a member`, async ({ page }) => {
      await as(page, user, '/browse/lib');
      await expect(heading(page)).toHaveText('Demo Site');
      await expect(pen(page)).toHaveCount(0);
    });
  }

  test('not on a folder page', async ({ page }) => {
    await login(page, { expired: false }, '/browse/alpha');
    await expect(heading(page)).toHaveText('Alpha');
    await expect(pen(page)).toHaveCount(0);
  });
});

test('save: title and description (markdown) are sent without the visibility; every place shows them; focus returns to the pen', async ({ page }) => {
  const s = await as(page, 'admin', '/browse/lib');
  await expect(nav(page).getByRole('link', { name: 'Demo Site' })).toBeVisible();
  await pen(page).click();
  await expect(nameField(page)).toBeFocused();
  await expect(nameField(page)).toHaveValue('Demo Site');
  await expect(nameField(page)).toHaveAccessibleName('Name (English version)');
  await expect(nameField(page)).toHaveAttribute('maxlength', '256');
  await expect(descriptionField(page)).toHaveValue('A sample site');
  await expect(descriptionField(page)).toHaveAccessibleName('Description (English version)');
  await expect(descriptionField(page)).toHaveAccessibleDescription(/Markdown can be used/);
  await expect(descriptionField(page)).toHaveAttribute('maxlength', '512');
  // The short name (id) is never shown.
  await expect(dialog(page)).not.toContainText('demo');

  await nameField(page).fill('Project Site');
  await descriptionField(page).fill('The **new** description');
  await save(page).click();
  await expect(dialog(page)).toHaveCount(0);
  expect(sitePuts(s)).toEqual([{ title: 'Project Site', description: 'The **new** description' }]);
  expect(demo(s).visibility).toBe('PRIVATE');
  await expect(notices(page).getByRole('status')).toHaveText('The information of “Project Site” was saved.');
  await expect(heading(page)).toHaveText('Project Site');
  await expect(main(page).locator('.page-description strong')).toHaveText('new');
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('Project Site');
  await expect(nav(page).getByRole('link', { name: 'Project Site' })).toBeVisible();
  await expect(page.getByRole('banner')).toContainText('Project Site');
  await expect(page.getByRole('banner')).toContainText('The new description');
  await expect(pen(page)).toBeFocused();
});

test('an empty name is refused in the field; nothing is sent', async ({ page }) => {
  const s = await as(page, 'admin', '/browse/lib');
  await pen(page).click();
  await nameField(page).fill('  ');
  await save(page).click();
  await expect(nameField(page)).toBeFocused();
  await expect(nameField(page)).toHaveAccessibleDescription('Enter a name.');
  expect(sitePuts(s)).toEqual([]);
});

test('a refusal keeps the dialog and the input, with the reason', async ({ page }) => {
  const s = await as(page, 'admin', '/browse/lib', { expired: false, siteAnswers: [{ status: 403 }, { status: 400 }] });
  await pen(page).click();
  await nameField(page).fill('Changed');
  await save(page).click();
  await expect(dialog(page).getByRole('alert')).toHaveText('You are not allowed to change this site.');
  await expect(nameField(page)).toHaveValue('Changed');
  await save(page).click();
  await expect(dialog(page).getByRole('alert')).toHaveText('The repository did not accept the change. Check the values and try again.');
  expect(demo(s).title).toBe('Demo Site');
  await dialog(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(heading(page)).toHaveText('Demo Site');
  await expect(pen(page)).toBeFocused();
});

for (const answer of ['drop', 504] as const) {
  test(`a lost answer (${answer}) says it may have been saved and refreshes the view`, async ({ page }) => {
    const s = await as(page, 'admin', '/browse/lib', {
      expired: false, siteAnswers: [answer === 'drop' ? 'drop' : { status: answer, applied: true }],
    });
    await pen(page).click();
    await nameField(page).fill('Saved anyway');
    await save(page).click();
    await expect(dialog(page).getByRole('alert')).toHaveText(/^The repository did not answer: the change may or may not have been saved\./);
    expect(demo(s).title).toBe('Saved anyway');
    // The refreshed site shows through behind the dialog.
    await expect(heading(page)).toHaveText('Saved anyway');
    expect(demo(s).visibility).toBe('PRIVATE');
  });
}

test('Swedish: the Swedish version is read and written', async ({ page }) => {
  const s = await as(page, 'admin', '/browse/lib');
  await setLanguage(page, 'Svenska');
  await pen(page, 'Redigera information om samarbetsytan').click();
  await expect(dialog(page).getByRole('textbox', { name: 'Namn (svensk version)' })).toBeFocused();
  await expect(dialog(page).getByRole('textbox', { name: 'Beskrivning (svensk version)' })).toHaveAccessibleDescription(/Markdown kan användas/);
  const put = page.waitForRequest((r) => r.method() === 'PUT' && r.url().includes('/sites/demo'));
  await dialog(page).getByRole('textbox', { name: 'Namn (svensk version)' }).fill('Demoyta');
  await dialog(page).getByRole('button', { name: 'Spara' }).click();
  expect((await put).headers()['accept-language']).toBe('sv');
  await expect(heading(page)).toHaveText('Demoyta');
  expect(demo(s).title).toBe('Demo Site');
  expect(demo(s).ml?.sv?.title).toBe('Demoyta');
  await setLanguage(page, 'English');
  await expect(heading(page)).toHaveText('Demo Site');
});

for (const language of ['en', 'sv']) {
  test(`axe: the site page and the dialog with an error (${language})`, async ({ page }) => {
    await as(page, 'admin', '/browse/lib', { expired: false, siteAnswers: [{ status: 403 }] });
    if (language === 'sv') await setLanguage(page, 'Svenska');
    expect((await axe(page)).violations).toEqual([]);
    await main(page).getByRole('button', { name: language === 'sv' ? 'Redigera information om samarbetsytan' : 'Edit site information' }).click();
    await dialog(page).getByRole('textbox').first().fill('X');
    await dialog(page).locator('button[type="submit"]').click();
    await expect(dialog(page).getByRole('alert')).toBeVisible();
    expect((await axe(page)).violations).toEqual([]);
  });
}
