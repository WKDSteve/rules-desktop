// A form that is not complete can be sent: it says what is missing at the field and puts the focus there, and the button
// is not locked. A dialog that holds typed text asks before Escape drops it, and the page asks before the tab is left
// while there is a change that is not saved. Checkboxes are big enough to hit.

import { readFileSync } from 'node:fs';
import { expect, test } from './load-guard';
import type { Page } from '@playwright/test';
import { expectAccessible } from './a11y';
import { STATE } from './global';

test.use({ locale: 'en-US' });

const state = (): { token: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string };

async function pair(page: Page): Promise<void> {
  await page.addInitScript((token) => sessionStorage.setItem('rules-desktop.session', token), state().token);
  await page.goto('/');
  await expect(page.getByRole('menubar')).toBeVisible();
  await expect(page.locator('[data-status="connection"]')).toContainText('live');
}

/** Goes to a view: its area in the rail when another one is shown, then its tab. */
const nav = async (page: Page, name: string): Promise<void> => {
  const tab = page.getByRole('tab', { name, exact: true });
  if ((await tab.count()) === 0) await page.getByRole('navigation').locator('a:not([aria-current])').click();
  await tab.click();
};

/** Whether the page asks before it is left: what a `beforeunload` listener does with the event. */
const asksBeforeLeaving = (page: Page): Promise<boolean> =>
  page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });

test('New rule sent empty says what is missing at the fields, with the focus on the first', async ({ page }) => {
  await pair(page);
  await nav(page, 'Rules');
  await page.getByRole('button', { name: 'New rule …' }).click();
  const dialog = page.getByRole('dialog', { name: 'New rule' });
  const family = dialog.getByLabel('Family (letters, e.g. DEP)');
  const title = dialog.getByLabel('Title (one line)');
  const create = dialog.getByRole('button', { name: 'Create', exact: true });
  await expect(create).toBeEnabled();

  await create.click();
  await expect(dialog).toBeVisible();
  await expect(family).toHaveAttribute('aria-invalid', 'true');
  await expect(family).toBeFocused();
  await expect(dialog.locator('#new-family-error')).toHaveText('Fill in this field.');
  await expect(family).toHaveAttribute('aria-describedby', /new-family-error/);
  await expect(title).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.locator('#new-title-error')).toHaveText('The title is one line and not empty.');
  await expect(create).toBeEnabled();
  await expectAccessible(page, 'new rule with errors');

  // Typing a field takes its error away, the other stays; the preview says the same as the send.
  await family.fill('WR');
  await expect(family).not.toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.locator('#new-family-error')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Preview' }).click();
  await expect(title).toBeFocused();
});

test('Waivers sent empty say what is missing at the fields, with the focus on the first', async ({ page }) => {
  await pair(page);
  await nav(page, 'Waivers');
  const waive = page.getByRole('button', { name: 'Waive', exact: true });
  await expect(waive).toBeEnabled();
  await waive.click();
  const rule = page.getByLabel('Rule', { exact: true });
  await expect(rule).toHaveAttribute('aria-invalid', 'true');
  await expect(rule).toBeFocused();
  await expect(page.locator('#waiver-id-error')).toHaveText('Fill in this field.');
  await expect(page.getByLabel('Reason')).toHaveAttribute('aria-describedby', /waiver-reason-error/);
  await expect(waive).toBeEnabled();
});

test('Sources: a rule set and a class sent empty say what is missing at the field', async ({ page }) => {
  await pair(page);
  await nav(page, 'Sources');
  const make = page.getByRole('button', { name: 'Make a rule set' });
  await make.click();
  const name = page.getByLabel('Name of the new rule set (the folder)');
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(name).toBeFocused();
  await expect(page.locator('#ruleset-name-error')).toHaveText('Fill in this field.');
  await expect(make).toBeEnabled();
  await name.fill('x');
  await expect(page.locator('#ruleset-name-error')).toHaveCount(0);
  await page.getByRole('button', { name: 'Set a class' }).click();
  await expect(page.getByLabel('Rule set (name as it starts the source, e.g. gamma)')).toBeFocused();
});

