// The way in of the web variant without a browser: what a click leads to, and what is said when it does not lead into a
// vault.

import { RecentFolders, type DirHandle, type DirHandleLike, type KeyValue, type PickerWindow } from 'appkit-web/folder';
import { FolderLimitError } from 'appkit-web/folder-files';
import { describe, expect, it } from 'vitest';
import { memoryDisk, type Disk } from './disk';
import { Entry, type EntryState } from './entry';
import { PolicyStore } from './policy-store';
import { SourcePolicy } from './classes';
import { NoVaultError } from './session';

function memoryStore(): KeyValue & { map: Map<string, unknown> } {
  const map = new Map<string, unknown>();
  return { map, get: async (key) => map.get(key), put: async (key, value) => void map.set(key, value) };
}

function setup(options: { win?: PickerWindow; pick?: () => Promise<DirHandle>; open?: (h: DirHandleLike) => Promise<void> } = {}) {
  const kv = memoryStore();
  const opened: string[] = [];
  const forgotten: string[] = [];
  let ids = 0;
  const entry = new Entry({
    win: options.win ?? { isSecureContext: true, showDirectoryPicker: options.pick ?? (async () => memoryDisk('vault', {}).root) },
    recent: new RecentFolders(kv, { newId: () => `id${++ids}` }),
    open: async (handle) => {
      await options.open?.(handle);
      opened.push(handle.name);
      return { files: 1, skipped: [] };
    },
    now: () => 5,
    forgotten: async (id) => void forgotten.push(id),
    waitMs: 20,
  });
  const steps: EntryState['step'][] = [];
  entry.subscribe((state) => steps.push(state.step));
  return { entry, kv, opened, forgotten, steps };
}

const fails = (name: string) => async (): Promise<DirHandle> => {
  throw new DOMException('no', name);
};

async function openedOnce(disk: Disk) {
  const h = setup({ pick: async () => disk.root });
  await h.entry.start();
  await h.entry.pick();
  return h;
}

