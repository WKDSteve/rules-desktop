<script lang="ts">
  /**
   * A confirmation is a modal `<dialog>`: it takes the focus, makes the page behind it inert and answers Escape.
   * Escape and the end of the element are the same "no": `oncancel` is called, and only then does the dialog go.
   */
  function modal(node: HTMLDialogElement, oncancel: () => void) {
    let cancel = oncancel;
    const onCancel = (event: Event) => {
      event.preventDefault();
      cancel();
    };
    node.addEventListener('cancel', onCancel);
    const opener = document.activeElement as HTMLElement | null;
    if (!node.open) node.showModal();
    // APG alertdialog: the focus starts on the answer that changes nothing, not on the first button.
    node.querySelector<HTMLElement>('[data-safe]')?.focus();
    return {
      update(next: () => void) {
        cancel = next;
      },
      destroy() {
        node.removeEventListener('cancel', onCancel);
        if (node.open) node.close();
        // The question leaves the page with its `{#if}`, and the browser then does not give the focus back by itself.
        queueMicrotask(() => {
          const at = document.activeElement;
          if (opener?.isConnected && (at === null || at === document.body || node.contains(at))) opener.focus();
        });
      },
    };
  }

  // The data classes of this device: which rule set may be shown as what. The classes decide what may leave the hub, so
  // a change that RELEASES MORE is asked first (the hub says when a change does: it knows the policy in force). The
  // hub writes sources.json itself, in the config folder; the vault is not touched. A rule set with no class is
  // shown, not released and not written.
  import { tick } from 'svelte';
  import type { ClassChange, DataClass } from '../lib/api';
  import { contextTarget } from 'appkit-ui/contextmenu';
  import type { App } from '../lib/app.svelte';
  import { single } from '../lib/single';
  import { selectionTarget } from '../lib/context';
  import { focusFirstInvalid } from 'appkit-ui/formErrors';
  import { translate, type Key } from '../lib/i18n';
  import { shownText } from '../lib/ruletext';
  import { classLabel } from '../lib/sources';
  import FieldError from 'appkit-ui/FieldError.svelte';

  let { app }: { app: App } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  type Class = Exclude<DataClass, 'unclassified'>;
  type ClassChangeTarget = { key: string } | { default: true };
  const CLASSES: readonly Class[] = ['public', 'internal', 'private'];
  const doc = $derived(app.sources);
  let newKey = $state('');
  let newRuleset = $state('');
  let newClass = $state<Class>('private');
  // What is wrong with a field, told beside it when the form is sent; the field leaves the list when it is typed in.
  let rulesetError = $state(false);
  let keyError = $state(false);
  let rulesetForm: HTMLFormElement | undefined = $state();
  let classForm: HTMLFormElement | undefined = $state();
  let sending = $state<'ruleset' | 'class' | null>(null);

  /** The first part of the sources of the files: a start for a key. */
  const startsOf = $derived([...new Set((doc?.files ?? []).map((f) => f.path.split('/')[0] ?? ''))].filter((s) => s !== ''));

  /** What a select says: a class, or none. */
  function pick(select: HTMLSelectElement): Class | null {
    return select.value === '' ? null : (select.value as Class);
  }

  /**
   * A select shows the class in force. When a change was not written (the person is asked first, or it failed) the
   * select goes back to it, so that it never shows a class that does not hold.
   */
  async function change(select: HTMLSelectElement, target: ClassChangeTarget, inForce: string): Promise<void> {
    const written = await app.setClass({ ...target, class: pick(select) });
    if (!written) select.value = inForce;
  }

  /** How many files the snapshot holds for a rule set (by the start of their source). */
  function filesOf(name: string): number {
    return (doc?.files ?? []).filter((f) => f.path.startsWith(`${name}/`)).length;
  }

  async function makeRulesetNow(): Promise<void> {
    const name = newRuleset.trim();
    rulesetError = name === '';
    if (rulesetError) {
      void tick().then(() => focusFirstInvalid(rulesetForm));
      return;
    }
    sending = 'ruleset';
    try {
      // Emptied only when nothing was typed meanwhile.
      if ((await app.makeRuleset(name)) && newRuleset.trim() === name) newRuleset = '';
    } finally {
      sending = null;
    }
  }

  // Read when the view opens, and again whenever a new snapshot dropped the list (the vault may have changed).
  $effect(() => {
    if (app.rulesets === null) void app.loadRulesets();
  });

  async function add(): Promise<void> {
    const key = newKey.trim();
    keyError = key === '';
    if (keyError) {
      void tick().then(() => focusFirstInvalid(classForm));
      return;
    }
    sending = 'class';
    try {
      if (await app.setClass({ key, class: newClass })) newKey = '';
    } finally {
      sending = null;
    }
  }

  function describe(change: ClassChange | null): string {
    if (!change) return '';
    return 'key' in change ? change.key : t('classes.default');
  }

  // One click is one request: a second one while it is on its way does nothing (a write of another waits for it).
  const makeRuleset = single(makeRulesetNow);
