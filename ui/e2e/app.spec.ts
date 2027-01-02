import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { expect, isMachineFault, test } from './load-guard';
import type { Locator, Page } from '@playwright/test';
import { expectAccessible, violations, watchViolations } from './a11y';
import { checkFrame } from 'appkit-ui/shell-check';
import { STATE } from './global';
import { changedFiles, changedLines, HOSTILE, ORIGIN, pairingLink, TASKS_PORT } from './hub';

test.use({ locale: 'en-US' });

const state = (): { config: string; vault: string; token: string } =>
  JSON.parse(readFileSync(STATE, 'utf8')) as { config: string; vault: string; token: string };

/** What the page wrote to the console: an error or a warning is a finding. */
const consoleProblems = new WeakMap<Page, string[]>();

async function prepare(page: Page): Promise<void> {
  const problems: string[] = [];
  consoleProblems.set(page, problems);
  page.on('console', (m) => {
    // The fault of the machine is no finding of the page: `loadWhole` loads the page again.
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await watchViolations(page);
}

/** The tab holds the session, as it does after the link was followed. */
async function pair(page: Page): Promise<void> {
  await prepare(page);
  await page.addInitScript((token) => {
    sessionStorage.setItem('rules-desktop.session', token);
  }, state().token);
  await page.goto('/');
  await expect(page.getByRole('menubar')).toBeVisible();
  await expect(page.locator('[data-status="connection"]')).toContainText('live');
}

const CHECK = ['Coverage', 'Waivers', 'Sources'];
const area = (page: Page, name: 'Rule set' | 'Check') => page.getByRole('navigation').getByRole('link', { name, exact: true });
const tabOf = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });

/** Goes to a view: its area in the rail when another one is shown, then its tab. */
async function view(page: Page, name: 'Overview' | 'Families' | 'Rules' | 'Views' | 'Coverage' | 'Waivers' | 'Sources'): Promise<void> {
  if ((await tabOf(page, name).count()) === 0) await area(page, CHECK.includes(name) ? 'Check' : 'Rule set').click();
  await tabOf(page, name).click();
  await expect(tabOf(page, name)).toHaveAttribute('aria-selected', 'true');
}

/** The options, a float beside the page, opened from the end of the rail. */
async function openOptions(page: Page): Promise<Locator> {
  await page.getByRole('navigation').getByRole('button', { name: 'Options', exact: true }).click();
  const options = page.getByRole('dialog', { name: 'Options' });
  await expect(options).toBeVisible();
  return options;
}

/**
 * Opens the form for a new view of the tab Views. The page opens it by itself once it has read that there is no view:
 * a click on the summary read before that would fold it again, so the click is repeated until the field shows.
 */
async function openNewView(tab: Locator): Promise<void> {
  const form = tab.locator('details.new');
  await expect(async () => {
    if (!(await form.evaluate((d) => (d as HTMLDetailsElement).open))) await form.locator('summary').click();
    await expect(tab.getByLabel('Title', { exact: true })).toBeVisible({ timeout: 1_000 });
  }).toPass();
}

async function noProblems(page: Page): Promise<void> {
  // A test that never prepared the page (it only asks the hub) has nothing to report.
  if (!consoleProblems.has(page)) return;
  expect(await violations(page), 'a policy was broken').toEqual([]);
  expect(consoleProblems.get(page) ?? [], 'the console had findings').toEqual([]);
}

test.afterEach(async ({ page }) => {
  await noProblems(page);
});

test('the options switch the start at login, and no test touches the registry', async ({ page }) => {
  let on = false;
  const posted: unknown[] = [];
  await page.route('**/api/rules/autostart', async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { on: boolean };
      posted.push(body);
      on = body.on;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ on }) });
  });
  await pair(page);
  const entry = (await openOptions(page)).getByRole('checkbox', { name: 'Start the hub at login' });
  await expect(entry).not.toBeChecked();
  await entry.click();
  await expect.poll(() => posted).toEqual([{ on: true }]);
  await expect(page.getByText('The hub now starts at login.')).toBeVisible();
});

test('the link pairs the tab, leaves no code in the address and sets no cookie', async ({ page, context }) => {
  await prepare(page);
  await page.goto(pairingLink(state().config));
  await expect(page.getByRole('menubar')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  // The icon in the bar is really drawn: the policy of the page lets it through.
  await expect.poll(() => page.locator('.kit-brand img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  // No code is left in the address; what is there is the place of the page.
  await expect.poll(() => page.url()).toBe(`${ORIGIN}/#view=overview`);
  expect(await page.evaluate(() => sessionStorage.getItem('rules-desktop.session'))).toMatch(/^[0-9a-f]{64}$/);
  expect(await context.cookies()).toEqual([]);
  // Nothing of a rule set stays in the browser: only the session, per tab.
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
});

test('a tab without a session is told how to pair and is shown no rule', async ({ page }) => {
  await prepare(page);
  await page.goto('/');
  await expect(page.getByText('This tab is not paired with the hub.')).toBeVisible();
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await expectAccessible(page, 'not paired');
});

test('the sign-out button is in every view and ends the session: the page is unpaired, the token is dead', async ({ page, request }) => {
  await prepare(page);
  await page.goto(pairingLink(state().config));
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  const token = await page.evaluate(() => sessionStorage.getItem('rules-desktop.session'));
  expect(token).toMatch(/^[0-9a-f]{64}$/);
  for (const view of ['overview', 'rules', 'families']) {
    await page.goto(`/#view=${view}`);
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  }
  await expect(page).toHaveTitle(/^Rules - ./);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByText('This tab is not paired with the hub.')).toBeVisible();
  await expect(page).toHaveTitle('Rules');
  await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.getItem('rules-desktop.session'))).toBeNull();
  const dead = await request.get(`${ORIGIN}/api/rules/snapshot`, { headers: { Authorization: `Bearer ${token}` } });
  expect(dead.status()).toBe(401);
});

test('the data routes need a session and the page carries a strict policy', async ({ request }) => {
  for (const path of ['/api/rules/snapshot', '/api/rules/sources', '/api/rules/search?q=text', '/api/rules/events']) {
    expect((await request.get(path)).status(), path).toBe(401);
  }
  const page = await request.get('/');
  const csp = page.headers()['content-security-policy'] ?? '';
  expect(csp).toContain("default-src 'none'");
  expect(csp).toContain("script-src 'self'");
  expect(csp).not.toContain('unsafe');
  expect(page.headers()['x-content-type-options']).toBe('nosniff');
  // A foreign origin is refused whatever the credential.
  const foreign = await request.get('/api/rules/snapshot', {
    headers: { Origin: 'https://evil.example', Authorization: `Bearer ${state().token}` },
  });
  expect(foreign.status()).toBe(403);
});

test('the title of the tab names the folder of the vault, not its path', async ({ page }) => {
  await pair(page);
  await expect(page).toHaveTitle(`Rules - ${basename(state().vault)}`);
});

test('the three views and their counters', async ({ page }) => {
  await pair(page);
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  // secret has no class on this device: that is a finding, and the page says so.
  await expect(page.getByText('Files without a class on this device (not released): 1')).toBeVisible();
  await view(page, 'Families');
  const table = page.getByRole('table', { name: 'Families' });
  await expect(table.getByRole('row', { name: /^AA / })).toBeVisible();
  await expect(table.getByRole('row', { name: /^BB / })).toBeVisible();
  await view(page, 'Rules');
  await expect(page.locator('tr#rule-AA-01')).toBeVisible();
  // A row of a family opens the list narrowed to it.
  await view(page, 'Families');
  await page.getByRole('button', { name: 'BB', exact: true }).click();
  await expect(page.locator('tr#rule-BB-01')).toBeVisible();
  await expect(page.locator('tr#rule-AA-01')).toHaveCount(0);
});

test('the class of a rule is the one of its file on this device', async ({ page }) => {
  await pair(page);
  await view(page, 'Rules');
  await expect(page.locator('tr#rule-AA-01')).toContainText('public');
  await expect(page.locator('tr#rule-BB-01')).toContainText('internal');
  // `secret` has no entry in sources.json: shown, and marked as not classified.
  await expect(page.locator('tr#rule-SS-01')).toContainText('not classified');
});

