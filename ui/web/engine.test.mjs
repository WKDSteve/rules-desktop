// The engine of the web variant in Node: rules.nvim at the commit of engine.lock in the Lua VM of the kit, behind the hub
// of the page, on the synthetic vault of the hub's tests. No browser and no Neovim.
//
// With RULES_WEB_COMPARE=1 (needs nvim) every document is also asked of the pinned engine in a real Neovim and must be
// the same text, but for the runtime and the time it names.

import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gitFiles } from 'appkit-web/lua-bundle';
import { EngineVm } from 'appkit-web/lua-vm';
import { removeTree } from 'appkit-web/e2e-node';
import { vimShim } from 'appkit-web/vim-shim';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LuaFactory } from 'wasmoon';
import { tempRoot } from '../e2e/cleanup.ts';
import { SourcePolicy } from '../src/web/classes.ts';
import { CALL_OPTIONS, DOOR, isEngineFile, ROOT } from '../src/web/engine.ts';
import { createWebHub } from '../src/web/hub.ts';
import { bundle, engineDir, libDir, readLock } from './engine-bundle.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = resolve(here, '..', '..', 'crates', 'rules-hub', 'tests', 'fixtures', 'vault');
const COMPARE = process.env.RULES_WEB_COMPARE === '1';

/** The files of the fixture vault: relative path -> text. */
function fixture() {
  const names = readdirSync(FIXTURE, { recursive: true, withFileTypes: true }).filter((e) => e.isFile());
  return Object.fromEntries(
    names.map((e) => {
      const file = join(e.parentPath, e.name);
      return [file.slice(FIXTURE.length + 1).replaceAll('\\', '/'), readFileSync(file, 'utf8')];
    }),
  );
}

const rule = (id, title, body, extra = '') =>
  [`#### \`${id}\` - ${title}`, '', '```rule', `id = "${id}",`, 'severity = "recommended",', ...(extra ? [extra] : []), '```', '', body, ''].join('\n');

/** An empty rule set and one in the archive, as `create_ruleset` and `archive_ruleset` of the engine leave them. */
const EMPTY = {
  'rulesets/empty/_rules/.gitkeep': '',
  'rulesets/empty/_layouts/.gitkeep': '',
  'archive/rulesets/old/_rules/.gitkeep': '',
};

let made;
beforeAll(() => {
  made = bundle();
}, 60_000);

async function start(files) {
  const logs = [];
  const vm = await EngineVm.create({
    factory: new LuaFactory(),
    bundle: { engine: made.engine, modules: made.modules },
    shim: vimShim(),
    door: DOOR,
    log: (level, message) => logs.push(`${level} ${message}`),
  });
  const mounted = Object.entries(files).filter(([path]) => isEngineFile(path));
  vm.mount(Object.fromEntries(mounted.map(([path, text]) => [`${ROOT}/${path}`, text])));
  const calls = [];
  const web = createWebHub({
    call: async (method, request) => {
      calls.push(method);
      return vm.call(method, request, CALL_OPTIONS);
    },
    version: '0.0.0',
    policy: () => SourcePolicy.NONE,
    rescan: () => {},
  });
  const get = async (path) => {
    const r = await web.fetch(`/api/rules/${path}`);
    return { status: r.status, doc: await r.json() };
  };
  const ask = (method, params) => vm.call(method, params ? JSON.stringify({ params }) : null, CALL_OPTIONS);
  return { vm, web, get, ask, logs, calls };
}

/** Every file of the VM outside its devices, with its bytes: what a rule could have changed. */
function tree(vm) {
  const out = {};
  const walk = (dir) => {
    for (const name of vm.fs.readdir(dir)) {
      if (name === '.' || name === '..') continue;
      const path = `${dir === '/' ? '' : dir}/${name}`;
      if (path === '/dev' || path === '/proc') continue;
      if ((vm.fs.stat(path).mode & 0o170000) === 0o040000) walk(path);
      else out[path] = vm.fs.readFile(path, { encoding: 'utf8' });
    }
  };
  walk('/');
  return out;
}

describe('the bundle', () => {
  it('has the door, the shim and the engine, and misses only what is optional', () => {
    expect(Object.keys(made.modules)).toEqual(expect.arrayContaining(['rules_web', 'rules.api', 'rules.contract', 'vim.inspect']));
    expect(made.engine).toEqual(readLock());
  });

  it('is refused when the engine requires a module that is nowhere', () => {
    const sources = [
      new Map([
        ['rules.api', 'return require("rules.gone")'],
        ['rules.contract', 'return {}'],
      ]),
    ];
    expect(() => bundle({ sources })).toThrow(/rules\.gone/);
  });
});

