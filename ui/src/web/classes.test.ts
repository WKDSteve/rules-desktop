// The class rules of the web variant against the cases of the Rust hub (`crates/rules-hub/src/sources.rs`, its tests):
// the same policy must say the same about the same file in both.

import { describe, expect, it } from 'vitest';
import golden from '../../../crates/rules-hub/tests/fixtures/hub/sources.json';
import { snapshotDoc } from '../lib/fixtures';
import {
  applyChange,
  isLoosening,
  loosens,
  loosensDefault,
  MAX_KEYS,
  MAX_TEXT,
  parseChange,
  parsePolicy,
  SourcePolicy,
  type Class,
} from './classes';

function policy(keys: [string, Class][], fallback: Class | null = null): SourcePolicy {
  const made = SourcePolicy.of(keys, fallback);
  if (typeof made === 'string') throw new Error(made);
  return made;
}

/** The text of a policy, with `change` applied to its document. */
const textWith = (doc: unknown): string => `${JSON.stringify(doc, null, 2)}\n`;

describe('the class of a file', () => {
  it('is unclassified while nobody said anything', () => {
    expect(SourcePolicy.NONE.shown('Checklists/DEP.md')).toBe('unclassified');
  });

  it('of several keys is the strictest, in whichever order they are written', () => {
    const keys: [string, Class][] = [
      ['wkdbook-Lua', 'public'],
      ['wkdbook-Lua/Checklists', 'private'],
    ];
    for (const order of [keys, [...keys].reverse()]) {
      const p = policy(order);
      const v = p.classify('wkdbook-Lua/Checklists/DEP.md');
      expect(v).toMatchObject({ shown: 'private', key: 'wkdbook-Lua/Checklists' });
      expect(v.matched).toHaveLength(2);
      expect(p.shown('wkdbook-Lua/README.md')).toBe('public');
    }
    // A longer key does not win by its length.
    const longer = policy([
      ['wkdbook-Lua', 'private'],
      ['wkdbook-Lua/Checklists', 'public'],
    ]);
    expect(longer.classify('wkdbook-Lua/Checklists/DEP.md')).toMatchObject({ shown: 'private', key: 'wkdbook-Lua' });
    const over = policy(
      [
        ['wkdbook-Lua', 'internal'],
        ['wkdbook-Lua/Checklists', 'public'],
      ],
      'private',
    );
    expect(over.shown('wkdbook-Lua/Checklists/DEP.md')).toBe('internal');
    // Of two equally strict keys the longer one is named.
    const same = policy([
      ['a', 'private'],
      ['a/b', 'private'],
    ]);
    expect(same.classify('a/b/x.md').key).toBe('a/b');
  });

  it('comes from a key only for a whole name, without regard to ASCII case', () => {
    const p = policy([['lua', 'public']]);
    expect(p.shown('lua/DEP.md')).toBe('public');
    expect(p.shown('lua')).toBe('public');
    expect(p.shown('LUA/DEP.md')).toBe('public');
    expect(p.shown('lua-private/DEP.md')).toBe('unclassified');
    expect(p.shown('luax')).toBe('unclassified');
    // The Kelvin sign lowercases to a k; it is another name all the same.
    expect(policy([['kit', 'public']]).shown('\u212Ait/DEP.md')).toBe('unclassified');
  });

  it('is the default without a key, and nothing without a default', () => {
    expect(policy([['lua', 'public']], 'internal').classify('native/REL.md')).toMatchObject({ shown: 'internal', key: null });
    expect(policy([['lua', 'public']]).shown('native/REL.md')).toBe('unclassified');
  });

  it('is never given to a numbered name, not even by the default', () => {
    const p = policy(
      [
        ['Checklists', 'public'],
        ['wkdbook-Lua', 'public'],
      ],
      'public',
    );
    for (const source of ['Checklists#2/DEP.md', 'Checklists#3', 'wkdbook-Lua/Checklists#2/DEP.md', 'DEP.md#2']) {
      expect(p.classify(source), source).toEqual({ shown: 'unclassified', key: null, matched: [] });
    }
    // A # further in is a file, not a name.
    expect(p.shown('Checklists/_rules/C#/X.md')).toBe('public');
  });

  it('is never given to a source that is not of the shape of the engine', () => {
    const p = policy([['lua', 'public']], 'public');
    for (const source of ['', '/lua/DEP.md', '<external>/DEP.md', '<External>/DEP.md', 'lua/../native/DEP.md', '../lua/DEP.md']) {
      expect(p.shown(source), source).toBe('unclassified');
    }
  });

  it('is only ever stricter through a key of the other name of a rule set', () => {
    const deep = 'wkdbook-Lua/Checklists/DEP.md';
    expect(policy([['Checklists', 'private']], 'public').classify(deep)).toMatchObject({ shown: 'private', key: 'Checklists' });
    expect(policy([['wkdbook-Lua/Checklists', 'private']], 'public').shown('Checklists/DEP.md')).toBe('private');
    expect(policy([['Checklists', 'public']], 'private').shown(deep)).toBe('private');
    expect(policy([['Checklists', 'public']]).shown(deep)).toBe('unclassified');
    const both = policy([
      ['wkdbook-Lua', 'internal'],
      ['Checklists', 'public'],
    ]);
    expect(both.shown(deep)).toBe('internal');
    // A two-part key names one parent: under another parent its name is no alias.
    expect(policy([['other/Checklists', 'private']], 'public').shown(deep)).toBe('public');
    // A key of a folder inside the rule set keeps that folder once the rule set is renamed.
    const folder = policy([['Checklists/_rules', 'private']], 'public');
    expect(folder.shown('Checklists/_rules/ERR/ERR-100.md')).toBe('private');
    expect(folder.classify('wkdbook-Lua/Checklists/_rules/ERR/ERR-100.md')).toMatchObject({
      shown: 'private',
      key: 'Checklists/_rules',
    });
    expect(folder.shown(deep)).toBe('public');
    expect(folder.shown('wkdbook-Lua/Checklists/_rules2/X.md')).toBe('public');
    expect(policy([['Checklists/_rules', 'public']], 'internal').shown('wkdbook-Lua/Checklists/_rules/ERR/ERR-100.md')).toBe('internal');
  });

  it('keeps an explicit private of the other name without a default, and no released class', () => {
    const deep = 'wkdbook-Lua/Checklists/DEP.md';
    const p = policy([['Checklists', 'private']]);
    expect(p.classify(deep)).toMatchObject({ shown: 'private', key: 'Checklists' });
    const doc = p.document([{ path: deep, rules: 1 }]);
    expect(doc.private).toEqual([deep]);
    expect(doc.unclassified).toEqual([]);
    expect(policy([['wkdbook-Lua/Checklists', 'private']]).shown('Checklists/DEP.md')).toBe('private');
    for (const cls of ['public', 'internal'] as const) {
      expect(policy([['Checklists', cls]]).classify(deep)).toMatchObject({ shown: 'unclassified', key: null });
    }
  });
});

