<script lang="ts">
  // The window "Versions" (Help menu): the panel of the kit in a modal dialog. It comes with the first opening
  // (lib/docs.ts `loadVersions`), so a page that never asks does not carry it.
  import { closeOnBackdrop } from 'appkit-ui/backdrop';
  import VersionsPanel from 'appkit-ui/VersionsPanel.svelte';
  import type { Versions, VersionsLabels } from 'appkit-ui/versions';

  let {
    open,
    versions,
    labels,
    close,
    onclose,
  }: { open: boolean; versions: Versions; labels: VersionsLabels; close: string; onclose: () => void } = $props();

  let dialog = $state<HTMLDialogElement>();
  $effect(() => {
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  });
</script>

<dialog bind:this={dialog} class="versions" aria-labelledby="versions-title" use:closeOnBackdrop={{ closeable: () => true }} {onclose}>
  <VersionsPanel {versions} {labels} id="versions-title" />
  <form method="dialog" novalidate><button>{close}</button></form>
</dialog>

<style>
  .versions {
    inline-size: min(40rem, calc(100vw - 2rem));
    max-block-size: calc(100dvh - 2rem);
    overflow: auto;
  }
  form {
    display: flex;
    justify-content: flex-end;
    margin-block-start: 0.75rem;
  }
</style>
