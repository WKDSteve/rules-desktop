// The way in of the web variant: choose a folder or take one used before, get the permission back after a restart, read
// it into the engine. A small state machine without a DOM; WebEntry.svelte draws its state and calls its methods from
// clicks. The folder, the picker and the list of folders are the kit's (`appkit-web/folder`); the machine is that of the
// web variant of tasks-desktop, without its switch between folders.

import {
  grantAccess,
  LOOK_WAIT_MS,
  oneLine,
  permissionOf,
  pickerSupport,
  pickFolder,
  within,
  type DirHandle,
  type DirHandleLike,
  type PickerWindow,
  type Recent,
  type RecentFolders,
} from 'appkit-web/folder';
import { FolderLimitError, type SkippedFile } from 'appkit-web/folder-files';
import { inputFolderSupport, pickFolderByInput } from 'appkit-web/folder-input';
import { NoVaultError, type Loaded } from './session';

/** The permission asked for. Writing from the start, so that the first change does not ask a second time. */
export const MODE = 'readwrite';
/** The picker remembers the last folder per id and starts there. */
const PICKER_ID = 'rules-web-vault';
/** The database of the page. Every page opened from disk shares one origin, so each app has a name of its own. */
export const DATABASE = 'rules-web';

export interface RecentView {
  id: string;
  name: string;
  access: 'granted' | 'prompt' | 'denied' | 'gone';
}

/** Why the last attempt did not lead into a vault. `detail`: a short plain line, or the name of a folder. */
export interface Notice {
  code:
    | 'cancelled'
    | 'empty'
    | 'no_paths'
    | 'blocked'
    | 'failed'
    | 'denied'
    | 'gone'
    | 'limit'
    | 'no_vault'
    /** The folder `detail` inside the chosen one looks like the vault. */
    | 'no_vault_below'
    /** The list of the folders used before could not be read, or the browser did not hand it out in time. */
    | 'recent_failed';
  detail?: string;
}

export type EntryState =
  | { step: 'starting' }
  | { step: 'unsupported'; reason: 'missing' | 'insecure' }
  /** `copy`: this browser has no folder picker; the folder comes through an input, as a copy of this moment. */
  | { step: 'choose'; recent: RecentView[]; notice: Notice | null; copy: boolean }
  | { step: 'opening'; name: string }
  /** `folder`: the id the browser keeps this folder under, null when it could not. */
  | { step: 'open'; name: string; skipped: SkippedFile[]; folder: string | null; copy: boolean };

export interface EntryDeps {
  win: PickerWindow;
  recent: Pick<RecentFolders, 'list' | 'remember' | 'forget'>;
  /** Read the folder into the engine. */
  open(handle: DirHandleLike): Promise<Loaded>;
  now(): number;
  /** A folder was forgotten: drop what is kept for it. A failure does not keep it in the list. */
  forgotten?(id: string): Promise<void>;
  /** How long a look that should be quick may take; a test passes a short one. */
  waitMs?: number;
}

export class Entry {
  private readonly deps: EntryDeps;
  private readonly wait: number;
  private current: EntryState = { step: 'starting' };
  private readonly listeners = new Set<(state: EntryState) => void>();
  private copy = false;
  // One click at a time, whichever button: a second folder read into the engine while the page opens the first would show
  // the one under the name of the other.
  private busy = false;

  constructor(deps: EntryDeps) {
    this.deps = deps;
    this.wait = deps.waitMs ?? LOOK_WAIT_MS;
  }

  get state(): EntryState {
    return this.current;
  }

  subscribe(listener: (state: EntryState) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  private set(state: EntryState): void {
    this.current = state;
    for (const listener of [...this.listeners]) listener(state);
  }

  /** The folders used before, or null: a browser that does not hand them out must not hold up the way in. */
  private listed(): Promise<Recent[] | null> {
    return within<Recent[] | null>(this.deps.recent.list(), this.wait, null).catch(() => null);
  }

  /** Can this page choose a folder, and which ones were used before. */
  async start(notice: Notice | null = null): Promise<void> {
    const support = pickerSupport(this.deps.win);
    this.copy = support === 'missing' && inputFolderSupport(this.deps.win.document);
    if (this.copy) return this.set({ step: 'choose', recent: [], notice, copy: true });
    if (support !== 'ok') return this.set({ step: 'unsupported', reason: support });
    const entries = await this.listed();
    // Asked side by side: each look has its own limit, so the page waits for one limit, not one per folder.
    const recent = await Promise.all(
      (entries ?? []).map(async ({ id, name, handle }) => ({ id, name, access: await permissionOf(handle, MODE, this.wait) })),
    );
    this.set({ step: 'choose', recent, notice: notice ?? (entries === null ? { code: 'recent_failed' } : null), copy: false });
  }

  private async once(run: () => Promise<void>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await run();
    } finally {
      this.busy = false;
    }
  }

  /** From the click on "Choose folder": nothing that waits comes before the dialog, the browser wants the click. */
  pick(): Promise<void> {
    return this.once(async () => {
      const { document } = this.deps.win;
      const result =
        this.copy && document ? await pickFolderByInput(document) : await pickFolder(this.deps.win, { id: PICKER_ID, mode: MODE });
      if (result.kind === 'picked') return this.enter('folder' in result ? result.folder : result.handle);
      await this.start({ code: result.kind, ...('message' in result ? { detail: result.message } : {}) });
    });
  }

  /** From the click on a folder used before. Asks for the permission first when the browser dropped it. */
  openRecent(id: string): Promise<void> {
    return this.once(() => this.enterRecent(id));
  }

  private async enterRecent(id: string): Promise<void> {
    const listed = await this.listed();
    if (listed === null) return this.start({ code: 'recent_failed' });
    const entry = listed.find((e) => e.id === id);
    if (!entry) return this.start();
    let access = await permissionOf(entry.handle, MODE, this.wait);
    if (access === 'prompt') access = await grantAccess(entry.handle, MODE);
    if (access === 'gone') return this.start({ code: 'gone' });
    if (access !== 'granted') return this.start({ code: 'denied' });
    await this.enter(entry.handle);
  }

  forget(id: string): Promise<void> {
    return this.once(async () => {
      await this.deps.recent.forget(id).catch(() => {});
      await this.deps.forgotten?.(id).catch(() => {});
      await this.start();
    });
  }

  private async enter(handle: DirHandleLike): Promise<void> {
    this.set({ step: 'opening', name: handle.name });
    let loaded: Loaded;
    try {
      loaded = await this.deps.open(handle);
    } catch (error) {
      return this.start(noticeOf(error));
    }
    // A browser that cannot keep the folder (a private window, a full quota) must not keep the person out of it. One
    // read through an input has no handle to keep.
    const kept = this.copy ? null : await this.deps.recent.remember(handle as DirHandle, this.deps.now()).catch(() => null);
    this.set({ step: 'open', name: handle.name, skipped: loaded.skipped, folder: kept?.id ?? null, copy: this.copy });
  }
}

function noticeOf(error: unknown): Notice {
  if (error instanceof FolderLimitError) return { code: 'limit', detail: error.message };
  if (error instanceof NoVaultError) return error.below === null ? { code: 'no_vault' } : { code: 'no_vault_below', detail: error.below };
  const name = error instanceof Error ? error.name : '';
  if (name === 'NotFoundError') return { code: 'gone' };
  if (name === 'NotAllowedError' || name === 'SecurityError') return { code: 'denied' };
  return { code: 'failed', detail: oneLine(error) };
}
