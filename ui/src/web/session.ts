// The folder the page shows: the one the person chose, its copy in the engine's file system, and what the page knows of
// the files on disk.
//
// A write goes start to end like this: the engine changes its copy; what it changed is written into the folder, unless
// the folder moved on since it was read (then nothing is written: `appkit-web/write-back`); then the page takes the
// written state over. Whenever a write does not end as written, the folder is read again, so the page never keeps a state
// that is not in the folder. If even that fails the copy is `stale`, and the next write reads first.
//
// Everything that reads the folder or changes the copy runs one at a time (`exclusive`), and a question to the engine
// waits for it (`idle`), so an answer is never made of half a vault or half a write. What the page knows of the folder is
// the look taken BEFORE it was read, moved on after a write only for the files the write touched: a file somebody else
// changed meanwhile still differs from it, and the watcher reads again.

import type { DirHandleLike, WritableDirHandle } from 'appkit-web/folder';
import {
  folderStamps,
  plainDir,
  readFolder,
  signatureOf,
  stampText,
  type FolderChanges,
  type FolderLimits,
  type FolderSelection,
  type SkippedFile,
} from 'appkit-web/folder-files';
import type { CallResult } from 'appkit-web/lua-vm';
import { makeBaseline, writeBack, type Baseline } from 'appkit-web/write-back';
import { CALL_OPTIONS, isEngineFile, ROOT } from './engine';
import type { WriteOutcome } from './hub';

const RULESETS = 'rulesets/';
const inRuleset = (path: string): boolean => path.startsWith(RULESETS) || path.startsWith(`archive/${RULESETS}`);

/**
 * The files of the folder that count. Hidden folders and `node_modules` are not entered. Of a file in a rule set that the
 * engine does not read (a picture, a script) it gets the name only: archiving a rule set moves its whole folder, and
 * a folder that holds a file the page does not know of is not moved.
 */
export const SELECTION: FolderSelection = {
  dir: plainDir,
  file: (path) => isEngineFile(path) || inRuleset(path),
  stub: (path) => !isEngineFile(path),
};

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

/** What the session needs of the worker's client. */
export interface SessionClient {
  mount(root: string, files: ReadonlyMap<string, Uint8Array>): Promise<number>;
  call(method: string, request: string | null, options?: Record<string, unknown>): Promise<CallResult>;
  pendingFiles(): Promise<{ changes: FolderChanges; files: Map<string, Uint8Array> }>;
  accept(changes: FolderChanges): Promise<void>;
}

export interface SessionDeps {
  client: SessionClient;
  handle: DirHandleLike;
  limits?: Partial<FolderLimits>;
  /**
   * Told what the page knows of the folder after a write of its own: the watcher must not report that as a change from
   * outside.
   */
  onSignature?(signature: string): void;
}

export interface Loaded {
  files: number;
  skipped: SkippedFile[];
}

/** One plain line of an error. */
function describe(error: unknown): string {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return text.replace(/\p{Cc}+/gu, ' ').trim().slice(0, 160);
}

const isEmpty = (changes: FolderChanges): boolean =>
  changes.added.length + changes.modified.length + changes.removed.length === 0;

const failed = (status: number, code: string, message: string): WriteOutcome => ({ kind: 'failed', status, code, message });

export class FolderSession {
  private readonly deps: SessionDeps;
  private baseline: Baseline = new Map();
  /** Sizes and times of the folder as the page knows them; null when the look before the last read failed. */
  private seen: Map<string, string> | null = null;
  private skipped: SkippedFile[] = [];
  private stale = true;
  private tail: Promise<unknown> = Promise.resolve();
  private busy = 0;
  private writes = 0;

  constructor(deps: SessionDeps) {
    this.deps = deps;
  }

  /** The folder as the page knows it: where the watcher starts. Empty when that is not known (then it reads again). */
  get knownSignature(): string {
    return this.seen === null ? '' : signatureOf(this.seen);
  }

