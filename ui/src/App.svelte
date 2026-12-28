<script lang="ts">
  // The shell: the menu bar, the three views, the rule that is open, the palette and the toast. What is shown
  // depends on the phase of the page (pairing, offline, engine not ready, ready); everything else is the state of
  // `app` (lib/app.svelte.ts).
  import Brand from 'appkit-ui/Brand.svelte';
  // The mark of the app, from assets/icons of this repository (rule APP-11).
  import logo from '../../assets/icons/rules-desktop/rules-desktop-small.svg?url';
  import { helpItems } from 'appkit-ui/docs';
  import { coreTexts, lookup, type KitKey } from 'appkit-ui/i18n';
  import MenuBar, { type Menu } from 'appkit-ui/MenuBar.svelte';
  import { installNav } from 'appkit-ui/nav';
  import { routeHref } from 'appkit-ui/route';
  import { viewMenuItems } from 'appkit-ui/viewTabMenu';
  import SignOutButton from 'appkit-ui/SignOutButton.svelte';
  import { isNavState, navRoute, routeNav, VIEWS, type App, type NavState, type Theme } from './lib/app.svelte';
  import { LANGS, translate, type Key, type Lang } from './lib/i18n';
  import { resolveKey } from 'appkit-ui/keymap';
  import { keymap, type ChordState } from './lib/keys';
  import { pageTitle } from './lib/pageTitle';
  import { DOC_LIST, LICENSE, loadDocs, loadVersions, ONLINE_DOCS, REPO_URL } from './lib/docs';
  import type { Versions } from 'appkit-ui/versions';
  import { viewTab } from './lib/viewTabs';
  import Detail from './views/Detail.svelte';
  import Families from './views/Families.svelte';
  import Overview from './views/Overview.svelte';
  import ConflictCenter from './views/ConflictCenter.svelte';
  import Coverage from './views/Coverage.svelte';
  import NewRule from './views/NewRule.svelte';
  import Palette from './views/Palette.svelte';
  import Rules from './views/Rules.svelte';
  import Sources from './views/Sources.svelte';
  import Toast from './views/Toast.svelte';
  import Waivers from './views/Waivers.svelte';
  import ViewsView from './views/ViewsView.svelte';
  import ContextMenu from 'appkit-ui/ContextMenu.svelte';
  import { createContextRegistry } from './lib/context';

  let { app, code = null }: { app: App; code?: string | null } = $props();

  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);
  /** A text of the kit's own parts (the Help menu, the documentation window), in the language of the page. */
  const kit = (key: KitKey, params: Record<string, string | number> = {}) =>
    lookup(coreTexts[app.lang], key, params);
  // The documentation window: opened at a document from the Help menu, or at its search box.
  let docsOpen = $state(false);
  let docsAt = $state<string | null>(null);
  // The window and the texts come with the first opening and stay: closing it gives the focus back.
  let docs = $state.raw<Awaited<ReturnType<typeof loadDocs>> | null>(null);
  async function openDocs(id: string | null): Promise<void> {
    try {
      docs ??= await loadDocs();
    } catch {
      // The hub was stopped or replaced since the page came (the name of a chunk is that of its build).
      app.notice = { key: 'notice.docs_failed' };
      return;
    }
    docsAt = id;
    docsOpen = true;
  }
  // The window "Versions": what the build knows, and what the hub says of itself and its engine when it is asked.
  let versionsOpen = $state(false);
  let versionsData = $state.raw<Versions | null>(null);
  let versionsParts = $state.raw<Awaited<ReturnType<typeof loadVersions>> | null>(null);
  async function openVersions(): Promise<void> {
    let parts: NonNullable<typeof versionsParts>;
    try {
      parts = versionsParts ??= await loadVersions();
    } catch {
      app.notice = { key: 'notice.versions_failed' };
      return;
    }
    versionsData = parts.versionsOf(await app.about(), __BUILD__, app.web === null ? 'desktop' : 'web', parts.systemOf(navigator), {
      neovim: (version) => t('versions.neovim', { version }),
      noCommit: t('versions.no_commit'),
      problem: (word) => t('versions.problem', { word }),
    });
    versionsOpen = true;
  }
  const LANG_NAMES: Record<Lang, string> = { de: 'Deutsch', en: 'English' };
  const THEMES: readonly Theme[] = ['auto', 'light', 'dark'];

  // The page is started once, from its address.
  $effect(() => {
    void app.start(code);
    return () => app.stop();
  });

  // Back and Forward: the view and the open rule are places of the tab's history. The state is in `history.state`, and
  // the place is in the fragment of the address too (appkit-ui/nav): a reload and a link in a new tab open it.
  const nav = installNav<NavState>({
    history: window.history,
    window,
    isState: isNavState,
    restore: (place) => app.restoreNav(place),
    address: { location: window.location, toRoute: navRoute, fromRoute: routeNav },
  });
  $effect(() => () => nav.stop());
  $effect(() => {
    // Only a page that shows something has a place: a pairing page or an offline page has none to go back to.
    if (app.phase === 'ready') nav.record(app.navState(), { replace: app.takeNavReplace() });
  });

  // The language and the theme of the document follow the state.
  $effect(() => {
    document.documentElement.lang = app.lang;
    if (app.theme === 'auto') delete document.documentElement.dataset['theme'];
    else document.documentElement.dataset['theme'] = app.theme;
    document.title = pageTitle(t('app.title'), app.vaultName);
  });
  // The hub names its vault with `about`; asked when the page has something to show (again after a break).
  $effect(() => {
    if (app.phase === 'ready' && app.web === null) void app.about();
  });

  const contextRegistry = $derived(createContextRegistry(app));

  const menus = $derived<Menu[]>([
    {
      id: 'view',
      label: t('menu.view'),
      // Named in the title only while the page shows a view (not while it pairs or is offline).
      current: app.phase === 'ready' ? t(`nav.${app.view}`) : null,
      items: viewMenuItems(viewTab(), {
        section: (group) => t(`menu.views.${group}`),
        submenu: (group) => ({ label: t(`menu.views.${group}`) }),
        view: (view) => ({
          label: t(`nav.${view}`),
          checked: app.view === view,
          onselect: () => app.setView(view),
          // A link to the view: the browser opens it in a new tab (middle click, Ctrl+click, its context menu), which
          // takes the session of an open tab.
          href: routeHref(location, { view }),
        }),
      }),
    },
    {
      id: 'options',
      label: t('menu.options'),
      items: [
        { kind: 'section' as const, label: t('menu.language') },
        ...LANGS.map((lang) => ({
          kind: 'radio' as const,
          label: LANG_NAMES[lang],
          checked: app.lang === lang,
          onselect: () => app.setLang(lang),
        })),
        { kind: 'section' as const, label: t('menu.appearance') },
        ...THEMES.map((theme) => ({
          kind: 'radio' as const,
          label: t(`theme.${theme}`),
          checked: app.theme === theme,
          onselect: () => app.setTheme(theme),
        })),
        { kind: 'section' as const, label: t('menu.behaviour') },
        {
          kind: 'check' as const,
          label: t('menu.shortcuts'),
          checked: app.shortcuts,
          onselect: () => app.setShortcuts(!app.shortcuts),
        },
        ...(app.autostart === null
          ? []
          : [
              {
                kind: 'check' as const,
                label: t('menu.autostart'),
                checked: app.autostart,
                onselect: () => void app.toggleAutostart(),
              },
            ]),
        { kind: 'separator' as const },
        { kind: 'action' as const, label: t('menu.rescan'), onselect: () => void app.reload() },
        ...(app.web === null
          ? []
          : [{ kind: 'action' as const, label: app.web.text(app.lang, 'page.folder'), onselect: app.web.chooseFolder }]),
      ],
    },
    {
      id: 'help',
      label: t('menu.help'),
      items: [
        { kind: 'info' as const, label: t('help.keys') },
        ...helpItems({
          text: kit,
          docs: DOC_LIST,
          opendoc: (id) => void openDocs(id),
          opensearch: () => void openDocs(null),
          repo: { url: REPO_URL },
          license: LICENSE,
        }),
        // Read on GitHub, not in the page: the label says that it leaves the app.
        ...ONLINE_DOCS.map((doc) => ({
          kind: 'action' as const,
          label: t(doc.key),
          hint: t('hint.help.online'),
          onselect: () => void window.open(doc.url, '_blank', 'noopener,noreferrer'),
        })),
        { kind: 'action' as const, label: t('menu.versions'), onselect: () => void openVersions() },
      ],
    },
  ]);

  // The keyboard. A letter in a field, a menu or a dialog is typed, not a shortcut.
  let chord: ChordState = null;
  function onKeydown(event: KeyboardEvent): void {
    if (event.isComposing) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    const typing =
      target !== null && target.closest('input, textarea, select, [contenteditable="true"], [role="menu"], dialog') !== null;
    const result = resolveKey(
      keymap,
      {
        key: event.key,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
        shiftKey: event.shiftKey,
        typing,
      },
      chord,
      Date.now(),
      app.shortcuts,
    );
    chord = result.chord;
    if (result.command === null) return;
    // Enter on a button or a link is that control's own; only the list and the table take it as "open".
    if (result.command.name === 'open' && target?.closest('button, a, summary') != null) return;
    event.preventDefault();
    app.command(result.command);
  }
