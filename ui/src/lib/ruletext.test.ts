import { describe, expect, it } from 'vitest';
import { snapshotDoc } from './fixtures';
import { asJson, holdsHidden, shownText, sourceLine, taskHref, textParts, titleText } from './ruletext';

describe('titleText', () => {
  it('takes the id off the front of every golden title', () => {
    expect(snapshotDoc().rules.map((r) => titleText(r.title, r.id))).toEqual([
      'one',
      'nine',
      'a rule of its own',
      'function check',
    ]);
  });

  it('leaves a title that does not start with its own id', () => {
    expect(titleText('`DEP-02` — one', 'DEP-01')).toBe('`DEP-02` — one');
    expect(titleText('one', 'DEP-01')).toBe('one');
    expect(titleText('`DEP-01`one', 'DEP-01')).toBe('`DEP-01`one');
  });

  it('takes a plain or an en dash too, and keeps a title that would be empty', () => {
    expect(titleText('`A-1` - x', 'A-1')).toBe('x');
    expect(titleText('`A-1` \u2013 x', 'A-1')).toBe('x');
    expect(titleText('`A-1` — ', 'A-1')).toBe('`A-1` — ');
  });
});

describe('the references in the text of a rule', () => {
  const ids = new Set(['GIT-05', 'CI-01', 'LUA-NVIM-12', 'toString-1']);
  const parts = (text: string) => textParts(text, (id) => ids.has(id));
  const refs = (text: string) => parts(text).filter((p) => p.t !== 'text').map((p) => `${p.t} ${p.text}`);

  it('finds the ids of rules, in code or not, and only those the snapshot has', () => {
    expect(refs('see GIT-05, `CI-01`..`CI-02` (LUA-NVIM-12).')).toEqual(['rule GIT-05', 'rule CI-01', 'rule LUA-NVIM-12']);
  });

  it('leaves an id that is part of a path, an address or a longer word', () => {
    expect(refs('x-GIT-05 GIT-05-x GIT-051 _rules/GIT/GIT-05.md https://a.example/GIT-05 GIT-05/x a@GIT-05 #GIT-05')).toEqual([]);
  });

  it('finds a task by its whole id alone in a code span, and no branch or folder', () => {
    expect(refs('Beleg: `tasks.nvim/claims-im-gemeinsamen-git`, `ALL/a-b-c`')).toEqual([
      'task tasks.nvim/claims-im-gemeinsamen-git',
      'task ALL/a-b-c',
    ]);
    expect(refs('`origin/main` `kit/project-structure` tasks.nvim/claims-im-gemeinsamen-git `a/b-c-d x` `a/b/c-d-e` `../a/b-c-d`')).toEqual([]);
  });

  it('leaves nothing out: the pieces joined are the text', () => {
    for (const text of ['', 'plain', 'GIT-05', '\n`ALL/a-b-c`\nGIT-05 `x` CI-01\n', 'a\u202EGIT-05']) {
      expect(parts(text).map((p) => p.text).join('')).toBe(text);
    }
  });

  it('reads a long text without a match in a moment', () => {
    const began = performance.now();
    expect(refs(`${'a-1'.repeat(30_000)}- ${'`a'.repeat(30_000)} ${'a'.repeat(90_000)}`)).toEqual([]);
    expect(performance.now() - began).toBeLessThan(2000);
  });

  it('writes the address of a task escaped, on this machine only', () => {
    expect(taskHref(17615, 'tasks.nvim/a-b-c')).toBe('http://127.0.0.1:17615/#task=tasks.nvim%2Fa-b-c');
  });
});

describe('the hidden characters', () => {
  it('are found and shown', () => {
    const text = 'a\u202Eb\u200Bc';
    expect(holdsHidden(text)).toBe(true);
    expect(shownText(text)).toBe('a⟦U+202E⟧b⟦U+200B⟧c');
    expect(holdsHidden('plain')).toBe(false);
  });

  it('are shown in a check as JSON too', () => {
    expect(asJson({ type: 'grep', pattern: 'x\u2066' })).toBe('{\n  "type": "grep",\n  "pattern": "x⟦U+2066⟧"\n}');
    expect(asJson(undefined)).toBe('');
  });
});

describe('sourceLine', () => {
  it('names the file and the line', () => {
    expect(sourceLine('Checklists/DEP.md', 5)).toBe('Checklists/DEP.md:5');
    expect(sourceLine('Checklists/DEP.md', 0)).toBe('Checklists/DEP.md');
  });
});
