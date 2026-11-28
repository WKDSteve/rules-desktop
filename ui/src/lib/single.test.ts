import { describe, expect, it } from 'vitest';
import { single } from './single';

/** A call that stays on its way until `release` is called. */
function gate(): { calls: string[]; run: (what: string) => Promise<void>; release: () => void } {
  const calls: string[] = [];
  let open: () => void = () => undefined;
  const wait = new Promise<void>((resolve) => (open = resolve));
  return {
    calls,
    run: async (what: string) => {
      calls.push(what);
      await wait;
    },
    release: () => open(),
  };
}

describe('single', () => {
  it('a second call while the first with the same arguments is on its way does nothing', async () => {
    const g = gate();
    const make = single(g.run);
    const first = make('view');
    const second = make('view');
    g.release();
    await Promise.all([first, second]);
    expect(g.calls).toEqual(['view']);
  });

  it('a call for something else is not held back', async () => {
    const g = gate();
    const remove = single(g.run);
    const a = remove('WAIVE-1');
    const b = remove('WAIVE-2');
    g.release();
    await Promise.all([a, b]);
    expect(g.calls).toEqual(['WAIVE-1', 'WAIVE-2']);
  });

  it('can be called again once the call is done, also after it failed', async () => {
    const calls: number[] = [];
    const fail = single(async (n: number) => {
      calls.push(n);
      throw new Error('refused');
    });
    await expect(fail(1)).rejects.toThrow('refused');
    await expect(fail(1)).rejects.toThrow('refused');
    expect(calls).toEqual([1, 1]);
  });
});
