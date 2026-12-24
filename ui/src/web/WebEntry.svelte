<script lang="ts">
  // The way in of the web variant: choose the folder, or take one used before. What happens is the state machine's
  // (entry.ts); this draws its state and passes the clicks on. A click handler calls the machine and awaits nothing
  // before it: the browser opens its dialog and asks for a permission only inside a click.
  import { untrack } from 'svelte';
  import type { Lang } from '../lib/i18n';
  import type { Entry, EntryState } from './entry';
  import { entryText, type EntryKey } from './texts';

  let { entry, lang }: { entry: Entry; lang: Lang } = $props();

  let view = $state.raw<EntryState>(untrack(() => entry.state));
  $effect(() => {
    view = entry.state;
    return entry.subscribe((next) => (view = next));
  });

  const t = (key: EntryKey, params: Record<string, string | number> = {}) => entryText(lang, key, params);
  const status = $derived(
    view.step === 'starting' ? t('starting') : view.step === 'opening' || view.step === 'open' ? t('opening', { name: view.name }) : '',
  );
  const problem = $derived(
    view.step === 'unsupported'
      ? t(`unsupported.${view.reason}`)
      : view.step === 'choose' && view.notice
        ? t(`notice.${view.notice.code}`, { detail: view.notice.detail ?? '' })
        : '',
  );
</script>

<main class="entry" aria-labelledby="entry-title">
  <h1 id="entry-title">{t('title')}</h1>
  <!-- Both lines are there from the start and only change their text: a live region that appears with its text is not
       announced everywhere. -->
  <p role="alert" class="problem">{problem}</p>
  <p role="status">{status}</p>

  {#if view.step === 'choose'}
    <p>{t('lead')}</p>
    {#if view.copy}<p class="muted">{t('copy')}</p>{/if}
    <button type="button" class="pick" onclick={() => void entry.pick()}>{t('pick')}</button>

    {#if view.recent.length > 0}
      <h2>{t('recent')}</h2>
      <ul>
        {#each view.recent as item (item.id)}
          <li>
            {#if item.access === 'gone'}
              <span class="name" translate="no">{item.name}</span>
            {:else}
              <button type="button" class="name" onclick={() => void entry.openRecent(item.id)}>
                {t(item.access === 'granted' ? 'open' : 'allow', { name: item.name })}
              </button>
            {/if}
            <span class="muted">{t(`access.${item.access}`)}</span>
            <button type="button" onclick={() => void entry.forget(item.id)}>{t('forget', { name: item.name })}</button>
          </li>
        {/each}
      </ul>
      {#if view.recent.some((item) => item.access === 'prompt')}<p class="muted">{t('allow_hint')}</p>{/if}
    {/if}
  {/if}
</main>

<style>
  .entry {
    max-width: 40rem;
    margin: 3rem auto;
    padding: 1.25rem;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius);
  }
  h1 {
    margin-top: 0;
  }
  [role='alert']:empty,
  [role='status']:empty {
    margin: 0;
  }
  .problem {
    color: var(--bad);
  }
  .muted {
    color: var(--muted);
  }
  button {
    font: inherit;
    padding: 0.3rem 0.8rem;
    color: inherit;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    cursor: pointer;
    overflow-wrap: anywhere;
  }
  .pick {
    background: var(--accent-soft);
    border-color: var(--accent);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.5rem;
  }
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
  .name {
    font-weight: 600;
    overflow-wrap: anywhere;
  }
</style>