  /** A write is waiting or being done: closing the page now could leave the folder half changed. */
  get isWriting(): boolean {
    return this.writes > 0;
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

  /** Resolves when the folder is neither read nor written. */
  async idle(): Promise<void> {
    while (this.busy > 0) await this.tail;
  }

  /** Read the folder and replace the engine's copy with it. */
  load(): Promise<Loaded> {
    return this.exclusive(() => this.read());
  }

  private async read(): Promise<Loaded> {
    this.stale = true;
    const before = await folderStamps(this.deps.handle, SELECTION, this.deps.limits).catch(() => null);
    const folder = await readFolder(this.deps.handle, SELECTION, this.deps.limits);
    assertVault(folder.files.keys());
    const baseline = await makeBaseline(folder);
    const files = await this.deps.client.mount(ROOT, folder.files);
    this.baseline = baseline;
    this.seen = before;
    this.skipped = folder.skipped;
    this.stale = false;
    return { files, skipped: folder.skipped };
  }

  /** Read again after a write that did not end as written: '' or what the person has to know besides. */
  private async recover(): Promise<string> {
    try {
      await this.read();
      this.deps.onSignature?.(this.knownSignature);
      return '';
    } catch (error) {
      // The copy may hold what never got into the folder: known to nobody, so the watcher's next look reads.
      this.seen = null;
      this.deps.onSignature?.('');
      return `; the folder could not be read again (${describe(error)})`;
    }
  }

  /** The files of a write are now what was just read back; every other file stays as the page saw it. */
  private moveOn(changes: FolderChanges): void {
    if (this.seen === null) return;
    for (const path of changes.removed) this.seen.delete(path);
    for (const path of [...changes.added, ...changes.modified]) {
      const entry = this.baseline.get(path);
      if (entry) this.seen.set(path, stampText(entry.size, entry.lastModified));
    }
    this.deps.onSignature?.(this.knownSignature);
  }

  /** One request of `ops`, judged by the hub already. A dry run never touches the folder. */
  async write(request: string): Promise<WriteOutcome> {
    this.writes += 1;
    try {
      return await this.exclusive(() => this.carryOut(request));
    } finally {
      this.writes -= 1;
    }
  }

  private async carryOut(request: string): Promise<WriteOutcome> {
    const { client, handle, limits } = this.deps;
    if (this.stale) {
      try {
        await this.read();
      } catch (error) {
        return failed(502, 'io', `the folder could not be read: ${describe(error)}`);
      }
    }
    const dry = (JSON.parse(request) as { dry_run?: unknown }).dry_run === true;
    const [first] = this.skipped;
    if (!dry && first) {
      // The engine cannot see such a file: a new rule could take its id, a rule set would be moved without it.
      const more = this.skipped.length > 1 ? ` and ${this.skipped.length - 1} more` : '';
      return failed(403, 'incomplete', `nothing was written: the page could not read ${describe(first.path)}${more}`);
    }

    let result: CallResult;
    let pending: Awaited<ReturnType<SessionClient['pendingFiles']>>;
    try {
      result = await client.call('ops', request, CALL_OPTIONS);
      pending = await client.pendingFiles();
    } catch (error) {
      // The engine may have changed its copy before it failed.
      return failed(502, 'io', `the engine could not carry out the request: ${describe(error)}${await this.recover()}`);
    }
    const { changes, files } = pending;
    if (result.code !== null) {
      if (!isEmpty(changes)) await this.recover();
      return { kind: 'refused', result };
    }
    if (isEmpty(changes)) return { kind: 'done', text: result.text, changed: false };
    if (dry) return failed(500, 'internal', `a dry run changed the copy; nothing was written${await this.recover()}`);

    const outcome = await writeBack({
      root: handle as WritableDirHandle,
      select: SELECTION,
      baseline: this.baseline,
      changes,
      files,
      ...(limits?.maxFileBytes === undefined ? {} : { maxFileBytes: limits.maxFileBytes }),
    });
    if (outcome.status !== 'written') {
      const message = outcome.message + (await this.recover());
      if (outcome.status === 'conflict') return failed(409, 'folder_changed', message);
      if (outcome.status === 'refused') return failed(outcome.internal ? 500 : 403, outcome.internal ? 'internal' : 'not_written', message);
      return failed(500, outcome.undone ? 'io' : 'rollback_incomplete', message);
    }
    this.moveOn(changes);
    try {
      await client.accept(changes);
    } catch {
      // The folder has the state, the copy does not know: read it again rather than keep two that disagree.
      const why = await this.recover();
      if (why !== '') return failed(502, 'io', `written${why}`);
    }
    return { kind: 'done', text: result.text, changed: true };
  }
}

/** The part of the `beforeunload` event the guard uses. */
export interface UnloadEvent {
  preventDefault(): void;
  returnValue: unknown;
}

/** Ask before the page is closed while it writes: a write is several files, and a page that is gone takes none back. */
export function guardUnload(
  win: { addEventListener(type: 'beforeunload', listener: (event: UnloadEvent) => void): void },
  busy: () => boolean,
): void {
  win.addEventListener('beforeunload', (event) => {
    if (!busy()) return;
    event.preventDefault();
    // Some browsers still want a value.
    event.returnValue = '';
  });
}
