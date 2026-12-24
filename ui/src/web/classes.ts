// The data classes of the rule sets for the web variant: the rules of the Rust hub (`crates/rules-hub/src/sources.rs`),
// done in the page. The module comment there says why each rule is as it is; in short:
//
// - fail closed: a file no key names has the default, and without a default it is `unclassified` (released for nothing);
// - of several keys that name a file the strictest wins;
// - a key that may name the rule set under its other name only makes the class stricter;
// - a numbered name (`#2`) and a `source` that is not of the engine's shape are never classified.
//
// Where the hub keeps `sources.json` in its config folder, the page keeps the same text in the browser, per folder the
// person chose (never in the vault: the vault is synced, and a release written there could be set by somebody else).
// Only this module writes that text, so `parsePolicy` takes nothing but the form `toText` gives it: a repeated key,
// which `JSON.parse` would silently resolve in favour of the last one, is refused with everything else.

import type { DataClass, HubSources } from '../lib/api';

/** A class somebody set. */
export type Class = Exclude<DataClass, 'unclassified'>;

/** The schema of the text this build reads. */
const SCHEMA = 1;
/** The most keys a policy may name. */
export const MAX_KEYS = 1000;
/** The longest text that is read, in UTF-16 units (all of it is ASCII when it is ours). */
export const MAX_TEXT = 256 * 1024;
/** The longest key (keys are ASCII, so characters are bytes). */
const MAX_KEY = 200;
/** What `source` the engine writes for a file outside every rule set. */
const EXTERNAL = '<external>';

const CLASSES: readonly string[] = ['public', 'internal', 'private'];

const isClass = (value: unknown): value is Class => typeof value === 'string' && CLASSES.includes(value);

/** From the loosest to the strictest, for "the strictest wins". */
const ORDER: Record<DataClass, number> = { public: 0, internal: 1, private: 2, unclassified: 3 };
/** How much a class holds back: private and unclassified both release nothing. */
const RANK: Record<DataClass, number> = { public: 0, internal: 1, private: 2, unclassified: 2 };

/** Lowercase for ASCII letters only: `toLowerCase` also turns the Kelvin sign into a `k`. */
const lower = (text: string): string => text.replace(/[A-Z]+/g, (m) => m.toLowerCase());

/** Why `key` is not the name of a rule set as the engine writes it (one or two plain parts), or null when it is. */
export function keyProblem(key: string): string | null {
  if (key.includes('#')) {
    return (
      'a key with # names a rule set by its place in the configuration, ' +
      'which can move to another rule set; name the folder above instead'
    );
  }
  if (key === '' || key.length > MAX_KEY) return 'a key is 1 to 200 bytes';
  if (key.includes('..')) return 'a key holds no ..';
  const parts = key.split('/');
  if (parts.length > 2) return 'a key is a name or <folder>/<name>, with at most one /';
  for (const part of parts) {
    if (part === '') return 'a key has no empty part';
    if (part.startsWith('.')) return 'a part of a key does not start with a dot';
    if (!/^[A-Za-z0-9._-]+$/.test(part)) return "a key is made of letters, digits, '.', '_' and '-'";
  }
  return null;
}

/** `text` is `prefix`, or starts with `prefix` and a `/`; both are lowercase already. */
const isUnder = (text: string, prefix: string): boolean => text === prefix || text.startsWith(`${prefix}/`);

/** Does `next` make a file stricter than `old` without releasing it? An explicit `private` replaces `unclassified`. */
const stricter = (next: DataClass, old: DataClass): boolean =>
  old === 'unclassified' ? next === 'private' : ORDER[next] > ORDER[old];

/** How one file is classified: its class, the key that decided it (null: the default or nothing), every key that counted. */
export interface Verdict {
  shown: DataClass;
  key: string | null;
  matched: string[];
}

export class SourcePolicy {
  /** Sorted by key. */
  readonly keys: readonly (readonly [string, Class])[];
  readonly defaultClass: Class | null;

  private constructor(keys: readonly (readonly [string, Class])[], defaultClass: Class | null) {
    this.keys = keys;
    this.defaultClass = defaultClass;
  }