test('the keyboard: chord, search, palette and escape', async ({ page }) => {
  await pair(page);
  await page.keyboard.press('g');
  await page.keyboard.press('f');
  await expect(page.getByRole('table', { name: 'Families' })).toBeVisible();
  await page.keyboard.press('g');
  await page.keyboard.press('l');
  await expect(page.locator('tr#rule-AA-01')).toBeVisible();
  await page.keyboard.press('/');
  await expect(page.getByRole('searchbox')).toBeFocused();
  // A letter typed into the box is text, not a shortcut.
  await page.keyboard.type('gl');
  await expect(page.getByRole('searchbox')).toHaveValue('gl');
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('the search reads the texts of the rules', async ({ page }) => {
  await pair(page);
  await view(page, 'Rules');
  await page.getByRole('searchbox').fill('never dropped');
  // The hub reads the texts a moment after it starts: the list narrows when they are in.
  await expect(page.locator('tr#rule-AA-01')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('tr#rule-AA-02')).toHaveCount(0);
  await expect(page.getByText(/1 of \d+/)).toBeVisible();
});

test('the search is emptied in one click on its named button, or with Escape in the field', async ({ page }) => {
  await watchViolations(page);
  await pair(page);
  await view(page, 'Rules');
  const box = page.getByRole('searchbox');
  const clear = page.getByRole('button', { name: 'Clear the search', exact: true });
  // An empty field has no button.
  await expect(clear).toHaveCount(0);
  await box.fill('never dropped');
  await expect(clear).toBeVisible();
  expect(await violations(page)).toEqual([]);
  const top = await page.evaluate(() => window.scrollY);
  await clear.click();
  await expect(box).toHaveValue('');
  await expect(box).toBeFocused();
  await expect(clear).toHaveCount(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(top);

  // Escape: a synthetic key press, which the browser itself does nothing with, so only the page's handler can empty the
  // field (Chrome empties a search field on a real Escape by itself).
  await box.fill('never dropped');
  const escape = () =>
    box.evaluate((el) => {
      const press = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      el.dispatchEvent(press);
      return press.defaultPrevented;
    });
  // The field explains itself (hover hint): while that hint is open the first Escape closes the hint and leaves the
  // text, the next one empties the field.
  let prevented = await escape();
  if ((await box.inputValue()) !== '') prevented = (await escape()) && prevented;
  expect(prevented).toBe(true);
  await expect(box).toHaveValue('');
  // The button is reached with Tab and works with Enter.
  await box.fill('gl');
  await box.press('Tab');
  await expect(clear).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(box).toHaveValue('');
  await expect(box).toBeFocused();
});

test('a rule is shown as text, with its file and its check as data', async ({ page }) => {
  await pair(page);
  await view(page, 'Rules');
  await page.locator('tr#rule-AA-01').getByRole('button').click();
  const detail = page.getByRole('complementary', { name: 'Rule' });
  await expect(detail.getByRole('heading', { name: 'AA-01' })).toBeVisible();
  // The markup in the text is what is read, character for character.
  await expect(detail).toContainText('<b>Not markup</b>');
  expect(await detail.locator('b').count()).toBe(0);
  await expect(detail).toContainText('"type": "grep"');
  await expect(detail).toContainText('alpha/regeln/alpha.md:');
  await page.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);
});

test('a hostile rule set is text, never markup, never a script', async ({ page }) => {
  await pair(page);
  await view(page, 'Rules');
  await expect(page.locator('tr#rule-HX-01')).toContainText('<img src=x onerror=window.__xss=1>');
  await expect(page.locator('tr#rule-HX-02')).toContainText('<svg onload=window.__xss=2>');
  for (const h of HOSTILE) {
    await page.locator(`tr#rule-${h.id}`).getByRole('button').click();
    const detail = page.getByRole('complementary', { name: 'Rule' });
    await expect(detail.getByRole('heading', { name: h.id })).toBeVisible();
    // No element came out of the text.
    // (The head of the panel has the id and the kit's own buttons, whose signs are drawn.)
    expect(await detail.locator('.kit-shell-panel-body').locator('script, img, iframe, svg, details, form, style').count(), h.id).toBe(0);
    expect(await detail.getByRole('heading', { name: h.id }).locator('*').count(), h.id).toBe(0);
    expect(await detail.locator('a[href]').count(), h.id).toBe(0);
  }
  expect(await page.evaluate(() => (window as unknown as { __xss?: unknown }).__xss)).toBeUndefined();
  // The hidden characters of a title are made visible, in the list and in the detail.
  await page.locator('tr#rule-HX-06').getByRole('button').click();
  await expect(page.getByRole('complementary', { name: 'Rule' })).toContainText('⟦U+202E⟧');
  await expect(page.getByRole('complementary', { name: 'Rule' })).toContainText('The text holds hidden characters');
  await expectAccessible(page, 'a hostile rule open');
});

test('a rule file that appears on disk appears on the page by itself', async ({ page }) => {
  await pair(page);
  await view(page, 'Rules');
  await expect(page.locator('tr#rule-AA-01')).toBeVisible();
  // The engine does not trust a file younger than two seconds.
  await page.waitForTimeout(2300);
  writeFileSync(
    join(state().vault, 'rulesets', 'alpha', 'regeln', 'live.md'),
    '# Live\n\n#### `LV-01` - Written while the page was open\n\n```rule\nid = "LV-01",\nseverity = "critical",\n```\n\nA live rule.\n',
  );
  await expect(page.locator('tr#rule-LV-01')).toBeVisible({ timeout: 20_000 });
  // The search follows the change, too.
  await page.getByRole('searchbox').fill('live rule');
  await expect(page.locator('tr#rule-LV-01')).toBeVisible({ timeout: 20_000 });
});

test('German, the dark theme and the palette', async ({ page }) => {
  await pair(page);
  await (await openOptions(page)).getByRole('radio', { name: 'Deutsch', exact: true }).click();
  await expect(tabOf(page, 'Regeln')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.lang)).toBe('de');
  // The float stays open, in the new language, and does not block the page.
  const options = page.getByRole('dialog', { name: 'Optionen' });
  await options.getByRole('radio', { name: 'dunkel', exact: true }).click();
  expect(await page.evaluate(() => document.documentElement.dataset['theme'])).toBe('dark');
  await expectAccessible(page, 'options, dark, German');
  await tabOf(page, 'Regeln').click();
  await expect(page.locator('tr#rule-AA-01')).toBeVisible();
  await expect(options).toBeVisible();
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog', { name: 'Befehlspalette' })).toBeVisible();
  await expectAccessible(page, 'palette, dark, German');
});

for (const scheme of ['light', 'dark'] as const) {
  test(`the areas in the rail and their views as tabs in ${scheme}, by key, by pointer and in a narrow window`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await pair(page);
    await expect(area(page, 'Rule set')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('tab')).toHaveText(['Overview', 'Families', 'Rules', 'Views']);
    expect(await page.evaluate(checkFrame)).toEqual([]);

    // By key: the arrows walk the tabs, Enter goes there; the focus stays on the tab.
    await tabOf(page, 'Overview').focus();
    await page.keyboard.press('ArrowRight');
    await expect(tabOf(page, 'Families')).toBeFocused();
    await expect(tabOf(page, 'Overview')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Enter');
    await expect(tabOf(page, 'Families')).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => page.url()).toBe(`${ORIGIN}/#view=families`);

    // By pointer: another area shows its own views; the way back leads to the view that was left.
    await area(page, 'Check').click();
    await expect(page.getByRole('tab')).toHaveText(['Coverage', 'Waivers', 'Sources']);
    await tabOf(page, 'Waivers').click();
    await expect.poll(() => page.url()).toBe(`${ORIGIN}/#view=waivers`);
    await area(page, 'Rule set').click();
    await expect.poll(() => page.url()).toBe(`${ORIGIN}/#view=families`);
    await area(page, 'Check').click();
    await expect.poll(() => page.url()).toBe(`${ORIGIN}/#view=waivers`);

    // In every width: the frame is whole, nothing reaches past the edge, and the open rule is seen.
    await view(page, 'Rules');
    for (const [width, height] of [[1440, 900], [900, 800], [360, 740]] as const) {
      await page.setViewportSize({ width, height });
      expect(await page.evaluate(checkFrame), `the frame at ${width}`).toEqual([]);
      await expect(tabOf(page, 'Rules')).toBeInViewport();
      // An id stands in one line and the table ends inside the content.
      const list = await page.getByRole('table', { name: 'Rules' }).evaluate((table) => ({
        lines: Math.max(...[...table.querySelectorAll('tbody th code')].map((code) => code.getClientRects().length)),
        over: table.getBoundingClientRect().right - table.closest('main')!.getBoundingClientRect().right,
      }));
      expect(list.lines, `an id at ${width}`).toBe(1);
      expect(list.over, `the table at ${width}`).toBeLessThanOrEqual(0);
      await page.locator('tr#rule-AA-01').getByRole('button').click();
      const detail = page.getByRole('complementary', { name: 'Rule AA-01' });
      await expect(detail).toBeVisible();
      // Once it has come in: half faded in, its text has no contrast to measure.
      await detail.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)).then(() => undefined));
      await expect
        .poll(async () => {
          const box = await detail.boundingBox();
          return box !== null && box.x >= 0 && box.x + box.width <= width + 0.5;
        }, `the rule at ${width}`)
        .toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `the page at ${width}`).toBeLessThanOrEqual(0);
      await expectAccessible(page, `an open rule at ${width} ${scheme}`, { drawer: width < 1440 });
      // Closed with Escape: the focus is back at the rule in the list.
      await page.keyboard.press('Escape');
      await expect(detail).toHaveCount(0);
      await expect(page.locator('tr#rule-AA-01').getByRole('button')).toBeFocused();
    }
  });

  test(`no accessibility violation in ${scheme}: every view and the detail`, async ({ page }) => {
    // Eight runs of axe in one test: 15 to 20 s on an idle machine, past the 30 s of a test on a busy runner
    // (axe was still analysing when the time ran out; nothing was waiting on the page).
    test.slow();
    await page.emulateMedia({ colorScheme: scheme });
    await pair(page);
    await expectAccessible(page, `overview ${scheme}`);
    await view(page, 'Families');
    await expectAccessible(page, `families ${scheme}`);
    await view(page, 'Coverage');
    await expect(page.getByRole('table', { name: 'By family' })).toBeVisible();
    await expectAccessible(page, `coverage ${scheme}`);
    await view(page, 'Waivers');
    await expect(page.getByText('No waiver in this project.')).toBeVisible();
    await expectAccessible(page, `waivers ${scheme}`);
    await page.keyboard.press('g');
    await page.keyboard.press('s');
    await expect(page.getByRole('table', { name: 'Classes' })).toBeVisible();
    await expectAccessible(page, `sources ${scheme}`);
    await view(page, 'Rules');
    await expect(page.locator('tr#rule-AA-01')).toBeVisible();
    await expectAccessible(page, `rules ${scheme}`);
    // Hover and focus show the colours of the app's palette (the accent, the focus ring): no violation either.
    await page.getByRole('menubar').getByRole('menuitem').first().hover();
    await expectAccessible(page, `rules, the pointer on the menu bar ${scheme}`);
    await page.locator('tr#rule-AA-01').getByRole('button').focus();
    await expect(page.locator('tr#rule-AA-01').getByRole('button')).toBeFocused();
    await expectAccessible(page, `rules, a rule in focus ${scheme}`);
    await page.locator('tr#rule-AA-01').getByRole('button').click();
    await expect(page.getByRole('complementary', { name: 'Rule' })).toBeVisible();
    await expectAccessible(page, `detail ${scheme}`);
    // The editor of a rule that may be written, and the form to retire it.
    await page.locator('tr#rule-WR-03').getByRole('button').click();
    const detail = page.getByRole('complementary', { name: 'Rule' });
    await detail.getByRole('button', { name: 'Edit', exact: true }).click();
    await expectAccessible(page, `editor ${scheme}`);
    await detail.getByRole('button', { name: 'Retire' }).click();
    await expectAccessible(page, `retire form ${scheme}`);
    await detail.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'New rule …' }).click();
    await expect(page.getByRole('dialog', { name: 'New rule' })).toBeVisible();
    await expectAccessible(page, `new rule ${scheme}`);
    // The kit's float: the keys on its handle move it, and Home puts it back.
    const newRule = page.getByRole('dialog', { name: 'New rule' });
    const before = await newRule.boundingBox();
    await newRule.getByRole('button', { name: 'Move or resize the window' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => (await newRule.boundingBox())?.x).toBeGreaterThan(before?.x ?? 0);
    await page.keyboard.press('Home');
    await expect.poll(async () => (await newRule.boundingBox())?.x).toBe(before?.x);
    // The first Escape is for the hint the focus opened on the handle, the second one for the dialog.
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'New rule' })).toHaveCount(0);
    // Several rules marked: the bar for the marked.
    await page.getByRole('checkbox', { name: 'Mark WR-01' }).check();
    await expectAccessible(page, `marked ${scheme}`);
    await page.getByRole('button', { name: 'Clear marks' }).click();
    await page.keyboard.press('Control+k');
    await expect(page.getByRole('dialog')).toBeVisible();
    await expectAccessible(page, `palette ${scheme}`);
  });
}