test('Escape in New rule asks while something is typed, keeps it on "Keep editing", closes on "Discard"', async ({ page }) => {
  await pair(page);
  await nav(page, 'Rules');
  const open = page.getByRole('button', { name: 'New rule …' });
  await open.click();
  const dialog = page.getByRole('dialog', { name: 'New rule' });
  await expect(dialog).toHaveAttribute('closedby', 'none');
  expect(await asksBeforeLeaving(page)).toBe(false);

  // Nothing typed: Escape closes at once (the first Escape may belong to the hint of the focused field).
  await dialog.getByRole('heading', { name: 'New rule' }).click();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  await open.click();
  const title = dialog.getByLabel('Title (one line)');
  await title.fill('Something I would not like to lose');
  expect(await asksBeforeLeaving(page)).toBe(true);
  await page.keyboard.press('Escape');
  const ask = dialog.getByRole('alert').filter({ hasText: 'Discard what you entered?' });
  await expect(dialog).toBeVisible();
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Keep editing' }).click();
  await expect(ask).toBeHidden();
  await expect(title).toHaveValue('Something I would not like to lose');

  await page.keyboard.press('Escape');
  await dialog.getByRole('button', { name: 'Discard' }).click();
  await expect(dialog).toHaveCount(0);
  // The guard is dropped after the dialog leaves the page, not with it: ask until it is gone.
  await expect.poll(() => asksBeforeLeaving(page)).toBe(false);
});

test('a waiver that is typed and not written makes the tab ask before it is left, an empty form does not', async ({ page }) => {
  await pair(page);
  await nav(page, 'Waivers');
  const reason = page.getByLabel('Reason');
  await expect(reason).toBeVisible();
  expect(await asksBeforeLeaving(page)).toBe(false);
  await reason.fill('Known and accepted');
  expect(await asksBeforeLeaving(page)).toBe(true);
  await reason.fill('');
  expect(await asksBeforeLeaving(page)).toBe(false);
});

test('the editor of a rule makes the tab ask before it is left once something changed', async ({ page }) => {
  await pair(page);
  await nav(page, 'Rules');
  await page.locator('tr#rule-WR-01').getByRole('button').click();
  const detail = page.getByRole('complementary', { name: 'Rule' });
  await detail.getByRole('button', { name: 'Edit', exact: true }).click();
  expect(await asksBeforeLeaving(page)).toBe(false);
  await detail.getByLabel('Title (one line)').fill('A title that is not saved yet');
  expect(await asksBeforeLeaving(page)).toBe(true);
  await detail.getByRole('button', { name: 'Cancel' }).click();
  expect(await asksBeforeLeaving(page)).toBe(false);
});

test('the editor of a rule: Save without a change, Move without a target and Retire onto itself say so at the field', async ({ page }) => {
  await pair(page);
  await nav(page, 'Rules');
  await page.locator('tr#rule-WR-01').getByRole('button').click();
  const detail = page.getByRole('complementary', { name: 'Rule' });
  await detail.getByRole('button', { name: 'Edit', exact: true }).click();

  const save = detail.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeEnabled();
  await save.click();
  await expect(detail.getByRole('alert').filter({ hasText: 'Nothing changed.' })).toBeVisible();
  // typing something makes the message untrue: it goes away with the first change
  await detail.getByLabel('Title (one line)').fill('A title that changed');
  await expect(detail.getByRole('alert').filter({ hasText: 'Nothing changed.' })).toHaveCount(0);
  await detail.getByRole('button', { name: 'Cancel' }).click();
  await detail.getByRole('button', { name: 'Edit', exact: true }).click();

  await detail.getByRole('button', { name: 'Move …' }).click();
  const move = detail.getByRole('button', { name: 'Move', exact: true });
  await expect(move).toBeEnabled();
  await move.click();
  const target = detail.getByLabel('Rule (id)');
  await expect(target).toHaveAttribute('aria-invalid', 'true');
  await expect(target).toBeFocused();
  await expect(detail.locator('#move-target-error')).toHaveText('Fill in this field.');
  await expect(target).toHaveAttribute('aria-describedby', /move-target-error/);
  // a rule put next to itself is refused at the field, whatever the case (the engine refuses it too)
  await target.fill('wr-01');
  await move.click();
  await expect(target).toHaveAttribute('aria-invalid', 'true');
  await expect(detail.locator('#move-target-error')).toHaveText('A rule cannot be put next to itself.');
  await target.fill('WR-02');
  await expect(target).not.toHaveAttribute('aria-invalid', 'true');
  await expect(detail.locator('#move-target-error')).toHaveCount(0);

  await detail.getByRole('button', { name: 'Retire …' }).click();
  const replaced = detail.getByLabel('Replaced by (id, optional)');
  await replaced.fill('wr-01');
  await detail.getByRole('button', { name: 'Retire this rule' }).click();
  await expect(replaced).toHaveAttribute('aria-invalid', 'true');
  await expect(replaced).toBeFocused();
  await expect(detail.locator('#retire-replaced-error')).toHaveText('A rule cannot be replaced by itself.');
  await replaced.fill('WR-02');
  await expect(replaced).not.toHaveAttribute('aria-invalid', 'true');
});

