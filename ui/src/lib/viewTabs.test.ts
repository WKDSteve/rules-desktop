import { describe, expect, it } from 'vitest';
import { VIEWS } from './app.svelte';
import { VIEW_GROUPS, viewTab } from './viewTabs';

describe('the tab View', () => {
  it('names every view of the page once: a new view cannot be forgotten in the menu', () => {
    const named = VIEW_GROUPS.flatMap((g) => g.views.map((v) => v.id));
    expect(named.toSorted()).toEqual([...VIEWS].toSorted());
  });

  it('shows the daily views flat under a heading and the ones that check as a submenu', () => {
    expect(viewTab()).toEqual([
      { kind: 'section', group: 'daily' },
      { kind: 'view', id: 'overview', disabled: false },
      { kind: 'view', id: 'families', disabled: false },
      { kind: 'view', id: 'rules', disabled: false },
      { kind: 'view', id: 'views', disabled: false },
      {
        kind: 'submenu',
        group: 'check',
        views: [
          { id: 'coverage', disabled: false },
          { id: 'waivers', disabled: false },
          { id: 'sources', disabled: false },
        ],
      },
    ]);
  });

  it('makes a submenu with one view a plain entry, and leaves an empty group out', () => {
    expect(viewTab([{ id: 'check', form: 'submenu', views: [{ id: 'sources' }] }])).toEqual([{ kind: 'view', id: 'sources', disabled: false }]);
    expect(viewTab([{ id: 'check', form: 'submenu', views: [] }])).toEqual([]);
  });
});
