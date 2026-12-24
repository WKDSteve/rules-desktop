// The window that `loadDocs` loads with the texts. Named here so that Vite compiles it (with the Markdown reader of the
// kit) while the file is collected: inside a test that work counts against its time limit and ran past it under load.
import 'appkit-ui/DocsDialog.svelte';
import { describe, expect, it } from 'vitest';
import { DOC_LIST, loadDocs } from './docs';
import { DOCS } from './docTexts';
import { entriesOf, titleOf } from './docTitles';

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
    expect(ids).toContain('SECURITY');
    expect(ids).toContain('USAGE');
    expect(ids).not.toContain('CLAUDE');
    expect(ids).not.toContain('RELEASING');
    expect(DOCS.every((d) => d.text.length > 0)).toBe(true);
  });
});
