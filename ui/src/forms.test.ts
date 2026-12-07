// A form of this page can be sent while it is incomplete: it says what is missing at the field and puts the focus there.
// A submit button that is locked for an empty field leaves the person guessing why. A dialog that holds typed text asks
// before Escape drops it, and a page with an unsaved change asks before the tab is left. This test reads every
// component, so a form added later does not forget it.

import { describe, expect, it } from 'vitest';

const COMPONENTS = import.meta.glob('./**/*.svelte', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

/** The `<button type="submit" …>` tags of a component (the attributes up to the first `>` that closes the tag). */
function submitButtons(source: string): string[] {
  return [...source.matchAll(/<button\b[^>]*type="submit"[^>]*>/g)].map((m) => m[0]);
}

describe('forms', () => {
  it('has components to read', () => {
    expect(Object.keys(COMPONENTS).length).toBeGreaterThan(10);
  });

  it('no submit button is locked for an empty field or for a request on its way', () => {
    const locked = Object.entries(COMPONENTS).flatMap(([file, source]) =>
      submitButtons(source)
        .filter((tag) => /\bdisabled=\{[^}]*(trim\(\)|writing|=== ''|\.length)/.test(tag))
        .map((tag) => `${file}: ${tag}`),
    );
    expect(locked).toEqual([]);
  });

  it('a write asked for from the page makes its operations only once a write on its way is done (with the tags then)', () => {
    // A submit is not locked while a request is on its way (above): it waits for it. Operations built before the wait
    // would carry the tag of the file as it was before that write.
    const early = Object.entries(COMPONENTS).flatMap(([file, source]) =>
      [...source.matchAll(/\bapp\s*\.write\((?!\s*(\(\)\s*=>|withTag\())[^\n]*/g)].map((m) => `${file}: ${m[0]}`),
    );
    expect(Object.values(COMPONENTS).some((source) => /\bapp\s*\.write\(\s*\(\)\s*=>/.test(source))).toBe(true);
    expect(early).toEqual([]);
  });

  it('a form or button that writes sends one request per click: its handler goes through single()', () => {
    // A write waits for the one on its way instead of being dropped, so a double click would otherwise write twice.
    const handlers: Record<string, string[]> = {
      './views/ViewsView.svelte': ['make', 'saveTransient', 'rename', 'remove'],
      './views/RuleEditor.svelte': ['save', 'move', 'retire'],
      './views/NewRule.svelte': ['run'],
      './views/Waivers.svelte': ['add', 'renew', 'remove'],
      './views/Sources.svelte': ['makeRuleset'],
    };
    for (const [file, names] of Object.entries(handlers)) {
      for (const name of names) expect(COMPONENTS[file], `${file} ${name}`).toMatch(new RegExp(`const ${name} = single\\(${name}Now\\)`));
    }
  });

  it('every form that is sent names its checks itself (novalidate), not through the browser bubble', () => {
    const open = Object.entries(COMPONENTS).flatMap(([file, source]) =>
      [...source.matchAll(/<form\b[^>]*>/g)].filter((m) => !/novalidate|class="editor"/.test(m[0])).map((m) => `${file}: ${m[0].slice(0, 60)}`),
    );
    expect(open).toEqual([]);
  });

  it('a dialog with fields asks before Escape drops them', () => {
    const plain = Object.entries(COMPONENTS).flatMap(([file, source]) =>
      [...source.matchAll(/<dialog\b[^>]*>[^]*?<\/dialog>/g)]
        .filter((m) => /<input\b|<textarea\b/.test(m[0]) && !/use:leaveGuard=/.test(m[0]))
        .map(() => file),
    );
    expect(plain).toEqual([]);
  });

  it('a component with typed text that is not saved asks before the tab is left', () => {
    for (const file of ['./views/NewRule.svelte', './views/RuleEditor.svelte', './views/Waivers.svelte']) {
      expect(COMPONENTS[file], file).toMatch(/warnBeforeUnload\(\)/);
    }
  });

  it('the form helpers come from the subpaths of the kit, not from a copy or the root of appkit-ui', () => {
    // The root of appkit-ui pulls markdown-it into the start of the page; a copy in the app drifts from the kit.
    const helpers: Record<string, RegExp> = {
      focusFirstInvalid: /import \{[^}]*\bfocusFirstInvalid\b[^}]*\} from 'appkit-ui\/formErrors'/,
      leaveGuard: /import \{[^}]*\bleaveGuard\b[^}]*\} from 'appkit-ui\/leaveGuard'/,
      warnBeforeUnload: /import \{[^}]*\bwarnBeforeUnload\b[^}]*\} from 'appkit-ui\/unsaved'/,
      FieldError: /import FieldError from 'appkit-ui\/FieldError\.svelte'/,
      LeaveAsk: /import LeaveAsk from 'appkit-ui\/LeaveAsk\.svelte'/,
    };
    const used = new Set<string>();
    for (const [file, source] of Object.entries(COMPONENTS)) {
      for (const [name, wanted] of Object.entries(helpers)) {
        if (!new RegExp(`\\b${name}\\b`).test(source)) continue;
        used.add(name);
        expect(source, `${file} ${name}`).toMatch(wanted);
      }
    }
    expect([...used].sort()).toEqual(Object.keys(helpers).sort());
    expect(Object.keys(COMPONENTS).filter((file) => /\/(FieldError|LeaveAsk)\.svelte$/.test(file))).toEqual([]);
  });

  it('the question before a dialog drops typed text has the words of the app', () => {
    expect(COMPONENTS['./views/NewRule.svelte']).toMatch(
      /<LeaveAsk confirm=\{t\('leave\.confirm'\)\} discard=\{t\('leave\.discard'\)\} keep=\{t\('leave\.keep'\)\}/,
    );
  });
});
