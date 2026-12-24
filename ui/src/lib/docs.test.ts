// The window that `loadDocs` loads, named here so that it is compiled while the file is collected: on a busy machine that
// alone takes longer than a test may.
import 'appkit-ui/DocsDialog.svelte';
import { describe, expect, it } from 'vitest';
import { DOC_LIST, loadDocs, ONLINE_DOCS, REPO_URL } from './docs';
import { DOCS } from './docTexts';
import { entriesOf, NOT_IN_HELP, titleOf } from './docTitles';

describe('the list of the Help menu', () => {
  it('names what the loaded documents are, in their order, without their text', async () => {
    const { docs } = await loadDocs();
    expect(DOC_LIST.map((d) => [d.id, d.title])).toEqual(docs.map((d) => [d.id, d.title]));
    expect(DOC_LIST.every((d) => d.text === '')).toBe(true);
  });
});

describe('titleOf', () => {
  it('takes the first level-one heading, else the fallback', () => {
    expect(titleOf('intro\n\n# The Title #\n\n## Sub', 'x')).toBe('The Title');
    expect(titleOf('## only a sub heading', 'x')).toBe('x');
  });
});

describe('entriesOf', () => {
  it('names a document by its file and puts the readme first, the rest by name', () => {
    const list = entriesOf({ '../../../docs/SECURITY.md': '# Sec', '../../../README.md': '# Read', '../../../docs/A.md': 'no heading' });
    expect(list.map((d) => [d.id, d.title])).toEqual([
      ['README', 'Read'],
      ['A', 'A'],
      ['SECURITY', 'Sec'],
    ]);
  });
});

describe('the bundled documents', () => {
  it('hold the readme and the files of docs/, and not the instructions for the agent', () => {
    const ids = DOCS.map((d) => d.id);
    expect(ids[0]).toBe('README');
    expect(ids).toContain('USAGE');
    expect(ids).not.toContain('CLAUDE');
    expect(ids).not.toContain('RELEASING');
    expect(DOCS.every((d) => d.text.length > 0)).toBe(true);
  });

  it('leave out every file of NOT_IN_HELP, and nothing else of docs/', () => {
    const inDocs = Object.keys(import.meta.glob('../../../docs/*.md')).map((path) => path.split('/').pop() as string);
    expect(inDocs.length).toBeGreaterThan(NOT_IN_HELP.length);
    for (const name of NOT_IN_HELP) expect(inDocs, name).toContain(name);
    const bundled = DOCS.map((d) => `${d.id}.md`);
    expect(bundled.filter((name) => name !== 'README.md').sort()).toEqual(inDocs.filter((name) => !NOT_IN_HELP.includes(name)).sort());
  });
});

describe('the documents read on GitHub', () => {
  it('are files of docs/ that the page does not carry, at their place in the repository', () => {
    const inDocs = Object.keys(import.meta.glob('../../../docs/*.md')).map((path) => path.split('/').pop() as string);
    for (const doc of ONLINE_DOCS) {
      expect(inDocs, doc.file).toContain(doc.file);
      expect(NOT_IN_HELP, doc.file).toContain(doc.file);
      expect(DOCS.map((d) => `${d.id}.md`)).not.toContain(doc.file);
      expect(doc.url).toBe(`${REPO_URL}/blob/main/docs/${doc.file}`);
      expect(doc.url.startsWith('https://github.com/')).toBe(true);
    }
  });
});
