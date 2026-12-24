// What the page and the tests both need to know about the engine in the VM: where it is asked, where the folder is put,
// and which of its files are read. The VM, the shim of Neovim and the worker come from the kit (`appkit-web/lua-*`).

import type { EngineDoor } from 'appkit-web/lua-vm';

/** The door: `bodies` is answered by web/rules_web.lua, every other call goes to `rules.api` unchanged. */
export const DOOR: EngineDoor = { module: 'rules_web', kind: 'rules.error', plugin: 'rules.nvim' };

/** Where the chosen folder is in the file system of the VM. */
export const ROOT = '/vault';

/**
 * What goes with every call. No project and no trusted folder is named, so no `.rules.json` but the one of the folder
 * itself is read.
 */
export const CALL_OPTIONS = { vault: ROOT };

/**
 * Whether the engine reads this file of the folder (`path` relative, with `/`): the rule texts, the vault's settings, and
 * the `.gitkeep` that is all an empty rule set consists of.
 */
export const isEngineFile = (path: string): boolean =>
  path.endsWith('.md') || path === '.rules.json' || path.endsWith('/.gitkeep');
