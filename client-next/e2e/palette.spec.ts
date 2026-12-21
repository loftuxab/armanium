import { expect, test, type Page, type Route } from './test';
import { axe, controlRoot, login, mockBackend, OTHER_SITE, signIn, SITE, type MockState } from './helpers';

// The command palette: Cmd+K (macOS) or Ctrl+K, and the header's Commands button.

const palette = (page: Page) => page.getByRole('dialog', { name: /^(Commands|Kommandon|Comandos)$/ });
const field = (page: Page) => palette(page).getByRole('textbox', { name: /^(Type a command or search|Skriv ett kommando eller sök|Digite um comando ou pesquisa)$/ });
const option = (page: Page, name: string | RegExp) => palette(page).getByRole('option', { name });
const options = (page: Page) => palette(page).getByRole('option');
const button = (page: Page) => page.getByRole('banner').getByRole('button', { name: /^(Commands|Kommandon|Comandos) / });
const state = (extra: Partial<MockState> = {}): MockState => ({ expired: false, ...extra });

/** Cmd+K or Ctrl+K, as the app reads the platform. */
async function shortcut(page: Page) {
  const mac = await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform));
  await page.keyboard.press(mac ? 'Meta+k' : 'Control+k');
}

async function open(page: Page, path: string, extra: Partial<MockState> = {}) {
  const s = state(extra);
  await login(page, s, path);
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
  return s;
}