test('Back and Forward walk the views and the open rule, and the address names the place', async ({ page }) => {
  await pair(page);
  const detail = page.getByRole('complementary', { name: 'Rule' });
  await view(page, 'Families');
  await view(page, 'Rules');
  await page.locator('tr#rule-AA-01').getByRole('button').click();
  await expect(detail.getByRole('heading', { name: 'AA-01' })).toBeVisible();
  // The place is in the fragment of the address too: a reload and a link in a new tab open it.
  await expect.poll(() => page.url()).toBe(`${ORIGIN}/#view=rules&rule=AA-01`);
  await page.goBack();
  await expect(detail).toHaveCount(0);
  await expect(page.locator('tr#rule-AA-01')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('table', { name: 'Families' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  await page.goForward();
  await page.goForward();
  await page.goForward();
  await expect(detail.getByRole('heading', { name: 'AA-01' })).toBeVisible();
  await expect.poll(() => page.url()).toBe(`${ORIGIN}/#view=rules&rule=AA-01`);
  // A reload opens the same place.
  await page.reload();
  await expect(detail.getByRole('heading', { name: 'AA-01' })).toBeVisible();
});

test('in a narrow window another view is seen, not the rule that lay over the one before', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await pair(page);
  await view(page, 'Rules');
  await page.locator('tr#rule-AA-01').getByRole('button').click();
  const detail = page.getByRole('complementary', { name: 'Rule AA-01' });
  await expect(detail).toBeVisible();
  await area(page, 'Check').click();
  await expect(detail).toHaveCount(0);
  await expect(page.getByRole('table', { name: 'By family' })).toBeInViewport();
  await expect.poll(() => page.url()).toBe(`${ORIGIN}/#view=coverage`);
  // One step back is the rule again, over its list.
  await page.goBack();
  await expect(detail).toBeVisible();
  await expect.poll(() => page.url()).toBe(`${ORIGIN}/#view=rules&rule=AA-01`);
});

test('in a narrow window a rule picked in the palette is shown, though the view changes with it', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await pair(page);
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox').fill('AA-01');
  await page.getByRole('option', { name: /AA-01/ }).first().click();
  await expect(page.getByRole('complementary', { name: 'Rule AA-01' })).toBeVisible();
  await expect.poll(() => page.url()).toBe(`${ORIGIN}/#view=rules&rule=AA-01`);
});

test('a view is a link: a new tab at its address takes the session of the open tab and shows that view', async ({ page, context }) => {
  await pair(page);
  const link = tabOf(page, 'Families');
  const href = await link.getAttribute('href');
  expect(href).toBe(`${ORIGIN}/#view=families`);
  // An area is a link too, to its first view.
  expect(await area(page, 'Check').getAttribute('href')).toBe(`${ORIGIN}/#view=coverage`);
  // A tab the browser opens itself (its context menu, a middle click): it gets no copy of this tab's session storage.
  const tab = await context.newPage();
  await prepare(tab);
  await tab.goto(href!);
  await expect(tab.getByRole('table', { name: 'Families' })).toBeVisible();
  await expect(tab.locator('[data-status="connection"]')).toContainText('live');
  expect(await tab.evaluate(() => sessionStorage.getItem('rules-desktop.session'))).toBe(state().token);
  await noProblems(tab);
  await tab.close();
  // A plain click on the link stays in the page.
  await link.click();
  await expect(page.getByRole('table', { name: 'Families' })).toBeVisible();
  expect(context.pages()).toHaveLength(1);
});

test('a new tab takes the session of an open tab that answers late', async ({ page, context }) => {
  await pair(page);
  const tab = await context.newPage();
  await prepare(tab);
  // A busy machine: the open tab answers long after the new tab stopped waiting and offered to pair.
  const busy = page.evaluate(() => {
    const end = performance.now() + 1500;
    while (performance.now() < end);
  });
  await tab.goto('/#view=families');
  await busy;
  await expect(tab.getByRole('table', { name: 'Families' })).toBeVisible();
  await expect(tab.locator('[data-status="connection"]')).toContainText('live');
  expect(await tab.evaluate(() => sessionStorage.getItem('rules-desktop.session'))).toBe(state().token);
  await noProblems(tab);
  await tab.close();
});

test('a window that gets the focus back asks the hub for a scan, at most every few seconds', async ({ page }) => {
  const rescans: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/rules/rescan')) rescans.push(r.url());
  });
  await pair(page);
  // Whatever the load itself asked for is over once the pause of the page has passed.
  await page.waitForTimeout(5200);
  const before = rescans.length;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => rescans.length).toBe(before + 1);
  // A second focus right after is not asked again.
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForTimeout(500);
  expect(rescans.length).toBe(before + 1);
});

test('Back is never trapped by a rule that is gone: the entry of an open rule that vanished is replaced', async ({ page }) => {
  await pair(page);
  await view(page, 'Rules');
  await page.waitForTimeout(2300);
  const file = join(state().vault, 'rulesets', 'alpha', 'regeln', 'gone.md');
  writeFileSync(
    file,
    '# Gone\n\n#### `GN-01` - Written to be removed\n\n```rule\nid = "GN-01",\nseverity = "critical",\n```\n\nA short-lived rule.\n',
  );
  await expect(page.locator('tr#rule-GN-01')).toBeVisible({ timeout: 20_000 });
  await page.locator('tr#rule-GN-01').getByRole('button').click();
  const detail = page.getByRole('complementary', { name: 'Rule' });
  await expect(detail.getByRole('heading', { name: 'GN-01' })).toBeVisible();
  // The file goes while its rule is open: the page closes it by itself, with a word.
  rmSync(file);
  await expect(detail).toHaveCount(0, { timeout: 20_000 });
  await expect(page.locator('tr#rule-GN-01')).toHaveCount(0);
  // Back walks on to the place before, however often the page is asked: it is not held at the rule that is
  // gone (before, each visit of its entry made a new entry after it, and Back never got past it).
  const overview = page.getByRole('heading', { name: 'Overview' });
  for (let i = 0; i < 4 && !(await overview.isVisible()); i++) {
    await page.goBack();
    await page.waitForTimeout(1500);
  }
  await expect(overview).toBeVisible();
  // The hub answers 404 for the rule that is gone (that is what closes it), and Chrome reports a 404 as a finding
  // of the console: that one is expected here, nothing else is.
  const seen = consoleProblems.get(page) ?? [];
  const rest = seen.filter((m) => !m.includes('404'));
  seen.splice(0, seen.length, ...rest);
});

