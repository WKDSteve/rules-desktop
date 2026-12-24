// Packs the page of the web variant into one file that is opened from disk (file://) and needs no server.
//
//   pnpm web:build                      (= vite build --mode web, then this)
//   node web/pack.mjs [--out=<folder>]  (from ui/)
//
// In:  dist-web/ of `vite build --mode web`: one script, one style, packages.json (web/bundled-packages.mjs).
// Out: <out>/rules.html and <out>/SHA256SUMS. In the file: the script and the style, the four parts of the engine (worker,
//      WASM, Lua sources, vim shim), the notices of what it carries, and a policy that forbids every request.
//
// The packing and the check of the shell are the kit's (`appkit-web/pack`): a file whose shell loads anything is refused.
// What the script does at run time is the browser tests' to say (e2e-web/).

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundleJson } from 'appkit-web/lua-bundle';
import { PART_IDS } from 'appkit-web/lua-client';
import { assemble, CSP_WASM_WORKER, readDist, verifyShell, writePage } from 'appkit-web/pack';
import { SHIM_NOTICES, vimShim } from 'appkit-web/vim-shim';
import { workerSource } from 'appkit-web/worker-source';
import { packageNotice } from './bundled-packages.mjs';
import { bundle } from './engine-bundle.mjs';

const ui = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** No string reaches a script or HTML sink but through Svelte's templates and the address of the worker (src/web/trust.ts). */
export const CSP = `${CSP_WASM_WORKER}; require-trusted-types-for 'script'; trusted-types svelte-trusted-html rules-web`;

/** The own packages: they are of this project and under its licence. */
const OWN = new Set(['appkit-ui', 'appkit-web']);

/** Who holds the copyright of a package that ships no text of its licence. */
const HOLDERS = { 'punycode.js': 'Copyright Mathias Bynens <https://mathiasbynens.be/>' };

/** What is in the WASM and its loader besides wasmoon, whose package does not name them. */
const IN_WASMOON = [
  { name: 'Lua (as WebAssembly, in wasmoon)', version: '5.4', license: 'MIT', copyright: 'Copyright (C) 1994-2024 Lua.org, PUC-Rio.' },
  { name: 'Emscripten runtime (in wasmoon)', version: 'as built by wasmoon', license: 'MIT', copyright: 'Copyright (c) 2010-2014 Emscripten authors.' },
];

/** The text of the MIT licence without its copyright line, as one of the packages ships it. */
function mitText(packages) {
  for (const { license, text } of packages) {
    const at = license === 'MIT' && text ? text.indexOf('Permission is hereby granted') : -1;
    if (at >= 0) return text.slice(at);
  }
  throw new Error('no package ships the text of the MIT licence');
}

/** The notices of everything the file carries. A package without a licence text and without a known holder is refused. */
export function notices(packages, { lock, wasmoon }) {
  const mit = mitText(packages);
  const parts = packages.filter((p) => !OWN.has(p.name)).concat(wasmoon);
  const line = (p) => `${p.name} ${p.version} (${p.license})`;
  const withText = parts.map((p) => {
    if (p.text) return `${line(p)}\n${p.text}`;
    if (p.license === 'MIT' && HOLDERS[p.name]) return `${line(p)}\n${HOLDERS[p.name]}\n\n${mit}`;
    throw new Error(`${p.name} ships no text of its licence`);
  });
  const named = [...IN_WASMOON, ...SHIM_NOTICES].map((p) => {
    if (p.license !== 'MIT') throw new Error(`${p.name}: only the text of the MIT licence is here`);
    return `${line(p)}\n${p.copyright}\n\n${mit}`;
  });
  const own = `rules.nvim ${lock.commit}\nlib.nvim ${lock.lib_commit}`;
  return ['The engine in this file (the commits of its Lua sources):', own, 'Third-party notices', ...withText, ...named].join('\n\n');
}

/**
 * As the comment of the file may hold it: no angle brackets (around addresses), no `&`, no two hyphens in a row, and no
 * scheme before an address (the check of the shell refuses every URL).
 */
const plain = (text) =>
  text.replaceAll('https://', '').replaceAll('<', '(').replaceAll('>', ')').replaceAll('&', 'and').replace(/-{2,}/g, '-');

/** The single file as text. */
export function pack({ dist = join(ui, 'dist-web'), version = 'dev' } = {}) {
  const { js, css } = readDist(dist, 'index.web.html');
  const wasmoon = join(ui, 'node_modules', 'wasmoon');
  const engine = bundle();
  const bytes = (text) => Buffer.from(text, 'utf8');
  const packages = JSON.parse(readFileSync(join(dist, 'packages.json'), 'utf8'));
  const text = notices(packages, { lock: engine.engine, wasmoon: packageNotice(wasmoon) });
  const html = assemble({
    css,
    js,
    partIds: PART_IDS,
    parts: {
      worker: bytes(workerSource({ loader: readFileSync(join(wasmoon, 'dist', 'index.js'), 'utf8') })),
      wasm: readFileSync(join(wasmoon, 'dist', 'glue.wasm')),
      bundle: bytes(bundleJson(engine)),
      shim: bytes(vimShim()),
    },
    csp: CSP,
    title: 'rules',
    comment: `rules-desktop web variant, ${version}\n\n${plain(text)}\n`,
  });
  const problems = verifyShell(html, { partIds: PART_IDS });
  if (problems.length > 0) throw new Error(`the page is refused:\n${problems.join('\n')}`);
  return html;
}

function main() {
  const given = process.argv.find((a) => a.startsWith('--out='));
  const out = given ? resolve(given.slice('--out='.length)) : join(ui, 'dist-web');
  const html = pack({ version: process.env.WEB_VERSION ?? 'dev' });
  const sha = writePage(out, 'rules.html', html);
  console.log(`${sha}  ${join(out, 'rules.html')} (${html.length} characters)`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
