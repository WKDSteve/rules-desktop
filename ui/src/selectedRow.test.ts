// The row of a table that the cursor is on is drawn with a colour. `aria-selected` says nothing there: it counts in a
// grid, a tree, a list box or a tab list, and a table of rules is none of them, so a screen reader passes it over.
// `aria-current` is read on any element. This test reads every component: the row that is drawn as the cursor says so,
// and no table row claims a selection.

import { describe, expect, it } from 'vitest';

const COMPONENTS = import.meta.glob('./**/*.svelte', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

/** The opening tags of the table rows of a component (a tag may hold `=>` inside braces). */
function rows(source: string): string[] {
  return [...source.matchAll(/<tr\b(?:[^<>{}]|\{(?:[^{}]|\{[^{}]*\})*\})*>/g)].map((m) => m[0]);
}

describe('the row the cursor is on', () => {
  it('is said with aria-current, never with aria-selected', () => {
    const wrong: string[] = [];
    let cursors = 0;
    for (const [name, source] of Object.entries(COMPONENTS)) {
      for (const tag of rows(source)) {
        if (tag.includes('aria-selected')) wrong.push(`${name}: aria-selected on a table row`);
        if (!tag.includes('class:cursor=')) continue;
        cursors += 1;
        if (!/aria-current=\{[^}]*'true'[^}]*\}/.test(tag)) wrong.push(`${name}: the cursor row has no aria-current`);
      }
    }
    expect(wrong).toEqual([]);
    // The search has to find the two tables with a cursor, or the line above says nothing.
    expect(cursors).toBeGreaterThanOrEqual(2);
  });
});