  /** The policy that classifies nothing. */
  static readonly NONE = new SourcePolicy([], null);

  /** A policy of these keys, or the reason for the first one that is not acceptable. */
  static of(keys: Iterable<readonly [string, Class]>, defaultClass: Class | null = null): SourcePolicy | string {
    const out: [string, Class][] = [];
    const seen = new Set<string>();
    for (const [key, cls] of keys) {
      if (out.length >= MAX_KEYS) return `more than ${MAX_KEYS} keys`;
      const why = keyProblem(key);
      if (why !== null) return `key ${JSON.stringify(key)}: ${why}`;
      if (seen.has(lower(key))) return `key ${JSON.stringify(key)} is given twice (letter case does not tell keys apart)`;
      seen.add(lower(key));
      out.push([key, cls]);
    }
    out.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return new SourcePolicy(out, defaultClass);
  }

  withDefault(defaultClass: Class | null): SourcePolicy {
    return new SourcePolicy(this.keys, defaultClass);
  }

  /** The same policy with the class of `key` set, or the key taken away (`null`); or why that is not acceptable. */
  withKey(key: string, cls: Class | null): SourcePolicy | string {
    const keys = this.keys.filter(([k]) => lower(k) !== lower(key));
    return SourcePolicy.of(cls === null ? keys : [...keys, [key, cls]], this.defaultClass);
  }

  /** The text of `sources.json` for this policy: two spaces, LF and a final newline. */
  toText(): string {
    const sources = Object.fromEntries(this.keys.map(([key, cls]) => [key, { class: cls }]));
    const doc = { schema: SCHEMA, ...(this.defaultClass === null ? {} : { default: this.defaultClass }), sources };
    return `${JSON.stringify(doc, null, 2)}\n`;
  }

  /** The class a file is shown with, by its `source` (`<rule set name>/<path inside it>`). */
  shown(source: string): DataClass {
    return this.classify(source).shown;
  }

  classify(source: string): Verdict {
    const parts = source.split('/');
    const first = lower(parts[0] ?? '');
    if (
      first === '' ||
      first === EXTERNAL ||
      parts.includes('..') ||
      first.includes('#') ||
      (parts[1] ?? '').includes('#')
    ) {
      return { shown: 'unclassified', key: null, matched: [] };
    }
    const text = lower(source);
    const verdict: Verdict = { shown: this.defaultClass ?? 'unclassified', key: null, matched: [] };
    // The keys that name the file's rule set or a folder above it: the strictest wins, of equals the longest.
    let best: readonly [string, Class] | null = null;
    for (const entry of this.keys) {
      const [key, cls] = entry;
      if (!isUnder(text, lower(key))) continue;
      verdict.matched.push(key);
      if (best === null || ORDER[cls] > ORDER[best[1]] || (cls === best[1] && key.length > best[0].length)) best = entry;
    }
    if (best !== null) [verdict.key, verdict.shown] = best;
    // The keys that may name the same rule set under its other name (the folder above it added, or not any more).
    const rest = parts.length > 1 ? text.slice(first.length + 1) : null;
    const direct = new Set(verdict.matched);
    for (const [key, cls] of this.keys) {
      if (direct.has(key)) continue;
      const name = lower(key);
      const alias = name.slice(name.lastIndexOf('/') + 1) === first || (rest !== null && isUnder(rest, name));
      if (!alias) continue;
      verdict.matched.push(key);
      if (stricter(cls, verdict.shown)) {
        verdict.shown = cls;
        verdict.key = key;
      }
    }
    return verdict;
  }

