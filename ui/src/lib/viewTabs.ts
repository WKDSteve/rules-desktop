// The tab "View" of the menu bar: the views of the page in groups, after the pattern of the family (tasks-desktop,
// decisions D1 to D4 of the concept of the menu). The groups are data for the kit's `viewMenu`: a group changes from a
// section to a submenu (or back) by one word here. The tab holds views only; what is no view (the language, the
// colours, how the page behaves) is in the tab Options. The row of links under the bar, the addresses and the keys keep
// the order of `VIEWS`.

import { viewMenu, type ViewGroup, type ViewMenuEntry } from 'appkit-ui/viewTabMenu';
import type { View } from './app.svelte';

export type ViewGroupId = 'daily' | 'check';

/** What one reads and writes every day stands flat, what judges or feeds the rules is a submenu. */
export const VIEW_GROUPS: readonly ViewGroup<View, never, ViewGroupId>[] = [
  { id: 'daily', form: 'section', views: [{ id: 'overview' }, { id: 'families' }, { id: 'rules' }, { id: 'views' }] },
  { id: 'check', form: 'submenu', views: [{ id: 'coverage' }, { id: 'waivers' }, { id: 'sources' }] },
];

/** The entries of the tab. Every view is always offered here: none depends on the engine or the variant. */
export const viewTab = (groups: typeof VIEW_GROUPS = VIEW_GROUPS): ViewMenuEntry<View, ViewGroupId>[] =>
  viewMenu({ can: () => true }, groups);
