// The folder of the web variant: which files reach the engine, when a question may be asked, what the watcher compares
// with, and how a change of the engine gets into the folder, or does not.

import type { FolderChanges } from 'appkit-web/folder-files';
import type { CallResult } from 'appkit-web/lua-vm';
import { describe, expect, it } from 'vitest';
import { memoryDisk, type Disk } from './disk';
import { assertVault, FolderSession, guardUnload, NoVaultError, type SessionClient, type UnloadEvent } from './session';

const VAULT = { 'rulesets/a/regeln/A.md': 'a', '.rules.json': '{}', 'README.md': 'r' };

function setup(disk: Disk, limits = {}) {
  const mounted: Record<string, string>[] = [];
  const client = {
    mount: async (root: string, files: ReadonlyMap<string, Uint8Array>) => {
      expect(root).toBe('/vault');
      mounted.push(Object.fromEntries([...files].map(([path, bytes]) => [path, new TextDecoder().decode(bytes)])));
      return files.size;
    },
    call: () => Promise.reject(new Error('not asked')),
    pendingFiles: () => Promise.reject(new Error('not asked')),
    accept: () => Promise.reject(new Error('not asked')),
  };
  return { session: new FolderSession({ client, handle: disk.root, limits }), mounted };
}

describe('FolderSession', () => {
  it('hands over the rule texts and the settings, and enters no hidden folder', async () => {
    const disk = memoryDisk('vault', { ...VAULT, '.git/x.md': 'g', '.gitkeep': '', 'node_modules/y.md': 'n', 'rulesets/a/p.png': 'p' });
    const { session, mounted } = setup(disk);
    // Of the picture the engine gets the name (a stub): the folder of a rule set is moved as a whole.
    expect(await session.load()).toEqual({ files: 4, skipped: [] });
    expect(mounted).toEqual([{ ...VAULT, 'rulesets/a/p.png': expect.not.stringMatching(/^p$/) }]);
  });

  it('knows the folder as it was before it was read, so a change meanwhile is still a change', async () => {
    const disk = memoryDisk('vault', VAULT);
    const { session, mounted } = setup(disk);
    await session.load();
    expect(session.knownSignature).toBe(await session.signature());
    disk.onRead = () => {
      disk.onRead = () => {};
      disk.write('rulesets/a/regeln/B.md', 'b');
    };
    await session.load();
    expect(session.knownSignature).not.toBe(await session.signature());
    await session.load();
    expect(session.knownSignature).toBe(await session.signature());
    expect(mounted).toHaveLength(3);
  });

  it('lets a question wait until the folder is read, one reading after the other', async () => {
    const disk = memoryDisk('vault', VAULT);
    const { session, mounted } = setup(disk);
    // How many copies the engine had when each file was read: the second reading starts after the first one is mounted.
    const seen: number[] = [];
    disk.onRead = () => void seen.push(mounted.length);
    const readings = [session.load(), session.load()];
    await session.idle();
    expect(mounted).toHaveLength(2);
    expect(seen).toEqual([0, 0, 0, 1, 1, 1]);
    await Promise.all(readings);
  });

  it('leaves the copy of the engine as it was when the folder cannot be read, and reads again later', async () => {
    const disk = memoryDisk('vault', VAULT);
    const { session, mounted } = setup(disk, { maxFiles: 3 });
    await session.load();
    const known = session.knownSignature;
    disk.write('rulesets/a/regeln/B.md', 'b');
    await expect(session.load()).rejects.toMatchObject({ limit: 'maxFiles' });
    await session.idle();
    expect(mounted).toHaveLength(1);
    expect(session.knownSignature).toBe(known);
    disk.remove('README.md');
    await session.load();
    expect(mounted).toHaveLength(2);
  });

  it('names what it could not read', async () => {
    const { session } = setup(memoryDisk('vault', { ...VAULT, 'rulesets/a/regeln/L.md': 'x'.repeat(50) }), { maxFileBytes: 20 });
    expect(await session.load()).toEqual({ files: 3, skipped: [{ path: 'rulesets/a/regeln/L.md', reason: 'too-large' }] });
  });
});

describe('assertVault', () => {
  it('takes a folder with rule sets, or with settings that may name others', () => {
    expect(() => assertVault(['x.md', 'rulesets/a/A.md'])).not.toThrow();
    expect(() => assertVault(['.rules.json'])).not.toThrow();
  });

  it('names the folder that is meant', () => {
    const below = (paths: string[]): unknown => {
      try {
        assertVault(paths);
      } catch (error) {
        return (error as NoVaultError).below;
      }
      return 'a vault';
    };
    expect(below(['a/x.md', 'rules-vault/rulesets/a/A.md'])).toBe('rules-vault');
    expect(below(['a/b/rulesets/A.md', 'myrulesets/x.md'])).toBeNull();
    expect(below([])).toBeNull();
  });
});

/** An engine whose answer to `ops` is a function on its copy of the files; it knows what is changed and not accepted. */
class Engine implements SessionClient {
  files = new Map<string, Uint8Array>();
  private accepted = new Map<string, Uint8Array>();
  mounts = 0;
  asked: string[] = [];
  run: (copy: Engine) => CallResult = () => DONE;
  onAccept = (): void => {};

