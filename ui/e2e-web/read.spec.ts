// The web variant reads a rules vault: the file from disk, the engine in its worker, the app on top. Nothing is asked of
// any server.

import { expect, test } from '@playwright/test';
import { expectAccessible } from '../e2e/a11y';
import { editFile, expectQuiet, fakePicker, openPage, vaultFiles } from './page';

test.use({ locale: 'en-US' });

const choose = 'Choose folder';

test('a chosen folder is read, and its rules are shown and searched', async ({ page }) => {
  await fakePicker(page, vaultFiles());
  const watch = await openPage(page);
  await expect(page.getByRole('button', { name: choose })).toBeVisible();
  await expectAccessible(page, 'the way in');
  await page.getByRole('button', { name: choose }).click();
  await expect(page.locator('.connection')).toHaveText('live', { ignoreCase: true, timeout: 30_000 });
  await expectAccessible(page, 'the overview');
  await expect(page).toHaveTitle(/^Rules - ./);

  await page.getByRole('link', { name: 'Rules', exact: true }).click();
  await expect(page.getByText('AA-01').first()).toBeVisible();
  await page.getByRole('button', { name: 'Never ignore an error' }).click();
  await expect(page.locator('pre.text')).not.toBeEmpty();
  await expectAccessible(page, 'a rule');
  await expectQuiet(page, watch);
});

test('a file that changes in the folder is shown after the look at it', async ({ page }) => {
  await fakePicker(page, vaultFiles());
  const watch = await openPage(page);
  await page.getByRole('button', { name: choose }).click();
  await page.getByRole('link', { name: 'Rules', exact: true }).click();
  await expect(page.getByText('AA-01').first()).toBeVisible();
  await expect(page.getByText('ZZ-07')).toHaveCount(0);
  const text = ['#### `ZZ-07` - Came later', '', '```rule', 'id = "ZZ-07",', 'severity = "recommended",', '```', '', 'Text.', ''];
  await editFile(page, 'rulesets/alpha/regeln/later.md', text.join('\n'));
  await expect(page.getByText('ZZ-07').first()).toBeVisible();
  await expectQuiet(page, watch);
});

test('a folder that is no vault is refused with the folder that is meant', async ({ page }) => {
  await fakePicker(page, Object.fromEntries(Object.entries(vaultFiles()).map(([path, text]) => [`rules-vault/${path}`, text])));
  const watch = await openPage(page);
  await page.getByRole('button', { name: choose }).click();
  await expect(page.getByRole('alert')).toContainText('rules-vault');
  await expectAccessible(page, 'the refusal');
  await expectQuiet(page, watch);
});
