// The web variant writes into the folder the person chose: only where a class allows it, only what the engine changed, and
// never over a change of somebody else.

import { expect, test, type Page } from '@playwright/test';
import { expectAccessible } from '../e2e/a11y';
import { diskFiles, editFile, expectQuiet, fakePicker, openPage, PAGE_URL, vaultFiles } from './page';

test.use({ locale: 'en-US' });

const PATH = 'rulesets/beta/_rules/BB/BB-07.md';
/** A rule in a file of its own: the engine writes no other. */
const RULE = [
  ...['---', 'id: BB-07', 'severity: recommended', 'family: BB', '---', ''],
  ...['#### `BB-07` — One of its own', '', '```rule', 'id = "BB-07",', '```', '', 'The text stays.', '', '---', ''],
].join('\n');
const FILES = { ...vaultFiles(), [PATH]: RULE };

async function open(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Choose folder' }).click();
  await expect(page.locator('.connection')).toHaveText('live', { ignoreCase: true, timeout: 30_000 });
}
const view = (page: Page, name: string) => page.getByRole('link', { name, exact: true }).click();

async function classOf(page: Page, ruleset: string): Promise<void> {
  await view(page, 'Sources');
  await page.getByRole('combobox', { name: /^Rule set \(name/ }).fill(ruleset);
  await page.locator('form', { has: page.getByRole('button', { name: 'Set a class' }) }).locator('select').selectOption('internal');
  await page.getByRole('button', { name: 'Set a class' }).click();
  await page.getByRole('button', { name: 'Yes, release more' }).click();
  await expect(page.getByText('The class is saved and in force.')).toBeVisible();
}

async function openRule(page: Page): Promise<void> {
  await view(page, 'Rules');
  await page.getByRole('button', { name: 'One of its own' }).click();
}

async function setSeverity(page: Page, label: string): Promise<void> {
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const form = page.locator('form.editor');
  await form.getByLabel('Severity').selectOption({ label });
  await form.getByRole('button', { name: 'Save' }).click();
}

test('a rule is written once its rule set has a class, and Undo gives the file back', async ({ page }) => {
  await fakePicker(page, FILES);
  const watch = await openPage(page);
  await open(page);
  await openRule(page);
  await expect(page.getByText('This rule set has no class on this device')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
  await classOf(page, 'beta');
  await expectAccessible(page, 'the classes');
  expect(await diskFiles(page)).toEqual(FILES);

  await openRule(page);
  await setSeverity(page, 'critical');
  await expect(page.getByText('Saved.', { exact: true })).toBeVisible();
  expect(await diskFiles(page)).toEqual({ ...FILES, [PATH]: RULE.replace('recommended', 'critical') });
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => diskFiles(page)).toEqual(FILES);
  await expectQuiet(page, watch);
});

test('a file somebody changed meanwhile is not written over', async ({ page }) => {
  await fakePicker(page, FILES);
  const watch = await openPage(page);
  await open(page);
  await classOf(page, 'beta');
  await openRule(page);
  const theirs = RULE.replace('The text stays.', 'The text of somebody else.');
  await editFile(page, PATH, theirs, false);
  await setSeverity(page, 'critical');
  await expect(page.getByText(/^Not saved: the folder changed since it was read, nothing was written/)).toBeVisible();
  // The page then shows what is in the folder.
  await expect(page.locator('pre.text')).toContainText('somebody else');
  expect((await diskFiles(page))[PATH]).toBe(theirs);
  await expectQuiet(page, watch);
});

test('a rule set is archived with its folder and brought back, and the classes outlast a new start', async ({ page }) => {
  await fakePicker(page, FILES);
  const watch = await openPage(page);
  await open(page);
  await classOf(page, 'beta');
  const row = page.getByRole('row', { name: /^beta/ }).first();
  await row.getByRole('button', { name: 'Archive' }).click();
  await page.getByRole('button', { name: 'Yes, archive' }).click();
  await expect(page.getByRole('button', { name: 'Restore' })).toBeVisible();
  expect((await diskFiles(page))[PATH.replace('rulesets/', 'archive/rulesets/')]).toBe(RULE);
  expect(Object.keys(await diskFiles(page)).filter((path) => path.startsWith('rulesets/beta/'))).toEqual([]);
  await page.getByRole('button', { name: 'Restore' }).click();
  await expect.poll(() => diskFiles(page)).toEqual(FILES);

  // The folder is known again by the page, and so are its classes; a folder that is forgotten has none.
  await page.goto(PAGE_URL);
  await page.getByRole('button', { name: 'Open vault' }).click();
  await openRule(page);
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
  // A file goes beside a rule through a hub only: this page has none and shows no button for it.
  await expect(page.locator('[data-attach]')).toHaveCount(0);
  await page.goto(PAGE_URL);
  await page.getByRole('button', { name: 'Forget vault' }).click();
  await open(page);
  await openRule(page);
  await expect(page.getByText('This rule set has no class on this device')).toBeVisible();
  await expectQuiet(page, watch);
});