  /** The document of `GET /api/rules/sources` for the files of a snapshot. */
  document(files: readonly SourceFile[]): HubSources {
    const counts = new Map<string, number>(this.keys.map(([key]) => [key, 0]));
    const unclassified: string[] = [];
    const priv: string[] = [];
    const out = files.map((file) => {
      const verdict = this.classify(file.path);
      if (verdict.shown === 'unclassified') unclassified.push(file.path);
      else if (verdict.shown === 'private') priv.push(file.path);
      for (const key of verdict.matched) counts.set(key, (counts.get(key) ?? 0) + 1);
      return { path: file.path, data_class: verdict.shown, rules: file.rules, key: verdict.key };
    });
    return {
      schema: 1,
      kind: 'hub.sources',
      files: out,
      keys: this.keys.map(([key, cls]) => ({ key, class: cls, files: counts.get(key) ?? 0 })),
      default: this.defaultClass,
      unclassified,
      private: priv,
    };
  }
}

/** A file of the snapshot (`sources[]` of `rules.snapshot`): its path and how many rules it holds. */
export interface SourceFile {
  path: string;
  rules: number;
}

/** Does `next` release more than `old` for what `source` names (a key, or a file)? */
export function loosens(old: SourcePolicy, next: SourcePolicy, source: string): boolean {
  return RANK[next.shown(source)] < RANK[old.shown(source)];
}

/** Does the default of `next` release more than the default of `old` (none releases nothing)? */
export function loosensDefault(old: SourcePolicy, next: SourcePolicy): boolean {
  return RANK[next.defaultClass ?? 'unclassified'] < RANK[old.defaultClass ?? 'unclassified'];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A change of one key or of the default (`policy.rs` of the hub); `class` null takes it away. */
export interface Change {
  /** null: the default. */
  key: string | null;
  class: Class | null;
  confirmed: boolean;
}

/** The change a body asks for, or null when it is none: a field it does not know, or not exactly one target. */
export function parseChange(body: string): Change | null {
  let doc: unknown;
  try {
    doc = JSON.parse(body);
  } catch {
    return null;
  }
  if (!isRecord(doc)) return null;
  if (Object.keys(doc).some((name) => !['key', 'default', 'class', 'confirm_loosen'].includes(name))) return null;
  const { key = null, default: fallback = false, class: cls = null, confirm_loosen: confirmed = false } = doc;
  if (key !== null && typeof key !== 'string') return null;
  if (typeof fallback !== 'boolean' || typeof confirmed !== 'boolean') return null;
  if (cls !== null && !isClass(cls)) return null;
  return (key !== null) === fallback ? null : { key, class: cls, confirmed };
}

/** The policy after the change, or why it is not one. */
export const applyChange = (old: SourcePolicy, change: Change): SourcePolicy | string =>
  change.key === null ? old.withDefault(change.class) : old.withKey(change.key, change.class);

/**
 * Does the change release more than the policy in force did? The strictest key wins, so a change of one key can decide
 * the class of files another key holds back: every key of both policies and every file (by its `source`) is asked.
 */
export function isLoosening(old: SourcePolicy, next: SourcePolicy, files: readonly string[]): boolean {
  if (loosensDefault(old, next)) return true;
  const keys = [...old.keys, ...next.keys].map(([key]) => key);
  return [...keys, ...files].some((source) => loosens(old, next, source));
}

/** The policy a kept text says, or why it is not usable. Only the form of `toText` is taken (see the head). */
export function parsePolicy(text: string): SourcePolicy | string {
  if (text.length > MAX_TEXT) return `larger than ${MAX_TEXT / 1024} KiB`;
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return 'not JSON';
  }
  if (!isRecord(doc)) return 'not an object';
  if (doc['schema'] !== SCHEMA) return `schema is not ${SCHEMA}`;
  const fallback = doc['default'] ?? null;
  if (fallback !== null && !isClass(fallback)) return 'default is not a class';
  if (!isRecord(doc['sources'])) return 'sources is not an object';
  const keys: [string, Class][] = [];
  for (const [key, entry] of Object.entries(doc['sources'])) {
    const cls = isRecord(entry) ? entry['class'] : undefined;
    if (!isClass(cls)) return `key ${JSON.stringify(key)}: no class`;
    keys.push([key, cls]);
  }
  const policy = SourcePolicy.of(keys, fallback);
  if (typeof policy === 'string') return policy;
  return policy.toText() === text ? policy : 'not in the form this page writes (an unknown field or a repeated key)';
}