test('the shortcut opens it, also while typing; typing filters, arrows move, Enter runs a Go to command', async ({ page }) => {
  await open(page, '/browse/lib');
  const search = page.getByRole('banner').getByRole('searchbox');
  await search.fill('abc');
  await shortcut(page);
  await expect(palette(page)).toBeVisible();
  await expect(field(page)).toBeFocused();
  await expect(palette(page).getByRole('group', { name: 'Go to' })).toBeVisible();
  await expect(palette(page).getByRole('group', { name: 'Other' })).toBeVisible();
  await expect(option(page, 'Favourites')).toBeVisible();
  await expect(palette(page).getByRole('status')).toHaveText(/^Commands: \d+$/);

  // Down moves the active option, announced through aria-activedescendant.
  await page.keyboard.press('ArrowDown');
  const first = await options(page).first().getAttribute('id');
  await expect(field(page)).toHaveAttribute('aria-activedescendant', first!);
  await page.keyboard.press('ArrowDown');
  await expect(field(page)).toHaveAttribute('aria-activedescendant', (await options(page).nth(1).getAttribute('id'))!);
  await page.keyboard.press('ArrowUp');
  await expect(field(page)).toHaveAttribute('aria-activedescendant', first!);

  await field(page).fill('TRASH');
  await expect(options(page)).toHaveText(['Trashcan', 'Search for “TRASH”']);
  await expect(palette(page).getByRole('status')).toHaveText('Commands: 2');
  await page.keyboard.press('Enter');
  await expect(palette(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/trashcan$/);
});

test('the header button opens it; Escape closes it and focus returns; the shortcut closes it too', async ({ page }) => {
  await open(page, '/browse/lib');
  await expect(button(page)).toHaveText(/^(⌘K|Ctrl K)$/);
  await button(page).click();
  await expect(field(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(palette(page)).toHaveCount(0);
  await expect(button(page)).toBeFocused();

  const search = page.getByRole('banner').getByRole('searchbox');
  await search.focus();
  await shortcut(page);
  await expect(palette(page)).toBeVisible();
  await shortcut(page);
  await expect(palette(page)).toHaveCount(0);
  await expect(search).toBeFocused();
});

test('a site found by typing opens it; only the first page of the site search is asked for', async ({ page }) => {
  await open(page, '/browse/lib');
  const asked: string[] = [];
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (/\/sites(\/|$)|\/queries\/sites/.test(url.pathname)) asked.push(`${url.pathname.replace(/.*\/versions\/1/, '')}${url.search}`);
  });
  await shortcut(page);
  await field(page).fill('zeta');
  await expect(palette(page).getByRole('group', { name: 'Sites' }).getByRole('option')).toHaveText(['Zeta Site']);
  expect(asked).toHaveLength(1);
  expect(asked[0]).toMatch(/^\/queries\/sites\?/);
  const params = new URLSearchParams(asked[0].split('?')[1]);
  expect([params.get('term'), params.get('skipCount'), params.get('maxItems')]).toEqual(['zeta', '0', '25']);

  await option(page, 'Zeta Site').click();
  await expect(palette(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/browse\/lib2$/);
});

test('folder actions: New folder opens its dialog and focus returns after Cancel; Upload opens the file picker', async ({ page }) => {
  const s = await open(page, '/browse/lib');
  await button(page).click();
  await field(page).fill('new');
  await expect(palette(page).getByRole('group', { name: 'Actions' }).getByRole('option', { name: 'New folder' })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(palette(page)).toHaveCount(0);
  const dialog = page.getByRole('dialog', { name: 'New folder' });
  await expect(dialog.getByRole('textbox', { name: 'Name' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(button(page)).toBeFocused();

  await shortcut(page);
  await field(page).fill('upload');
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Enter');
  await (await chooser).setFiles([{ name: 'palette.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') }]);
  await expect(page.getByRole('region', { name: 'Uploads' })).toContainText('palette.txt');
  await expect.poll(() => s.writes!.some((w) => w.method === 'POST' && w.path.includes('/nodes/lib/children') && JSON.parse(w.body!).filedata === 'palette.txt')).toBe(true);
});

test('actions of the current item: its panel actions, labelled with its name', async ({ page }) => {
  await open(page, '/browse/lib?sel=report');
  await shortcut(page);
  await field(page).fill('report.pdf');
  await expect(option(page, 'Download – report.pdf')).toBeVisible();
  await expect(option(page, 'Delete – report.pdf')).toBeVisible();
});

test('actions of the current item follow its allowableOperations: none that a read-only document refuses', async ({ page }) => {
  await open(page, '/browse/lib?sel=report', { ops: { report: [] } });
  await shortcut(page);
  await field(page).fill('report.pdf');
  await expect(option(page, 'Download – report.pdf')).toBeVisible();
  await expect(option(page, 'Delete – report.pdf')).toHaveCount(0);
  await expect(option(page, /^New version/)).toHaveCount(0);
});

test('Search for opens the search page with the text, as the header field does', async ({ page }) => {
  await open(page, '/browse/lib');
  await shortcut(page);
  await field(page).fill('budget');
  await expect(options(page).first()).toHaveText('Search for “budget”');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/search\?q=budget(&|$)/);
  await expect(page.getByRole('banner').getByRole('searchbox')).toHaveValue('budget');
});

test('switching the language, and axe with the palette open in both languages', async ({ page }) => {
  await open(page, '/browse/lib?sel=report');
  await shortcut(page);
  await field(page).fill('zeta');
  await expect(option(page, 'Zeta Site')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  expect((await axe(page)).violations).toEqual([]);

  await field(page).fill('svenska');
  await expect(option(page, 'Switch language to Svenska').locator('[lang=sv]')).toHaveText('Svenska');
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('lang', 'sv');
  await expect(button(page)).toHaveAccessibleName(/^Kommandon /);

  await button(page).click();
  await expect(palette(page).getByRole('group', { name: 'Gå till' })).toBeVisible();
  await expect(option(page, 'Byt språk till English')).toBeVisible();
  await expect(option(page, 'Ladda ner – report.pdf')).toBeVisible();
  expect((await axe(page)).violations).toEqual([]);

  await field(page).fill('português');
  await expect(option(page, 'Byt språk till Português (Brasil)').locator('[lang="pt-BR"]')).toHaveText('Português (Brasil)');
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('lang', 'pt-BR');
  await expect(button(page)).toHaveAccessibleName(/^Comandos /);

  await button(page).click();
  await expect(palette(page).getByRole('group', { name: 'Ir para' })).toBeVisible();
  await expect(option(page, 'Mudar idioma para English')).toBeVisible();
  await expect(option(page, 'Baixar – report.pdf')).toBeVisible();
  expect((await axe(page)).violations).toEqual([]);
});

test('Log out signs out', async ({ page }) => {
  await open(page, '/browse/lib');
  await shortcut(page);
  await field(page).fill('log out');
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Username')).toBeVisible();
});

test('the shortcut does nothing while another dialog is open', async ({ page }) => {
  await open(page, '/browse/lib');
  await page.getByRole('main').getByRole('button', { name: 'Create' }).click();
  await page.getByRole('menuitem', { name: 'New folder' }).click();
  const name = page.getByRole('dialog', { name: 'New folder' }).getByRole('textbox', { name: 'Name' });
  await expect(name).toBeFocused();
  await shortcut(page);
  await expect(palette(page)).toHaveCount(0);
  await expect(name).toBeFocused();
});

test('with unsaved properties, a Go to command asks first', async ({ page }) => {
  await open(page, '/browse/lib?sel=report');
  const details = page.getByRole('complementary');
  await details.getByRole('button', { name: 'Edit properties' }).click();
  const title = details.getByRole('form').getByRole('textbox', { name: 'Title (English version)', exact: true });
  await title.fill('dirty');
  await shortcut(page);
  await field(page).fill('favourites');
  await page.keyboard.press('Enter');
  const question = page.getByRole('alertdialog');
  await expect(question).toContainText('have not been saved');
  await question.getByRole('button', { name: 'Keep editing' }).click();
  await expect(page).toHaveURL(/\/browse\/lib\?sel=report$/);
  await expect(title).toHaveValue('dirty');
});

test('holding the shortcut down toggles once; its repeats are still kept from the browser', async ({ page }) => {
  await open(page, '/browse/lib');
  await page.evaluate(() => {
    const w = window as unknown as { repeats: boolean[] };
    w.repeats = [];
    window.addEventListener('keydown', (e) => e.repeat && w.repeats.push(e.defaultPrevented), true);
  });
  const mac = await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform));
  const modifier = mac ? 'Meta' : 'Control';
  await page.keyboard.down(modifier);
  await page.keyboard.down('k');
  await expect(palette(page)).toBeVisible();
  await page.keyboard.down('k'); // auto-repeat
  await page.keyboard.up('k');
  await page.keyboard.up(modifier);
  // react-aria passes the field's keys on to the list, so the repeat may be seen twice.
  const repeats = await page.evaluate(() => (window as unknown as { repeats: boolean[] }).repeats);
  expect(repeats.length).toBeGreaterThan(0);
  expect(repeats).not.toContain(false);
  await expect(palette(page)).toBeVisible();
});

test('the site search waits for a pause in typing; sites found for older text are not offered', async ({ page }) => {
  await open(page, '/browse/lib');
  const asked: string[] = [];
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.pathname.endsWith('/queries/sites')) asked.push(url.searchParams.get('term')!);
  });
  await shortcut(page);
  await field(page).pressSequentially('zeta', { delay: 100 });
  await expect(palette(page).getByRole('group', { name: 'Sites' }).getByRole('option')).toHaveText(['Zeta Site']);
  expect(asked).toEqual(['zeta']);
  // Zeta Site was found for "zeta", not for "zetas": Enter right after typing on runs the search.
  await field(page).pressSequentially('s');
  await expect(palette(page).getByRole('group', { name: 'Sites' })).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/search\?q=zetas$/);
  expect(asked).toEqual(['zeta']);
});

