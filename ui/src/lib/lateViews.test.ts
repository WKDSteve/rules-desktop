import { describe, expect, it, vi } from 'vitest';
import { isLate, LateViews, type ViewComponent } from './lateViews.svelte';

const component = (() => ({})) as unknown as ViewComponent;
const never = () => Promise.reject(new Error('gone'));

describe('the views that come with their first opening', () => {
  it('are not the ones of the start', () => {
    expect((['overview', 'families', 'rules'] as const).filter(isLate)).toEqual([]);
    expect(isLate('views')).toBe(true);
  });

  it('are loaded once and stay', async () => {
    const waivers = vi.fn(async () => ({ default: component }));
    const late = new LateViews({ views: never, coverage: never, sources: never, waivers });
    expect(late.get('waivers')).toBeNull();
    await late.load('waivers');
    await late.load('waivers');
    expect(late.get('waivers')).toBe(component);
    expect(waivers).toHaveBeenCalledOnce();
  });

  it('say when one does not come, and ask again the next time', async () => {
    let there = false;
    const views = () => (there ? Promise.resolve({ default: component }) : never());
    const late = new LateViews({ views, coverage: never, sources: never, waivers: never });
    await late.load('views');
    expect(late.failed).toBe('views');
    there = true;
    await late.load('views');
    expect(late.failed).toBeNull();
    expect(late.get('views')).toBe(component);
  });
});
