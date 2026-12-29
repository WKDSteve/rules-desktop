// What the tests of the web variant share: the file from disk, a folder for it, and the promise it makes (no request, no
// broken policy, no error).

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { violations, watchPage, type Watch } from 'appkit-web/e2e';

export const PAGE_URL = pathToFileURL(resolve('dist-web', 'rules.html')).href;
export const VAULT = resolve('..', 'crates', 'rules-hub', 'tests', 'fixtures', 'vault');

/** The files of the fixture vault: path relative to it -> text. */
export function vaultFiles(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of readdirSync(VAULT, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = join(entry.parentPath, entry.name);
    out[file.slice(VAULT.length + 1).replaceAll('\\', '/')] = readFileSync(file, 'utf8');
  }
  return out;
}

/**
 * The picker of the browser cannot be used by a test (its dialog is the system's), so it is replaced by one that hands
 * out a folder in memory with the parts of the API the page uses. `window.__disk` holds its files; a test changes them.
 * A new start of the page has the files of the beginning again. IndexedDB keeps a real handle and would refuse the
 * functions of this one: it gets the kind and the name, and what it hands back is made the folder again.
 */
export async function fakePicker(page: Page, files: Record<string, string>): Promise<void> {
  await page.addInitScript((initial) => {
    const disk = new Map(Object.entries(initial).map(([path, text]) => [path, { text, time: 1_700_000_000_000 }]));
    const missing = (): DOMException => new DOMException('not there', 'NotFoundError');
    const has = (prefix: string): boolean => [...disk.keys()].some((path) => path.startsWith(prefix));
    const folder = (name: string, prefix: string) => ({
      kind: 'directory',
      name,
      queryPermission: async () => 'granted',
      requestPermission: async () => 'granted',
      async *values() {
        const seen = new Set<string>();
        for (const path of [...disk.keys()].sort()) {
          if (!path.startsWith(prefix)) continue;
          const [first = '', ...rest] = path.slice(prefix.length).split('/');
          if (seen.has(first)) continue;
          seen.add(first);
          if (rest.length > 0) yield folder(first, `${prefix}${first}/`);
          else yield file(first, path);
        }
      },
      getDirectoryHandle: async (child: string, options?: { create?: boolean }): Promise<unknown> => {
        if (!options?.create && !has(`${prefix}${child}/`)) throw missing();
        return folder(child, `${prefix}${child}/`);
      },
      getFileHandle: async (child: string, options?: { create?: boolean }) => {
        if (!disk.has(prefix + child)) {
          if (!options?.create) throw missing();
          disk.set(prefix + child, { text: '', time: Date.now() });
        }
        return file(child, prefix + child);
      },
      removeEntry: async (child: string) => {
        if (!disk.delete(prefix + child) && has(`${prefix}${child}/`)) throw new DOMException('not empty', 'InvalidModificationError');
      },
    });
    const file = (name: string, path: string) => ({
      kind: 'file',
      name,
      getFile: async () => {
        const at = disk.get(path);
        if (!at) throw missing();
        return new File([at.text], name, { lastModified: at.time });
      },
      createWritable: async () => {
        let text = '';
        return {
          write: async (data: Uint8Array) => void (text += new TextDecoder().decode(data)),
          close: async () => void disk.set(path, { text, time: Date.now() }),
        };
      },
    });
    const picked = (): object => {
      const { kind, name, ...rest } = folder('vault', '');
      const handle = { kind, name };
      const same = async (other: { name?: string }): Promise<boolean> => other.name === name;
      for (const [key, value] of Object.entries({ ...rest, isSameEntry: same })) Object.defineProperty(handle, key, { value });
      return handle;
    };
    const { get } = Object.getOwnPropertyDescriptor(IDBRequest.prototype, 'result') as { get: () => unknown };
    Object.defineProperty(IDBRequest.prototype, 'result', {
      configurable: true,
      get(this: IDBRequest) {
        const value = get.call(this);
        if (!Array.isArray(value)) return value;
        return value.map((entry: { handle?: { kind?: string } }) => (entry.handle?.kind === 'directory' ? { ...entry, handle: picked() } : entry));
      },
    });
    Object.assign(window, { __disk: disk, showDirectoryPicker: async () => picked() });
  }, files);
}

/** The files the folder of `fakePicker` holds now: path -> text. */
export async function diskFiles(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const { __disk } = window as unknown as { __disk: Map<string, { text: string }> };
    return Object.fromEntries([...__disk].map(([path, { text }]) => [path, text]));
  });
}

/** Change a file of the folder of `fakePicker`, as an editor would; `look`: then give the window the focus back. */
export async function editFile(page: Page, path: string, text: string, look = true): Promise<void> {
  await page.evaluate(
    ({ at, content, focus }) => {
      const { __disk } = window as unknown as { __disk: Map<string, { text: string; time: number }> };
      __disk.set(at, { text: content, time: Date.now() });
      if (focus) window.dispatchEvent(new Event('focus'));
    },
    { at: path, content: text, focus: look },
  );
}

/** Open the file and watch what it does from its first script on. */
export async function openPage(page: Page): Promise<Watch> {
  const watch = await watchPage(page, { pageUrl: PAGE_URL });
  await page.goto(PAGE_URL);
  return watch;
}

/** The promise of the file: it asked nobody for anything, broke no policy and threw nothing. */
export async function expectQuiet(page: Page, watch: Watch): Promise<void> {
  expect(watch.requests).toEqual([]);
  expect(await violations(page)).toEqual([]);
  expect(watch.violations).toEqual([]);
  expect(watch.errors).toEqual([]);
}

/** Goes to a view: its area in the rail when another one is shown, then its tab. */
export async function goTo(page: Page, name: string): Promise<void> {
  const tab = page.getByRole('tab', { name, exact: true });
  const area = ['Coverage', 'Waivers', 'Sources'].includes(name) ? 'Check' : 'Rule set';
  const link = page.getByRole('navigation').getByRole('link', { name: area, exact: true });
  await link.waitFor();
  if ((await tab.count()) === 0) await link.click();
  await tab.click();
}

/** The folder is read and shown. */
export const live = (page: Page) => page.locator('[data-status="connection"]');
