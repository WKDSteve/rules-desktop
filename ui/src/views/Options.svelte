<script lang="ts">
  // The options of the app in one float (`OptionsFloat` of the kit): what the person chose for the page, and "About",
  // what the app is made of. The page behind it stays usable, so a change of the look shows at once. It comes with the
  // first opening (lib/docs.ts `loadOptions`).
  import OptionsFloat, { type OptionsPage } from 'appkit-ui/OptionsFloat.svelte';
  import { coreTexts, lookup } from 'appkit-ui/i18n';
  import { versionsLabels } from 'appkit-ui/versions';
  import VersionsPanel from 'appkit-ui/VersionsPanel.svelte';
  import { untrack } from 'svelte';
  import type { About } from '../lib/api';
  import type { App, OptionsPageId, Theme } from '../lib/app.svelte';
  import { floating } from '../lib/floating';
  import { LANGS, translate, type Key, type Lang } from '../lib/i18n';
  import { systemOf, versionsOf } from '../lib/versions';

  let { app }: { app: App } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  const LANG_NAMES: Record<Lang, string> = { de: 'Deutsch', en: 'English' };
  const THEMES: readonly Theme[] = ['auto', 'light', 'dark'];

  let options: { focus(): void } | undefined = $state();
  // Asked for again while they are open: to the tab that was asked for.
  $effect(() => {
    if (app.optionsAsked > 0) untrack(() => options?.focus());
  });

  // What the hub says of itself and its engine is asked each time "About" is opened, not kept: both may have changed.
  let about = $state.raw<About | null | undefined>(undefined);
  $effect(() => {
    if (app.optionsPage !== 'about') return;
    let left = false;
    void untrack(() => app.about()).then((answer) => {
      if (!left) about = answer;
    });
    return () => (left = true);
  });
  const versions = $derived(
    about === undefined
      ? null
      : versionsOf(about, __BUILD__, app.web === null ? 'desktop' : 'web', systemOf(navigator), {
          neovim: (version) => t('versions.neovim', { version }),
          noCommit: t('versions.no_commit'),
          problem: (word) => t('versions.problem', { word }),
        }),
  );

  /** The box shows what the system says afterwards, also when the switch was refused. */
  async function autostart(box: HTMLInputElement): Promise<void> {
    await app.toggleAutostart();
    box.checked = app.autostart ?? false;
  }

  const pages = $derived<OptionsPage[]>([
    { id: 'general', label: t('options.general'), content: general },
    { id: 'about', label: t('menu.about'), content: aboutPage, apart: true },
  ]);
</script>

{#snippet general()}
  <div class="measure">
    <fieldset>
      <legend>{t('menu.language')}</legend>
      {#each LANGS as lang (lang)}
        <label data-hint={t(`hint.form.options.lang.${lang}`)}
          ><input type="radio" name="options-lang" checked={app.lang === lang} onchange={() => app.setLang(lang)} />
          <span {lang}>{LANG_NAMES[lang]}</span></label
        >
      {/each}
    </fieldset>
    <fieldset>
      <legend>{t('menu.appearance')}</legend>
      {#each THEMES as theme (theme)}
        <label data-hint={t(`hint.form.options.theme.${theme}`)}
          ><input type="radio" name="options-theme" checked={app.theme === theme} onchange={() => app.setTheme(theme)} />
          {t(`theme.${theme}`)}</label
        >
      {/each}
    </fieldset>
    <fieldset>
      <legend>{t('menu.behaviour')}</legend>
      <label data-hint={t('hint.form.options.shortcuts')}
        ><input type="checkbox" checked={app.shortcuts} onchange={(e) => app.setShortcuts(e.currentTarget.checked)} />
        {t('menu.shortcuts')}</label
      >
      {#if app.autostart !== null}
        <label data-hint={t('hint.form.options.autostart')}
          ><input type="checkbox" checked={app.autostart} onchange={(e) => void autostart(e.currentTarget)} />
          {t('menu.autostart')}</label
        >
      {/if}
    </fieldset>
  </div>
{/snippet}

{#snippet aboutPage()}
  <div class="measure">
    {#if versions}
      <VersionsPanel {versions} labels={versionsLabels((key) => lookup(coreTexts[app.lang], key))} level={3} />
    {:else}
      <p role="status">{t('options.about.reading')}</p>
    {/if}
  </div>
{/snippet}

<OptionsFloat
  bind:this={options}
  open={app.optionsPage !== null}
  title={t('menu.options')}
  {pages}
  bind:current={() => app.optionsPage ?? undefined, (page) => (app.optionsPage = (page ?? 'general') as OptionsPageId)}
  {t}
  float={floating}
  onclose={() => (app.optionsPage = null)}
/>

<style>
  /* The float is as wide as its content; its text is never wider than it reads well. */
  .measure {
    max-inline-size: 70ch;
  }
  fieldset {
    display: grid;
    gap: 0.25rem;
    margin: 0 0 1rem;
    padding: 0;
    border: 0;
  }
  legend {
    padding: 0;
    margin-block-end: 0.25rem;
    font-weight: 600;
  }
  label {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-block-size: 28px;
  }
  input[type='radio'] {
    inline-size: 20px;
    block-size: 20px;
    margin: 2px;
  }
  @media (pointer: coarse) {
    label {
      min-block-size: 44px;
    }
  }
</style>
