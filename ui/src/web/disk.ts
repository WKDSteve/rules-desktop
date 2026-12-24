// A folder in memory with the parts of the File System Access API the page uses, for the tests: read and written, with a
// clock for the times and a hook that makes an operation fail. Only files are kept: a folder is there while a file is in
// it, or since it was made.

import type {
  DirHandle,
  PermissionState,
  WritableDirHandle,
  WritableFileHandle,
} from 'appkit-web/folder';

export interface Disk {
  root: DirHandle;
  /** Write a file, with a newer time. */
  write(path: string, text: string): void;
  remove(path: string): void;
  /** Every file with its text. */
  files(): Record<string, string>;
  /** What the browser says about the permission; `asked` is the answer to a question. */
  access: { now: PermissionState; asked: PermissionState };
  /** Called with every path that is read: a test changes the disk or throws in it. */
  onRead: (path: string) => void;
  /** Called before a file is changed: a test changes the disk or throws in it. */
  onWrite: (op: 'write' | 'remove' | 'move', path: string) => void;
}

interface Kept {
  bytes: Uint8Array<ArrayBuffer>;
  time: number;
}

export function memoryDisk(name: string, files: Record<string, string>): Disk {
  let clock = 1_700_000_000_000;
  const kept = new Map<string, Kept>();
  const made = new Set<string>();
  /** The folder a handle stands for, for `move`. */
  const prefixes = new WeakMap<object, string>();
  const put = (path: string, bytes: Uint8Array<ArrayBuffer>): void => void kept.set(path, { bytes, time: (clock += 1000) });
  const missing = (path: string): DOMException => new DOMException(`${path} is not there`, 'NotFoundError');
  const isFolder = (path: string): boolean => made.has(path) || [...kept.keys()].some((p) => p.startsWith(`${path}/`));

  const disk: Omit<Disk, 'root'> = {
    write: (path, text) => put(path, new TextEncoder().encode(text)),
    remove: (path) => void kept.delete(path),
    files: () => Object.fromEntries([...kept].map(([path, { bytes }]) => [path, new TextDecoder().decode(bytes)])),
    access: { now: 'granted', asked: 'granted' },
    onRead: () => {},
    onWrite: () => {},
  };
  for (const [path, text] of Object.entries(files)) disk.write(path, text);

  function file(path: string): WritableFileHandle {
    return {
      kind: 'file',
      name: path.slice(path.lastIndexOf('/') + 1),
      getFile: async () => {
        const at = kept.get(path);
        if (!at) throw missing(path);
        const arrayBuffer = async (): Promise<ArrayBuffer> => {
          disk.onRead(path);
          return at.bytes.slice().buffer;
        };
        return { size: at.bytes.byteLength, lastModified: at.time, arrayBuffer };
      },
      createWritable: async () => {
        disk.onWrite('write', path);
        const chunks: Uint8Array[] = [];
        return {
          write: async (data) => void chunks.push(data.slice()),
          // The browser puts the new content in place in one step, at the end.
          close: async () => put(path, new Uint8Array(await new Blob(chunks as BlobPart[]).arrayBuffer())),
          abort: async () => {},
        };
      },
      move: async (destination, to) => {
        disk.onWrite('move', path);
        const at = kept.get(path);
        if (!at) throw missing(path);
        kept.delete(path);
        kept.set(`${prefixes.get(destination) ?? ''}${to}`, at);
      },
    };
  }

  function folder(at: string, prefix: string): WritableDirHandle {
    const handle: WritableDirHandle = {
      kind: 'directory',
      name: at,
      async *values() {
        const seen = new Set<string>();
        const inside = [...kept.keys(), ...[...made].map((path) => `${path}/`)].filter((p) => p.startsWith(prefix) && p !== prefix);
        for (const path of inside.sort()) {
          const [first = '', ...rest] = path.slice(prefix.length).split('/');
          if (seen.has(first)) continue;
          seen.add(first);
          yield rest.length > 0 ? folder(first, `${prefix}${first}/`) : file(path);
        }
      },
      getFileHandle: async (child, options) => {
        const path = prefix + child;
        if (isFolder(path)) throw new DOMException(`${path} is a folder`, 'TypeMismatchError');
        if (!kept.has(path)) {
          if (!options?.create) throw missing(path);
          put(path, new Uint8Array());
        }
        return file(path);
      },
      getDirectoryHandle: async (child, options) => {
        const path = prefix + child;
        if (kept.has(path)) throw new DOMException(`${path} is a file`, 'TypeMismatchError');
        if (!isFolder(path)) {
          if (!options?.create) throw missing(path);
          made.add(path);
        }
        return folder(child, `${path}/`);
      },
      removeEntry: async (child) => {
        const path = prefix + child;
        disk.onWrite('remove', path);
        if (kept.delete(path)) return;
        if (!isFolder(path)) throw missing(path);
        const full = [...kept.keys(), ...made].some((p) => p.startsWith(`${path}/`));
        if (full) throw new DOMException(`${path} is not empty`, 'InvalidModificationError');
        made.delete(path);
      },
    };
    prefixes.set(handle, prefix);
    return handle;
  }

  const root = Object.assign(folder(name, ''), {
    queryPermission: async () => disk.access.now,
    requestPermission: async () => (disk.access.now = disk.access.asked),
  }) as DirHandle;
  return Object.assign(disk, { root });
}
