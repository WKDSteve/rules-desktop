// A folder in memory with the parts of the File System Access API a reader uses. For the tests.

import type { DirHandle, DirHandleLike, FileHandleLike, PermissionState } from 'appkit-web/folder';

export interface Disk {
  root: DirHandle;
  /** Write a file, with a newer time. */
  write(path: string, text: string): void;
  remove(path: string): void;
  /** What the browser says about the permission; `asked` is the answer to a question. */
  access: { now: PermissionState; asked: PermissionState };
  /** Called with every path that is read: a test changes the disk or throws in it. */
  onRead: (path: string) => void;
}

export function memoryDisk(name: string, files: Record<string, string>): Disk {
  let clock = 1_700_000_000_000;
  const kept = new Map<string, { bytes: Uint8Array<ArrayBuffer>; time: number }>();
  const disk: Pick<Disk, 'write' | 'remove' | 'access' | 'onRead'> = {
    write: (path, text) => void kept.set(path, { bytes: new TextEncoder().encode(text), time: (clock += 1000) }),
    remove: (path) => void kept.delete(path),
    access: { now: 'granted', asked: 'granted' },
    onRead: () => {},
  };
  for (const [path, text] of Object.entries(files)) disk.write(path, text);

  function file(path: string): FileHandleLike {
    return {
      kind: 'file',
      name: path.slice(path.lastIndexOf('/') + 1),
      getFile: async () => {
        const at = kept.get(path);
        if (!at) throw new DOMException(`${path} is gone`, 'NotFoundError');
        const arrayBuffer = async (): Promise<ArrayBuffer> => {
          disk.onRead(path);
          return at.bytes.slice().buffer;
        };
        return { size: at.bytes.byteLength, lastModified: at.time, arrayBuffer };
      },
    };
  }
  function folder(at: string, prefix: string): DirHandleLike {
    return {
      kind: 'directory',
      name: at,
      async *values() {
        const seen = new Set<string>();
        for (const path of [...kept.keys()].filter((p) => p.startsWith(prefix)).sort()) {
          const [first = '', ...rest] = path.slice(prefix.length).split('/');
          if (seen.has(first)) continue;
          seen.add(first);
          yield rest.length > 0 ? folder(first, `${prefix}${first}/`) : file(path);
        }
      },
    };
  }
  const root = Object.assign(folder(name, ''), {
    queryPermission: async () => disk.access.now,
    requestPermission: async () => (disk.access.now = disk.access.asked),
  }) as unknown as DirHandle;
  return Object.assign(disk, { root });
}
