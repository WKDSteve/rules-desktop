// The views that are not needed at the start: each comes with its first opening (tools/check-start-size.py). One that came
// stays, so that opening it again draws it at once, at the place it was left.

import type { Component } from 'svelte';
import type { App, View } from './app.svelte';

export type ViewComponent = Component<{ app: App }>;

const LOADERS = {
  views: () => import('../views/ViewsView.svelte'),
  coverage: () => import('../views/Coverage.svelte'),
  waivers: () => import('../views/Waivers.svelte'),
  sources: () => import('../views/Sources.svelte'),
} satisfies Partial<Record<View, () => Promise<{ default: ViewComponent }>>>;

export type LateView = keyof typeof LOADERS;
export const isLate = (view: View): view is LateView => Object.hasOwn(LOADERS, view);

export class LateViews {
  #loaded = $state.raw<Partial<Record<LateView, ViewComponent>>>({});
  /** The view that did not come: the hub was stopped or replaced since the page came. */
  failed = $state<LateView | null>(null);

  constructor(private readonly loaders: Record<LateView, () => Promise<{ default: ViewComponent }>> = LOADERS) {}

  get(view: LateView): ViewComponent | null {
    return this.#loaded[view] ?? null;
  }

  /** Asked again after a failure, each time the view is opened. */
  async load(view: LateView): Promise<void> {
    if (this.#loaded[view]) return;
    this.failed = null;
    try {
      const { default: component } = await this.loaders[view]();
      this.#loaded = { ...this.#loaded, [view]: component };
    } catch {
      this.failed = view;
    }
  }
}
