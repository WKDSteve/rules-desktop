// The documents of the project for the Help menu. The menu needs only their names (`DOC_LIST`, put in at build time); the
// text and the window that shows it (with the Markdown reader of the kit) come when the documentation is first opened:
// together about 150 kB that a page which never opens it does not parse (tools/check-start-size.py).

import type { DocEntry } from 'appkit-ui/docs';

export const REPO_URL = 'https://github.com/WKDSteve/rules-desktop';
export const LICENSE = { name: 'MIT', url: `${REPO_URL}/blob/main/LICENSE` } as const;

/** The documents without their text: what the Help menu lists. */
export const DOC_LIST: DocEntry[] = __DOC_INDEX__.map((d) => ({ ...d, text: '' }));

/** The documents with their text, and the window that shows them. */
export async function loadDocs() {
  const [texts, dialog] = await Promise.all([import('./docTexts'), import('appkit-ui/DocsDialog.svelte')]);
  return { docs: texts.DOCS, Dialog: dialog.default };
}