  put(path: string, text: string): void {
    this.files.set(path, new TextEncoder().encode(text));
  }
  texts(): Record<string, string> {
    return Object.fromEntries([...this.files].map(([path, bytes]) => [path, new TextDecoder().decode(bytes)]));
  }
  async mount(_root: string, files: ReadonlyMap<string, Uint8Array>): Promise<number> {
    this.mounts += 1;
    this.files = new Map(files);
    this.accepted = new Map(files);
    return files.size;
  }
  async call(method: string, request: string | null): Promise<CallResult> {
    this.asked.push(`${method} ${request}`);
    return this.run(this);
  }
  async pendingFiles(): Promise<{ changes: FolderChanges; files: Map<string, Uint8Array> }> {
    const added = [...this.files.keys()].filter((p) => !this.accepted.has(p));
    const modified = [...this.files.keys()].filter((p) => this.accepted.has(p) && this.accepted.get(p) !== this.files.get(p));
    const removed = [...this.accepted.keys()].filter((p) => !this.files.has(p));
    const files = new Map([...added, ...modified].map((p) => [p, this.files.get(p) as Uint8Array]));
    return { changes: { added, modified, removed, removedDirs: [] }, files };
  }
  async accept(): Promise<void> {
    this.onAccept();
    this.accepted = new Map(this.files);
  }
}

const DONE: CallResult = { code: null, text: '{"results":[]}' };
const REQUEST = '{"ops":[{"op":"set"}]}';
const DRY = '{"dry_run":true,"ops":[{"op":"set"}]}';
const A = 'rulesets/a/regeln/A.md';

async function writing(files: Record<string, string> = VAULT, limits = {}) {
  const disk = memoryDisk('vault', files);
  const engine = new Engine();
  const signatures: string[] = [];
  const session = new FolderSession({ client: engine, handle: disk.root, limits, onSignature: (s) => void signatures.push(s) });
  await session.load();
  return { disk, engine, session, signatures };
}

/** The page and the folder hold the same. */
const same = (h: { disk: Disk; engine: Engine }): void => expect(h.engine.texts()).toEqual(h.disk.files());