test('the forms of the views say what is missing at the field: a new view without a title, a rename without one', async ({ page }) => {
  await pair(page);
  await nav(page, 'Views');
  const tab = page.getByRole('region', { name: 'Views', exact: true });
  // The page opens the form of a new view itself while there is none, and folds it again on a click that comes too
  // early: the click is repeated until the field shows.
  const title = tab.getByLabel('Title', { exact: true });
  await expect(async () => {
    const form = tab.locator('details.new');
    if (!(await form.evaluate((d) => (d as HTMLDetailsElement).open))) await form.locator('summary').click();
    await expect(title).toBeVisible({ timeout: 1_000 });
  }).toPass();
  const make = tab.getByRole('button', { name: 'Make the view' });
  await make.click();
  await expect(title).toHaveAttribute('aria-invalid', 'true');
  await expect(title).toBeFocused();
  await expect(tab.locator('#view-title-error')).toHaveText('Fill in this field.');
  await expect(make).toBeEnabled();
  await title.fill('Forms e2e');
  await expect(tab.locator('#view-title-error')).toHaveCount(0);
  await make.click();
  const rename = tab.getByLabel('New title');
  await expect(rename).toBeVisible();

  await tab.getByRole('button', { name: 'Rename', exact: true }).click();
  await expect(rename).toHaveAttribute('aria-invalid', 'true');
  await expect(rename).toBeFocused();
  await expect(tab.locator('#view-rename-error')).toHaveText('Fill in this field.');

  // The view made for this test is taken away again: the vault of the hub is shared by the other tests.
  await tab.getByRole('button', { name: 'Delete the view' }).click();
  await tab.getByRole('button', { name: 'Delete', exact: true }).click();
});

/**
 * Waits until the checkbox of WR-01 is at least `size` px wide and high, the state the test is about, and says
 * otherwise what the page had. CI run 47945019384 measured the browser's own 13 px with `pointer: coarse` already
 * true. A stylesheet that comes late does not cause that: the module script of the page waits for it, and the box
 * is 44 px at the first look (tried with a delay of 3 s). A stylesheet that failed to load does: then no rule of
 * app.css applies at all. So the message names every stylesheet with its number of rules, and one that did not
 * load reads as "not loaded"; the wait only covers a re-render in between.
 */
async function expectCheckboxOf(page: Page, size: number): Promise<void> {
  const checkbox = page.getByRole('checkbox', { name: 'Mark WR-01' });
  await expect(async () => {
    const box = await checkbox.boundingBox();
    const sheets = await page.evaluate(() =>
      [...document.styleSheets].map((sheet) => {
        let rules: number | 'not loaded';
        try {
          rules = sheet.cssRules.length;
        } catch {
          rules = 'not loaded';
        }
        return `${sheet.href ?? 'inline'}: ${rules}`;
      }),
    );
    const said = `box ${JSON.stringify(box)}, stylesheets ${sheets.join('; ')}`;
    expect(box?.width ?? 0, said).toBeGreaterThanOrEqual(size);
    expect(box?.height ?? 0, said).toBeGreaterThanOrEqual(size);
  }).toPass({ timeout: 5_000 });
}

test('a checkbox is at least 24 px wide and high', async ({ page }) => {
  await pair(page);
  await nav(page, 'Rules');
  await expectCheckboxOf(page, 24);
  await nav(page, 'Waivers');
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true, isMobile: true });
  test('a checkbox is at least 44 px wide and high', async ({ page }) => {
    await pair(page);
    await nav(page, 'Rules');
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
    await expectCheckboxOf(page, 44);
  });
});