test('a rule is edited, taken back, retired and reinstated in the browser, and only the wanted lines of the files move', async ({
  page,
}) => {
  await pair(page);
  await view(page, 'Rules');
  const detail = page.getByRole('complementary', { name: 'Rule' });
  const toast = page.getByRole('status').filter({ hasText: /Saved\.|Taken back\./ });

  // Edit: the severity and the title of WR-01.
  await page.locator('tr#rule-WR-01').getByRole('button').click();
  await detail.getByRole('button', { name: 'Edit', exact: true }).click();
  await detail.getByLabel('Severity').selectOption('critical');
  await detail.getByLabel('Title (one line)').fill('Edited title');
  await detail.getByRole('button', { name: 'Save' }).click();
  await expect(toast).toContainText('Saved.');
  await expect(detail.getByRole('heading', { name: 'Edited title' })).toBeVisible();
  expect(changedLines(state().vault)).toEqual([
    '-severity: recommended',
    '+severity: critical',
    '-#### `WR-01` — first writable',
    '+#### `WR-01` — Edited title',
  ]);

  // Undo: the file is what it was, byte for byte (nothing differs from the start any more).
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(toast).toContainText('Taken back.');
  await expect.poll(() => changedLines(state().vault)).toEqual([]);
  expect(changedFiles(state().vault)).toEqual([]);

  // Retire WR-02 with a reason: it leaves the list, its file moves to _retired, the overview lists it.
  await page.locator('tr#rule-WR-02').getByRole('button').click();
  await detail.getByRole('button', { name: 'Edit', exact: true }).click();
  await detail.getByRole('button', { name: 'Retire' }).click();
  await detail.getByLabel('Reason (optional)').fill('merged elsewhere');
  await detail.getByRole('button', { name: 'Retire this rule' }).click();
  await expect(page.locator('tr#rule-WR-02')).toHaveCount(0);
  expect(changedFiles(state().vault).some((l) => l.includes('_retired'))).toBe(true);
  // Only WR-02 moved: the other two rules are untouched.
  expect(changedFiles(state().vault).every((l) => l.includes('WR-02'))).toBe(true);

  // Reinstate from the overview: the file is where it was.
  await view(page, 'Overview');
  await page.getByRole('button', { name: 'Reinstate' }).click();
  await view(page, 'Rules');
  await expect(page.locator('tr#rule-WR-02')).toBeVisible();
  await expect.poll(() => changedFiles(state().vault)).toEqual([]);
});

test('a file is put beside a rule with the buttons of its detail, and what needs the camera says why', async ({ page }) => {
  await pair(page);
  await view(page, 'Rules');
  const detail = page.getByRole('complementary', { name: 'Rule' });
  await page.locator('tr#rule-WR-01').getByRole('button').click();
  const bar = detail.locator('[data-attach]');
  await expect(bar.getByRole('button', { name: 'Attach file' })).toBeVisible();

  // The choice of Video: a file, and the camera, which this app does not use.
  await bar.locator('[data-choice="video"] summary').click();
  const video = bar.getByRole('group', { name: 'Video' });
  await expect(video.getByRole('button', { name: 'Upload a file' })).toBeVisible();
  // `aria-disabled` and still pressable (it says why): Playwright waits for an enabled element unless forced.
  await video.getByRole('button', { name: /Record with the camera/ }).click({ force: true });
  await expect(page.getByRole('status').filter({ hasText: 'This app does not use the camera.' })).toBeVisible();
  // Opening the other choice closes this one; Escape closes that and gives the focus back to its button.
  await bar.locator('[data-choice="image"] summary').click();
  await expect(video).toBeHidden();
  const image = bar.getByRole('group', { name: 'Image' });
  await expect(image.getByRole('button', { name: /Take a screenshot/ })).toBeVisible();
  await expectAccessible(page, 'the choice of Image open');
  if (process.env.RULES_E2E_PICTURES) await page.screenshot({ path: join(process.env.RULES_E2E_PICTURES, 'attach-bar.png') });
  await page.keyboard.press('Escape');
  await expect(image).toBeHidden();
  await expect(detail).toBeVisible();

  // A picture: it lands below assets/images of the rule set under a name the engine makes, and the page says where.
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  await bar.locator('[data-attach-input="image"]').setInputFiles({ name: 'beleg eins.png', mimeType: 'image/png', buffer: png });
  await expect(page.getByRole('status').filter({ hasText: 'Attached: assets/images/WR-01-beleg-eins.png' })).toBeVisible();
  const placed = join(state().vault, 'rulesets', 'gamma', 'assets', 'images', 'WR-01-beleg-eins.png');
  expect(readFileSync(placed).equals(png)).toBe(true);
  // The same name again: nothing is replaced, the engine says the file is there.
  await bar.locator('[data-attach-input="image"]').setInputFiles({ name: 'beleg eins.png', mimeType: 'image/png', buffer: Buffer.concat([png, png]) });
  await expect(page.getByRole('status').filter({ hasText: /Not attached: .*is there already/ })).toBeVisible();
  expect(readFileSync(placed).equals(png)).toBe(true);
  // What is no picture is not taken as one.
  await bar.locator('[data-attach-input="image"]').setInputFiles({ name: 'kein-bild.png', mimeType: 'image/png', buffer: Buffer.from('MZ not a picture') });
  await expect(page.getByRole('status').filter({ hasText: 'Not attached: a file of this kind is not taken' })).toBeVisible();
  expect(existsSync(join(state().vault, 'rulesets', 'gamma', 'assets', 'images', 'kein-bild.png'))).toBe(false);
  // The hub answers 415 for it, and Chrome reports that as a finding of the console: expected here, nothing else is.
  const seen = consoleProblems.get(page) ?? [];
  const rest = seen.filter((m) => !m.includes('415'));
  expect(seen.length - rest.length).toBe(1);
  seen.splice(0, seen.length, ...rest);
  // The tests after this one read what changed in the rule set.
  rmSync(join(state().vault, 'rulesets', 'gamma', 'assets'), { recursive: true, force: true });
});

test('the text of a rule leads to the rules and the tasks it names', async ({ page }) => {
  await pair(page);
  await view(page, 'Rules');
  await page.locator('tr#rule-WR-03').getByRole('button').click();
  const detail = page.getByRole('complementary', { name: 'Rule' });
  await expect(detail.getByRole('heading', { name: 'WR-03' })).toBeVisible();
  // The task: tasks-desktop of this machine, at the port the family names, in a new tab.
  const task = detail.getByRole('link', { name: 'pub/a-task-of-the-tests' });
  await expect(task).toHaveAttribute('href', `http://127.0.0.1:${TASKS_PORT}/#task=pub%2Fa-task-of-the-tests`);
  await expect(task).toHaveAttribute('target', '_blank');
  await expect(task).toHaveAttribute('rel', 'noopener noreferrer');
  // Two links: an id that is no rule of the snapshot (ZZ-99) and the rule itself stay text.
  await expect(detail.getByRole('link')).toHaveCount(2);
  await expect(detail.locator('pre.text')).toContainText('The text of WR-03. See AA-01, ZZ-99 and `pub/a-task-of-the-tests`.');

  const rule = detail.getByRole('link', { name: 'AA-01' });
  expect(await rule.getAttribute('href')).toBe('/#view=rules&rule=AA-01');
  await rule.focus();
  await page.keyboard.press('Enter');
  const heading = detail.getByRole('heading', { name: 'AA-01' });
  await expect(heading).toBeFocused();
  await expect.poll(() => page.url()).toBe(`${ORIGIN}/#view=rules&rule=AA-01`);
  await page.goBack();
  await expect(detail.getByRole('heading', { name: 'WR-03' })).toBeVisible();
});

test('an intent of another app is pasted or chosen as a file: it shows the rule or fills the form, and writes nothing', async ({ page }) => {
  const golden = (name: string) => readFileSync(new URL(`../src/lib/wkd-intent/${name}.json`, import.meta.url), 'utf8');
  const file = (name: string, text: string) => ({ name, mimeType: 'application/json', buffer: Buffer.from(text) });
  await pair(page);
  await view(page, 'Rules');
  const box = page.locator('details.intent');
  await box.locator('summary').click();
  const field = box.getByRole('textbox', { name: 'Insert an intent' });
  const chooser = box.getByLabel('Or its file:');
  await expectAccessible(page, 'the intent field');

  // Pasted: the rule it names is open, the field is empty again.
  await field.fill(golden('rules.show').replace('LUA-12', 'AA-01'));
  await box.getByRole('button', { name: 'Take' }).click();
  await expect(page.getByRole('heading', { name: 'AA-01' })).toBeVisible();
  await expect(field).toHaveValue('');

  // Refused: an action of another app, with its text in the field; and a file that is too big, unread.
  await chooser.setInputFiles(file('task.json', golden('tasks.show')));
  await expect(box.getByText('this target does not take tasks.show')).toBeVisible();
  await expect(field).toHaveValue(/tasks\.show/);
  await chooser.setInputFiles(file('big.json', ' '.repeat(64 * 1024 + 1)));
  await expect(box.getByText('larger than 65536 bytes')).toBeVisible();
  await expect(box.getByText('this target does not take tasks.show')).toHaveCount(0);
  await expect(field).toHaveValue('');

  // A finding from a file: the form is filled in, its preview is a dry run of the engine.
  const before = changedFiles(state().vault);
  await chooser.setInputFiles(file('rule.json', golden('rules.new')));
  const dialog = page.getByRole('dialog', { name: 'New rule' });
  await expect(dialog.getByLabel('Title (one line)')).toHaveValue('the same check fails in three repositories');
  await expect(dialog.getByLabel('Text')).toHaveValue('a global is set at load time\n\nlua/example/init.lua:3');
  await dialog.getByLabel('Family (letters, e.g. DEP)').fill('WR');
  await dialog.getByLabel('Rule set (name; empty: the first)').fill('gamma');
  await dialog.getByRole('button', { name: 'Preview' }).click();
  await expect(dialog.getByText(/^This would create WR-\d+\.$/)).toBeVisible();
  expect(changedFiles(state().vault)).toEqual(before);
});