describe('the pinned engine behind the hub of the page', () => {
  it('answers every read route', async () => {
    const h = await start(fixture());
    const { status, doc } = await h.get('snapshot');
    expect(status).toBe(200);
    expect(doc.kind).toBe('rules.snapshot');
    expect(doc.rules.length).toBeGreaterThan(0);
    for (const { id } of doc.rules) {
      const one = await h.get(`rule?id=${encodeURIComponent(id)}`);
      expect(one.status, id).toBe(200);
    }
    for (const [route, kind] of [
      ['next_id', 'rules.next_id'],
      ['rulesets', 'rules.rulesets'],
      ['groupings', 'rules.groupings'],
      ['views', 'rules.views'],
      ['sources', 'hub.sources'],
    ]) {
      const r = await h.get(route);
      expect([r.status, r.doc.kind], route).toEqual([200, kind]);
    }
    const sets = (await (await start({ ...fixture(), ...EMPTY })).get('rulesets')).doc;
    expect(sets.items.map((r) => r.folder)).toEqual(['alpha', 'beta', 'empty', 'secret']);
    expect(sets.archived).toEqual(['old']);
    expect((await h.get('sources')).doc.unclassified).toEqual(doc.sources.map((s) => s.path));
    const { engine, engine_problem } = (await h.get('about')).doc;
    expect(engine_problem).toBeNull();
    expect(engine.version).toMatch(/^\d+\.\d+/);
    expect((await h.get('hello')).doc.engine).toMatchObject({ ready: true, problem: null });
  });

  it('hands over the text of every rule at once, the same as one rule after the other', async () => {
    const h = await start(fixture());
    const { rev, rules } = JSON.parse(h.ask('snapshot').text);
    const bodies = JSON.parse(h.ask('bodies').text);
    expect(bodies.rev).toBe(rev);
    expect(bodies.items.map((i) => i.id)).toEqual(rules.map((r) => r.id));
    for (const { id, body } of bodies.items) {
      const { rule: full } = JSON.parse(h.ask('rule', { id }).text);
      expect(body, id).toBe(`${full.title}\n${full.text}`);
    }
  });

  it('finds a word of a text, and nothing in a folder without rules', async () => {
    const files = { ...fixture(), 'rulesets/alpha/regeln/more.md': rule('MO-01', 'One more', 'A quokka in the text.') };
    const { doc } = await (await start(files)).get('search?q=quokka');
    expect(doc).toMatchObject({ status: 'ready', total: 1, partial: false });
    expect(doc.hits[0].id).toBe('MO-01');
    const empty = await start({ 'README.md': '# nothing' });
    const snapshot = await empty.get('snapshot');
    const search = await empty.get('search?q=quokka');
    // A folder that is no vault: whatever the engine says, the page gets a document and no hit.
    expect([200, 400, 404, 502]).toContain(snapshot.status);
    expect(search.doc.total).toBe(0);
  });

  it('sees a file that changed after notify', async () => {
    const h = await start(fixture());
    const before = (await h.get('snapshot')).doc;
    h.vm.mount({ [`${ROOT}/rulesets/alpha/regeln/more.md`]: rule('MO-01', 'One more', 'Text.') });
    expect((await h.get('snapshot')).doc.rev).toBe(before.rev);
    h.web.notify();
    const after = (await h.get('snapshot')).doc;
    expect(after.rules).toHaveLength(before.rules.length + 1);
  });
});

