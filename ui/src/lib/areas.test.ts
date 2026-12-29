import { describe, expect, it } from 'vitest';
import { VIEWS } from './app.svelte';
import { AREAS, areaOf } from './areas';

describe('the areas of the rail', () => {
  it('hold every view of the page once, in its order: a new view cannot be left without a tab', () => {
    expect(AREAS.flatMap((area) => area.views)).toEqual([...VIEWS]);
  });

  it('say of each view the area whose tab it is', () => {
    for (const area of AREAS) for (const view of area.views) expect(areaOf(view), view).toBe(area.id);
  });
});