test('Search for keeps the search page scope (a site or a root); from elsewhere it searches all sites', async ({ page }) => {
  const searchFor = async (text: string) => {
    await shortcut(page);
    await field(page).fill(text);
    await expect(options(page).first()).toHaveText(`Search for “${text}”`);
    await page.keyboard.press('Enter');
  };
  await open(page, '/browse/lib'); // in a site
  await searchFor('budget');
  await expect(page).toHaveURL(/\/search\?q=budget$/);
  await page.goto('/search?q=annual&site=demo');
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
  await searchFor('budget');
  await expect(page).toHaveURL(/\/search\?q=budget&site=demo$/);
  await page.goto('/search?q=ideas&root=shared');
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
  await searchFor('plans');
  await expect(page).toHaveURL(/\/search\?q=plans&root=shared$/);
});

test('Upload and the Create actions are not offered in a folder where the user may not create', async ({ page }) => {
  await open(page, '/browse/lib?sel=report', { ops: { lib: [] } });
  await shortcut(page);
  await expect(option(page, 'Download – report.pdf')).toBeVisible();
  await expect(option(page, /^Upload$/)).toHaveCount(0);
  await expect(option(page, /^New folder$/)).toHaveCount(0);
});

test('on the search page, the selected hit has the actions its details panel offers, and they run as there', async ({ page }) => {
  await open(page, '/search?q=annual&sel=report');
  const details = page.getByRole('complementary');
  await expect(details.getByRole('heading', { level: 3 })).toHaveText('report.pdf');
  const panel = details.getByRole('list', { name: 'Document actions' });
  const bare = (s: string) => s.replace(' – report.pdf', '').replace(' (opens in a new tab)', '');
  const quick = (await panel.getByRole('listitem').allInnerTexts()).filter((a) => a !== 'More…');
  await panel.getByRole('button', { name: 'More…' }).click();
  const more = await page.getByRole('menu').getByRole('menuitem').allInnerTexts();
  await page.keyboard.press('Escape');
  expect(quick).not.toContain('View');

  await button(page).click();
  const offered = await palette(page).getByRole('group', { name: 'Actions' }).getByRole('option').allInnerTexts();
  expect(offered.map(bare).sort()).toEqual([...quick, ...more].map(bare).sort());
  await option(page, 'Delete – report.pdf').click();
  await expect(palette(page)).toHaveCount(0);
  const question = page.getByRole('alertdialog');
  await expect(question).toContainText('report.pdf');
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(question).toHaveCount(0);
  await expect(button(page)).toBeFocused();
});