test('a new rule is previewed, made with the next id and taken back, and only its own file appears', async ({ page }) => {
  await pair(page);
  await view(page, 'Rules');
  await page.getByRole('button', { name: 'New rule …' }).click();
  const dialog = page.getByRole('dialog', { name: 'New rule' });
  await dialog.getByLabel('Family (letters, e.g. DEP)').fill('WR');
  // The engine names the next id of the family (WR-01 to WR-03 exist, one of them was retired and came back).
  await expect(dialog.getByText('Next id: WR-04')).toBeVisible();
  await dialog.getByLabel('Title (one line)').fill('A brand new rule');
  await dialog.getByLabel('Severity').selectOption('critical');
  await dialog.getByLabel('Text').fill('What the new rule says.');
  // The first rule set is alpha: the rule is made in gamma, where the page may write one file per rule.
  await dialog.getByLabel('Rule set (name; empty: the first)').fill('gamma');

  // Preview: the engine says what would happen, and nothing is written.
  await dialog.getByRole('button', { name: 'Preview' }).click();
  await expect(dialog.getByText('This would create WR-04.')).toBeVisible();
  expect(changedFiles(state().vault)).toEqual([]);

  // Create: the dialog closes, the new rule is open, and one file appeared.
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(dialog).toHaveCount(0);
  const detail = page.getByRole('complementary', { name: 'Rule' });
  await expect(detail.getByRole('heading', { name: 'WR-04' })).toBeVisible();
  await expect(page.locator('tr#rule-WR-04')).toBeVisible();
  const files = () => changedFiles(state().vault);
  expect(files()).toHaveLength(1);
  expect(files()[0]).toContain('_rules/WR/WR-04.md');
  const written = readFileSync(join(state().vault, 'rulesets', 'gamma', '_rules', 'WR', 'WR-04.md'), 'utf8');
  expect(written).toContain('id: WR-04');
  expect(written).toContain('severity: critical');
  expect(written).toContain('What the new rule says.');

  // Undo: the engine's way back retires the new rule (its id stays taken), so it leaves the list.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('tr#rule-WR-04')).toHaveCount(0);
  expect(files().every((l) => l.includes('WR-04'))).toBe(true);
  expect(files().some((l) => l.includes('_retired'))).toBe(true);
});

test('several rules are changed in one request and taken back, and only their severity lines move', async ({ page }) => {
  await pair(page);
  await view(page, 'Rules');
  // A rule in a document cannot be marked: the page does not write it.
  await expect(page.getByRole('checkbox', { name: 'Mark AA-01' })).toBeDisabled();
  await page.getByRole('checkbox', { name: 'Mark WR-01' }).check();
  await page.getByRole('checkbox', { name: 'Mark WR-03' }).check();
  await expect(page.getByText('2 marked')).toBeVisible();
  await page.getByLabel('Set severity of the marked').selectOption('critical');
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByRole('status').filter({ hasText: '2 rules saved.' })).toBeVisible();
  expect(changedLines(state().vault).sort()).toEqual([
    '+severity: critical',
    '+severity: critical',
    '-severity: nice-to-have',
    '-severity: recommended',
  ]);
  // The marks are gone, and one Undo takes both back.
  await expect(page.getByText('2 marked')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => changedLines(state().vault)).toEqual([]);
});

test('a change that met another version is not written until the person chooses, and then lands on the new version', async ({
  page,
}) => {
  await pair(page);
  await view(page, 'Rules');
  const detail = page.getByRole('complementary', { name: 'Rule' });
  await page.locator('tr#rule-WR-01').getByRole('button').click();
  await detail.getByRole('button', { name: 'Edit', exact: true }).click();
  await detail.getByLabel('Severity').selectOption('nice-to-have');

  // Somebody else changes the file while the editor is open.
  const file = join(state().vault, 'rulesets', 'gamma', '_rules', 'WR', 'WR-01.md');
  writeFileSync(file, readFileSync(file, 'utf8').replace('The text of WR-01.', 'The text of WR-01, changed elsewhere.'));
  await detail.getByRole('button', { name: 'Save' }).click();

  // Nothing is written: the center shows the field and both versions.
  const center = page.getByRole('dialog', { name: 'Changed in the meantime' });
  await expect(center).toBeVisible();
  await expect(center.getByRole('row', { name: /severity/ })).toContainText('nice-to-have');
  await expectAccessible(page, 'conflict center');
  expect(readFileSync(file, 'utf8')).toContain('severity: recommended');
  expect(readFileSync(file, 'utf8')).toContain('changed elsewhere');

  // Escape in the list does not lose the changes; the person decides with a button.
  await page.keyboard.press('Escape');
  await expect(center).toBeVisible();

  // The person writes the change onto the new version: their line changes, the other change stays.
  await center.getByRole('button', { name: 'Write my change onto the new version' }).click();
  await expect(center).toHaveCount(0);
  await expect.poll(() => readFileSync(file, 'utf8')).toContain('severity: nice-to-have');
  expect(readFileSync(file, 'utf8')).toContain('changed elsewhere');
});

test('the coverage shows how the rules apply per family, and a row opens the list of its family', async ({ page }) => {
  await pair(page);
  await page.keyboard.press('g');
  await page.keyboard.press('c');
  await expect(page.getByRole('heading', { name: 'Coverage' })).toBeVisible();
  const table = page.getByRole('table', { name: 'By family' });
  // The sums of the row are the rules of the family: a check, only an agent, or manual.
  const row = table.getByRole('row', { name: /^BB / });
  await expect(row).toBeVisible();
  const cells = (await row.getByRole('cell').allInnerTexts()).map((c) => parseInt(c, 10));
  const [total, check, agent, manual] = cells as [number, number, number, number];
  expect(check + agent + manual).toBe(total);
  expect(total).toBeGreaterThan(0);
  await table.getByRole('button', { name: 'BB', exact: true }).click();
  await expect(page.locator('tr#rule-BB-01')).toBeVisible();
  await expect(page.locator('tr#rule-AA-01')).toHaveCount(0);
});

test('a waiver is made, renewed, taken back and removed in the project of the device, and only its file moves', async ({ page }) => {
  await pair(page);
  const file = join(state().config, '..', 'project', '.rules-waivers.json');
  await page.keyboard.press('g');
  await page.keyboard.press('w');
  await expect(page.getByRole('heading', { name: 'Waivers' })).toBeVisible();
  await expect(page.getByText('No waiver in this project.')).toBeVisible();

  // Waive: the file of the project appears, written whole with the keys sorted.
  await page.getByLabel('Rule', { exact: true }).fill('WR-01');
  await page.getByLabel('Reason', { exact: true }).fill('legacy until the rewrite');
  await page.getByLabel('Last day (YYYY-MM-DD)', { exact: true }).fill('2099-12-31');
  await page.getByRole('button', { name: 'Waive', exact: true }).click();
  const row = page.locator('tr#waiver-WR-01');
  await expect(row).toBeVisible();
  await expect(row).toContainText('2099-12-31');
  await expect(row).toContainText('valid');
  const waived = '{\n  "WR-01": {\n    "expires": "2099-12-31",\n    "reason": "legacy until the rewrite"\n  }\n}\n';
  expect(readFileSync(file, 'utf8')).toBe(waived);

  // Renew without an end: the short form of the file.
  await row.getByRole('button', { name: 'Renew …' }).click();
  await page.getByLabel('No last day').check();
  await page.getByRole('button', { name: 'Renew', exact: true }).click();
  await expect(row).toContainText('no end');
  expect(readFileSync(file, 'utf8')).toBe('{\n  "WR-01": "legacy until the rewrite"\n}\n');

  // Undo brings the last day back, byte for byte.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(row).toContainText('2099-12-31');
  expect(readFileSync(file, 'utf8')).toBe(waived);

  // Remove: the file keeps an empty object.
  await row.getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText('No waiver in this project.')).toBeVisible();
  expect(readFileSync(file, 'utf8')).toBe('{}\n');
});

/** Holds the next write of the page on its way until `release` is called; later writes pass. */
async function holdNextWrite(page: Page): Promise<{ held: () => boolean; release: () => void }> {
  let open: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => (open = resolve));
  let held = false;
  await page.route('**/api/rules/ops', async (route) => {
    if (!held) {
      held = true;
      await gate;
    }
    // Handed on (to an older hold or to the hub); the route stays, a later write just passes it.
    await route.fallback();
  });
  return {
    held: () => held,
    release: () => open(),
  };
}

