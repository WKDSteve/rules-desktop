<script lang="ts">
  // The buttons of a rule's detail that put a file beside it: a file from this computer, a video, an image (a file, or
  // a picture of the screen). Whatever is taken goes through the hub's upload to the engine, which puts it below
  // `assets/` of the rule set (`videos/`, `images/`, `screenshots/`) and never replaces a file. The same buttons as in
  // tasks-desktop, without what needs the camera: its entries stay in the choice and say why they cannot be chosen.
  import ChoiceMenu, { type Choice } from 'appkit-ui/ChoiceMenu.svelte';
  import type { App } from '../lib/app.svelte';
  import { cancelled, captureName, mediaEnv, screenPicture, screenshotBlocked, type AssetKind, type MediaEnv } from '../lib/capture';
  import { translate, type Key } from '../lib/i18n';

  let { app, id, env = mediaEnv() }: { app: App; id: string; env?: MediaEnv } = $props();

  const t = (key: Key, params: Record<string, string> = {}) => translate(app.lang, key, params);
  const busy = $derived(app.writing || app.uploading !== null);
  const noScreen = $derived(screenshotBlocked(env));

  let filePicker: HTMLInputElement | undefined = $state();
  let videoPicker: HTMLInputElement | undefined = $state();
  let imagePicker: HTMLInputElement | undefined = $state();

  function picked(input: HTMLInputElement, kind?: AssetKind): void {
    const file = input.files?.[0];
    input.value = '';
    if (file) void app.attachFile(id, file, kind);
  }

  async function screenshot(): Promise<void> {
    const rule = id;
    try {
      const picture = await screenPicture(env.devices as MediaDevices);
      await app.attachFile(rule, new File([picture], captureName(new Date()), { type: 'image/png' }), 'screenshot');
    } catch (error) {
      if (!cancelled(error)) app.notice = { key: 'attach.screenshot_failed' };
    }
  }

  const videoChoices = $derived<Choice[]>([
    { id: 'video-upload', label: t('attach.upload'), onselect: () => videoPicker?.click() },
    { id: 'video-record', label: t('attach.record'), reason: t('attach.no_camera'), onselect: () => undefined },
  ]);
  const imageChoices = $derived<Choice[]>([
    { id: 'image-upload', label: t('attach.upload'), onselect: () => imagePicker?.click() },
    { id: 'image-photo', label: t('attach.photo'), reason: t('attach.no_camera'), onselect: () => undefined },
    {
      id: 'image-screenshot',
      label: t('attach.screenshot'),
      ...(noScreen !== null ? { reason: t(`attach.blocked.${noScreen}`) } : {}),
      onselect: () => void screenshot(),
    },
  ]);

  /** An entry that cannot be chosen was pressed: its reason is told where every message of the page is. */
  function toldWhy(choice: Choice): void {
    app.notice = { key: choice.id === 'image-screenshot' && noScreen !== null ? `attach.blocked.${noScreen}` : 'attach.no_camera' };
  }
</script>

<div class="attach" data-attach>
  <button type="button" disabled={busy} onclick={() => filePicker?.click()}>{t('attach.file')}</button>
  <ChoiceMenu name="video" label={t('attach.video')} choices={videoChoices} disabled={busy} onblocked={toldWhy} />
  <ChoiceMenu name="image" label={t('attach.image')} choices={imageChoices} disabled={busy} onblocked={toldWhy} />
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
  /* As the choices beside it (`ChoiceMenu` of the kit). */
  .attach > button {
    padding: 0.4rem 0.8rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    color: var(--text);
    background: var(--surface-2);
    cursor: pointer;
  }
  .muted {
    color: var(--muted);
  }

  /* A finger needs more than a pointer. */
  @media (pointer: coarse) {
    .attach > button {
      min-height: 2.75rem;
    }
  }
</style>