</script>

<section aria-labelledby="src-h">
  <h2 id="src-h">{t('nav.sources')}</h2>
  <p class="muted">{app.web ? app.web.text(app.lang, app.readOnly ? 'page.sources' : 'page.classes') : t('classes.hint')}</p>

  {#if app.classConfirm}
    <dialog role="alertdialog" aria-label={describe(app.classConfirm)} class="confirm" use:modal={() => app.cancelClass()}>
      <p><strong>{shownText(describe(app.classConfirm))}</strong>: {app.classConfirm.class ? t(`class.${app.classConfirm.class}`) : t('classes.none')}</p>
      <p>{t('classes.confirm')}</p>
      <div class="row">
        <button type="button" disabled={app.writing} onclick={() => void app.confirmClass()}>{t('classes.confirm_yes')}</button>
        <button type="button" data-safe onclick={() => app.cancelClass()}>{t('classes.confirm_no')}</button>
      </div>
    </dialog>
  {/if}

  {#if app.archiveAsk !== null}
    <dialog role="alertdialog" aria-label={t('rulesets.archive')} class="confirm" use:modal={() => app.cancelArchive()}>
      <p><strong>{shownText(app.archiveAsk)}</strong>: {t('rulesets.archive_confirm')}</p>
      <div class="row">
        <button type="button" disabled={app.writing} onclick={() => void app.archiveRuleset()}>{t('rulesets.archive_yes')}</button>
        <button type="button" data-safe onclick={() => app.cancelArchive()}>{t('classes.confirm_no')}</button>
      </div>
    </dialog>
  {/if}

  <h3>{t('rulesets.title')}</h3>
  {#if !app.readOnly}<p class="muted">{t('rulesets.hint')}</p>{/if}
  {#if app.rulesets}
    {#if app.rulesets.items.length === 0}
      <p class="muted">{t('rulesets.empty')}</p>
    {:else}
      <table aria-label={t('rulesets.title')}>
        <thead>
          <tr>
            <th scope="col">{t('rulesets.name')}</th>
            <th scope="col">{t('rulesets.files')}</th>
            <th scope="col"><span class="sr">{t('waiver.actions')}</span></th>
          </tr>
        </thead>
        <tbody>
          {#each app.rulesets.items as item (item.folder)}
            <tr id={`ruleset-${item.folder}`} use:contextTarget={selectionTarget(item.name, { rulesets: [item.name] })}>
              <th scope="row"><code translate="no">{shownText(item.name)}</code></th>
              <td>{filesOf(item.name)}</td>
              <td>
                {#if app.readOnly}
                  <!-- nothing to do with it -->
                {:else if item.in_vault}
                  <button type="button" disabled={app.writing} onclick={() => app.askArchive(item.folder)}>{t('rulesets.archive')}</button>
                {:else}
                  <span class="muted">{t('rulesets.outside')}</span>
                {/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}

    {#if !app.readOnly}<form
      class="add"
      bind:this={rulesetForm}
      novalidate
      aria-busy={sending === 'ruleset'}
      onsubmit={(event) => {
        event.preventDefault();
        void makeRuleset();
      }}
    >
      <label data-hint={t('hint.form.rulesets.create_name')}>
        {t('rulesets.create_name')}
        <input
          type="text"
          bind:value={newRuleset}
          autocomplete="off"
          spellcheck="false"
          aria-invalid={rulesetError ? 'true' : undefined}
          aria-describedby={rulesetError ? 'ruleset-name-error' : undefined}
          oninput={() => (rulesetError = false)}
        />
      </label>
      <FieldError id="ruleset-name-error" text={rulesetError ? t('form.required') : null} />
      <div><button type="submit">{sending === 'ruleset' ? t('form.sending') : t('rulesets.create')}</button></div>
    </form>{/if}

    <h4>{t('rulesets.archived')}</h4>
    {#if app.rulesets.archived.length === 0}
      <p class="muted">{t('rulesets.none_archived')}</p>
    {:else}
      <ul class="plain">
        {#each app.rulesets.archived as folder (folder)}
          <li id={`archived-${folder}`}>
            <code translate="no">{shownText(folder)}</code>
            {#if !app.readOnly}
              <button type="button" disabled={app.writing} onclick={() => void app.restoreRuleset(folder)}>{t('rulesets.restore')}</button>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  {/if}

  <!-- The classes decide what may leave the hub and what may be written: a page that only reads has no use for them. -->
  {#if doc && !app.readOnly}
    <h3>{t('classes.keys')}</h3>
    <table aria-label={t('classes.keys')}>
      <thead>
        <tr>
          <th scope="col">{t('classes.key')}</th>
          <th scope="col">{t('classes.class')}</th>
          <th scope="col">{t('classes.files')}</th>
          <th scope="col"><span class="sr">{t('waiver.actions')}</span></th>
        </tr>
      </thead>
      <tbody>
        {#each doc.keys as entry (entry.key)}
          <tr>
            <th scope="row"><code translate="no">{shownText(entry.key)}</code></th>
            <td>
              <select data-hint={t('hint.form.classes.row')} aria-label={`${entry.key}: ${t('classes.class')}`} value={entry.class} onchange={(e) => void change(e.currentTarget, { key: entry.key }, entry.class)}>
                {#each CLASSES as value (value)}<option {value}>{t(classLabel(value))}</option>{/each}
              </select>
            </td>
            <td>{entry.files}</td>
            <td><button type="button" onclick={() => void app.setClass({ key: entry.key, class: null })}>{t('classes.remove')}</button></td>
          </tr>
        {/each}
        <tr>
          <th scope="row">{t('classes.default')}</th>
          <td>
            <select
              aria-label={`${t('classes.default')}: ${t('classes.class')}`}
              data-hint={t('hint.form.classes.default')}
              value={doc.default ?? ''}
              onchange={(e) => void change(e.currentTarget, { default: true }, doc.default ?? '')}
            >
              <option value="">{t('classes.none')}</option>
              {#each CLASSES as value (value)}<option {value}>{t(classLabel(value))}</option>{/each}
            </select>
          </td>
          <td></td>
          <td></td>
        </tr>
      </tbody>
    </table>

    <h3>{t('classes.add')}</h3>
    <form
      class="add"
      bind:this={classForm}
      novalidate
      aria-busy={sending === 'class'}
      onsubmit={(event) => {
        event.preventDefault();
        void add();
      }}
    >
      <label data-hint={t('hint.form.classes.add_key')}>
        {t('classes.add_key')}
        <input
          type="text"
          list="source-starts"
          bind:value={newKey}
          autocomplete="off"
          spellcheck="false"
          aria-invalid={keyError ? 'true' : undefined}
          aria-describedby={keyError ? 'class-key-error' : undefined}
          oninput={() => (keyError = false)}
        />
        <datalist id="source-starts">
          {#each startsOf as start (start)}<option value={start}></option>{/each}
        </datalist>
      </label>
      <FieldError id="class-key-error" text={keyError ? t('form.required') : null} />
      <label data-hint={t('hint.form.classes.class')}>
        {t('classes.class')}
        <select bind:value={newClass}>
          {#each CLASSES as value (value)}<option {value}>{t(classLabel(value))}</option>{/each}
        </select>
      </label>
      <div><button type="submit">{sending === 'class' ? t('form.sending') : t('classes.add')}</button></div>
    </form>

    <h3>{t('classes.unclassified')}</h3>
    {#if doc.unclassified.length === 0}
      <p class="muted">{t('classes.no_files')}</p>
    {:else}
      <ul class="plain">
        {#each doc.unclassified as path (path)}<li><code translate="no">{shownText(path)}</code></li>{/each}
      </ul>
    {/if}
  {/if}
</section>

<style>
  .muted {
    color: var(--muted);
  }
  .confirm {
    border: 1px solid var(--warn);
    border-radius: var(--radius);
    padding: 0.5rem 0.8rem;
    margin: 0.5rem 0;
    background: var(--surface);
  }
  .confirm p {
    margin: 0.2rem 0;
  }
  .row {
    display: flex;
    gap: 0.4rem;
    margin-top: 0.4rem;
  }
  table {
    border-collapse: collapse;
    width: 100%;
    background: var(--surface);
    border: 1px solid var(--line);
  }
  th,
  td {
    padding: 0.3rem 0.6rem;
    overflow-wrap: anywhere;
    border-bottom: 1px solid var(--line);
    text-align: left;
  }
  /* A heading and a word are not broken into letters to make a column narrower. */
  thead th {
    overflow-wrap: break-word;
    color: var(--muted);
    font-size: 0.8rem;
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  form.add {
    display: grid;
    gap: 0.5rem;
    max-width: 30rem;
  }
  label {
    display: grid;
    gap: 0.15rem;
    font-size: 0.85rem;
    color: var(--muted);
  }
  input[type='text'],
  select {
    font: inherit;
    color: var(--text);
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.25rem 0.4rem;
  }
  button {
    background: none;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.15rem 0.6rem;
    min-height: 1.5rem;
    cursor: pointer;
    color: var(--text);
  }
  button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  ul.plain {
    list-style: none;
    padding: 0;
  }

  @media (pointer: coarse) {
    button {
      min-height: 2.75rem;
    }
  }
</style>
