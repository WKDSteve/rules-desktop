import { createRawSnippet } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import { RuleShell } from './ruleShell';

const content = createRawSnippet(() => ({ render: () => '<p></p>' }));
const view = { id: 'rules', side: { label: 'Lists', sections: [] }, aside: { label: 'Rule', content }, start: { aside: true } };

function make() {
  const kept = new Map<string, string>();
  const closeRule = vi.fn();
  const shell = new RuleShell({ getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) }, closeRule);
  return { shell, closeRule, kept };
}

describe('the panel of the open rule', () => {
  it('closes the rule and remembers nothing: the next rule is seen again', () => {
    const { shell, closeRule, kept } = make();
    shell.show(view);
    expect(shell.isOpen('aside')).toBe(true);
    shell.set('aside', false);
    expect(closeRule).toHaveBeenCalledOnce();
    expect(kept.size).toBe(0);
    expect(shell.isOpen('aside')).toBe(true);
  });

  it('closes the drawer too where the panel is one', () => {
    const { shell, closeRule } = make();
    shell.show(view);
    shell.measured('medium');
    shell.set('aside', true);
    expect(shell.drawer).toBe('aside');
    shell.set('aside', false);
    expect(shell.drawer).toBeNull();
    expect(closeRule).toHaveBeenCalledOnce();
  });

  it('leaves the side bar to the kit: folded, and remembered', () => {
    const { shell, closeRule, kept } = make();
    shell.show(view);
    shell.set('side', false);
    expect(shell.isOpen('side')).toBe(false);
    expect(kept.has('rules-desktop.shell')).toBe(true);
    expect(closeRule).not.toHaveBeenCalled();
  });
});
