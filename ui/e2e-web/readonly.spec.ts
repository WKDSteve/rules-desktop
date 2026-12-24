// The web variant in a browser without `showDirectoryPicker` (Firefox, Safari): the folder comes through an
// `<input webkitdirectory>`, is read once and kept nowhere, and nothing that writes is offered. It runs in Firefox and
// WebKit as they are and in Chrome with the picker taken away.

import { expect, test, type Page } from '@playwright/test';
import { idbWrites, spyOnIndexedDb } from 'appkit-web/e2e';
import { expectQuiet, openPage, VAULT, vaultFiles } from './page';

test.use({ locale: 'en-US' });

const choose = 'Choose folder';

test.beforeEach(async ({ page, browserName }) => {
  if (browserName !== 'chromium') return;
  await page.addInitScript(() => {
    delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker;
    delete (Window.prototype as { showDirectoryPicker?: unknown }).showDirectoryPicker;
  });
});

async function chooseCopy(page: Page): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: choose }).click();
  await (await chooser).setFiles(VAULT);
  await expect(page.locator('.connection')).toHaveText('live', { ignoreCase: true, timeout: 30_000 });
}

test('a browser without the picker reads a copy of the folder and keeps nothing of it', async ({ page }) => {
  const before = vaultFiles();
  await spyOnIndexedDb(page);
  const watch = await openPage(page);
  await expect(page.getByText('This browser hands out a copy')).toBeVisible();
  await chooseCopy(page);
  await expect(page.getByText('read only', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Rules', exact: true }).click();
  await expect(page.getByText('AA-01').first()).toBeVisible();
  await page.getByRole('button', { name: 'Never ignore an error' }).click();
  await expect(page.locator('pre.text')).not.toBeEmpty();
  expect(await idbWrites(page)).toEqual([]);
  expect(vaultFiles()).toEqual(before);
  await expectQuiet(page, watch);
});

test('a copy of the folder offers no write, and leads back to the choice of a folder', async ({ page }) => {
  const watch = await openPage(page);
  await chooseCopy(page);
  await expect(page.getByRole('button', { name: /sign out/i })).toHaveCount(0);
  // In every view, with a rule open: nothing that writes. What is left are the ways through the page.
  const writes = /new rule|edit|archive|create|set a class|remove|delete|rename|save|make|retire|apply|show in the editor|add/i;
  for (const view of ['Overview', 'Families', 'Rules', 'Views', 'Coverage', 'Waivers', 'Sources']) {
    await page.getByRole('link', { name: view, exact: true }).click();
    if (view === 'Rules') await page.getByRole('button', { name: 'Never ignore an error' }).click();
    await expect(page.locator('main').getByRole('button', { name: writes }), view).toHaveCount(0);
    await expect(page.locator('main form'), view).toHaveCount(0);
  }
  await expectQuiet(page, watch);
  await page.getByRole('menuitem', { name: 'Options' }).click();
  await page.getByRole('menuitem', { name: 'Choose another folder' }).click();
  await expect(page.getByRole('button', { name: choose })).toBeVisible();
});
