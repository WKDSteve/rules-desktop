// The web variant reads a rules vault: the file from disk, the engine in its worker, the app on top. Nothing is asked of
// any server.

import { expect, test, type Page } from '@playwright/test';
import { expectAccessible } from '../e2e/a11y';
import { editFile, expectQuiet, fakePicker, openPage, VAULT, vaultFiles } from './page';

test.use({ locale: 'en-US' });

const choose = 'Choose folder';

/** A browser that has no folder picker, only the input for a folder. */
async function withoutPicker(page: Page): Promise<void> {
  await page.addInitScript(() => {
    delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker;
    delete (Window.prototype as { showDirectoryPicker?: unknown }).showDirectoryPicker;
  });
}

async function chooseCopy(page: Page): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: choose }).click();
  await (await chooser).setFiles(VAULT);
}

test('a chosen folder is read, and its rules are shown and searched', async ({ page }) => {
  await fakePicker(page, vaultFiles());
  const watch = await openPage(page);
  await expect(page.getByRole('button', { name: choose })).toBeVisible();
  await expectAccessible(page, 'the way in');
  await page.getByRole('button', { name: choose }).click();
  await expect(page.locator('.connection')).toHaveText('live', { ignoreCase: true, timeout: 30_000 });
  await expectAccessible(page, 'the overview');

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

test('a browser without the picker reads a copy of the folder', async ({ page }) => {
  await withoutPicker(page);
  const watch = await openPage(page);
  await expect(page.getByText('This browser hands out a copy')).toBeVisible();
  await chooseCopy(page);
  await page.getByRole('link', { name: 'Rules', exact: true }).click();
  await expect(page.getByText('AA-01').first()).toBeVisible();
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

test('a copy of the folder offers no write, and leads back to the choice of a folder', async ({ page }) => {
  await withoutPicker(page);
  await openPage(page);
  await chooseCopy(page);
  await expect(page.locator('.connection')).toHaveText('live', { ignoreCase: true, timeout: 30_000 });
  await expect(page.getByRole('button', { name: /sign out/i })).toHaveCount(0);
  // In every view, with a rule open: nothing that writes. What is left are the ways through the page.
  const writes = /new rule|edit|archive|create|set a class|remove|delete|rename|save|make|retire|apply|show in the editor|add/i;
  for (const view of ['Overview', 'Families', 'Rules', 'Views', 'Coverage', 'Waivers', 'Sources']) {
    await page.getByRole('link', { name: view, exact: true }).click();
    if (view === 'Rules') await page.getByRole('button', { name: 'Never ignore an error' }).click();
    await expect(page.locator('main').getByRole('button', { name: writes }), view).toHaveCount(0);
    await expect(page.locator('main form'), view).toHaveCount(0);
  }
  await page.getByRole('menuitem', { name: 'Options' }).click();
  await page.getByRole('menuitem', { name: 'Choose another folder' }).click();
  await expect(page.getByRole('button', { name: choose })).toBeVisible();
});