for (const path of ['/trashcan?sel=report', '/favourites?sel=report']) {
  test(`no item actions on ${path.split('?')[0]}, whatever the address says`, async ({ page }) => {
    await open(page, path);
    const asked: string[] = [];
    page.on('request', (r) => /\/nodes\/report(\?|$)/.test(new URL(r.url()).pathname) && asked.push(r.url()));
    await shortcut(page);
    // Later than any request the palette makes when it opens: the site search after a pause in typing.
    await field(page).pressSequentially('zeta');
    await expect(option(page, 'Zeta Site')).toBeVisible();
    expect(asked).toEqual([]);
    await field(page).fill('');
    await expect(palette(page).getByRole('group', { name: 'Go to' })).toBeVisible();
    await expect(palette(page).getByRole('group', { name: 'Actions' })).toHaveCount(0);
  });
}

/** The panel's quick actions and those in its More… menu, in the list named `list`; none without the list. */
async function panelActions(page: Page, list: string) {
  const actions = page.getByRole('complementary').getByRole('list', { name: list });
  if ((await actions.count()) === 0) return [];
  const quick = (await actions.getByRole('listitem').allInnerTexts()).filter((a) => a !== 'More…');
  const more = actions.getByRole('button', { name: 'More…' });
  if ((await more.count()) === 0) return quick;
  await more.click();
  const items = await page.getByRole('menu').getByRole('menuitem').allInnerTexts();
  await page.keyboard.press('Escape');
  return [...quick, ...items];
}

test('a folder page with nothing selected: the folder actions its panel offers, named with it; only the item actions once one is selected', async ({ page }) => {
  await open(page, '/browse/alpha');
  const details = page.getByRole('complementary');
  await expect(details.getByRole('heading', { level: 3 })).toHaveText('Alpha');
  const panel = await panelActions(page, 'Folder actions');
  expect(panel).toContain('Delete');
  await button(page).click();
  await expect(option(page, 'New folder')).toBeVisible();
  const named = (await palette(page).getByRole('group', { name: 'Actions' }).getByRole('option').allInnerTexts()).filter((a) => a.includes(' – '));
  expect(named.sort()).toEqual(panel.map((a) => `${a} – Alpha`).sort());
  await page.keyboard.press('Escape');

  // A site's document library and Shared Files: the panel offers nothing, so does the palette.
  for (const [path, name] of [['/browse/lib', 'Demo Site'], ['/browse/shared-files', 'Shared Files']]) {
    await page.goto(path);
    await expect(details.getByRole('heading', { level: 3 })).toHaveText(name);
    expect(await panelActions(page, 'Folder actions')).toEqual([]);
    await shortcut(page);
    await expect(option(page, 'New folder')).toBeVisible();
    await expect(palette(page).getByRole('group', { name: 'Actions' }).getByRole('option', { name: / – / })).toHaveCount(0);
    await page.keyboard.press('Escape');
  }

  await page.goto('/browse/alpha?sel=alpha-one');
  await expect(details.getByRole('heading', { level: 3 })).toHaveText('Alpha One');
  await shortcut(page);
  await expect(option(page, 'Delete – Alpha One')).toBeVisible();
  await expect(option(page, / – Alpha$/)).toHaveCount(0);
  await page.keyboard.press('Escape');

  // A selection that is gone: the panel shows the folder again, so the palette offers its actions.
  await page.goto('/browse/alpha?sel=nope');
  await expect(details.getByRole('heading', { level: 3 })).toHaveText('Alpha');
  await shortcut(page);
  await expect(option(page, 'Delete – Alpha')).toBeVisible();
});

