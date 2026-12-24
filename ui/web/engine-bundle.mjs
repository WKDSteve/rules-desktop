// Bundles the Lua sources of the engine for the web variant: rules.nvim and lib.nvim at the commits of engine.lock.
//
//   node web/engine-bundle.mjs [--report] [--out=<file>]        (from ui/)
//
// The sources are the git objects of the pinned commits, never a working tree (`appkit-web/lua-bundle`). The checkouts
// are found as the hub finds them: RULES_ENGINE_DIR and LIB_NVIM_DIR, else REPOS_DIR/rules.nvim and REPOS_DIR/lib.nvim.
// What stays here belongs to this app: the entry modules, the door (rules_web.lua) and the modules that may be missing.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundleJson, checkout, luaBundle, luaFiles, parseLock } from 'appkit-web/lua-bundle';
import { shimModules } from 'appkit-web/vim-shim';

const here = dirname(fileURLToPath(import.meta.url));

/** The modules the door requires; everything else is found from them. */
const ENTRY = ['rules.api', 'rules.contract'];

/**
 * Required, but in neither repository: messages of other plugins the engine uses when they are there (`pcall`). Anything
 * else that is missing would be an engine that fails in the page only, so the bundle is refused.
 */
const OPTIONAL = new Set(['fidget', 'lazy', 'lazy.core.config', 'noice', 'noice.config', 'ui.kit.toast']);

/** @returns {{ commit: string, lib_commit: string }} */
export function readLock(file = resolve(here, '..', '..', 'engine.lock')) {
  const lock = parseLock(readFileSync(file, 'utf8'), { commits: ['commit', 'lib_commit'] });
  return { commit: lock.commit, lib_commit: lock.lib_commit };
}

/** The folders the sources are read from. */
export const engineDir = () => checkout('RULES_ENGINE_DIR', 'rules.nvim');
export const libDir = () => checkout('LIB_NVIM_DIR', 'lib.nvim');

/** The modules of the page's engine, with the lock they were made from. */
export function bundle({ lock = readLock(), sources } = {}) {
  sources ??= [luaFiles(engineDir(), lock.commit), luaFiles(libDir(), lock.lib_commit)];
  const { modules, report, missing } = luaBundle({ sources, entries: ENTRY });
  const shim = shimModules();
  const lost = missing.filter((mod) => !OPTIONAL.has(mod) && !(mod in shim));
  if (lost.length > 0) throw new Error(`the engine requires what is in no source: ${lost.join(', ')}`);
  const door = readFileSync(join(here, 'rules_web.lua'), 'utf8');
  return { engine: lock, modules: { ...modules, ...shim, rules_web: door }, report, missing };
}

function main() {
  const made = bundle();
  if (process.argv.includes('--report')) {
    for (const r of made.report) {
      console.log(`${r.mod}  ${r.bytes} -> ${r.stripped}${r.dynamic.length ? `  dynamic: ${r.dynamic.join(' | ')}` : ''}`);
    }
    console.log(`missing: ${made.missing.join(', ')}`);
  }
  const json = bundleJson(made);
  console.log(`${Object.keys(made.modules).length} modules, ${json.length} characters`);
  const out = process.argv.find((a) => a.startsWith('--out='));
  if (out) writeFileSync(resolve(out.slice('--out='.length)), json);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
