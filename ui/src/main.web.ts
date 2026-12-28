// The page of the web variant: one HTML file opened from disk, the engine in a worker, the vault a folder the person
// chose. No server and no pairing: the hub is `web/hub.ts`, which answers the routes of the Rust hub in the page.
//
// The way in (WebEntry) is drawn at once while the engine starts beside it; the folder is read into the engine when it is
// chosen; then the app takes the place of the way in.

import 'appkit-ui/tokens.css';
import './palette.css';
import 'appkit-ui/base.css';
import './app.css';
import { placeOf } from 'appkit-ui/nav';
import { installTooltips } from 'appkit-ui/tooltip';
import { idbKeyValue, RecentFolders, type PickerWindow } from 'appkit-web/folder';
import { loadParts, startBlobWorker, WorkerClient } from 'appkit-web/lua-client';
import { watchFolder, type Watcher } from 'appkit-web/watch';
import { mount, unmount } from 'svelte';
import logo from '../../assets/icons/rules-desktop/rules-desktop-small.svg?url';
import App from './App.svelte';
import { Hub } from './lib/api';
import { App as AppState, navRoute, routeNav, type Env } from './lib/app.svelte';
import { detectLang } from './lib/i18n';
import { CALL_OPTIONS, DOOR } from './web/engine';
import { DATABASE, Entry } from './web/entry';
import type { SourcePolicy } from './web/classes';
import { createWebHub } from './web/hub';
import { PolicyStore } from './web/policy-store';
import { FolderSession, guardUnload } from './web/session';
import { entryText } from './web/texts';
import { workerTrust } from './web/trust';
import WebEntry from './web/WebEntry.svelte';

const target = document.getElementById('app');
if (target === null) throw new Error('#app is missing');
const root = target;

// The shell of the file names nothing to load, so the icon of the tab comes in here (a data: URL in this build).
document.head.append(Object.assign(document.createElement('link'), { rel: 'icon', href: logo }));
const lang = detectLang(navigator.languages);
document.documentElement.lang = lang;

const started: Promise<WorkerClient> = (async () => {
  const parts = await loadParts((id) => document.getElementById(id)?.textContent ?? null);
  const client = new WorkerClient(startBlobWorker(parts.worker, window, workerTrust(window as object)));
  await client.init({ wasm: parts.wasm, bundle: parts.bundle, shim: parts.shim, door: DOOR });
  return client;
})();
// A failed start is told where the person looks (opening a folder); this keeps it from being an unhandled rejection too.
started.catch(() => {});

const store = idbKeyValue(window.indexedDB, DATABASE);
const policies = new PolicyStore(store);
let session: FolderSession | null = null;
let watcher: Watcher | null = null;
guardUnload(window, () => session?.isWriting ?? false);

const entry = new Entry({
  win: window as unknown as PickerWindow,
  recent: new RecentFolders(store),
  open: async (handle) => {
    const opened = new FolderSession({
      client: await started,
      handle,
      onSignature: (signature) => watcher?.accept(signature),
    });
    const loaded = await opened.load();
    session = opened;
    return loaded;
  },
  now: () => Date.now(),
  forgotten: (id) => policies.forget(id),
});

const way = mount(WebEntry, { target: root, props: { entry, lang } });
const unsubscribe = entry.subscribe((state) => {
  if (state.step !== 'open' || session === null) return;
  unsubscribe();
  void begin(session, state.name, state.folder, state.copy);
});
void entry.start();

/** Look at the folder when the window gets the focus back and every 30 seconds, and read it again when it changed. */
function watch(folder: FolderSession, changed: () => void): Watcher {
  const looking: Watcher = watchFolder(folder.knownSignature, {
    signature: () => folder.signature(),
    onChange: async () => {
      try {
        await folder.load();
      } catch (error) {
        // Not read, so not known: the next look tries again, also when nothing else changes.
        looking.accept('');
        throw error;
      }
      changed();
    },
    setTimer: (fn, ms) => window.setInterval(fn, ms),
    clearTimer: (timer) => window.clearInterval(timer as number),
    onFocus: (listener) => {
      const visible = (): void => {
        if (document.visibilityState === 'visible') listener();
      };
      window.addEventListener('focus', listener);
      document.addEventListener('visibilitychange', visible);
      return () => {
        window.removeEventListener('focus', listener);
        document.removeEventListener('visibilitychange', visible);
      };
    },
  });
  return looking;
}

async function begin(folder: FolderSession, name: string, id: string | null, copy: boolean): Promise<void> {
  const client = await started;
  let policy = await policies.load(id);
  const web = createWebHub({
    call: (method, request) => client.call(method, request, CALL_OPTIONS),
    idle: () => folder.idle(),
    version: __WEB_VERSION__,
    policy: () => policy,
    // A copy of the files (a folder that came through an input) is only read.
    ...(copy
      ? {}
      : {
          write: (request: string) => folder.write(request),
          setPolicy: async (next: SourcePolicy) => {
            if (id === null) throw new Error('the browser does not remember this folder');
            await policies.save(id, next);
            policy = next;
          },
        }),
    rescan: () => void watcher?.check(),
  });
  // Nor can a copy be looked at again.
  if (!copy) watcher = watch(folder, () => web.notify());

  const env: Env = {
    hub: new Hub(web.fetch),
    session: window.sessionStorage,
    prefs: window.localStorage,
    preferredLanguages: navigator.languages,
    now: () => Date.now(),
    fetchFn: web.fetch,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    // Another folder is another start: nothing of this one is taken along, neither the view nor an open rule.
    web: { chooseFolder: () => window.location.assign(window.location.pathname), folder: name, readOnly: copy, text: entryText },
  };
  const state = new AppState(env);
  const place = placeOf({ location: window.location, toRoute: navRoute, fromRoute: routeNav });
  if (place !== null) state.openPlace(place);
  installTooltips(document, window, { regionLabel: () => 'hints' });
  await unmount(way);
  // The hub of the page takes any code: there is nothing to pair with.
  mount(App, { target: root, props: { app: state, code: 'web' } });
}