describe('a hostile rule set', () => {
  // The body of a rule block is Lua. The engine reads it in an empty environment and under a budget; a check of a rule
  // is a function only a check runner calls, and no route of the page does.
  const hostile = {
    'rulesets/evil/regeln/run.md': rule('EV-01', 'Runs a program', 'x', 'goal = os.execute("touch /vault/pwned-1"),'),
    'rulesets/evil/regeln/open.md': rule('EV-02', 'Opens a file', 'x', 'goal = io.open("/vault/pwned-2", "w"):write("x"),'),
    'rulesets/evil/regeln/require.md': rule('EV-03', 'Loads a module', 'x', 'goal = require("js").global,'),
    'rulesets/evil/regeln/loop.md': rule('EV-04', 'Never ends', 'x', 'goal = (function() while true do end end)(),'),
    'rulesets/evil/regeln/check.md': rule(
      'EV-05',
      'A check that writes',
      'x',
      'check = { type = "lua_predicate", fn = function() io.open("/vault/pwned-5", "w"):write("x") end },',
    ),
    '.rules.json': JSON.stringify({ rulesets: ['../../etc', 'rulesets/evil'] }),
  };

  it('changes nothing, ends, and leaves the good rules readable', async () => {
    const h = await start({ ...fixture(), ...hostile, '.rules.json': '{}' });
    const before = tree(h.vm);
    expect(Object.keys(before).some((p) => p.startsWith(`${ROOT}/`))).toBe(true);
    const { status, doc } = await h.get('snapshot');
    expect(status).toBe(200);
    expect(doc.rules.map((r) => r.id)).toContain('AA-01');
    for (const id of ['EV-01', 'EV-02', 'EV-03', 'EV-04']) expect(doc.rules.map((r) => r.id)).not.toContain(id);
    for (const { id } of doc.rules) await h.get(`rule?id=${encodeURIComponent(id)}`);
    for (const route of ['next_id', 'rulesets', 'groupings', 'views', 'search?q=text', 'about', 'hello', 'sources']) await h.get(route);
    expect(tree(h.vm)).toEqual(before);
    // The positive counterpart: `tree` sees a file that was written.
    h.vm.mount({ [`${ROOT}/pwned`]: 'x' });
    expect(tree(h.vm)).not.toEqual(before);
  }, 60_000);

  it('with settings that name other folders is still answered', async () => {
    const h = await start({ ...fixture(), ...hostile });
    const before = tree(h.vm);
    expect(typeof (await h.get('snapshot')).status).toBe('number');
    expect(tree(h.vm)).toEqual(before);
  }, 60_000);
});

describe.skipIf(!COMPARE)('the same documents as in a real Neovim (RULES_WEB_COMPARE=1)', () => {
  let root;
  beforeAll(() => {
    root = tempRoot('compare');
    const lock = readLock();
    for (const [name, dir, commit] of [
      ['rules.nvim', engineDir(), lock.commit],
      ['lib.nvim', libDir(), lock.lib_commit],
    ]) {
      for (const [path, bytes] of gitFiles(dir, commit, ['lua/', 'scripts/', 'schemas/'])) {
        mkdirSync(dirname(join(root, name, path)), { recursive: true });
        writeFileSync(join(root, name, path), bytes);
      }
    }
    for (const [path, text] of Object.entries({ ...fixture(), ...EMPTY })) {
      mkdirSync(dirname(join(root, 'vault', path)), { recursive: true });
      writeFileSync(join(root, 'vault', path), text);
    }
  }, 120_000);
  afterAll(() => removeTree(root));

  function nvim(method, params) {
    const args = ['--headless', '-u', 'NONE', '-i', 'NONE', '-n', '-l', join(root, 'rules.nvim', 'scripts', 'rules.lua'), 'call', method];
    if (params) args.push(`--params=${JSON.stringify(params)}`);
    const env = { ...process.env, LIB_NVIM_DIR: join(root, 'lib.nvim'), RULES_VAULT: join(root, 'vault') };
    for (const name of ['RULES_RULESETS', 'RULES_GATES', 'RULES_PROJECT', 'RULES_TRUST']) delete env[name];
    return execFileSync('nvim', args, { env, cwd: root, encoding: 'utf8' }).trimEnd();
  }

  it('for every read call', async () => {
    const h = await start({ ...fixture(), ...EMPTY });
    const ids = JSON.parse(h.ask('snapshot').text).rules.map((r) => r.id);
    const asked = [['snapshot'], ['next_id'], ['rulesets'], ['groupings'], ['views'], ...ids.map((id) => ['rule', { id }])];
    for (const [method, params] of asked) {
      // The two differences there have to be: the runtime the engine names, and the second it was asked in.
      const same = (text) => text.replace(/"(nvim|generated_at)":"[^"]*"/g, '"$1":""');
      expect(same(h.ask(method, params).text.trimEnd()), `${method} ${params?.id ?? ''}`).toBe(same(nvim(method, params)));
    }
  }, 180_000);
});
