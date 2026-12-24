// The state of the app in the web variant while it only reads: nothing that writes is offered, and a write asked for all
// the same (a key, a pasted intent) reaches no hub and is told.

import { buildContextMenu } from 'appkit-ui/contextmenu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App, TOKEN_KEY, type WebPage } from './app.svelte';
import { createContextRegistry, ruleTarget } from './context';
import { paletteActions } from './paletteActions';
import { FakeHub, TOKEN, testEnv } from './testhub';
import { reinstateOp } from './write';

const READ_ONLY: WebPage = { chooseFolder: () => {}, readOnly: true, text: (_lang, key) => key };

let running: App | null = null;
afterEach(() => running?.stop());

async function started(web?: WebPage) {
  const fake = new FakeHub();
  const { env, session } = testEnv(fake);
  session.setItem(TOKEN_KEY, TOKEN);
  const app = new App(web ? { ...env, web } : env);
  running = app;
  await app.start(null);
  await vi.waitFor(() => expect(app.phase).toBe('ready'));
  await vi.waitFor(() => expect(app.sources).not.toBeNull());
  return { app, fake };
}
const menu = (app: App) => buildContextMenu(createContextRegistry(app), [ruleTarget('DEP-01')]).flatMap((i) => (i.kind === 'action' ? [i.label] : []));

describe('a page that only reads', () => {
  it('sends no write and says so', async () => {
    const { app, fake } = await started(READ_ONLY);
    const asks: [string, () => Promise<unknown> | void][] = [
      ['ops', () => app.write(() => [reinstateOp('DEP-01')])],
      ['class', () => app.setClass({ key: 'alpha', class: 'public' })],
      ['rule set', () => app.makeRuleset('gamma')],
      ['new rule', () => app.openNewRule()],
    ];
    for (const [what, ask] of asks) {
      app.notice = null;
      await ask();
      expect(app.notice, what).toEqual({ key: 'write.read_only' });
    }
    expect(app.newRuleOpen).toBe(false);
    expect(fake.opsRequests).toEqual([]);
    expect(fake.classRequests).toEqual([]);
  });

  it('marks no rule, and offers neither a new rule nor an editor', async () => {
    const { app } = await started(READ_ONLY);
    expect(app.rules.some((r) => app.canWrite(r))).toBe(false);
    expect(paletteActions(app).map((a) => a.key)).not.toContain('rule.new');
    expect(menu(app)).toEqual(['Open details', 'Copy the id']);
  });
});

it('a page of the hub writes as before', async () => {
  const { app, fake } = await started();
  expect(app.readOnly).toBe(false);
  expect(app.web).toBeNull();
  expect(app.rules.some((r) => app.canWrite(r))).toBe(true);
  await app.write(() => [reinstateOp('DEP-01')]);
  expect(fake.opsRequests).toHaveLength(1);
});
