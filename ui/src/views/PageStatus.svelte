<script lang="ts">
  // The status bar of the page, in the kit's bar: the vault, the connection, a page that only reads, what does not add up,
  // and the keys. What changes under the person's hands is told once (`say`).
  import type { StatusField } from 'appkit-ui/shell';
  import StatusBar from 'appkit-ui/StatusBar.svelte';
  import type { App } from '../lib/app.svelte';
  import { findingsOf } from '../lib/findings';
  import { translate, type Key } from '../lib/i18n';

  let { app }: { app: App } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  const TONES = { live: 'ok', reconnecting: 'busy', offline: 'error' } as const;
  const findings = $derived(findingsOf(app.snapshot, app.sources).count);
  const said = $derived(t(`connection.${app.connection}`));

  const fields = $derived<StatusField[]>([
    ...(app.vaultName === null ? [] : [{ id: 'vault', label: t('status.vault'), text: app.vaultName }]),
    {
      id: 'connection',
      label: t('status.connection'),
      text: said,
      tone: TONES[app.connection],
      ...(app.connection === 'offline' ? { say: `${t('status.connection')}: ${said}` } : {}),
    },
    ...(app.web?.readOnly
      ? [{ id: 'readonly', label: t('status.write'), text: app.web.text(app.lang, 'page.read_only'), tone: 'warn' as const }]
      : []),
    ...(findings === 0
      ? []
      : [
          {
            id: 'findings',
            label: t('overview.findings'),
            text: t(findings === 1 ? 'status.findings_one' : 'status.findings', { n: findings }),
            tone: 'warn' as const,
            hint: t('hint.status.findings'),
            onselect: () => app.setView('overview'),
          },
        ]),
    { id: 'keys', label: t('menu.help'), text: t('status.keys'), popover: keys, end: true },
  ]);
</script>

{#snippet keys()}
  <p>{t('help.keys')}</p>
  <p>{t('help.f6')}</p>
{/snippet}

<StatusBar {fields} />

<style>
  p {
    max-inline-size: 26rem;
    margin: 0.15rem 0;
  }
</style>
