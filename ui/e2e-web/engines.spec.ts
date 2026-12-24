// What each browser offers of the APIs the page needs, asked in the page itself, opened from disk: the table of browsers
// in docs/WEB.md stands on this test. That the engine runs there (a worker made from a blob, WebAssembly, the unpacking
// of its parts) is held by readonly.spec.ts, which reads a vault in each of them.

import { expect, test } from '@playwright/test';
import { expectQuiet, openPage } from './page';

test('the way in to a folder is the one this browser has', async ({ page, browserName }) => {
  const watch = await openPage(page);
  await expect(page.getByRole('button', { name: /^(Choose folder|Ordner wählen)$/ })).toBeVisible();
  const apis = await page.evaluate(() => ({
    picker: 'showDirectoryPicker' in window,
    input: 'webkitdirectory' in document.createElement('input'),
    indexedDb: typeof indexedDB === 'object' && indexedDB !== null,
  }));
  // The picker is Chromium's alone; the others get a copy of the folder through the input.
  expect(apis).toEqual({ picker: browserName === 'chromium', input: true, indexedDb: true });
  await expect(page.getByText(/hands out a copy|gibt eine Kopie/)).toHaveCount(browserName === 'chromium' ? 0 : 1);
  await expectQuiet(page, watch);
});