test('online create entries say they create: "Create: Document" and so on, still saying they open a new tab', async ({ page }) => {
  await page.context().route('**/app.config.json', (route) => route.fulfill({ json: { onlineEdit: { enabled: true } } }));
  await open(page, '/browse/lib', { onlyOffice: { pdf: true } });
  await shortcut(page);
  await expect(palette(page).getByRole('group', { name: 'Actions' }).getByRole('option')).toHaveText([
    'New folder',
    'Create: Document (opens in a new tab)',
    'Create: Spreadsheet (opens in a new tab)',
    'Create: Presentation (opens in a new tab)',
    'Create: PDF form (opens in a new tab)',
    'Upload',
  ]);
  await field(page).fill('create: doc');
  await expect(options(page).first()).toHaveText('Create: Document (opens in a new tab)');
});

const active = (page: Page) => field(page).evaluate((f) => document.getElementById(f.getAttribute('aria-activedescendant') ?? '')?.textContent ?? null);

test('a site name typed: once the site is found it is the active option, and Enter opens it', async ({ page }) => {
  await open(page, '/browse/lib');
  await shortcut(page);
  await field(page).pressSequentially('zeta');
  await expect(option(page, 'Zeta Site')).toHaveAttribute('data-focused', 'true');
  await expect.poll(() => active(page)).toBe('Zeta Site');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/browse\/lib2$/);
});

test('a site name typed and Enter at once: the search runs', async ({ page }) => {
  await open(page, '/browse/lib');
  await shortcut(page);
  await field(page).pressSequentially('zeta');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/search\?q=zeta$/);
});

test('moved with the arrow keys before the sites arrive: the active option stays', async ({ page }) => {
  await open(page, '/browse/lib');
  await shortcut(page);
  await field(page).pressSequentially('zeta');
  await page.keyboard.press('ArrowDown');
  await expect(option(page, 'Zeta Site')).toBeVisible();
  await expect(option(page, 'Search for “zeta”')).toHaveAttribute('data-focused', 'true');
  // react-aria sets aria-activedescendant a moment after the arrow key.
  await expect.poll(() => active(page)).toBe('Search for “zeta”');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/search\?q=zeta$/);
});

for (const edit of ['Backspace', 'undo']) {
  test(`Enter after a deleting edit (${edit}) runs the first command shown`, async ({ page }) => {
    await open(page, '/browse/lib');
    if (edit === 'undo') {
      // From the search page reached through the palette: its field once remounted there, losing text and undo history.
      await shortcut(page);
      await field(page).fill('budget');
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/search\?q=budget$/);
    }
    await shortcut(page);
    await field(page).fill(edit === 'undo' ? 'trash' : 'trashx');
    // Undo takes back the typed x: like Backspace, an edit after which react-aria has no active option.
    if (edit === 'undo') await field(page).pressSequentially('x');
    await page.keyboard.press(edit === 'undo' ? 'ControlOrMeta+z' : 'Backspace');
    await expect(field(page)).toHaveValue('trash');
    await expect(options(page)).toHaveText(['Trashcan', 'Search for “trash”']);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/trashcan$/);
  });
}

test('Enter after a deleting edit with a site shown opens the site', async ({ page }) => {
  await open(page, '/browse/lib');
  await shortcut(page);
  await field(page).pressSequentially('zeta');
  await expect(option(page, 'Zeta Site')).toBeVisible();
  await field(page).pressSequentially('x');
  await page.keyboard.press('Backspace');
  await expect(option(page, 'Zeta Site')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/browse\/lib2$/);
});

test('a site found again for longer text: the site that looks active is the active option, and Enter opens it', async ({ page }) => {
  await open(page, '/browse/lib');
  const asked: string[] = [];
  page.on('request', (r) => r.url().includes('/queries/sites') && asked.push(new URL(r.url()).searchParams.get('term')!));
  await shortcut(page);
  await field(page).fill('zet');
  await expect(option(page, 'Zeta Site')).toHaveAttribute('data-focused', 'true');
  await field(page).fill('zeta');
  await expect.poll(() => asked).toEqual(['zet', 'zeta']);
  await expect(option(page, 'Zeta Site')).toHaveAttribute('data-focused', 'true');
  await expect.poll(() => active(page)).toBe('Zeta Site');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/browse\/lib2$/);
});

