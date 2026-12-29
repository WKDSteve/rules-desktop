<script lang="ts">
  // The page in the shell of the kit (appkit-ui/shell): the areas in the rail, their views as tabs, the saved views and
  // the families in the side bar, the open rule in the panel on the right, the states that last in the status bar.
  // Before the page is ready (pairing, offline, engine not ready) there is nothing to go to: the state stands alone.
  // Everything else is the state of `app` (lib/app.svelte.ts).
  import Brand from 'appkit-ui/Brand.svelte';
  // The mark of the app, from assets/icons of this repository (rule APP-11).
  import logo from '../../assets/icons/rules-desktop/rules-desktop-small.svg?url';
  import { helpItems } from 'appkit-ui/docs';
  import { coreTexts, lookup, type KitKey } from 'appkit-ui/i18n';
  import MenuBar, { type Menu } from 'appkit-ui/MenuBar.svelte';
  import { installNav } from 'appkit-ui/nav';
  import { routeHref } from 'appkit-ui/route';
  import { tabPanel, type RailItem } from 'appkit-ui/shell';
  import Shell from 'appkit-ui/Shell.svelte';
  import SignOutButton from 'appkit-ui/SignOutButton.svelte';
  import TabStrip from 'appkit-ui/TabStrip.svelte';
  import { tick, untrack } from 'svelte';
  import { isNavState, navRoute, routeNav, type App, type NavState, type View } from './lib/app.svelte';
  import { AREAS, areaOf, type AreaId } from './lib/areas';
  import { numberText, translate, type Key } from './lib/i18n';
  import { isLate, LateViews } from './lib/lateViews.svelte';
  import { resolveKey } from 'appkit-ui/keymap';
  import { keymap, type ChordState } from './lib/keys';
  import { pageTitle } from './lib/pageTitle';
  import { DOC_LIST, LICENSE, loadDocs, loadOptions, ONLINE_DOCS, REPO_URL } from './lib/docs';
  import { RuleShell } from './lib/ruleShell';
  import { shownText } from './lib/ruletext';
  import Detail, { HEADING } from './views/Detail.svelte';
  import Families from './views/Families.svelte';
  import Overview from './views/Overview.svelte';
  import ConflictCenter from './views/ConflictCenter.svelte';
  import NewRule from './views/NewRule.svelte';
  import PageStatus from './views/PageStatus.svelte';
  import Palette from './views/Palette.svelte';
  import Rules from './views/Rules.svelte';
  import SideList from './views/SideList.svelte';
  import Toast from './views/Toast.svelte';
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
  // The options: loaded when they are first asked for, and mounted from then on.
  let Options = $state.raw<Awaited<ReturnType<typeof loadOptions>> | null>(null);
  $effect(() => {
    if (app.optionsAsked === 0 || untrack(() => Options) !== null) return;
    loadOptions().then(
      (loaded) => (Options = loaded),
      () => {
        app.optionsPage = null;
        app.notice = { key: 'notice.options_failed' };
      },
    );
  });

  // The page is started once, from its address.
  $effect(() => {
    void app.start(code);
    return () => app.stop();
  });

  /** The view came with Back or Forward: it is shown where it was left. */
  let returning = false;
  // Back and Forward: the view and the open rule are places of the tab's history. The state is in `history.state`, and
  // the place is in the fragment of the address too (appkit-ui/nav): a reload and a link in a new tab open it.
  const nav = installNav<NavState>({
    history: window.history,
    window,
    isState: isNavState,
    restore: (place) => {
      if (place.view !== app.view) returning = true;
      app.restoreNav(place);
    },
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

  // ── the shell ──────────────────────────────────────────────────────────────────────────────────────────────────

  const storage = untrack(() => app.placesStore);
  const shell = new RuleShell(storage, () => app.closeDetail());
  const PANEL = 'view';
  const mainArea = (): HTMLElement | null => document.getElementById(PANEL)?.closest('main') ?? null;

  const area = $derived(areaOf(app.view));
  /** The view shown last in each area: the rail goes back to it. */
  let left = $state.raw<Partial<Record<AreaId, View>>>({});
  $effect(() => {
    const at = { [area]: app.view };
    left = { ...untrack(() => left), ...at };
  });
  const hrefOf = (view: View): string => new URL(routeHref(location, { view }), location.href).href;
  const ICONS = { rules: rulesIcon, check: checkIcon };
  const rail = $derived<RailItem[]>(
    AREAS.map(({ id, views }) => {
      const view = left[id] ?? views[0]!;
      return { id, label: t(`area.${id}`), icon: ICONS[id], href: hrefOf(view), current: area === id, onselect: () => app.setView(view) };
    }),
  );
  const tabsOfArea = $derived(
    AREAS.find(({ id }) => id === area)!.views.map((view) => ({ id: view, label: t(`nav.${view}`), href: hrefOf(view) })),
  );

  const late = new LateViews();
  const LateView = $derived(isLate(app.view) ? late.get(app.view) : null);
  $effect(() => {
    const view = app.view;
    if (isLate(view)) void untrack(() => late.load(view));
  });

  const savedViews = $derived(app.savedViews?.views ?? []);
  const shownSaved = $derived(app.view !== 'views' || app.transientView ? null : (savedViews.find((v) => v.id === app.viewId) ?? savedViews[0])?.id);
  const onlyFamily = $derived(app.view === 'rules' && app.filter.families.length === 1 ? app.filter.families[0] : null);
  /** Something was chosen in the side bar: where it lies over the content, it makes room. */
  function leaveSide(): void {
    if (shell.width !== 'wide') shell.set('side', false);
  }

  const ruleId = $derived(app.detail.state === 'none' ? null : app.detail.id);
  const ruleOpen = $derived(ruleId !== null);
  $effect(() => {
    const stop = shell.show({
      id: app.view,
      label: t(`nav.${app.view}`),
      ...(area === 'rules'
        ? {
            side: {
              label: t('side.label'),
              sections: [
                { id: 'views', label: t('side.views'), count: savedViews.length, content: sideViews },
                { id: 'families', label: t('nav.families'), count: app.families.length, content: sideFamilies },
              ],
            },
          }
        : {}),
      ...(ruleId === null ? {} : { aside: { label: `${t('detail.label')} ${shownText(ruleId)}`, head: ruleHead, content: rule } }),
      // An open rule is seen. The numbers and the table of the families need no list beside them.
      start: { side: app.view === 'rules' || app.view === 'views', aside: true },
    });
    // Where the panel is a drawer, too, and also when the window became narrow meanwhile.
    if (ruleId !== null && shell.width !== 'wide') untrack(() => shell.set('aside', true));
    return stop;
  });
  // Where the rule lies over the content, going to another view leaves it: the view would come up unseen behind it. Back
  // and Forward name the rule themselves, and a rule that was opened together with the view stays. Before the place
  // is recorded, so that it is one step of the history.
  let viewBefore: View | null = null;
  let ruleBefore: string | null = null;
  $effect.pre(() => {
    const view = app.view;
    const id = ruleId;
    untrack(() => {
      const moved = viewBefore !== null && viewBefore !== view;
      const stayed = id !== null && id === ruleBefore;
      if (moved && stayed && !returning && shell.width !== 'wide') app.closeDetail();
      viewBefore = view;
      ruleBefore = id;
    });
  });
  // The names of the saved views, when the side bar first shows them; the view itself reads them again.
  $effect(() => {
    if (app.phase === 'ready' && shell.isOpen('side') && app.viewsState === 'idle') void untrack(() => app.loadViews());
  });

  // The rule closes with the focus in its panel: it goes back to what opened the rule, or to the content.
  $effect.pre(() => {
    if (!ruleOpen) return;
    const opener = document.activeElement;
    return () => {
      if (!document.querySelector('[data-surface="aside"]')?.contains(document.activeElement)) return;
      void tick().then(() => {
        if (document.activeElement !== document.body) return;
        const back = opener instanceof HTMLElement && opener !== document.body && opener.isConnected ? opener : mainArea();
        back?.focus({ preventScroll: true });
      });
    };
  });

  // The content scrolls, not the window: another view starts at its top, Back and Forward where it was left.
  const scrolls = new Map<View, number>();
  $effect.pre(() => {
    const view = app.view;
    void tick().then(() => {
      const main = mainArea();
      if (main) main.scrollTop = returning ? (scrolls.get(view) ?? 0) : 0;
      returning = false;
    });
    return () => scrolls.set(view, mainArea()?.scrollTop ?? 0);
  });

  // The menu bar holds actions only; the views are in the rail and the tabs.
  const menus = $derived<Menu[]>([
    {
      id: 'actions',
      label: t('menu.actions'),
      items: [
        ...(app.phase !== 'ready'
          ? []
          : [
              ...(app.readOnly ? [] : [{ kind: 'action' as const, label: t('new.open'), onselect: () => app.openNewRule() }]),
              { kind: 'action' as const, label: t('menu.rescan'), onselect: () => void app.reload() },
            ]),
        ...(app.web === null
          ? []
          : [{ kind: 'action' as const, label: app.web.text(app.lang, 'page.folder'), onselect: app.web.chooseFolder }]),
        { kind: 'action' as const, label: t('actions.options'), onselect: () => app.openOptions() },
      ],
    },
    {
      id: 'help',
      label: t('menu.help'),
      items: [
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
        { kind: 'action' as const, label: t('menu.versions'), onselect: () => app.openOptions('about') },
      ],
    },
  ]);

  // The keyboard. A letter in a field, a menu or a dialog is typed, not a shortcut.
  let chord: ChordState = null;
  function onKeydown(event: KeyboardEvent): void {
    // What a part of the shell answered (Escape closes a drawer or the options) is not a key of the page as well.
    if (event.isComposing || event.defaultPrevented) return;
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

{#snippet rulesIcon()}
  <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4"
    ><path d="M4 2.5h8.5a1.5 1.5 0 0 1 1.5 1.5v11.5H5.5A1.5 1.5 0 0 1 4 14zM4 14a1.5 1.5 0 0 1 1.5-1.5H14M7 6h4" /></svg
  >
{/snippet}
{#snippet checkIcon()}
  <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4"
    ><path d="M9 2.2 14.5 4v4.6c0 3.3-2.2 5.9-5.5 7.2-3.3-1.3-5.5-3.9-5.5-7.2V4zM6.3 8.8l2 2 3.5-3.7" /></svg
  >
{/snippet}
{#snippet optionsIcon()}
  <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4"
    ><path d="M2.5 5.5h7m4 0h2M2.5 12.5h2m4 0h7" /><circle cx="11.5" cy="5.5" r="2" /><circle cx="6.5" cy="12.5" r="2" /></svg
  >
{/snippet}

{#snippet sideViews()}
  <SideList
    entries={savedViews.map((v) => ({ id: v.id, label: v.title, current: v.id === shownSaved }))}
    empty={t(app.viewsState === 'failed' ? 'views.failed' : 'side.views.none')}
    onselect={(id) => {
      app.transientView = null;
      app.viewId = id;
      app.setView('views');
      leaveSide();
    }}
  />
{/snippet}
{#snippet sideFamilies()}
  <SideList
    entries={app.families.map((f) => ({
      id: f.family,
      label: shownText(f.family),
      count: numberText(app.lang, f.count),
      current: f.family === onlyFamily,
    }))}
    empty={t('side.families.none')}
    onselect={(family) => {
      app.openFamily(family);
      leaveSide();
    }}
  />
{/snippet}

{#snippet ruleHead()}
  <h2 id={HEADING} class="rule-heading" tabindex="-1" translate="no">{shownText(ruleId ?? '')}</h2>
{/snippet}
{#snippet rule()}<Detail {app} />{/snippet}

{#snippet bar()}
  <div class="bar">
    <h1>
      <Brand label={t('app.title')} hint={t('hint.brand')} onclick={() => app.setView('overview')}>
        <span class="brand-mark" translate="no"><img src={logo} alt="" width="20" height="20" />{t('app.title')}</span>
      </Brand>
    </h1>
    <MenuBar {menus} label={t('menu.label')} />
    <span class="space"></span>
    {#if app.web === null && app.phase !== 'starting' && app.phase !== 'needs_pairing'}
      <!-- In every view: the bar is the same in all of them. The hub ends the session and its streams; the page then
           shows the pairing state. -->
      <SignOutButton label={t('session.sign_out')} onsignout={() => app.signOut()} />
    {/if}
  </div>
{/snippet}

{#snippet newRule()}
  {#if area === 'rules' && !app.readOnly}
    <button type="button" class="new" onclick={() => app.openNewRule()}>{t('new.open')}</button>
  {/if}
{/snippet}
{#snippet tabs()}
  <!-- A tab is a link to the place of its view: a plain click goes there in the page; the browser's ways to open a link
       (middle click, Ctrl+click, its context menu) open it in a new tab, which takes the session of an open tab
       (appkit-ui/handoff). -->
  <TabStrip
    label={t('area.tabs', { area: t(`area.${area}`) })}
    tabs={tabsOfArea}
    current={app.view}
    panel={PANEL}
    {t}
    actions={newRule}
    onselect={(tab) => app.setView(tab.id as View)}
  />
{/snippet}
{#snippet status()}<PageStatus {app} />{/snippet}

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

{#if app.phase === 'ready'}
  <Shell
    {shell}
    {t}
    {rail}
    railEnd={[{ id: 'options', label: t('menu.options'), icon: optionsIcon, onselect: () => app.openOptions() }]}
    {bar}
    {tabs}
    {status}
  >
    <div class="view" {...tabPanel(PANEL, app.view)}>
      {#if app.view === 'overview'}
        <Overview {app} />
      {:else if app.view === 'families'}
        <Families {app} />
      {:else if app.view === 'rules'}
        <Rules {app} />
      {:else if LateView}
        <LateView {app} />
      {:else if late.failed === app.view}
        <p role="alert">{t('view.failed')}</p>
      {/if}
    </div>
    <!-- Inside the main landmark: the menu belongs to what is under the pointer, which is content. -->
    <ContextMenu registry={contextRegistry} label={t('ctx.label')} />
  </Shell>
  <Palette {app} />
  <NewRule {app} />
  <ConflictCenter {app} />
{:else}
  <header class="alone">{@render bar()}</header>
  <main class="alone">
    {#if app.phase === 'starting'}
      <p role="status">{t('phase.starting')}</p>
    {:else if app.phase === 'needs_pairing'}
      <section class="state">
        <p>{app.pairRefused ? t('phase.pair_refused') : t('phase.needs_pairing')}</p>
        <p class="muted"><code translate="no">{t('phase.needs_pairing.how')}</code></p>
      </section>
    {:else if app.phase === 'offline'}
      <p role="alert">{t('phase.offline')}</p>
    {:else}
      <p role="alert">{t('phase.unavailable', { problem: app.problem ?? '?' })}</p>
    {/if}
  </main>
{/if}

{#if Options}<Options {app} />{/if}
<!-- Over the options: in a narrow window they are a sheet at the lower edge, where the toast stands. -->
<div class="messages"><Toast {app} /></div>

<style>
  .brand-mark {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
  }
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem 1rem;
    padding: 0.35rem 0.75rem;
  }
  .bar h1 {
    margin: 0;
  }
  .space {
    flex: 1;
  }
  header.alone {
    background: var(--surface);
    border-block-end: 1px solid var(--line);
  }
  main.alone {
    padding: 1rem;
  }
  /* Positioned: what is absolute in a view (hidden labels) scrolls and is clipped with it. */
  :global(.kit-shell-main) {
    position: relative;
  }
  /* The text of a rule reads better in more than the kit's 21.5rem. */
  :global(.kit-shell) {
    --shell-aside: 27rem;
  }
  .view {
    padding: 1rem;
  }
  .rule-heading {
    flex: 1;
    min-inline-size: 0;
    margin: 0;
    font-family: var(--mono);
    font-size: 1rem;
    overflow-wrap: anywhere;
  }
  .new {
    min-block-size: 28px;
    padding: 0.15rem 0.7rem;
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--accent);
    border-radius: var(--radius);
    white-space: nowrap;
    cursor: pointer;
  }
  .messages {
    position: relative;
    z-index: 41;
  }
  .muted {
    color: var(--muted);
  }
  @media (pointer: coarse) {
    .new {
      min-block-size: 44px;
    }
  }
</style>
