// Writing with the real engine: rules.nvim at the commit of engine.lock in the Lua VM, the hub and the session of the page,
// and a folder in memory. What the hub's own test does with a real Neovim (`crates/rules-hub/tests/cli.rs`) is done here
// without one: the same operations, and the folder must hold what the engine says it wrote.

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FolderMount } from 'appkit-web/folder-files';
import { EngineVm } from 'appkit-web/lua-vm';
import { vimShim } from 'appkit-web/vim-shim';
import { beforeAll, expect, it } from 'vitest';
import { LuaFactory } from 'wasmoon';
import { SourcePolicy } from '../src/web/classes.ts';
import { memoryDisk } from '../src/web/disk.ts';
import { CALL_OPTIONS, DOOR } from '../src/web/engine.ts';
import { createWebHub } from '../src/web/hub.ts';
import { FolderSession } from '../src/web/session.ts';
import { bundle } from './engine-bundle.mjs';

const FIXTURE = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'crates', 'rules-hub', 'tests', 'fixtures', 'vault');
/** A rule in a file of its own: the engine writes no other. */
const RULE = [
  '---', 'id: BB-07', 'severity: recommended', 'family: BB', '---', '',
  '#### `BB-07` — one of its own', '', '```rule', 'id = "BB-07",', '```', '', 'The text stays.', '', '---', '',
].join('\n');

function fixture() {
  const names = readdirSync(FIXTURE, { recursive: true, withFileTypes: true }).filter((e) => e.isFile());
  const files = names.map((e) => {
    const file = join(e.parentPath, e.name);
    return [file.slice(FIXTURE.length + 1).replaceAll('\\', '/'), readFileSync(file, 'utf8')];
  });
  return { ...Object.fromEntries(files), 'rulesets/beta/_rules/BB/BB-07.md': RULE, 'rulesets/beta/logo.png': 'a picture' };
}

let made;
beforeAll(() => {
  made = bundle();
}, 60_000);

async function start(files = fixture()) {
  const vm = await EngineVm.create({
    factory: new LuaFactory(),
    bundle: { engine: made.engine, modules: made.modules },
    shim: vimShim(),
    door: DOOR,
    log: () => {},
  });
  let copy;
  const disk = memoryDisk('vault', files);
  const client = {
    mount: async (root, given) => {
      copy = new FolderMount(vm.fs, root);
      copy.load(given);
      return given.size;
    },
    call: async (method, request, options) => vm.call(method, request, options),
    pendingFiles: async () => {
      const changes = copy.changes();
      return { changes, files: new Map([...changes.added, ...changes.modified].map((path) => [path, copy.read(path)])) };
    },
    accept: async (changes) => copy.accept(changes),
  };
  const session = new FolderSession({ client, handle: disk.root });
  await session.load();
  const policy = SourcePolicy.of([
    ['alpha', 'internal'],
    ['beta', 'internal'],
    ['gamma', 'internal'],
  ]);
  const web = createWebHub({
    call: (method, request) => client.call(method, request, CALL_OPTIONS),
    idle: () => session.idle(),
    version: '0.0.0',
    policy: () => policy,
    write: (request) => session.write(request),
    rescan: () => {},
  });
  const get = async (path) => (await web.fetch(`/api/rules/${path}`)).json();
  const ops = async (list, dry = false) => {
    const r = await web.fetch('/api/rules/ops', { method: 'POST', body: JSON.stringify({ schema: 1, dry_run: dry, ops: list }) });
    return { status: r.status, doc: await r.json() };
  };
  const ids = async () => (await get('snapshot')).rules.map((r) => r.id);
  return { disk, get, ops, ids };
}

const done = ({ status, doc }) => {
  expect([status, doc.ok], JSON.stringify(doc)).toEqual([200, true]);
  return doc.results[0];
};
/** The hidden files besides `.gitkeep` and the settings: a lock or a half written file left behind. */
const leftovers = (disk) => Object.keys(disk.files()).filter((p) => /(^|\/)\.(?!gitkeep$|rules\.json$)|\.tmp|~$/.test(p));

it('a rule is changed, retired, brought back and made, and each undo gives the bytes back', async () => {
  const h = await start();
  const path = 'rulesets/beta/_rules/BB/BB-07.md';
  const tag = async () => (await h.get('rule?id=BB-07')).rule.etag;
  const patch = [{ op: 'set', id: 'BB-07', patch: { severity: 'critical' }, if_match: await tag() }];

  done(await h.ops(patch, true));
  expect(h.disk.files()).toEqual(fixture());
  const set = done(await h.ops(patch));
  expect(h.disk.files()[path]).toBe(RULE.replace('recommended', 'critical'));
  expect((await h.get('snapshot')).rules.find((r) => r.id === 'BB-07').severity).toBe('critical');

  // The tag of before the change: a clash, and nothing is written.
  const late = await h.ops(patch);
  expect(late.doc.results[0].error.code).toBe('conflict');
  done(await h.ops([{ ...set.inverse, if_match: set.etag_after }]));
  expect(h.disk.files()).toEqual(fixture());

  const retired = done(await h.ops([{ op: 'retire', id: 'BB-07', if_match: await tag() }]));
  expect(await h.ids()).not.toContain('BB-07');
  done(await h.ops([retired.inverse]));
  expect(await h.ids()).toContain('BB-07');
  expect(leftovers(h.disk)).toEqual([]);
}, 60_000);