test('a form sent while another write is on its way sends what it said at the click, and keeps what was typed since', async ({
  page,
}) => {
  // Two flows, each with a write held on its way.
  test.slow();
  await pair(page);

  // Waivers: a waiver sent while the removal of another is on its way waits for it; its reason is the one of the
  // click, not the one typed meanwhile, and what was typed meanwhile stays in the form.
  const file = join(state().config, '..', 'project', '.rules-waivers.json');
  await page.keyboard.press('g');
  await page.keyboard.press('w');
  await expect(page.getByText('No waiver in this project.')).toBeVisible();
  await page.getByLabel('Rule', { exact: true }).fill('WR-01');
  await page.getByLabel('Reason', { exact: true }).fill('first');
  await page.getByRole('button', { name: 'Waive', exact: true }).click();
  await expect(page.locator('tr#waiver-WR-01')).toBeVisible();
  const gate = await holdNextWrite(page);
  await page.locator('tr#waiver-WR-01').getByRole('button', { name: 'Remove' }).click();
  await expect.poll(gate.held).toBe(true);
  await page.getByLabel('Rule', { exact: true }).fill('WR-02');
  await page.getByLabel('Reason', { exact: true }).fill('second at the click');
  await page.getByRole('button', { name: 'Waive', exact: true }).click();
  await page.getByLabel('Reason', { exact: true }).fill('typed later');
  gate.release();
  await expect(page.locator('tr#waiver-WR-02')).toBeVisible();
  await expect(page.locator('tr#waiver-WR-01')).toBeHidden();
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ 'WR-02': 'second at the click' });
  await expect(page.getByLabel('Reason', { exact: true })).toHaveValue('typed later');
  await page.locator('tr#waiver-WR-02').getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText('No waiver in this project.')).toBeVisible();
  expect(readFileSync(file, 'utf8')).toBe('{}\n');
  await page.getByLabel('Reason', { exact: true }).fill('');

  // Views: a rename asked for while a fold is on its way writes the title of the click.
  const views = join(state().vault, 'views', 'gate-e2e.md');
  // The focus is still in a field of the waivers: the tab, not the keys.
  await view(page, 'Views');
  const tab = page.getByRole('region', { name: 'Views', exact: true });
  await openNewView(tab);
  await tab.getByLabel('Title', { exact: true }).fill('Gate e2e');
  await tab.getByLabel('Drawn as').selectOption('list');
  await tab.getByLabel('Grouped by').selectOption('severity');
  await tab.getByRole('button', { name: 'Make the view' }).click();
  await expect.poll(() => existsSync(views)).toBe(true);
  await expect(tab.getByLabel('View', { exact: true })).toHaveValue('gate-e2e');
  const fold = await holdNextWrite(page);
  await tab.getByRole('button', { name: /^critical/, expanded: true }).click();
  await expect.poll(fold.held).toBe(true);
  await tab.getByLabel('New title').fill('Held e2e');
  await tab.getByRole('button', { name: 'Rename', exact: true }).click();
  await tab.getByLabel('New title').fill('Typed later');
  fold.release();
  await expect.poll(() => readFileSync(views, 'utf8')).toMatch(/^title: Held e2e$/m);
  expect(readFileSync(views, 'utf8')).toMatch(/collapsed/);
  await expect(tab.getByLabel('New title')).toHaveValue('Typed later');
  await tab.getByLabel('New title').fill('');
  await tab.getByRole('button', { name: 'Delete the view' }).click();
  await tab.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect.poll(() => existsSync(views)).toBe(false);
});