describe('the document of sources', () => {
  it('is the one of the Rust hub for the golden snapshot', () => {
    const p = policy([
      ['Checklists', 'internal'],
      ['Checklists/_rules', 'private'],
    ]);
    const files = snapshotDoc().sources.map(({ path, rules }) => ({ path, rules }));
    expect(p.document(files)).toEqual(golden);
  });

  it('names a key without a file with zero', () => {
    const doc = policy([['lua', 'public']]).document([{ path: 'native/REL.md', rules: 3 }]);
    expect(doc.keys).toEqual([{ key: 'lua', class: 'public', files: 0 }]);
    expect(doc.unclassified).toEqual(['native/REL.md']);
  });
});

describe('the text the browser keeps', () => {
  const kept = policy(
    [
      ['wkdbook-Lua/Checklists', 'private'],
      ['lua', 'internal'],
      ['__proto__', 'private'],
      ['12', 'public'],
    ],
    'internal',
  );

  it('reads back as the same policy, sorted', () => {
    const back = parsePolicy(kept.toText());
    expect(back).toBeInstanceOf(SourcePolicy);
    expect((back as SourcePolicy).keys).toEqual([
      ['12', 'public'],
      ['__proto__', 'private'],
      ['lua', 'internal'],
      ['wkdbook-Lua/Checklists', 'private'],
    ]);
    expect((back as SourcePolicy).defaultClass).toBe('internal');
    expect((parsePolicy(SourcePolicy.NONE.toText()) as SourcePolicy).keys).toEqual([]);
  });

  it('is refused when it is not right', () => {
    const one = (key: string, entry: unknown = { class: 'private' }): string => textWith({ schema: 1, sources: { [key]: entry } });
    const cases: Record<string, string> = {
      json: '{',
      typo: one('a', { clas: 'private' }),
      class: one('a', { class: 'secret' }),
      'entry-extra': one('a', { class: 'public', repo: 'a' }),
      schema: textWith({ schema: 2, sources: {} }),
      'no-schema': textWith({ sources: {} }),
      'no-sources': textWith({ schema: 1 }),
      extra: textWith({ schema: 1, sources: {}, more: 1 }),
      areas: textWith({ schema: 1, areas: {} }),
      default: textWith({ schema: 1, default: 'unclassified', sources: {} }),
      'not-object': textWith({ schema: 1, sources: [] }),
      array: textWith([]),
      twice: one('a').replace('}\n  }', '},\n    "a": {\n      "class": "public"\n    }\n  }'),
      'field-twice': '{\n  "schema": 1,\n  "default": "private",\n  "default": "public",\n  "sources": {}\n}\n',
      case: textWith({ schema: 1, sources: { Lua: { class: 'private' }, lua: { class: 'public' } } }),
      huge: ' '.repeat(MAX_TEXT + 1),
    };
    for (const key of [
      'Checklists#2',
      'wkdbook-Lua/Checklists#2',
      '../x',
      'a..b',
      '.git',
      'a/.b',
      'a/b/c',
      'a/',
      '/a',
      '',
      'a b',
      'a\\b',
      '<external>',
      'x'.repeat(201),
      '\u00e4',
    ]) {
      cases[`key ${key}`] = one(key);
    }
    for (const [name, text] of Object.entries(cases)) expect(typeof parsePolicy(text), name).toBe('string');
    // The positive counterpart of `one`: the same shape with a good key is taken.
    expect(parsePolicy(one('a'))).toBeInstanceOf(SourcePolicy);
  });

  it('holds a limited number of keys', () => {
    const many = Array.from({ length: MAX_KEYS + 1 }, (_, i): [string, Class] => [`s${i}`, 'public']);
    expect(SourcePolicy.of(many)).toBe(`more than ${MAX_KEYS} keys`);
    expect(policy(many.slice(1)).keys).toHaveLength(MAX_KEYS);
  });

  it('says why a key with a # is none', () => {
    expect(SourcePolicy.of([['Checklists#2', 'private']])).toMatch(/#.*configuration/);
  });
});

describe('a change', () => {
  it('replaces the key in any letter case, or takes it away', () => {
    const p = policy([['Lua', 'private']], 'internal');
    const set = p.withKey('lua', 'public') as SourcePolicy;
    expect(set.keys).toEqual([['lua', 'public']]);
    expect(set.defaultClass).toBe('internal');
    expect((p.withKey('LUA', null) as SourcePolicy).keys).toEqual([]);
    expect(typeof p.withKey('a b', 'private')).toBe('string');
  });

  it('loosens when it releases more than before', () => {
    const none = SourcePolicy.NONE;
    const priv = policy([['lua', 'private']]);
    const internal = policy([['lua', 'internal']]);
    const pub = policy([['lua', 'public']]);
    expect(loosens(none, internal, 'lua')).toBe(true);
    expect(loosens(priv, internal, 'lua')).toBe(true);
    expect(loosens(internal, pub, 'lua')).toBe(true);
    expect(loosens(pub, internal, 'lua')).toBe(false);
    expect(loosens(none, priv, 'lua')).toBe(false);
    expect(loosens(priv, none, 'lua')).toBe(false);
    // Taking away a key that held something back, under a default that releases.
    expect(loosens(priv.withDefault('public'), none.withDefault('public'), 'lua')).toBe(true);
    expect(loosensDefault(none, none.withDefault('internal'))).toBe(true);
    expect(loosensDefault(none, none.withDefault('private'))).toBe(false);
    expect(loosensDefault(none.withDefault('public'), none)).toBe(false);
  });
});

// The cases of `crates/rules-hub/src/policy.rs`.
describe('a change of a class', () => {
  const change = (key: string | null, cls: Class | null) => ({ key, class: cls, confirmed: false });
  const loosening = (old: SourcePolicy, key: string | null, cls: Class | null, files: string[] = []): boolean =>
    isLoosening(old, applyChange(old, change(key, cls)) as SourcePolicy, files);

  it('is read strictly: exactly one target, a class that is one, no other field', () => {
    expect(parseChange('{"key":"a","class":"private"}')).toEqual(change('a', 'private'));
    expect(parseChange('{"key":"a","class":null}')).toEqual(change('a', null));
    expect(parseChange('{"default":true,"class":"internal","confirm_loosen":true}')).toEqual({ ...change(null, 'internal'), confirmed: true });
    for (const bad of [
      '{',
      '[]',
      'null',
      '{"class":"public"}',
      '{"key":"a","default":true,"class":"public"}',
      '{"key":"a","class":"private","path":"C:/x"}',
      '{"key":"a","class":"secret"}',
      '{"key":"a","class":"unclassified"}',
      '{"key":7,"class":"public"}',
      '{"default":"yes","class":"public"}',
      '{"key":"a","class":"public","confirm_loosen":1}',
    ]) {
      expect(parseChange(bad), bad).toBeNull();
    }
  });

  it('of a key that is none is refused', () => {
    const old = policy([['a', 'internal']]);
    for (const key of ['bad key', 'a#2']) expect(typeof applyChange(old, change(key, 'public')), key).toBe('string');
  });

  it('that releases more is a loosening, one that holds back more is not', () => {
    const old = policy([['a', 'internal'], ['p', 'private']], 'internal');
    expect(loosening(old, 'a', 'public')).toBe(true);
    expect(loosening(old, 'p', 'internal')).toBe(true);
    // A key taken away falls back to the default.
    expect(loosening(old, 'p', null)).toBe(true);
    expect(loosening(old, 'a', null)).toBe(false);
    expect(loosening(old, 'a', 'private')).toBe(false);
    expect(loosening(old, 'a', 'internal')).toBe(false);
    expect(loosening(old, null, null)).toBe(false);
    const closed = policy([]);
    expect(loosening(closed, 'n', 'public')).toBe(true);
    expect(loosening(closed, null, 'internal')).toBe(true);
  });

  it('that frees what a stricter key held back is a loosening', () => {
    const old = policy([['lua', 'private'], ['lua/x', 'public']]);
    expect(loosening(old, 'lua', null)).toBe(true);
    expect(loosening(old, 'lua', 'public')).toBe(true);
    // The other name of the same rule set: only a file of the snapshot shows it.
    const files = ['wkdbook-Lua/Checklists/a.md'];
    expect(loosening(policy([['Checklists', 'private']], 'public'), 'Checklists', null, files)).toBe(true);
    // Of the keys alone each is still held back by the other one; the file is not.
    const masked = policy([['Checklists', 'private'], ['x/Checklists', 'private']], 'public');
    expect(loosening(masked, 'Checklists', 'public')).toBe(false);
    expect(loosening(masked, 'Checklists', 'public', files)).toBe(true);
    expect(loosening(old, 'lua/x', 'private', files)).toBe(false);
  });
});