test('a command matching the text stays the active option when a site arrives, and Enter runs it', async ({ page }) => {
  const talk = { id: 'talk', guid: 'site-talk', title: 'Trash Talk', description: '', visibility: 'PUBLIC' as const };
  await open(page, '/browse/lib', { sites: [SITE, OTHER_SITE, talk] });
  await shortcut(page);
  await field(page).pressSequentially('trash');
  await expect(option(page, 'Trash Talk')).toBeVisible();
  await expect(option(page, 'Trashcan')).toHaveAttribute('data-focused', 'true');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/trashcan$/);
});

test('while the roots load, no Create actions and no Upload; they come with the page\'s Create button', async ({ page }) => {
  await mockBackend(page, state());
  const my = controlRoot(page, 'my', 'hang');
  await page.goto('/browse/shared-files');
  await signIn(page, 'admin');
  await expect(page.getByRole('main').getByText('Loading…')).toBeVisible();
  await shortcut(page);
  await expect(option(page, 'Favourites')).toBeVisible();
  await expect(option(page, 'New folder')).toHaveCount(0);
  await expect(option(page, 'Upload')).toHaveCount(0);
  await page.keyboard.press('Escape');
  my.release();
  await expect(page.getByRole('main').getByRole('button', { name: 'Create' })).toBeVisible();
  await shortcut(page);
  await expect(option(page, 'New folder')).toBeVisible();
  await expect(option(page, 'Upload')).toBeVisible();
});

for (const [path, held] of [['/browse/shared-files', /\/nodes\/-my-(\?|$)/], ['/document/report', /\/nodes\/report(\?|$)/]] as const) {
  test(`the field stays the same element, with its text, when the page's node arrives after the palette opened (${path})`, async ({ page }) => {
    await mockBackend(page, state());
    const routes: Route[] = [];
    let holding = true;
    await page.route(held, (route) => (holding ? void routes.push(route) : route.fallback()));
    await page.goto(path);
    await signIn(page, 'admin');
    await shortcut(page);
    const before = await field(page).elementHandle();
    await field(page).pressSequentially('tr');
    await expect.poll(() => routes.length).toBeGreaterThan(0);
    holding = false;
    for (const route of routes.splice(0)) await route.fallback();
    await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
    await field(page).pressSequentially('ash');
    expect(await field(page).evaluate((f, b) => f === b && document.activeElement === f, before)).toBe(true);
    await expect(field(page)).toHaveValue('trash');
    await expect(options(page)).toHaveText(['Trashcan', 'Search for “trash”']);
  });
}

test('the page\'s node arriving keeps the list and its active option: ArrowDown goes on from it, Enter runs what is shown', async ({ page }) => {
  await mockBackend(page, state());
  const routes: Route[] = [];
  let holding = true;
  await page.route(/\/nodes\/alpha(\?|$)/, (route) => (holding ? void routes.push(route) : route.fallback()));
  await page.goto('/browse/alpha');
  await signIn(page, 'admin');
  await shortcut(page);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(option(page, 'My Files')).toHaveAttribute('data-focused', 'true');
  const list = await palette(page).getByRole('listbox').elementHandle();
  await expect.poll(() => routes.length).toBeGreaterThan(0);
  holding = false;
  for (const route of routes.splice(0)) await route.fallback();
  await expect(option(page, 'New folder')).toBeVisible();
  expect(await palette(page).getByRole('listbox').evaluate((l, before) => l === before, list)).toBe(true);
  await expect(option(page, 'My Files')).toHaveAttribute('data-focused', 'true');
  await expect.poll(() => active(page)).toBe('My Files');
  await page.keyboard.press('ArrowDown');
  await expect(option(page, 'Favourites')).toHaveAttribute('data-focused', 'true');
  await expect.poll(() => active(page)).toBe('Favourites');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/favourites$/);
});

test('blank text: Enter does nothing, as with an empty field', async ({ page }) => {
  await open(page, '/browse/lib');
  await shortcut(page);
  await field(page).fill('   ');
  await expect(option(page, 'Shared Files')).toBeVisible();
  await page.keyboard.press('Enter');
  // Still open: had Enter run a command, the palette would have closed and there would be no field to fill.
  await field(page).fill('trash');
  await expect(page).toHaveURL(/\/browse\/lib$/);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/trashcan$/);
});

test('no Commands button on the mobile layout', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await open(page, '/browse/lib');
  await expect(page.getByRole('banner').getByRole('button', { name: 'Menu' })).toBeVisible();
  await expect(button(page)).toHaveCount(0);
});
