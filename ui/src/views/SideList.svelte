<script lang="ts" module>
  export interface SideEntry {
    id: string;
    label: string;
    count?: string;
    /** This one is shown now. */
    current: boolean;
  }
</script>

<script lang="ts">
  // One section of the side bar: a list of things to go to, each with its count.
  let { entries, empty, onselect }: { entries: readonly SideEntry[]; empty: string; onselect: (id: string) => void } = $props();
</script>

{#if entries.length === 0}
  <p>{empty}</p>
{:else}
  <ul>
    {#each entries as entry (entry.id)}
      <li>
        <button type="button" aria-current={entry.current ? 'true' : undefined} onclick={() => onselect(entry.id)}>
          <span class="name">{entry.label}</span>
          {#if entry.count !== undefined}<span class="count">{entry.count}</span>{/if}
        </button>
      </li>
    {/each}
  </ul>
{/if}

<style>
  ul {
    margin: 0 0 0.5rem;
    padding: 0 0.35rem;
    list-style: none;
  }
  p {
    margin: 0 0.75rem 0.5rem;
    color: var(--muted);
    font-size: 0.85rem;
  }
  button {
    display: flex;
    gap: 0.5rem;
    inline-size: 100%;
    min-block-size: 28px;
    align-items: center;
    padding: 0.15rem 0.5rem;
    background: none;
    color: var(--text);
    border: 0;
    border-radius: var(--radius);
    text-align: start;
    cursor: pointer;
  }
  button:hover {
    background: var(--surface-2);
  }
  button:focus-visible {
    outline-offset: -2px;
  }
  button[aria-current] {
    background: var(--accent-soft);
    font-weight: 600;
    box-shadow: inset 3px 0 0 var(--accent);
  }
  .name {
    flex: 1;
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }
  .count {
    color: var(--muted);
    font-weight: 400;
    font-size: 0.85rem;
    font-variant-numeric: tabular-nums;
  }
  @media (pointer: coarse) {
    button {
      min-block-size: 44px;
    }
  }
</style>