describe('the way in', () => {
  it('leads through the picker into the folder and remembers it', async () => {
    const h = await openedOnce(memoryDisk('vault', {}));
    expect(h.steps).toEqual(['choose', 'opening', 'open']);
    expect(h.entry.state).toMatchObject({ step: 'open', name: 'vault', folder: 'id1', copy: false });
    await h.entry.start();
    expect(h.entry.state).toMatchObject({ step: 'choose', notice: null, recent: [{ id: 'id1', name: 'vault', access: 'granted' }] });
  });

  it('says why a click did not lead into a folder', async () => {
    const cases: [string, () => Promise<DirHandle>, string][] = [
      ['cancelled', fails('AbortError'), 'cancelled'],
      ['blocked', fails('SecurityError'), 'blocked'],
    ];
    for (const [what, pick, code] of cases) {
      const { entry } = setup({ pick });
      await entry.start();
      await entry.pick();
      expect(entry.state, what).toMatchObject({ step: 'choose', notice: { code } });
    }
  });

  it('says why a folder could not be read', async () => {
    const cases: [Error, object][] = [
      [new FolderLimitError('maxFiles', 'too many'), { code: 'limit', detail: 'too many' }],
      [new NoVaultError(null), { code: 'no_vault' }],
      [new NoVaultError('rules-vault'), { code: 'no_vault_below', detail: 'rules-vault' }],
      [new DOMException('x', 'NotFoundError'), { code: 'gone' }],
      [new DOMException('x', 'NotAllowedError'), { code: 'denied' }],
      [new Error('the page lacks its part "wasm"'), { code: 'failed' }],
    ];
    for (const [error, notice] of cases) {
      const h = setup({
        open: async () => {
          throw error;
        },
      });
      await h.entry.start();
      await h.entry.pick();
      expect(h.entry.state, String(error)).toMatchObject({ step: 'choose', notice });
      expect(h.kv.map.size, 'a folder that was not read is not remembered').toBe(0);
    }
  });

  it('opens one dialog, not two', async () => {
    let dialogs = 0;
    const h = setup({
      pick: async () => {
        dialogs += 1;
        await new Promise((resolve) => setTimeout(resolve, 5));
        return memoryDisk('vault', {}).root;
      },
    });
    await h.entry.start();
    await Promise.all([h.entry.pick(), h.entry.pick()]);
    expect(dialogs).toBe(1);
    expect(h.opened).toEqual(['vault']);
  });

  it('reads one folder when two used before are clicked one after the other', async () => {
    const names = ['first', 'second'];
    const h = setup({ pick: async () => memoryDisk(names.shift() ?? '', {}).root });
    await h.entry.start();
    await h.entry.pick();
    await h.entry.pick();
    await h.entry.start();
    h.opened.length = 0;
    await Promise.all([h.entry.openRecent('id1'), h.entry.openRecent('id2'), h.entry.pick(), h.entry.forget('id1')]);
    expect(h.opened).toEqual(['first']);
    expect(h.entry.state).toMatchObject({ step: 'open', name: 'first' });
    expect(h.forgotten).toEqual([]);
  });

  it('asks for the permission of a folder used before, and takes no for an answer', async () => {
    const disk = memoryDisk('vault', {});
    const h = await openedOnce(disk);
    disk.access.now = 'prompt';
    await h.entry.start();
    expect(h.entry.state).toMatchObject({ recent: [{ access: 'prompt' }] });
    disk.access.asked = 'denied';
    await h.entry.openRecent('id1');
    expect(h.entry.state).toMatchObject({ step: 'choose', notice: { code: 'denied' } });
    disk.access.now = 'prompt';
    disk.access.asked = 'granted';
    await h.entry.openRecent('id1');
    expect(h.entry.state).toMatchObject({ step: 'open', folder: 'id1' });
  });

  it('forgets a folder with what is kept for it', async () => {
    const h = await openedOnce(memoryDisk('vault', {}));
    await h.entry.forget('id1');
    expect(h.forgotten).toEqual(['id1']);
    expect(h.entry.state).toMatchObject({ step: 'choose', recent: [] });
  });

  it('opens a folder the browser cannot remember, without a name for it', async () => {
    const h = setup();
    h.kv.put = async () => {
      throw new DOMException('quota', 'QuotaExceededError');
    };
    await h.entry.start();
    await h.entry.pick();
    expect(h.entry.state).toMatchObject({ step: 'open', folder: null });
  });

  it('is not held up by a browser that does not hand out the list', async () => {
    const h = setup();
    h.kv.get = () => new Promise(() => {});
    await h.entry.start();
    expect(h.entry.state).toMatchObject({ step: 'choose', recent: [], notice: { code: 'recent_failed' } });
  });

  it('says when the browser can open no folder at all', async () => {
    const without = setup({ win: { isSecureContext: true } });
    await without.entry.start();
    expect(without.entry.state).toEqual({ step: 'unsupported', reason: 'missing' });
  });
});

describe('the classes of a folder', () => {
  const policy = SourcePolicy.of([['alpha', 'internal']]) as SourcePolicy;

  it('are those kept under its id, and none once it is forgotten', async () => {
    const kv = memoryStore();
    const store = new PolicyStore(kv);
    kv.map.set('sources:id1', policy.toText());
    expect((await store.load('id1')).shown('alpha/A.md')).toBe('internal');
    expect((await store.load('id2')).shown('alpha/A.md')).toBe('unclassified');
    expect((await store.load(null)).keys).toEqual([]);
    await store.save('id2', policy);
    expect((await store.load('id2')).keys).toEqual(policy.keys);
    await store.forget('id1');
    expect((await store.load('id1')).keys).toEqual([]);
  });

  it('are none when what is kept is broken or cannot be read', async () => {
    const kv = memoryStore();
    const store = new PolicyStore(kv);
    for (const kept of ['{', 7, { schema: 1 }, `${policy.toText()} `]) {
      kv.map.set('sources:id1', kept);
      expect((await store.load('id1')).keys, JSON.stringify(kept)).toEqual([]);
    }
    kv.get = async () => {
      throw new Error('blocked');
    };
    expect((await store.load('id1')).keys).toEqual([]);
  });
});
