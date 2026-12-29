// The shell of this app: the panel on the right is the open rule, nothing else. So it has no folded state of its own: to
// close the panel (its button, Escape, a press beside the drawer) is to close the rule, and the address says the same.

import { ShellState, type ShellPart, type ShellStore } from 'appkit-ui/shell';

export class RuleShell extends ShellState {
  constructor(
    store: ShellStore | null,
    private readonly closeRule: () => void,
  ) {
    super('rules-desktop.shell', store);
  }

  override set(part: ShellPart, open: boolean): void {
    if (part !== 'aside' || open) return super.set(part, open);
    // In the wide form a closed panel would be remembered, and the next rule would open unseen.
    if (this.width !== 'wide') super.set(part, false);
    this.closeRule();
  }
}