it('a rule set goes to the archive with everything in it and comes back, and a new one is an empty pair of folders', async () => {
  const h = await start();
  const name = 'beta';
  done(await h.ops([{ op: 'archive_ruleset', name }], true));
  expect(h.disk.files()).toEqual(fixture());

  const archived = done(await h.ops([{ op: 'archive_ruleset', name }]));
  const files = h.disk.files();
  expect(Object.keys(files).filter((p) => p.startsWith('rulesets/beta/'))).toEqual([]);
  expect(files['archive/rulesets/beta/_rules/BB/BB-07.md']).toBe(RULE);
  // A file the engine does not read is moved too, with its own bytes.
  expect(files['archive/rulesets/beta/logo.png']).toBe('a picture');
  expect(await h.ids()).not.toContain('BB-07');
  expect((await h.get('rulesets')).archived).toEqual(['beta']);

  done(await h.ops([archived.inverse]));
  expect(h.disk.files()).toEqual(fixture());
  expect(await h.ids()).toContain('BB-07');

  done(await h.ops([{ op: 'create_ruleset', name: 'gamma' }]));
  expect(Object.keys(h.disk.files()).filter((p) => p.includes('gamma')).sort()).toEqual([
    'rulesets/gamma/_layouts/.gitkeep',
    'rulesets/gamma/_rules/.gitkeep',
  ]);
  expect((await h.get('rulesets')).items.map((r) => r.folder)).toContain('gamma');
  const before = h.disk.files();
  const bad = await h.ops([{ op: 'create_ruleset', name: '../out' }]);
  expect(bad.doc.ok).not.toBe(true);
  expect(h.disk.files()).toEqual(before);
  expect(leftovers(h.disk)).toEqual([]);
}, 60_000);

it('a view is saved as a file of the vault and deleted again', async () => {
  const h = await start();
  const saved = done(await h.ops([{ op: 'view_save', view: { title: 'By family', display: 'list', group_by: 'family' } }]));
  const added = Object.keys(h.disk.files()).filter((p) => !(p in fixture()));
  expect(added).toHaveLength(1);
  expect(added[0]).toMatch(/^views\/.+\.md$/);
  expect((await h.get('views')).views).toHaveLength(1);
  done(await h.ops([saved.inverse]));
  expect(h.disk.files()).toEqual(fixture());
}, 60_000);

it('a rule is made with the next id and moved within a layout, and can be taken back', async () => {
  const h = await start();
  const made = done(await h.ops([{ op: 'new', ruleset: 'beta', family: 'BB', title: 'made in the page', severity: 'recommended' }]));
  const path = `rulesets/beta/_rules/BB/${made.id}.md`;
  expect(h.disk.files()[path]).toContain('made in the page');
  expect(await h.ids()).toContain(made.id);
  // Undo of `new` retires the rule (its id is never given twice); nothing else changes.
  done(await h.ops([made.inverse]));
  expect(h.disk.files()[path]).toBeUndefined();
  expect(h.disk.files()[`rulesets/beta/_retired/BB/${made.id}.md`]).toContain('made in the page');
  expect(await h.ids()).not.toContain(made.id);

  // A layout of its own, naming BB-07 and a second rule.
  const layout = 'rulesets/beta/_layouts/regeln/LIST.md';
  const second = done(await h.ops([{ op: 'new', ruleset: 'beta', family: 'BB', title: 'the second one', severity: 'recommended' }])).id;
  const m = await start({ ...h.disk.files(), [layout]: ['---', 'kind: layout', 'output: regeln/LIST.md', '---', '# List', '', '{{rule BB-07}}', `{{rule ${second}}}`, ''].join('\n') });
  const held = m.disk.files();
  const first = 'BB-07';
  const moved = done(await m.ops([{ op: 'move', id: second, before: first }]));
  const text = m.disk.files()[layout];
  expect(text.indexOf(`{{rule ${second}`)).toBeLessThan(text.indexOf(`{{rule ${first}`));
  done(await m.ops([moved.inverse]));
  // The engine wrote the document the layout makes; the layout itself is back to its bytes.
  expect(m.disk.files()).toEqual({ ...held, 'rulesets/beta/regeln/LIST.md': expect.any(String) });
  expect(leftovers(m.disk)).toEqual([]);
}, 60_000);
