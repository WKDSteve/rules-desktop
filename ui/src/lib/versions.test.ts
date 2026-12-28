// The window "Versions": the build and the answer of the hub as the data of the kit's panel.
import { describe, expect, it } from 'vitest';
import type { About } from './api';
import type { BuildInfo } from './buildInfo';
import { systemOf, versionsOf, type VersionsWords } from './versions';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const C = 'c'.repeat(40);
const build: BuildInfo = {
  commit: C,
  date: '2026-12-24T20:01:00Z',
  channel: 'latest',
  tag: null,
  buildNumber: '512',
  kit: { version: 'v0.121.0', commit: B },
  engine: { repo: 'https://github.com/WKDSteve/rules.nvim', commit: A },
  lib: { repo: 'https://github.com/WKDSteve/lib.nvim', commit: B },
};
const words: VersionsWords = { neovim: (v) => `Neovim ${v}`, noCommit: 'no commit', problem: (w) => `problem: ${w}` };
const about = (over: Partial<About> = {}): About => ({
  app: 'rules-desktop',
  version: '0.1.0',
  engine: { version: '0.9.0', git: A.slice(0, 7), nvim: '0.12.2' },
  engineProblem: null,
  vault: null,
  ...over,
});

describe('versionsOf', () => {
  it('puts the build and the answer of the hub together', () => {
    const v = versionsOf(about(), build, 'desktop', 'Windows', words);
    expect(v.app).toEqual({ name: 'rules-desktop', version: '0.1.0', commit: C, buildNumber: '512', date: '2026-12-24T20:01:00Z', channel: 'latest', tag: null, repo: 'https://github.com/WKDSteve/rules-desktop' });
    expect(v.parts.map((p) => [p.name, p.version, p.commit])).toEqual([
      ['appkit', 'v0.121.0', B],
      ['lib.nvim', null, B],
    ]);
    expect(v.engines).toEqual([
      { name: 'rules.nvim', repo: 'https://github.com/WKDSteve/rules.nvim', pinned: A, running: A.slice(0, 7), version: '0.9.0', runtime: 'Neovim 0.12.2', problem: null },
    ]);
    expect(v.env).toEqual({ variant: 'desktop', os: 'Windows', arch: null });
  });

  it('says why no engine answers, and that one answers without a commit', () => {
    const gone = versionsOf(about({ engine: null, engineProblem: 'engine_timeout' }), build, 'desktop', null, words);
    expect(gone.engines[0]).toMatchObject({ running: null, version: null, runtime: null, problem: 'problem: engine_timeout' });
    const bare = versionsOf(about({ engine: { version: '0.9.0', git: null, nvim: null } }), build, 'desktop', null, words);
    expect(bare.engines[0]).toMatchObject({ running: null, version: '0.9.0', problem: 'no commit' });
    // No engine and no reason (a hub without one): nothing is made up.
    expect(versionsOf(about({ engine: null }), build, 'desktop', null, words).engines[0]?.problem).toBeNull();
  });

  it('still names the build and the pins when the hub did not answer', () => {
    const v = versionsOf(null, build, 'desktop', null, words);
    expect(v.app).toMatchObject({ name: 'rules-desktop', version: null, commit: C });
    expect(v.engines[0]).toMatchObject({ pinned: A, running: null });
  });

  it('gives the web variant no version of a program, and its engine no Neovim', () => {
    const v = versionsOf(about({ version: C, engine: { version: '0.9.0', git: null, nvim: 'Lua 5.4' } }), build, 'web', null, words);
    expect(v.app.version).toBeNull();
    expect(v.engines[0]?.runtime).toBe('Lua 5.4');
    expect(v.env.variant).toBe('web');
  });
});

describe('systemOf', () => {
  it('is what the browser names, or nothing', () => {
    expect(systemOf({ userAgentData: { platform: 'Windows' } })).toBe('Windows');
    expect(systemOf({ userAgentData: { platform: '' } })).toBeNull();
    expect(systemOf({ userAgentData: { platform: 7 } })).toBeNull();
    expect(systemOf({})).toBeNull();
  });
});
