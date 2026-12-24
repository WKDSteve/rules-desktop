// The folder the page shows: the one the person chose, its copy in the engine's file system, and what the page knows of
// the files on disk. It is only read here.
//
// Reading the folder and replacing the copy run one at a time (`exclusive`), and a question to the engine waits for them
// (`idle`), so an answer is never made of half a vault. What the page knows of the folder is the look taken BEFORE it was
// read: a file that changes while the folder is read still differs from it, and the watcher reads again.

import type { DirHandleLike } from 'appkit-web/folder';
import {
  folderStamps,
  plainDir,
  readFolder,
  signatureOf,
  type FolderLimits,
  type FolderSelection,
  type SkippedFile,
} from 'appkit-web/folder-files';
import { isEngineFile, ROOT } from './engine';

/** The files of the folder that count. Hidden folders and `node_modules` are not entered. */
export const SELECTION: FolderSelection = { dir: plainDir, file: isEngineFile };

/** The folder holds nothing the engine reads rule sets from: nearly always the wrong folder was chosen. */
export class NoVaultError extends Error {
  /** The folder directly inside the chosen one that looks like the vault, or null. */
  readonly below: string | null;
  constructor(below: string | null) {
    super('the folder has no rulesets');
    this.name = 'NoVaultError';
    this.below = below;
  }
}

const RULESETS = 'rulesets/';

/** Throws `NoVaultError` for files that are no vault: neither a folder `rulesets` nor settings that may name others. */
export function assertVault(paths: Iterable<string>): void {
  let below: string | null = null;
  for (const path of paths) {
    if (path.startsWith(RULESETS) || path === '.rules.json') return;
    const cut = path.indexOf('/');
    if (below === null && cut > 0 && path.startsWith(RULESETS, cut + 1)) below = path.slice(0, cut);
  }
  throw new NoVaultError(below);
}

export interface SessionDeps {
  client: { mount(root: string, files: ReadonlyMap<string, Uint8Array>): Promise<number> };
  handle: DirHandleLike;
  limits?: Partial<FolderLimits>;
}

export interface Loaded {
  files: number;
  skipped: SkippedFile[];
}

export class FolderSession {
  private readonly deps: SessionDeps;
  private known = '';
  private tail: Promise<unknown> = Promise.resolve();
  private busy = 0;

  constructor(deps: SessionDeps) {
    this.deps = deps;
  }

  /** The folder as it was before the last read; empty when that look failed (then the watcher reads again). */
  get knownSignature(): string {
    return this.known;
  }

  /** The folder now: sizes and times, no content. */
  async signature(): Promise<string> {
    return signatureOf(await folderStamps(this.deps.handle, SELECTION, this.deps.limits));
  }

  private exclusive<T>(run: () => Promise<T>): Promise<T> {
    const mine = this.tail.then(run);
    this.busy += 1;
    const done = (): void => void (this.busy -= 1);
    this.tail = mine.then(done, done);
    return mine;
  }

  /** Resolves when the folder is not being read. */
  async idle(): Promise<void> {
    while (this.busy > 0) await this.tail;
  }

  /** Read the folder and replace the engine's copy with it. A read that fails leaves the copy as it was. */
  load(): Promise<Loaded> {
    return this.exclusive(async () => {
      const before = await this.signature().catch(() => '');
      const folder = await readFolder(this.deps.handle, SELECTION, this.deps.limits);
      assertVault(folder.files.keys());
      const files = await this.deps.client.mount(ROOT, folder.files);
      this.known = before;
      return { files, skipped: folder.skipped };
    });
  }
}