test('a class is set, a change that releases more is asked first, and only sources.json moves', async ({ page }) => {
  await pair(page);
  const file = join(state().config, 'sources.json');
  const keys = (): Record<string, { class: string }> =>
    (JSON.parse(readFileSync(file, 'utf8')) as { sources: Record<string, { class: string }> }).sources;
  await page.keyboard.press('g');
  await page.keyboard.press('s');
  await expect(page.getByRole('table', { name: 'Classes' })).toBeVisible();

  // A key the hub refuses is not written, and what the person typed stays.
  const keyInput = page.getByLabel('Rule set (name as it starts the source, e.g. gamma)', { exact: true });
  await keyInput.fill('bad key');
  await page.getByRole('button', { name: 'Set a class', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'could not be saved' })).toBeVisible();
  await expect(keyInput).toHaveValue('bad key');
  expect(keys()['bad key']).toBeUndefined();

  // Adding a key that holds something back needs no question.
  await keyInput.fill('delta');
  await page.locator('form.add select').selectOption('private');
  await page.getByRole('button', { name: 'Set a class', exact: true }).click();
  await expect(page.getByRole('row', { name: /^delta / })).toBeVisible();
  expect(keys()['delta']).toEqual({ class: 'private' });
  expect(keys()['alpha']).toEqual({ class: 'public' });

  // Releasing more is asked first; "No" writes nothing.
  const select = page.getByLabel('delta: Class', { exact: true });
  // (a person has the focus on the field; `selectOption` alone does not move it there)
  await select.focus();
  await select.selectOption('public');
  const ask = page.getByRole('alertdialog');
  await expect(ask).toBeVisible();
  expect(keys()['delta']).toEqual({ class: 'private' });
  // The focus is on the answer that releases nothing, Tab stays in the question, Escape says no and gives the focus back.
  await expect(ask.getByRole('button', { name: 'No', exact: true })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(ask.getByRole('button', { name: 'Yes, release more', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(ask).toHaveCount(0);
  await expect(select).toBeFocused();
  expect(keys()['delta']).toEqual({ class: 'private' });
  await select.selectOption('public');
  await ask.getByRole('button', { name: 'No', exact: true }).click();
  await expect(ask).toHaveCount(0);
  expect(keys()['delta']).toEqual({ class: 'private' });
  // The select shows what is in force, not the choice that was not written.
  await expect(select).toHaveValue('private');

  // "Yes" sends it again with the word of the person.
  await select.selectOption('public');
  await ask.getByRole('button', { name: 'Yes, release more', exact: true }).click();
  await expect(ask).toHaveCount(0);
  await expect.poll(() => keys()['delta']).toEqual({ class: 'public' });

  // Take the key away again (asked first if that releases more).
  await page.getByRole('row', { name: /^delta / }).getByRole('button', { name: 'Take away' }).click();
  if (await ask.isVisible()) await ask.getByRole('button', { name: 'Yes, release more', exact: true }).click();
  await expect.poll(() => keys()['delta']).toBeUndefined();
  // The hub answers 409 to a change that releases more (that is what makes the page ask) and 400 to a bad key, and Chrome reports them as a
  // finding of the console: those are expected here, nothing else is.
  const seen = consoleProblems.get(page) ?? [];
  seen.splice(0, seen.length, ...seen.filter((m) => !m.includes('409') && !m.includes('400')));
});

test('a saved view is made, drawn as columns, a list and a matrix, renamed, folded and deleted, and lives in the vault', async ({ page }) => {
  await pair(page);
  const vault = state().vault;
  const file = (slug: string) => join(vault, 'views', `${slug}.md`);
  await page.keyboard.press('g');
  await page.keyboard.press('v');
  const tab = page.getByRole('region', { name: 'Views', exact: true });
  await expect(tab).toBeVisible();
  // The form for a new view stays as the person left it: open it when it is folded.
  const openNew = (): Promise<void> => openNewView(tab);

  // Made: columns by family; the file is in the vault, the groups are the families of the rules.
  await openNew();
  await tab.getByLabel('Title', { exact: true }).fill('By family e2e');
  await tab.getByLabel('Drawn as').selectOption('columns');
  await tab.getByLabel('Grouped by').selectOption('family');
  await tab.getByRole('button', { name: 'Make the view' }).click();
  await expect.poll(() => existsSync(file('by-family-e2e'))).toBe(true);
  expect(readFileSync(file('by-family-e2e'), 'utf8')).toMatch(/^group_by: family$/m);
  const columns = tab.getByRole('group', { name: 'By family e2e' }).or(tab.getByRole('region', { name: 'By family e2e' })).first();
  await expect(columns).toBeVisible();
  await expect(tab.locator('[data-group]').first()).toBeVisible();
  // A rule of a group opens its detail.
  await tab.locator('[data-group] button.rule').first().click();
  await expect(page.getByRole('complementary', { name: 'Rule' })).toBeVisible();
  await expectAccessible(page, 'a saved view as columns');

  // Renamed: the title in the file, on the version read.
  await tab.getByLabel('New title').fill('Families e2e');
  await tab.getByRole('button', { name: 'Rename', exact: true }).click();
  await expect.poll(() => readFileSync(file('by-family-e2e'), 'utf8')).toMatch(/^title: Families e2e$/m);
  await expect(tab.getByLabel('View', { exact: true })).toHaveValue('by-family-e2e');

  // A matrix of severity by status: a count per cell, a cell opens its rules.
  await openNew();
  await tab.getByLabel('Title', { exact: true }).fill('Matrix e2e');
  await tab.getByLabel('Drawn as').selectOption('matrix');
  await tab.getByLabel('Grouped by').selectOption('severity');
  await tab.getByLabel('and across by').selectOption('status');
  await tab.getByRole('button', { name: 'Make the view' }).click();
  await expect.poll(() => existsSync(file('matrix-e2e'))).toBe(true);
  await expect(tab.getByLabel('View', { exact: true })).toHaveValue('matrix-e2e');
  const count = tab.getByRole('button', { name: /^critical, active: \d+ rules$/ });
  await expect(count).toBeVisible();
  await count.click();
  await expect(tab.getByRole('list', { name: /^critical, active: \d+ rules$/ })).toBeVisible();
  await expectAccessible(page, 'a saved view as a matrix');

  // A list by severity: a group folded is kept in the file.
  await openNew();
  await tab.getByLabel('Title', { exact: true }).fill('List e2e');
  await tab.getByLabel('Drawn as').selectOption('list');
  await tab.getByLabel('Grouped by').selectOption('severity');
  await tab.getByRole('button', { name: 'Make the view' }).click();
  await expect.poll(() => existsSync(file('list-e2e'))).toBe(true);
  // The file is written before the page switches to the new view: until then the matrix is drawn, whose count
  // button `critical, active: N rules` would be hit and fold nothing. Wait for the list and take its fold button.
  await expect(tab.getByLabel('View', { exact: true })).toHaveValue('list-e2e');
  const fold = tab.getByRole('button', { name: /^critical/, expanded: true });
  await fold.click();
  await expect(tab.getByRole('button', { name: /^critical/, expanded: false })).toBeVisible();
  await expect.poll(() => readFileSync(file('list-e2e'), 'utf8')).toMatch(/collapsed/);

  // Deleted after a question; "Keep it" deletes nothing.
  await tab.getByRole('button', { name: 'Delete the view' }).click();
  await tab.getByRole('button', { name: 'Keep it' }).click();
  expect(existsSync(file('list-e2e'))).toBe(true);
  await tab.getByRole('button', { name: 'Delete the view' }).click();
  await tab.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect.poll(() => existsSync(file('list-e2e'))).toBe(false);
  for (const slug of ['by-family-e2e', 'matrix-e2e']) rmSync(file(slug), { force: true });
});

test('a rule dragged to another group of a view, or moved with Shift and a key, writes that field, and Undo takes it back', async ({ page }) => {
  await pair(page);
  const vault = state().vault;
  const rule = join(vault, 'rulesets', 'gamma', '_rules', 'WR', 'WR-03.md');
  const retired = join(vault, 'rulesets', 'gamma', '_retired', 'WR', 'WR-03.md');
  const toast = page.getByRole('status').filter({ hasText: /Saved\.|Taken back\./ });
  await page.keyboard.press('g');
  await page.keyboard.press('v');
  const tab = page.getByRole('region', { name: 'Views', exact: true });
  const make = async (title: string, groupBy: string): Promise<void> => {
    await openNewView(tab);
    await tab.getByLabel('Title', { exact: true }).fill(title);
    await tab.getByLabel('Drawn as').selectOption('columns');
    await tab.getByLabel('Grouped by').selectOption(groupBy);
    await tab.getByRole('button', { name: 'Make the view' }).click();
    await expect(tab.getByLabel('View', { exact: true })).toHaveValue(title.toLowerCase().replace(/ /g, '-'));
  };
  const item = (group: string) => tab.locator(`[data-group="${group}"] [data-view-item="WR-03"]`);

  // By severity: WR-03 is nice-to-have; Shift+h moves it to the group before (recommended), on its version.
  await make('Severity drag e2e', 'severity');
  await item('nice-to-have').focus();
  await page.keyboard.press('Shift+h');
  await expect(toast).toContainText('Saved.');
  await expect.poll(() => readFileSync(rule, 'utf8')).toMatch(/^severity: recommended$/m);
  await expect(item('recommended')).toBeFocused();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(toast).toContainText('Taken back.');
  await expect.poll(() => readFileSync(rule, 'utf8')).toMatch(/^severity: nice-to-have$/m);

  // The mouse: onto the column of critical, and back.
  await item('nice-to-have').dragTo(tab.locator('[data-group="critical"]'));
  await expect.poll(() => readFileSync(rule, 'utf8')).toMatch(/^severity: critical$/m);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => readFileSync(rule, 'utf8')).toMatch(/^severity: nice-to-have$/m);
  await expectAccessible(page, 'a view whose rules can be dragged');

  // By status: retired is a retire, back to active a reinstate.
  await make('Status drag e2e', 'status');
  await item('active').focus();
  await page.keyboard.press('Shift+l');
  await expect.poll(() => existsSync(retired)).toBe(true);
  expect(existsSync(rule)).toBe(false);
  await item('retired').focus();
  await page.keyboard.press('Shift+h');
  await expect.poll(() => existsSync(rule)).toBe(true);
  expect(existsSync(retired)).toBe(false);

  // By family: the engine does not write it; the page says why and writes nothing.
  const before = readFileSync(rule, 'utf8');
  await make('Family drag e2e', 'family');
  await item('WR').focus();
  await page.keyboard.press('Shift+l');
  await expect(page.getByText('This field is not written by a drag', { exact: false })).toBeVisible();
  expect(readFileSync(rule, 'utf8')).toBe(before);
  for (const slug of ['severity-drag-e2e', 'status-drag-e2e', 'family-drag-e2e']) rmSync(join(vault, 'views', `${slug}.md`), { force: true });
});

test('a family opened as a view from its context menu shows its rules grouped, writes nothing, and is saved on request', async ({ page }) => {
  await pair(page);
  const vault = state().vault;
  const file = join(vault, 'views', 'wr.md');
  rmSync(file, { force: true });
  await view(page, 'Families');
  const row = page.getByRole('row').filter({ has: page.getByRole('button', { name: 'WR', exact: true }) });
  await row.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Context menu' });
  await expect(menu).toBeVisible();
  await expectAccessible(page, 'the context menu of a family');
  await menu.getByRole('menuitem', { name: 'Grouped by Severity' }).click();

  const tab = page.getByRole('region', { name: 'Views', exact: true });
  await expect(tab.getByRole('status').filter({ hasText: 'The rules of WR, not saved as a view.' })).toBeVisible();
  await expect(tab.locator('[data-group] [data-view-item="WR-03"]')).toBeVisible();
  // Only the rules of the family, and nothing written.
  await expect(tab.locator('[data-view-item]:not([data-view-item^="WR-"])')).toHaveCount(0);
  expect(existsSync(file)).toBe(false);

  await tab.getByRole('button', { name: 'Save as a view' }).click();
  await expect.poll(() => existsSync(file)).toBe(true);
  expect(readFileSync(file, 'utf8')).toMatch(/^sel_families: \[?WR\]?$/m);
  await expect(tab.getByLabel('View', { exact: true })).toHaveValue('wr');

  // The saved view is a target too: its rules by another field, the file as it was.
  const before = readFileSync(file, 'utf8');
  await tab.getByLabel('View', { exact: true }).focus();
  await page.keyboard.press('Shift+F10');
  await expect(menu.getByRole('menuitem')).toHaveText(['Grouped by Status', 'Grouped by Waiver']);
  await menu.getByRole('menuitem', { name: 'Grouped by Status' }).click();
  await expect(tab.getByRole('status').filter({ hasText: 'not saved as a view.' })).toBeVisible();
  await expect(tab.locator('[data-group="active"] [data-view-item="WR-03"]')).toBeVisible();
  expect(readFileSync(file, 'utf8')).toBe(before);
  // And so is a rule in it.
  await tab.locator('[data-view-item="WR-03"]').click({ button: 'right' });
  await expect(menu.getByRole('menuitem')).toHaveText(['Open details', 'Show in the editor', 'Copy the id']);
  await menu.getByRole('menuitem', { name: 'Open details' }).click();
  await expect(menu).toHaveCount(0);
  await expect(page).toHaveURL(/WR-03/);
  rmSync(file, { force: true });
});

test('Tab out of the context menu of a family closes it and moves on in the page from its trigger', async ({ page }) => {
  // Red with the kit up to v0.92.1: the focus fell to the body. Fixed in appkit@35d219e (v0.92.2).
  await pair(page);
  await view(page, 'Families');
  // The first family: the button of the next one follows it (after the last one, Tab may leave the page).
  const trigger = page.getByRole('row').getByRole('button', { name: 'AA', exact: true });
  await trigger.focus();
  await trigger.press('Shift+F10');
  const menu = page.getByRole('menu', { name: 'Context menu' });
  await expect(menu).toBeVisible();
  // The keyboard opened it on its first item.
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(menu).toHaveCount(0);
  // The focus is past the trigger in the order of the page: not in the menu, not lost, not before it.
  const after = await trigger.evaluate((from) => {
    const now = document.activeElement;
    if (!now || now === document.body) return 'lost';
    return from.compareDocumentPosition(now) & Node.DOCUMENT_POSITION_FOLLOWING ? 'after' : 'before';
  });
  expect(after).toBe('after');
});

test('a rule set is made, moved to the archive and brought back, and nothing is deleted', async ({ page }) => {
  await pair(page);
  const vault = state().vault;
  await page.keyboard.press('g');
  await page.keyboard.press('s');
  await expect(page.getByRole('table', { name: 'Rule sets' })).toBeVisible();

  // Made: an empty folder pair, listed although no rule shows it.
  await page.getByLabel('Name of the new rule set (the folder)', { exact: true }).fill('delta');
  await page.getByRole('button', { name: 'Make a rule set', exact: true }).click();
  const row = page.locator('tr#ruleset-delta');
  await expect(row).toBeVisible();
  expect(existsSync(join(vault, 'rulesets', 'delta', '_rules', '.gitkeep'))).toBe(true);
  expect(existsSync(join(vault, 'rulesets', 'delta', '_layouts', '.gitkeep'))).toBe(true);

  // Archived after a question; "No" moves nothing.
  await row.getByRole('button', { name: 'Archive', exact: true }).click();
  const ask = page.getByRole('alertdialog', { name: 'Archive' });
  await expect(ask).toBeVisible();
  await expect(ask.getByRole('button', { name: 'No', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(ask).toHaveCount(0);
  await expect(row.getByRole('button', { name: 'Archive', exact: true })).toBeFocused();
  await row.getByRole('button', { name: 'Archive', exact: true }).click();
  await ask.getByRole('button', { name: 'No', exact: true }).click();
  await expect(ask).toHaveCount(0);
  expect(existsSync(join(vault, 'rulesets', 'delta'))).toBe(true);
  await row.getByRole('button', { name: 'Archive', exact: true }).click();
  await ask.getByRole('button', { name: 'Yes, archive', exact: true }).click();
  await expect(row).toHaveCount(0);
  await expect(page.locator('li#archived-delta')).toBeVisible();
  expect(existsSync(join(vault, 'rulesets', 'delta'))).toBe(false);
  expect(existsSync(join(vault, 'archive', 'rulesets', 'delta', '_rules', '.gitkeep'))).toBe(true);

  // Undo brings it back; then it goes to the archive again and is restored from the list.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(row).toBeVisible();
  expect(existsSync(join(vault, 'rulesets', 'delta'))).toBe(true);
  await row.getByRole('button', { name: 'Archive', exact: true }).click();
  await ask.getByRole('button', { name: 'Yes, archive', exact: true }).click();
  await page.locator('li#archived-delta').getByRole('button', { name: 'Restore' }).click();
  await expect(row).toBeVisible();
  expect(existsSync(join(vault, 'archive', 'rulesets', 'delta'))).toBe(false);

  // A change from outside (the editor, git): a rule set with a rule moves away, the snapshot changes, and the list
  // follows without the view being opened again.
  const rules = join(vault, 'rulesets', 'delta', '_rules', 'DX');
  mkdirSync(rules, { recursive: true });
  writeFileSync(
    join(rules, 'DX-01.md'),
    ['---', 'id: DX-01', 'severity: recommended', 'family: DX', '---', '', '#### `DX-01` — outside', '', '```rule', 'id = "DX-01",', '```', '', 'The text.', '', '---', ''].join(String.fromCharCode(10)),
  );
  await expect(page.locator('tr#ruleset-delta')).toContainText('1');
  mkdirSync(join(vault, 'archive', 'rulesets'), { recursive: true });
  renameSync(join(vault, 'rulesets', 'delta'), join(vault, 'archive', 'rulesets', 'delta'));
  await expect(row).toHaveCount(0);
  await expect(page.locator('li#archived-delta')).toBeVisible();
});

test('help: a documentation that does not come is said, and asking again opens it', async ({ page }) => {
  await pair(page);
  await page.route(/\/assets\/docTexts.*\.js$/, (route) => route.abort());
  const open = async () => {
    await page.getByRole('menuitem', { name: 'Help', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Using rules-desktop', exact: true }).click();
  };
  await open();
  await expect(page.getByText('The documentation could not be loaded.')).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Documentation' })).toHaveCount(0);
  // The refused request is this test's doing: that one finding, and no other, is expected.
  const seen = consoleProblems.get(page) ?? [];
  expect(seen).toEqual(['error: Failed to load resource: net::ERR_FAILED']);
  seen.length = 0;
  await page.unroute(/\/assets\/docTexts.*\.js$/);
  await open();
  await expect(page.getByRole('dialog', { name: 'Documentation' })).toBeVisible();
});

test('help: versions that do not come are said as such, and asking again opens them', async ({ page }) => {
  await pair(page);
  await page.route(/\/assets\/Options.*\.js$/, (route) => route.abort());
  const open = async () => {
    await page.getByRole('menuitem', { name: 'Help', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Versions', exact: true }).click();
  };
  await open();
  await expect(page.getByText('The options could not be loaded.')).toBeVisible();
  await expect(page.getByText('The documentation could not be loaded.')).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Options' })).toHaveCount(0);
  // The refused requests are this test's doing (the chunk is preloaded, then imported): no other finding is expected.
  const seen = consoleProblems.get(page) ?? [];
  expect([...new Set(seen)]).toEqual(['error: Failed to load resource: net::ERR_FAILED']);
  seen.length = 0;
  await page.unroute(/\/assets\/Options.*\.js$/);
  await open();
  await expect(page.getByRole('dialog', { name: 'Options' }).locator('[data-group="app"]')).toBeVisible();
});

test('help: the documentation opens from the menu and is searched, the name leads to the overview, a click beside a dialog closes it', async ({
  page,
}) => {
  await pair(page);
  await view(page, 'Rules');

  // The Help menu has the section Documentation with one entry per document, and the project links.
  await page.getByRole('menuitem', { name: 'Help', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'GitHub repository' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'License: MIT' })).toBeVisible();
  // What the page does not carry is read on GitHub, and the entry says that it leaves the app.
  await expect(page.getByRole('menuitem', { name: 'Security (opens github.com)' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Programs the hub starts (opens github.com)' })).toBeVisible();
  // The window, the texts and the Markdown reader are no part of the start: they come with the first opening.
  const chunks: string[] = [];
  page.on('request', (r) => {
    if (/\/assets\/.*\.js$/.test(r.url())) chunks.push(r.url());
  });
  await page.getByRole('menuitem', { name: 'Using rules-desktop', exact: true }).click();
  const docs = page.getByRole('dialog', { name: 'Documentation' });
  await expect(docs).toBeVisible();
  await expect(docs.locator('article.doc')).toContainText(/overview/i);
  expect(chunks.some((url) => url.includes('docTexts'))).toBe(true);
  await expectAccessible(page, 'the documentation window');
  const names = docs.locator('li button .name');
  expect(await names.count()).toBeGreaterThan(1);
  await docs.getByRole('searchbox').fill('loopback');
  await expect(names).toHaveCount(1);
  await docs.getByRole('searchbox').fill('zzzzzz-nothing');
  await expect(docs.getByText('Nothing found')).toBeVisible();
  // A click beside it closes it.
  await page.mouse.click(4, 4);
  await expect(docs).toHaveCount(0);

  // The name at the left of the bar goes back to the overview.
  await page.getByRole('button', { name: 'Rules', exact: true }).first().click();
  await expect(tabOf(page, 'Overview')).toHaveAttribute('aria-selected', 'true');

  // The dialog of a new rule: empty, a click beside it closes it; with a title typed in, it stays.
  await view(page, 'Rules');
  await page.getByRole('button', { name: 'New rule …' }).click();
  const dialog = page.getByRole('dialog', { name: 'New rule' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Title').fill('A draft that stays');
  await page.mouse.click(4, 4);
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Title').fill('');
  await page.mouse.click(4, 4);
  await expect(dialog).toHaveCount(0);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('help: Versions names the build, the kit and the engine beside its pin, and copies it as text', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-write']);
  await pair(page);
  // The window and the panel are no part of the start: they come with the first opening.
  const chunks: string[] = [];
  page.on('request', (r) => {
    if (/\/assets\/.*\.js$/.test(r.url())) chunks.push(r.url());
  });
  await page.getByRole('menuitem', { name: 'Help', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Versions', exact: true }).click();
  const versions = page.getByRole('dialog', { name: 'Options' });
  await expect(versions).toBeVisible();
  expect(chunks.some((url) => url.includes('/Options'))).toBe(true);

  // The app with the version the hub reports; a build of the tests belongs to no release.
  const app = versions.locator('[data-group="app"]');
  await expect(app.getByRole('heading')).toHaveText('rules-desktop');
  await expect(app.locator('[data-row="version"] dd')).toHaveText(/^\d+\.\d+\.\d+/);
  await expect(app.locator('[data-row="release"] dd')).toHaveText('local build, from no release');
  // The kit by its tag and commit, the engine by the commit of engine.lock: both links to their repository.
  await expect(versions.locator('[data-group="parts"] [data-row="part-0"] a')).toHaveAttribute(
    'href',
    /^https:\/\/github\.com\/WKDSteve\/appkit\/commit\/[0-9a-f]{40}$/,
  );
  const engine = versions.locator('[data-group="engine-0"]');
  await expect(engine.getByRole('heading')).toHaveText('rules.nvim');
  await expect(engine.locator('[data-row="pinned"] a')).toHaveAttribute('href', /^https:\/\/github\.com\/WKDSteve\/rules\.nvim\/commit\/[0-9a-f]{40}$/);
  // The engine of the tests answers: the row says what it is, not that none answers.
  await expect(engine.locator('[data-row="running"] dd')).not.toHaveText('no engine answers');
  await expect(versions.locator('[data-group="env"] [data-row="variant"] dd')).toHaveText('Desktop app');
  await expectAccessible(page, 'the versions window');

  // The text for a report: the same groups, and no path of this machine.
  // The page may write the clipboard, never read it (the permissions policy of the hub), so what is written is
  // recorded on the way.
  await page.evaluate(() => {
    const w = window as unknown as { __copied: string[] };
    w.__copied = [];
    const write = navigator.clipboard.writeText.bind(navigator.clipboard);
    navigator.clipboard.writeText = async (text: string) => {
      await write(text);
      w.__copied.push(text);
    };
  });
  await versions.getByRole('button', { name: 'Copy as text' }).click();
  await expect(versions.getByRole('status')).toHaveText(/Copied/);
  const writes = await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied);
  expect(writes).toHaveLength(1);
  const copied = writes[0] ?? '';
  expect(copied).toContain('rules-desktop\n  Version: ');
  expect(copied).toContain('rules.nvim\n  Running: ');
  expect(copied).not.toMatch(/[A-Za-z]:[\\/]|\/(Users|home)\//);

  await versions.getByRole('button', { name: 'Close' }).click();
  await expect(versions).toHaveCount(0);
  expect(consoleProblems.get(page)).toEqual([]);
});

test('help: the entries that lead to GitHub open it in a new tab and the app stays where it is', async ({ page, context }) => {
  // Nothing leaves the machine: GitHub is answered here.
  await context.route('https://github.com/**', (route) => route.fulfill({ contentType: 'text/html', body: '<title>stand-in</title>' }));
  await pair(page);
  await view(page, 'Rules');
  const here = page.url();
  const repo = 'https://github.com/WKDSteve/rules-desktop';
  for (const [entry, url] of [
    ['GitHub repository', repo],
    ['Security (opens github.com)', `${repo}/blob/main/docs/SECURITY.md`],
    ['Programs the hub starts (opens github.com)', `${repo}/blob/main/docs/PROCESSES.md`],
  ] as const) {
    await page.getByRole('menuitem', { name: 'Help', exact: true }).click();
    const [tab] = await Promise.all([context.waitForEvent('page'), page.getByRole('menuitem', { name: entry }).click()]);
    await tab.waitForLoadState();
    expect(tab.url()).toBe(url);
    // The new tab has no way back to the app.
    expect(await tab.evaluate(() => window.opener)).toBeNull();
    await tab.close();
    expect(page.url()).toBe(here);
    await expect(tabOf(page, 'Rules')).toHaveAttribute('aria-selected', 'true');
  }
  await noProblems(page);
});
