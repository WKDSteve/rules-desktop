<script lang="ts">
  // The buttons of a rule's detail that put a file beside it: a file from this computer, a video, an image (a file, or
  // a picture of the screen). Whatever is taken goes through the hub's upload to the engine, which puts it below
  // `assets/` of the rule set (`videos/`, `images/`, `screenshots/`) and never replaces a file. The same buttons as in
  // tasks-desktop, without what needs the camera: its entries stay in the choice and say why they cannot be chosen.
  import type { App } from '../lib/app.svelte';
  import { cancelled, captureName, mediaEnv, screenFrame, screenshotBlocked, type AssetKind, type MediaEnv } from '../lib/capture';
  import { translate, type Key } from '../lib/i18n';

  let { app, id, env = mediaEnv() }: { app: App; id: string; env?: MediaEnv } = $props();

  const t = (key: Key, params: Record<string, string> = {}) => translate(app.lang, key, params);
  const busy = $derived(app.writing || app.uploading !== null);
  const noScreen = $derived(screenshotBlocked(env));

  let filePicker: HTMLInputElement | undefined = $state();
  let videoPicker: HTMLInputElement | undefined = $state();
  let imagePicker: HTMLInputElement | undefined = $state();
  let menus: HTMLElement | undefined = $state();

  function picked(input: HTMLInputElement, kind?: AssetKind): void {
    const file = input.files?.[0];
    input.value = '';
    if (file) void app.attachFile(id, file, kind);
  }

  function closeMenus(): void {
    for (const open of menus?.querySelectorAll('details[open]') ?? []) open.removeAttribute('open');
  }

  /** An entry of a choice was pressed: the choice closes, the focus goes back to its button, then it runs. */
  function choose(event: MouseEvent, run: () => void): void {
    const summary = (event.currentTarget as HTMLElement).closest('details')?.querySelector('summary');
    closeMenus();
    summary?.focus();
    run();
  }

  async function screenshot(): Promise<void> {
    if (noScreen !== null) {
      app.notice = { key: `attach.blocked.${noScreen}` };
      return;
    }
    const rule = id;
    try {
      const picture = await screenFrame(env.devices as MediaDevices);
      await app.attachFile(rule, new File([picture], captureName(new Date()), { type: 'image/png' }), 'screenshot');
    } catch (error) {
      if (!cancelled(error)) app.notice = { key: 'attach.screenshot_failed' };
    }
  }

  /** One choice at a time: the one that opens closes the other. */
  function onlyOne(event: Event): void {
    const opened = event.currentTarget as HTMLDetailsElement;
    if (!opened.open) return;
    for (const other of menus?.querySelectorAll('details[open]') ?? []) if (other !== opened) other.removeAttribute('open');
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || !menus?.querySelector('details[open]')) return;
    const summary = menus.querySelector<HTMLElement>('details[open] summary');
    event.preventDefault();
    event.stopPropagation();
    closeMenus();
    summary?.focus();
  }
  function outside(event: Event): void {
    for (const open of menus?.querySelectorAll('details[open]') ?? []) {
      if (event.target instanceof Node && !open.contains(event.target)) open.removeAttribute('open');
    }
  }
</script>

<svelte:document onpointerdown={outside} onfocusin={outside} />

<!-- svelte-ignore a11y_no_static_element_interactions: the keys of the buttons inside come up to here -->
<div class="attach" data-attach bind:this={menus} {onkeydown}>
  <button type="button" disabled={busy} onclick={() => filePicker?.click()}>{t('attach.file')}</button>
  <details ontoggle={onlyOne}>
    <summary aria-disabled={busy ? 'true' : undefined}>{t('attach.video')}</summary>
    <div class="menu" role="group" aria-label={t('attach.video')}>
      <button type="button" disabled={busy} onclick={(e) => choose(e, () => videoPicker?.click())}>{t('attach.upload')}</button>
      <button type="button" aria-disabled="true" onclick={() => (app.notice = { key: 'attach.no_camera' })}>
        <span>{t('attach.record')}</span><small>{t('attach.no_camera')}</small>
      </button>
    </div>
  </details>
  <details ontoggle={onlyOne}>
    <summary aria-disabled={busy ? 'true' : undefined}>{t('attach.image')}</summary>
    <div class="menu" role="group" aria-label={t('attach.image')}>
      <button type="button" disabled={busy} onclick={(e) => choose(e, () => imagePicker?.click())}>{t('attach.upload')}</button>
      <button type="button" aria-disabled="true" onclick={() => (app.notice = { key: 'attach.no_camera' })}>
        <span>{t('attach.photo')}</span><small>{t('attach.no_camera')}</small>
      </button>
      <button
        type="button"
        data-attach-screenshot
        disabled={busy}
        aria-disabled={noScreen !== null ? 'true' : undefined}
        onclick={(e) => choose(e, () => void screenshot())}
      >
        <span>{t('attach.screenshot')}</span>{#if noScreen !== null}<small>{t(`attach.blocked.${noScreen}`)}</small>{/if}
      </button>
    </div>
  </details>
  <input bind:this={filePicker} type="file" hidden data-attach-input="file" onchange={(e) => picked(e.currentTarget)} />
  <input bind:this={videoPicker} type="file" hidden accept="video/*" data-attach-input="video" onchange={(e) => picked(e.currentTarget, 'video')} />
  <input bind:this={imagePicker} type="file" hidden accept="image/*" data-attach-input="image" onchange={(e) => picked(e.currentTarget, 'image')} />
  {#if app.uploading === id}<span role="status" class="muted">{t('attach.sending')}</span>{/if}
</div>

<style>
  .attach {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    margin-block: 0.5rem;
  }
  details {
    position: relative;
  }
  /* As the buttons of the detail beside them (their style does not reach into this component). */
  .attach > button,
  summary {
    background: none;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.15rem 0.6rem;
    min-height: 1.5rem;
    cursor: pointer;
  }
  summary[aria-disabled='true'] {
    pointer-events: none;
    opacity: 0.6;
  }
  .menu {
    position: absolute;
    z-index: 5;
    inset-block-start: calc(100% + 4px);
    inset-inline-start: 0;
    display: grid;
    min-inline-size: 14rem;
    padding: 0.25rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface);
  }
  .menu button {
    display: grid;
    text-align: start;
    border: 0;
    background: none;
  }
  .menu button[aria-disabled='true'] span {
    opacity: 0.6;
  }
  small,
  .muted {
    color: var(--muted);
  }

  /* A finger needs more than a pointer: the buttons, the two choices and their entries. */
  @media (pointer: coarse) {
    button,
    summary {
      min-height: 2.75rem;
    }
    /* a summary stays a list item (its marker); the padding keeps its word in the middle of the taller box */
    summary {
      padding-block: 0.7rem;
    }
  }
</style>
