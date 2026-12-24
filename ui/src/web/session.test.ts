// The folder of the web variant: which files reach the engine, when a question may be asked, and what the watcher
// compares with.

import { describe, expect, it } from 'vitest';
import { memoryDisk, type Disk } from './disk';
import { assertVault, FolderSession, NoVaultError } from './session';

const VAULT = { 'rulesets/a/regeln/A.md': 'a', '.rules.json': '{}', 'README.md': 'r' };

function setup(disk: Disk, limits = {}) {
  const mounted: Record<string, string>[] = [];
  const client = {
    mount: async (root: string, files: ReadonlyMap<string, Uint8Array>) => {
      expect(root).toBe('/vault');
      mounted.push(Object.fromEntries([...files].map(([path, bytes]) => [path, new TextDecoder().decode(bytes)])));
      return files.size;
    },
  };
  return { session: new FolderSession({ client, handle: disk.root, limits }), mounted };
}

describe('FolderSession', () => {
  it('hands over the rule texts and the settings, and enters no hidden folder', async () => {
    const disk = memoryDisk('vault', { ...VAULT, '.git/x.md': 'g', '.gitkeep': '', 'node_modules/y.md': 'n', 'rulesets/a/p.png': 'p' });
    const { session, mounted } = setup(disk);
    expect(await session.load()).toEqual({ files: 3, skipped: [] });
    expect(mounted).toEqual([VAULT]);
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
