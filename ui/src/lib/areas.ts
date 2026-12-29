// The areas of the app, the entries of the rail (appkit-ui/shell): what one reads and writes every day, and what judges
// or feeds the rules. The views of an area are its tabs. An address names a view only; its area follows from it.

import type { View } from './app.svelte';

export type AreaId = 'rules' | 'check';

export const AREAS: readonly { id: AreaId; views: readonly View[] }[] = [
  { id: 'rules', views: ['overview', 'families', 'rules', 'views'] },
  { id: 'check', views: ['coverage', 'waivers', 'sources'] },
];

export const areaOf = (view: View): AreaId => (AREAS[1]!.views.includes(view) ? 'check' : 'rules');
