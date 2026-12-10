<script lang="ts">
  // The editor of one rule: severity, title, text and, for a rule whose check is data, check and agent as JSON. It
  // sends only what changed, with the tag of the file the person saw. What a good rule is, is the engine's to say:
  // its refusal is shown as it comes. Saving closes the editor; a conflict leaves it open with what was typed.
  import { tick, untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { single } from '../lib/single';
  import { draftOf, patchOf, unchanged, type Body, type Draft } from '../lib/edit';
  import { translate, type Key } from '../lib/i18n';
  import { warnBeforeUnload } from 'appkit-ui/unsaved';
  import { focusFirstInvalid } from 'appkit-ui/formErrors';
  import FieldError from 'appkit-ui/FieldError.svelte';
  import { moveOp, retireOp, setOp } from '../lib/write';

  let { app, rule, onclose }: { app: App; rule: Body; onclose: () => void } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  const SEVERITIES = ['critical', 'recommended', 'nice-to-have'] as const;
  // The draft starts as the rule is when the editor opens; a rule read again meanwhile does not wipe what was typed.
  let draft = $state<Draft>(untrack(() => draftOf(rule)));
  let problem = $state<Key | null>(null);
  let retiring = $state(false);
  let reason = $state('');
  let replacedBy = $state('');
  let moving = $state(false);
  let moveTo = $state('');
  // What is wrong with a field of the move and retire forms, told beside it when the form is sent.
  let moveError = $state<Key | null>(null);
  let replacedError = $state(false);
  let moveBox: HTMLElement | undefined = $state();
  let retireBox: HTMLElement | undefined = $state();
  let moveWhere = $state<'after' | 'before'>('after');
  const dirty = $derived(!unchanged(rule, draft));
  let sending = $state(false);
  // A change typed and not yet saved is lost with the tab: the browser asks first.
  $effect(() => {
    if (dirty) return warnBeforeUnload();
  });

  async function saveNow(): Promise<void> {
    // Sent without a change it says so; the button is not locked (a locked button leaves the person guessing why).
    if (!dirty) {
      problem = 'edit.unchanged';
      return;
    }
    const result = patchOf(rule, draft);
    if (!result.ok) {
      problem = result.reason === 'json' ? 'edit.bad_json' : 'edit.bad_title';
      return;
    }
    problem = null;
    sending = true;
    const id = rule.id;
    // The tag of the rule as the page has it once a write on its way is done; nothing when the editor shows another rule.
    const outcome = await app
      .write(() => (rule.id === id ? [setOp(id, result.patch, rule.etag)] : null))
      .finally(() => (sending = false));
    if (outcome && outcome.saved > 0 && outcome.conflicts.length === 0 && outcome.failures.length === 0) onclose();
  }

  async function moveNow(): Promise<void> {
    const target = moveTo.trim();
    // The engine refuses a rule put next to itself; told here, at the field, in the same case-blind way as retire.
    moveError = target === '' ? 'form.required' : target.toUpperCase() === rule.id.toUpperCase() ? 'move.self' : null;
    if (moveError) {
      void tick().then(() => focusFirstInvalid(moveBox));
      return;
    }
    const op = moveOp(rule.id, moveWhere === 'after' ? { after: target } : { before: target });
    const outcome = await app.write(() => [op]);
    if (outcome && outcome.saved > 0 && outcome.conflicts.length === 0 && outcome.failures.length === 0) onclose();
  }

  async function retireNow(): Promise<void> {
    // A reason is optional (the engine asks for none); a rule cannot be replaced by itself.
    replacedError = replacedBy.trim().toUpperCase() === rule.id.toUpperCase();
    if (replacedError) {
      void tick().then(() => focusFirstInvalid(retireBox));
      return;
    }
    const id = rule.id;
    const fields = { replaced_by: replacedBy.trim(), reason: reason.trim() };
    const outcome = await app.write(() => (rule.id === id ? [retireOp(id, rule.etag, fields)] : null));
    if (outcome && outcome.saved > 0 && outcome.conflicts.length === 0 && outcome.failures.length === 0) onclose();
  }

  // One click is one request: a second one while it is on its way does nothing (a write of another waits for it).
  const save = single(saveNow);
  const move = single(moveNow);
  const retire = single(retireNow);
</script>

<form
  class="editor"
  aria-label={t('edit.label')}
  aria-busy={sending}
  oninput={() => (problem = null)}
  onsubmit={(event) => {
    event.preventDefault();
    void save();
  }}
>
  <label data-hint={t('hint.form.edit.severity')}>
    {t('edit.severity')}
    <select bind:value={draft.severity}>
      {#each SEVERITIES as severity (severity)}
        <option value={severity}>{t(`severity.${severity}`)}</option>
      {/each}
    </select>
  </label>
  <label data-hint={t('hint.form.edit.title')}>
    {t('edit.title')}
    <input type="text" bind:value={draft.title} />
  </label>
  <label data-hint={t('hint.form.edit.text')}>
    {t('edit.text')}
    <textarea rows="8" bind:value={draft.text}></textarea>
  </label>
  {#if rule.editable}
    <label data-hint={t('hint.form.edit.check')}>
      {t('edit.check')}
      <textarea rows="4" class="mono" spellcheck="false" bind:value={draft.check}></textarea>
    </label>
    <label data-hint={t('hint.form.edit.agent')}>
      {t('edit.agent')}
      <textarea rows="3" class="mono" spellcheck="false" bind:value={draft.agent}></textarea>
    </label>
    <p class="muted">{t('edit.data_hint')}</p>
  {:else}
    <p class="note">{t('detail.not_editable')}</p>
  {/if}
  {#if problem}<p role="alert" class="bad">{t(problem)}</p>{/if}
  <div class="row">
    <button type="submit">{sending ? t('form.sending') : t('edit.save')}</button>
    <button type="button" onclick={onclose}>{t('edit.cancel')}</button>
    <button type="button" class="push" onclick={() => (moving = !moving)} aria-expanded={moving}>{t('move.open')}</button>
    <button type="button" onclick={() => (retiring = !retiring)} aria-expanded={retiring}>{t('retire.open')}</button>
  </div>
</form>

{#if moving}
  <div class="retire" bind:this={moveBox}>
    <p class="muted">{t('move.hint')}</p>
    <label data-hint={t('hint.form.move.where')}>
      <select bind:value={moveWhere} aria-label={t('move.open')}>
        <option value="after">{t('move.after')}</option>
        <option value="before">{t('move.before')}</option>
      </select>
    </label>
    <label data-hint={t('hint.form.move.target')}>
      {t('move.target')}
      <input
        type="text"
        spellcheck="false"
        bind:value={moveTo}
        aria-invalid={moveError ? 'true' : undefined}
        aria-describedby={moveError ? 'move-target-error' : undefined}
        oninput={() => (moveError = null)}
      />
    </label>
    <FieldError id="move-target-error" text={moveError ? t(moveError) : null} />
    <button type="button" disabled={app.writing} onclick={() => void move()}>{t('move.confirm')}</button>
  </div>
{/if}

{#if retiring}
  <div class="retire" bind:this={retireBox}>
    <p class="muted">{t('retire.hint')}</p>
    <label data-hint={t('hint.form.retire.reason')}>
      {t('retire.reason')}
      <input type="text" bind:value={reason} />
    </label>
    <label data-hint={t('hint.form.retire.replaced_by')}>
      {t('retire.replaced_by')}
      <input
        type="text"
        spellcheck="false"
        bind:value={replacedBy}
        aria-invalid={replacedError ? 'true' : undefined}
        aria-describedby={replacedError ? 'retire-replaced-error' : undefined}
        oninput={() => (replacedError = false)}
      />
    </label>
    <FieldError id="retire-replaced-error" text={replacedError ? t('retire.self') : null} />
    <button type="button" disabled={app.writing} onclick={() => void retire()}>{t('retire.confirm')}</button>
  </div>
{/if}

<style>
  .editor,
  .retire {
    display: grid;
    gap: 0.5rem;
    margin: 0.5rem 0;
  }
  label {
    display: grid;
    gap: 0.15rem;
    font-size: 0.85rem;
    color: var(--muted);
  }
  input,
  select,
  textarea {
    font: inherit;
    color: var(--text);
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.25rem 0.4rem;
  }
  .mono {
    font-family: var(--mono);
  }
  .row {
    display: flex;
    gap: 0.4rem;
    flex-wrap: wrap;
  }
  .push {
    margin-left: auto;
  }
  button {
    background: none;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.15rem 0.6rem;
    min-height: 1.5rem;
    cursor: pointer;
  }
  button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .bad {
    color: var(--bad);
  }

  @media (pointer: coarse) {
    button {
      min-height: 2.75rem;
    }
  }
</style>