describe('a write', () => {
  const change = (engine: Engine): CallResult => {
    engine.put(A, 'a2');
    engine.put('views/v.md', 'v');
    engine.files.delete('README.md');
    return DONE;
  };

  it('puts what the engine changed into the folder, and is no change from outside', async () => {
    const h = await writing();
    h.engine.run = change;
    expect(await h.session.write(REQUEST)).toEqual({ kind: 'done', text: DONE.text, changed: true });
    expect(h.engine.asked).toEqual([`ops ${REQUEST}`]);
    expect(h.disk.files()).toEqual({ '.rules.json': '{}', [A]: 'a2', 'views/v.md': 'v' });
    expect(h.engine.mounts).toBe(1);
    expect(h.signatures).toEqual([await h.session.signature()]);
    expect(h.session.knownSignature).toBe(h.signatures[0]);
    // The next one starts from there.
    h.engine.run = (engine) => (engine.put(A, 'a3'), DONE);
    expect(await h.session.write(REQUEST)).toMatchObject({ kind: 'done', changed: true });
    expect(h.disk.files()[A]).toBe('a3');
  });

  it('still leaves a file somebody else changed meanwhile to be found', async () => {
    const h = await writing();
    h.disk.write('README.md', 'other');
    h.engine.run = (engine) => (engine.put(A, 'a2'), DONE);
    expect(await h.session.write(REQUEST)).toMatchObject({ kind: 'done' });
    expect(h.session.knownSignature).not.toBe(await h.session.signature());
    expect(h.disk.files()['README.md']).toBe('other');
  });

  it('that changes nothing touches nothing', async () => {
    const h = await writing();
    const before = h.session.knownSignature;
    expect(await h.session.write(REQUEST)).toEqual({ kind: 'done', text: DONE.text, changed: false });
    expect(await h.session.signature()).toBe(before);
    expect(h.engine.mounts).toBe(1);
  });

  it('over a file that changed since it was read writes nothing and reads again', async () => {
    const h = await writing();
    h.disk.write(A, 'theirs');
    h.engine.run = change;
    expect(await h.session.write(REQUEST)).toMatchObject({ kind: 'failed', status: 409, code: 'folder_changed' });
    expect(h.disk.files()).toEqual({ ...VAULT, [A]: 'theirs' });
    same(h);
    expect(h.session.knownSignature).toBe(await h.session.signature());
  });

  it('that fails half way is taken back', async () => {
    const h = await writing();
    h.disk.onWrite = (op) => {
      if (op === 'remove') {
        h.disk.onWrite = () => {};
        throw new DOMException('no', 'NoModificationAllowedError');
      }
    };
    h.engine.run = change;
    expect(await h.session.write(REQUEST)).toMatchObject({ kind: 'failed', status: 500, code: 'io' });
    expect(h.disk.files()).toEqual(VAULT);
    same(h);
  });

  it('refused by the engine is passed on, and a copy it changed all the same is read anew', async () => {
    const h = await writing();
    const refusal: CallResult = { code: 'bad_request', text: '{}' };
    h.engine.run = () => refusal;
    expect(await h.session.write(REQUEST)).toEqual({ kind: 'refused', result: refusal });
    expect(h.engine.mounts).toBe(1);
    h.engine.run = (engine) => (change(engine), refusal);
    expect(await h.session.write(REQUEST)).toEqual({ kind: 'refused', result: refusal });
    expect(h.disk.files()).toEqual(VAULT);
    same(h);
  });

  it('the engine fell over in is not written, and its copy is read anew', async () => {
    const h = await writing();
    h.engine.run = (engine) => {
      change(engine);
      throw new Error('out of memory');
    };
    expect(await h.session.write(REQUEST)).toMatchObject({ kind: 'failed', status: 502, code: 'io' });
    expect(h.disk.files()).toEqual(VAULT);
    same(h);
  });

  it('tried only (a dry run) never reaches the folder', async () => {
    const h = await writing();
    expect(await h.session.write(DRY)).toMatchObject({ kind: 'done', changed: false });
    h.engine.run = change;
    expect(await h.session.write(DRY)).toMatchObject({ kind: 'failed', code: 'internal' });
    expect(h.disk.files()).toEqual(VAULT);
    same(h);
  });

  it('is not done while a file could not be read; trying is', async () => {
    const h = await writing({ ...VAULT, 'rulesets/a/regeln/L.md': 'x'.repeat(50) }, { maxFileBytes: 20 });
    h.engine.run = change;
    const outcome = await h.session.write(REQUEST);
    expect(outcome).toMatchObject({ kind: 'failed', status: 403, code: 'incomplete' });
    expect((outcome as { message: string }).message).toContain('L.md');
    expect(h.engine.asked).toEqual([]);
    h.engine.run = () => DONE;
    expect(await h.session.write(DRY)).toMatchObject({ kind: 'done' });
  });

  it('after a folder that could not be read reads it first, or is not done', async () => {
    const h = await writing();
    h.disk.write(A, 'theirs');
    h.disk.onRead = () => {
      throw new DOMException('locked', 'NotReadableError');
    };
    h.engine.run = change;
    // A conflict, and the folder cannot be read again: the copy is stale from here on.
    const first = await h.session.write(REQUEST);
    expect(first).toMatchObject({ kind: 'failed' });
    expect((first as { message: string }).message).toContain('could not be read again');
    // Nothing is known of the folder: the watcher reads it at its next look, also when nothing changes any more.
    expect([h.session.knownSignature, h.signatures.at(-1)]).toEqual(['', '']);
    const asked = h.engine.asked.length;
    expect(await h.session.write(REQUEST)).toMatchObject({ kind: 'failed', status: 502, code: 'io' });
    expect(h.engine.asked).toHaveLength(asked);
    h.disk.onRead = () => {};
    expect(await h.session.write(REQUEST)).toMatchObject({ kind: 'done', changed: true });
    same(h);
  });

  it('the copy did not take over is read from the folder', async () => {
    const h = await writing();
    h.engine.run = change;
    h.engine.onAccept = () => {
      throw new Error('gone');
    };
    expect(await h.session.write(REQUEST)).toMatchObject({ kind: 'done', changed: true });
    expect(h.engine.mounts).toBe(2);
    same(h);
  });

  it('is one at a time, and questions wait for it', async () => {
    const h = await writing();
    let n = 0;
    h.engine.run = (engine) => (engine.put(A, `a${(n += 1)}${new TextDecoder().decode(engine.files.get(A))}`), DONE);
    const both = [h.session.write(REQUEST), h.session.write(REQUEST)];
    expect(h.session.isWriting).toBe(true);
    await h.session.idle();
    expect(h.disk.files()[A]).toBe('a2a1a');
    expect((await Promise.all(both)).map((o) => o.kind)).toEqual(['done', 'done']);
    expect(h.session.isWriting).toBe(false);
  });

  it('goes nowhere the page does not read', async () => {
    const h = await writing();
    for (const path of ['notes.txt', '.git/hooks/x.md', '../out.md']) {
      h.engine.run = (engine) => (engine.put(path, 'x'), DONE);
      expect(await h.session.write(REQUEST), path).toMatchObject({ kind: 'failed', status: 403, code: 'not_written' });
      expect(h.disk.files()).toEqual(VAULT);
    }
  });
});

describe('closing the page', () => {
  it('is asked about only while it writes', () => {
    let listener: (event: UnloadEvent) => void = () => {};
    let busy = false;
    guardUnload({ addEventListener: (_type, given) => void (listener = given) }, () => busy);
    const close = (): boolean => {
      let asked = false;
      listener({ preventDefault: () => void (asked = true), returnValue: undefined });
      return asked;
    };
    expect(close()).toBe(false);
    busy = true;
    expect(close()).toBe(true);
  });
});