</script>

<svelte:window onkeydown={onKeydown} onfocus={() => void app.focused()} />

<a class="skip" href="#content">{t('app.skip')}</a>

<header>
  <h1>
    <Brand label={t('app.title')} hint={t('hint.brand')} onclick={() => app.setView('overview')}>
      <span class="brand-mark" translate="no"><img src={logo} alt="" width="20" height="20" />{t('app.title')}</span>
    </Brand>
  </h1>
  <MenuBar {menus} label={t('menu.label')} labels={{ submenuCurrent: t('menu.current') }} />
  {#if app.phase === 'ready'}
    <nav aria-label={t('nav.label')}>
      <!-- Each view is a link to its place: a plain click goes there in the page; the browser's ways to open a link
           (middle click, Ctrl+click, Shift+click, its context menu) open it in a new tab, which takes the session of
           an open tab (appkit-ui/handoff). -->
      {#each VIEWS as view (view)}
        <a
          href={routeHref(location, { view })}
          aria-current={app.view === view ? 'page' : undefined}
          onclick={(e) => {
            if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
            e.preventDefault();
            app.setView(view);
          }}>{t(`nav.${view}`)}</a
        >
      {/each}
    </nav>
  {/if}
  {#if app.web?.readOnly}<span class="muted">{app.web.text(app.lang, 'page.read_only')}</span>{/if}
  <span class="connection" class:live={app.connection === 'live'} role="status">{t(`connection.${app.connection}`)}</span>
  {#if app.web === null && app.phase !== 'starting' && app.phase !== 'needs_pairing'}
    <!-- In every view: the bar is the same in all of them. The hub ends the session and its streams; the page then
         shows the pairing state. -->
    <SignOutButton label={t('session.sign_out')} onsignout={() => app.signOut()} />
  {/if}
</header>

{#if versionsParts && versionsData}
  <versionsParts.Dialog
    open={versionsOpen}
    versions={versionsData}
    labels={versionsParts.labels((key) => lookup(coreTexts[app.lang], key))}
    close={kit('kit.dismiss')}
    onclose={() => (versionsOpen = false)}
  />
{/if}
{#if docs}
  <docs.Dialog
    open={docsOpen}
    docs={docs.docs}
    docId={docsAt}
    onclose={() => (docsOpen = false)}
    labels={{
      title: kit('kit.docs.title'),
      label: kit('kit.docs.label'),
      placeholder: kit('kit.docs.placeholder'),
      none: kit('kit.docs.none'),
      list: kit('kit.docs.list'),
      close: kit('kit.dismiss'),
    }}
  />
{/if}

<main id="content">
  {#if app.phase === 'starting'}
    <p role="status">{t('phase.starting')}</p>
  {:else if app.phase === 'needs_pairing'}
    <section class="state">
      <p>{app.pairRefused ? t('phase.pair_refused') : t('phase.needs_pairing')}</p>
      <p class="muted"><code translate="no">{t('phase.needs_pairing.how')}</code></p>
    </section>
  {:else if app.phase === 'offline'}
    <p role="alert">{t('phase.offline')}</p>
  {:else if app.phase === 'unavailable'}
    <p role="alert">{t('phase.unavailable', { problem: app.problem ?? '?' })}</p>
  {:else}
    <div class="layout" class:open={app.detail.state !== 'none'}>
      <div class="view">
        {#if app.view === 'overview'}
          <Overview {app} />
        {:else if app.view === 'families'}
          <Families {app} />
        {:else if app.view === 'views'}
          <ViewsView {app} />
        {:else if app.view === 'coverage'}
          <Coverage {app} />
        {:else if app.view === 'waivers'}
          <Waivers {app} />
        {:else if app.view === 'sources'}
          <Sources {app} />
        {:else}
          <Rules {app} />
        {/if}
      </div>
      {#if app.detail.state !== 'none'}
        <Detail {app} />
      {/if}
    </div>
  {/if}
  <!-- Inside the main landmark: the menu belongs to what is under the pointer, which is content. -->
  {#if app.phase === 'ready'}<ContextMenu registry={contextRegistry} label={t('ctx.label')} />{/if}
</main>

{#if app.phase === 'ready'}
  <Palette {app} />
  <NewRule {app} />
  <ConflictCenter {app} />
{/if}
<Toast {app} />

<style>
  .brand-mark {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
  }
  .skip {
    position: absolute;
    left: -999px;
    top: 0;
    background: var(--surface);
    padding: 0.4rem 0.8rem;
    z-index: 50;
  }
  .skip:focus {
    left: 0.5rem;
    top: 0.5rem;
  }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1rem;
    padding: 0.4rem 1rem;
    border-bottom: 1px solid var(--line);
    background: var(--surface);
  }
  header h1 {
    margin: 0;
  }
  nav {
    display: flex;
    gap: 0.25rem;
  }
  nav a {
    background: none;
    border: 1px solid transparent;
    border-radius: var(--radius);
    padding: 0.25rem 0.7rem;
    cursor: pointer;
    color: inherit;
    text-decoration: none;
  }
  nav a[aria-current='page'] {
    background: var(--accent-soft);
    border-color: var(--accent);
  }
  .connection {
    margin-left: auto;
    color: var(--muted);
    font-size: 0.85rem;
  }
  .connection.live {
    color: var(--ok);
  }
  main {
    padding: 1rem;
  }
  .layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 1rem;
  }
  .layout.open {
    grid-template-columns: minmax(0, 1fr) minmax(18rem, 34rem);
  }
  @media (max-width: 52rem) {
    .layout.open {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .muted {
    color: var(--muted);
  }
</style>
