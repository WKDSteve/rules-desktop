// The hub of the web variant against a scripted engine: the checks, the statuses and the documents are those of the Rust
// hub (`crates/rules-hub/src/{routes,write,live,answer}.rs`; the cases of its tests are taken over). What the real engine
// answers through it is `web/engine.test.mjs`.

import type { CallResult } from 'appkit-web/lua-vm';
import { describe, expect, it } from 'vitest';
import { ApiError, Hub } from '../lib/api';
import { errorDoc, goldenText, groupingsDoc, rulesetsDoc, snapshotDoc, viewsDoc } from '../lib/fixtures';
import { SourcePolicy, type Class } from './classes';
import { createWebHub, familyOf, ruleId, SESSION, type HubDeps, type Method, type WriteOutcome } from './hub';
import type { Hit } from './search';

type Answer = string | CallResult | (() => string | CallResult | Promise<string | CallResult>);

const refusal = (code: string, message = 'm', retryable = false): CallResult => ({
  code,
  text: JSON.stringify({ kind: 'rules.error', code, message, retryable }),
});
const bodiesDoc = (texts: Record<string, string>): string =>
  JSON.stringify({ kind: 'rules.bodies', rev: 'r1', items: Object.entries(texts).map(([id, body]) => ({ id, body })) });
const HELLO = JSON.stringify({
  kind: 'rules.hello',
  capabilities: ['ops'],
  engine: { version: '0.1.0', git: 'abc1234', nvim: 'web+Lua5.4', vault: 'C:/Users/someone/vault' },
});

function setup(answers: Partial<Record<Method, Answer>> = {}, deps: Partial<HubDeps> = {}) {
  const calls: [Method, unknown][] = [];
  let rescans = 0;
  const all: Partial<Record<Method, Answer>> = {
    hello: HELLO,
    snapshot: goldenText('snapshot'),
    rule: goldenText('rule'),
    rulesets: JSON.stringify(rulesetsDoc()),
    groupings: JSON.stringify(groupingsDoc()),
    views: JSON.stringify(viewsDoc()),
    ...answers,
  };
  const web = createWebHub({
    call: async (method, request) => {
      calls.push([method, request === null ? null : JSON.parse(request)]);
      const given = all[method];
      const got = typeof given === 'function' ? await given() : given;
      if (got === undefined) throw new Error(`asked ${method}`);
      return typeof got === 'string' ? { text: got, code: null } : got;
    },
    version: '1.2.3',
    policy: () => SourcePolicy.NONE,
    rescan: () => void (rescans += 1),
    ...deps,
  });
  const get = (path: string, init?: RequestInit): Promise<Response> => web.fetch(`/api/rules/${path}`, init);
  const post = (path: string, body: unknown = {}): Promise<Response> =>
    web.fetch(`/api/rules/${path}`, { method: 'POST', body: JSON.stringify(body) });
  const asked = (method: Method): number => calls.filter(([m]) => m === method).length;
  return { web, get, post, calls, asked, rescans: () => rescans };
}

const errorOf = async (r: Response) =>
  ((await r.json()) as { error: { code: string; message: string; retryable?: boolean } }).error;

interface SearchDoc {
  status: string;
  indexed: number;
  partial: boolean;
  total: number;
  hits: Hit[];
}
const find = async (h: ReturnType<typeof setup>, q: string, rest = ''): Promise<SearchDoc> =>
  (await (await h.get(`search?q=${encodeURIComponent(q)}${rest}`)).json()) as SearchDoc;
const marked = (hit: Hit | undefined): string[] => (hit?.snippet.marks ?? []).map(([a, b]) => hit?.snippet.text.slice(a, b) ?? '');

describe('the snapshot', () => {
  it('is passed on as the engine wrote it, asked for once, with its digest as the tag', async () => {
    const h = setup();
    const first = await h.get('snapshot');
    expect(await first.text()).toBe(goldenText('snapshot'));
    const etag = `"${snapshotDoc().digest}"`;
    expect(first.headers.get('ETag')).toBe(etag);
    for (const seen of [etag, `W/${etag}`, '*', `"x", ${etag}`]) {
      const again = await h.get('snapshot', { headers: { 'If-None-Match': seen } });
      expect(again.status, seen).toBe(304);
      expect(await again.text()).toBe('');
    }
    expect((await h.get('snapshot', { headers: { 'If-None-Match': '"other"' } })).status).toBe(200);
    expect(h.asked('snapshot')).toBe(1);
    h.web.notify();
    await h.get('snapshot');
    expect(h.asked('snapshot')).toBe(2);
  });

  it('that failed is told to everyone who waited, and asked for again', async () => {
    let n = 0;
    const h = setup({ snapshot: () => (++n === 1 ? refusal('io', 'no') : goldenText('snapshot')) });
    const both = await Promise.all([h.get('snapshot'), h.get('sources')]);
    for (const r of both) {
      expect(r.status).toBe(502);
      expect((await errorOf(r)).code).toBe('io');
    }
    expect(h.asked('snapshot')).toBe(1);
    expect((await h.get('snapshot')).status).toBe(200);
  });

  it('read before a change is not held after it', async () => {
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let n = 0;
    const changed = JSON.stringify({ ...snapshotDoc(), digest: 'sha256:new' });
    const h = setup({
      snapshot: async () => {
        if (++n > 1) return changed;
        await gate;
        return goldenText('snapshot');
      },
    });
    const old = h.get('snapshot');
    await Promise.resolve();
    h.web.notify();
    release();
    await old;
    expect((await h.get('snapshot')).headers.get('ETag')).toBe('"sha256:new"');
  });

  it('without a list of rules is an engine that failed', async () => {
    for (const text of ['{}', '[]', 'no json', '{"rules":{}}', '{"rules":[{"id":1}]}']) {
      const r = await setup({ snapshot: text }).get('snapshot');
      expect(r.status, text).toBe(502);
      expect((await errorOf(r)).code).toBe('engine_failed');
    }
  });
});

describe('a rule', () => {
  it('is asked for by an id of the held snapshot and by no other', async () => {
    const h = setup();
    expect(await (await h.get('rule?id=DEP-01')).text()).toBe(goldenText('rule'));
    expect(h.calls).toEqual([
      ['snapshot', null],
      ['rule', { params: { id: 'DEP-01' } }],
    ]);
    const r = await h.get('rule?id=NOPE-1');
    expect(r.status).toBe(404);
    expect((await errorOf(r)).code).toBe('not_found');
    expect(h.asked('rule')).toBe(1);
  });

  it('has an id of any short text without control characters', () => {
    for (const [query, id] of [
      ['id=DEP-01', 'DEP-01'],
      ['id=a%2Fb', 'a/b'],
      ['id=x+y', 'x y'],
      ['id=%C3%A4%3A1', '\u00e4:1'],
      ['id=%2B', '+'],
      [`id=${'A'.repeat(100)}`, 'A'.repeat(100)],
    ] as const) {
      expect(ruleId(query), query).toEqual({ id });
    }
    const bad = ['', 'id', 'id=', 'x=1', 'id=a&id=b', 'id=a&x=b', 'id=%', 'id=%4', 'id=%zz', 'id=%0A', 'id=a%00b', 'id=%7F'];
    bad.push('id=%C2%85', 'id=%FF', `id=${'A'.repeat(101)}`, `id=${'%41'.repeat(101)}`, `id=${'%C3%A4'.repeat(51)}`);
    for (const query of bad) expect(typeof ruleId(query), query).toBe('string');
  });
});

describe('the classes', () => {
  it('are those of the policy of the folder at that moment', async () => {
    let policy = SourcePolicy.NONE;
    const h = setup({}, { policy: () => policy });
    const hub = new Hub(h.web.fetch);
    const paths = snapshotDoc().sources.map((s) => s.path);
    expect((await hub.sources()).unclassified).toEqual(paths);
    policy = SourcePolicy.of([['Checklists', 'internal' as Class]]) as SourcePolicy;
    expect((await hub.sources()).unclassified).toEqual([]);
    expect(h.asked('snapshot')).toBe(1);
  });

  it('are not known, rather than none, when the files of the snapshot are broken', async () => {
    for (const sources of [[{ path: 'lua/DEP.md' }], [{ path: 'lua/DEP.md', rules: -1 }], [{ path: 'a', rules: 1 }, 7], 'lua']) {
      const h = setup({ snapshot: JSON.stringify({ rules: [{ id: 'DEP-01' }], sources }) });
      expect((await h.get('sources')).status, JSON.stringify(sources)).toBe(502);
      expect((await h.get('rule?id=DEP-01')).status).toBe(200);
    }
  });
});

describe('a refusal of the engine', () => {
  it('keeps its code and has the status of the hub', async () => {
    const cases: [string, number][] = [
      ['invalid_argument', 400],
      ['unsupported_schema', 400],
      ['not_found', 404],
      ['payload_too_large', 502],
      ['io', 502],
      ['internal', 502],
    ];
    for (const [code, status] of cases) {
      const r = await setup({ views: refusal(code) }).get('views');
      expect(r.status, code).toBe(status);
      expect(await errorOf(r)).toEqual({ code, message: 'm', retryable: false });
    }
  });

  it('is cut to a word and a line', async () => {
    const r = await setup({ views: refusal('../../etc', `one\ntwo\u001b[31m${'x'.repeat(10_000)}`, true) }).get('views');
    expect(r.status).toBe(502);
    const error = await errorOf(r);
    expect(error.code).toBe('engine_failed');
    expect(error.message).toHaveLength(512);
    expect(error.message).not.toMatch(/\p{Cc}/u);
    expect(error.retryable).toBe(true);
  });

  it('or an engine that throws tells no detail', async () => {
    const h = setup({
      views: () => {
        throw new Error('C:/Users/someone/secret');
      },
    });
    const r = await h.get('views');
    expect(r.status).toBe(502);
    expect(await r.text()).not.toContain('someone');
  });
});

describe('next_id', () => {
  it('takes a family of plain characters, or none', async () => {
    expect(familyOf('')).toEqual({ family: null });
    expect(familyOf('family=DEP')).toEqual({ family: 'DEP' });
    for (const bad of ['family', 'family=', 'x=1', 'family=a&family=b', 'family=a%20b', `family=${'A'.repeat(33)}`]) {
      expect(typeof familyOf(bad), bad).toBe('string');
    }
    const h = setup({ next_id: '{"kind":"rules.next_id"}' });
    await h.get('next_id?family=DEP');
    await h.get('next_id');
    expect(h.calls).toEqual([
      ['next_id', { params: { family: 'DEP' } }],
      ['next_id', null],
    ]);
  });
});

describe('what the page is', () => {
  it('hello and about name the app, and of the engine only three words', async () => {
    const h = setup();
    const hub = new Hub(h.web.fetch);
    expect(await hub.hello()).toEqual({
      instance: 'web',
      version: '1.2.3',
      engine: { ready: true, problem: null, capabilities: ['ops'] },
    });
    expect(await (await h.get('about')).text()).not.toContain('someone');
    expect(await hub.about()).toEqual({
      app: 'rules-desktop',
      version: '1.2.3',
      engine: { version: '0.1.0', git: 'abc1234', nvim: 'web+Lua5.4' },
      engineProblem: null,
      vault: null,
    });
  });

  it('says so when the engine does not answer, or not by the contract', async () => {
    for (const [answer, problem] of [
      [refusal('internal'), 'engine_failed'],
      ['{"kind":"rules.hello"}', 'engine_protocol'],
    ] as const) {
      const hub = new Hub(setup({ hello: answer }).web.fetch);
      expect((await hub.hello()).engine).toEqual({ ready: false, problem, capabilities: null });
      expect(await hub.about()).toMatchObject({ engine: null, engineProblem: problem });
    }
  });

  it('has no editor, no login entry, no project and no other app, as a hub without them', async () => {
    const h = setup();
    const hub = new Hub(h.web.fetch);
    expect(await hub.exchange('any')).toBe(SESSION);
    expect(await hub.autostart()).toBeNull();
    expect(await hub.familyPort('tasks-desktop')).toBeNull();
    await expect(hub.open('DEP-01')).rejects.toMatchObject({ status: 404, code: 'open_unavailable' });
    await expect(hub.setAutostart(true)).rejects.toMatchObject({ status: 404, code: 'autostart_unavailable' });
    await expect(hub.waivers()).rejects.toMatchObject({ status: 409, code: 'no_project' });
    expect(h.calls).toEqual([]);
  });

  it('writes nothing when the folder came as a copy', async () => {
    const h = setup();
    for (const route of ['ops', 'sources/class']) {
      const r = await h.post(route, { ops: [{ op: 'retire', id: 'DEP-01' }] });
      expect(r.status, route).toBe(403);
      expect((await errorOf(r)).code).toBe('write_refused');
    }
    expect(h.calls).toEqual([]);
  });

  it('passes the documents of the reads on, and takes no query for them', async () => {
    const h = setup();
    const hub = new Hub(h.web.fetch);
    expect(await hub.rulesets()).toEqual(rulesetsDoc());
    expect(await hub.groupings()).toEqual(groupingsDoc());
    expect(await hub.views()).toEqual(viewsDoc());
    const before = h.calls.length;
    for (const route of ['snapshot', 'sources', 'about', 'events', 'rulesets', 'groupings', 'views', 'waivers']) {
      const r = await h.get(`${route}?x=1`);
      expect(r.status, route).toBe(400);
      expect((await errorOf(r)).code).toBe('bad_query');
    }
    expect(h.calls).toHaveLength(before);
  });

  it('knows no other route and no other method', async () => {
    const h = setup();
    for (const path of ['/api/rules/bodies', '/api/rules/', '/api/tasks/snapshot', '/etc/passwd']) {
      expect((await h.web.fetch(path)).status, path).toBe(404);
    }
    expect((await h.post('snapshot')).status).toBe(404);
    expect((await h.get('snapshot', { method: 'DELETE' })).status).toBe(405);
    expect(h.calls).toEqual([]);
  });

  it('asks for the folder to be read again on a rescan', async () => {
    const h = setup();
    await new Hub(h.web.fetch).rescan();
    expect(h.rescans()).toBe(1);
  });

  it('waits for a folder that is being read, before it asks the engine', async () => {
    let done = (): void => {};
    const reading = new Promise<void>((resolve) => (done = resolve));
    const h = setup({}, { idle: () => reading });
    const views = h.get('views');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.calls).toEqual([]);
    done();
    expect((await views).status).toBe(200);
  });

  it('does not answer a request that was dropped', async () => {
    const h = setup();
    const abort = new AbortController();
    const asked = new Hub(h.web.fetch).rule('DEP-01', abort.signal);
    abort.abort();
    await expect(asked).rejects.toMatchObject({ name: 'AbortError' });
    await expect(asked).rejects.not.toBeInstanceOf(ApiError);
  });
});

describe('the event stream', () => {
  const reader = (r: Response) => {
    const read = (r.body as ReadableStream<Uint8Array>).getReader();
    return { read, next: async () => new TextDecoder().decode((await read.read()).value) };
  };

  it('starts with where it stands and says resync when the folder changed', async () => {
    const h = setup();
    const { read, next } = reader(await h.get('events'));
    expect(await next()).toBe(`event: hello\ndata: ${JSON.stringify({ rev: snapshotDoc().rev, seq: 0, instance: 'web' })}\n\n`);
    h.web.notify();
    expect(await next()).toBe('event: resync\ndata: {}\n\n');
    h.web.close();
    expect((await read.read()).done).toBe(true);
    h.web.notify();
  });

  it('ends with its request, and with a reader that goes away', async () => {
    const h = setup();
    const abort = new AbortController();
    const { next } = reader(await h.get('events', { signal: abort.signal }));
    await next();
    abort.abort();
    await expect(next()).rejects.toMatchObject({ name: 'AbortError' });
    const other = reader(await h.get('events'));
    await other.read.cancel();
    h.web.notify();
    h.web.close();
  });

  it('is not opened without a snapshot', async () => {
    expect((await setup({ snapshot: refusal('io') }).get('events')).status).toBe(502);
  });
});

describe('the search', () => {
  it('finds a word that is only in the text of a rule, and marks it', async () => {
    const h = setup({ bodies: bodiesDoc({ 'A-1': 'Caches\nThe parser keeps a cache of tokens.', 'A-2': 'Nothing here.' }) });
    expect(await find(h, 'tokens')).toEqual({
      schema: 1,
      kind: 'hub.search',
      status: 'ready',
      indexed: 2,
      partial: false,
      total: 1,
      hits: [
        {
          id: 'A-1',
          score: 1,
          snippet: { text: 'Caches The parser keeps a cache of tokens.', marks: [[35, 41]], more_before: false, more_after: false },
        },
      ],
    });
    expect((await find(h, 'missing')).total).toBe(0);
  });

  it('folds one character to one, and counts the marks in UTF-16 units', async () => {
    const h = setup({
      bodies: bodiesDoc({ x: '\u00c4rger mit \u00d6L und STRASSE', y: '\u{1f600}\u{1f600} Needle here', z: '\u0130stanbul and \u0130zmir' }),
    });
    expect(marked((await find(h, '\u00f6l strasse')).hits[0])).toEqual(['\u00d6L', 'STRASSE']);
    expect((await find(h, 'NEEDLE')).hits[0]?.snippet.marks).toEqual([[5, 11]]);
    expect(marked((await find(h, 'izmir')).hits[0])).toEqual(['\u0130zmir']);
    expect(marked((await find(h, 'ISTANBUL')).hits[0])).toEqual(['\u0130stanbul']);
  });

  it('wants every word, ranks words that stand together first, and cuts the hits but not the total', async () => {
    const h = setup({ bodies: bodiesDoc({ one: 'the quick brown fox', two: 'brown dogs, quick cats', three: 'only quick' }) });
    const both = await find(h, 'quick brown');
    expect(both.total).toBe(2);
    expect(both.hits.map((x) => [x.id, x.score])).toEqual([
      ['one', 12],
      ['two', 2],
    ]);
    expect(marked(both.hits[0])).toEqual(['quick', 'brown']);
    const cut = await find(h, 'quick', '&limit=2');
    expect(cut.total).toBe(3);
    expect(cut.hits.map((x) => x.id)).toEqual(['one', 'two']);
  });

  it('shows a window around the first match, says there is more, and no control character', async () => {
    const h = setup({
      bodies: bodiesDoc({ long: `${'a'.repeat(300)} NEEDLE ${'b'.repeat(300)}`, ctl: 'line one\nneedle\u001b[31m two\r\n' }),
    });
    const [long, ctl] = (await find(h, 'needle')).hits;
    expect(long?.snippet).toMatchObject({ more_before: true, more_after: true, text: `${'a'.repeat(59)} NEEDLE ${'b'.repeat(99)}` });
    expect(marked(long)).toEqual(['NEEDLE']);
    expect(ctl?.snippet.text).not.toMatch(/\p{Cc}/u);
    expect(marked(ctl)).toEqual(['needle']);
  });

  it('checks the query as the Rust hub does, before any text is read', async () => {
    const h = setup({ bodies: bodiesDoc({ x: 'gr\u00f6\u00dfe rule' }) });
    const nine = Array.from({ length: 9 }, (_, i) => `w${i}`).join('%20');
    const bad = ['', '?q', '?limit=5', '?q=ab&q=cd', '?q=%ZZ', '?q=%E4', '?q=a+b', '?q=a;b', '?q=ab&x=1', '?q=ab&limit=0'];
    bad.push('?q=ab&limit=51', '?q=a', '?q=ab%0Acd', `?q=${nine}`, `?q=${'x'.repeat(201)}`);
    for (const query of bad) {
      const r = await h.get(`search${query}`);
      expect(r.status, query).toBe(400);
      expect((await errorOf(r)).code).toBe('bad_query');
    }
    expect(h.calls).toEqual([]);
    expect((await find(h, 'gr\u00f6\u00dfe rule', '&limit=50')).total).toBe(1);
  });

  it('reads the texts once, and again after a change', async () => {
    let texts: Record<string, string> = { one: 'first text', two: 'second text' };
    const h = setup({ bodies: () => bodiesDoc(texts) });
    expect((await find(h, 'text')).total).toBe(2);
    expect((await find(h, 'second')).total).toBe(1);
    expect(h.asked('bodies')).toBe(1);
    texts = { ...texts, two: 'a changed body' };
    h.web.notify();
    expect((await find(h, 'changed')).total).toBe(1);
    expect((await find(h, 'second')).total).toBe(0);
    expect(h.asked('bodies')).toBe(2);
  });

  it('says failed when the engine hands over no text, and asks again the next time', async () => {
    let n = 0;
    const h = setup({ bodies: () => (++n === 1 ? refusal('io') : bodiesDoc({ x: 'alpha' })) });
    expect(await find(h, 'alpha')).toMatchObject({ status: 'failed', indexed: 0, total: 0, hits: [] });
    expect(await find(h, 'alpha')).toMatchObject({ status: 'ready', total: 1 });
  });

  it('says partial when the texts are more than it holds, and has none for a vault without rules', async () => {
    const h = setup({ bodies: bodiesDoc({ one: 'alpha', two: '\u00e4lpha alpha' }) }, { maxIndexBytes: 16 });
    expect(await find(h, 'alpha')).toMatchObject({ partial: true, indexed: 1, total: 1 });
    // An empty list of Lua is an object.
    expect(await find(setup({ bodies: '{"kind":"rules.bodies","items":{}}' }), 'alpha')).toMatchObject({ status: 'ready', indexed: 0 });
  });
});

it('the golden error document is a refusal of this shape', () => {
  expect(errorDoc()).toMatchObject({ code: 'not_found' });
});

describe('a write', () => {
  const OPEN = SourcePolicy.of([['Checklists', 'internal' as Class]]) as SourcePolicy;
  const RESULT = '{"kind":"rules.result","results":[]}';
  const SET = { ops: [{ op: 'set', id: 'DEP-01', patch: {} }] };

  function writable(outcome: WriteOutcome | (() => Promise<WriteOutcome>), answers = {}) {
    const requests: string[] = [];
    const h = setup(answers, {
      policy: () => OPEN,
      write: async (request) => {
        requests.push(request);
        return typeof outcome === 'function' ? outcome() : outcome;
      },
    });
    return { ...h, requests };
  }

  it('is judged before it is carried out, and answered with the document of the engine', async () => {
    const h = writable({ kind: 'done', text: RESULT, changed: true });
    const r = await h.post('ops', SET);
    expect([r.status, await r.text()]).toEqual([200, RESULT]);
    expect(h.requests).toEqual([JSON.stringify(SET)]);
    for (const [body, status, code] of [
      [{ ops: [] }, 400, 'bad_request'],
      [{ ops: [{ op: 'set', id: 'NOPE-1' }] }, 404, 'not_found'],
      [{ ops: [{ op: 'waive', id: 'DEP-01' }] }, 409, 'no_project'],
    ] as const) {
      const refused = await h.post('ops', body);
      expect(refused.status).toBe(status);
      expect((await errorOf(refused)).code).toBe(code);
    }
    expect((await h.web.fetch('/api/rules/ops', { method: 'POST' })).status).toBe(400);
    expect(h.requests).toHaveLength(1);
  });

  it('into a rule set without a class is refused', async () => {
    const h = writable({ kind: 'done', text: RESULT, changed: true });
    const closed = setup({}, { write: () => Promise.reject(new Error('asked')) });
    const r = await closed.post('ops', SET);
    expect([r.status, (await errorOf(r)).code]).toEqual([403, 'write_refused']);
    expect(h.requests).toEqual([]);
  });

  it('that changed the folder, or may have, is followed by a new snapshot; one that did not is not', async () => {
    const failed: WriteOutcome = { kind: 'failed', status: 409, code: 'folder_changed', message: 'm' };
    for (const [outcome, status, reads] of [
      [{ kind: 'done', text: RESULT, changed: true }, 200, 2],
      [{ kind: 'done', text: RESULT, changed: false }, 200, 1],
      [{ kind: 'refused', result: refusal('invalid_argument') }, 400, 1],
      [failed, 409, 2],
      [() => Promise.reject(new Error('worker gone')), 502, 2],
    ] as [WriteOutcome | (() => Promise<WriteOutcome>), number, number][]) {
      const h = writable(outcome);
      expect((await h.post('ops', SET)).status).toBe(status);
      await h.get('snapshot');
      expect(h.asked('snapshot'), String(status)).toBe(reads);
    }
  });
});

describe('a change of a class', () => {
  function classing(keep: (next: SourcePolicy) => Promise<void> = async () => {}, answers = {}) {
    let policy = SourcePolicy.NONE;
    const h = setup(answers, {
      policy: () => policy,
      setPolicy: async (next) => {
        await keep(next);
        policy = next;
      },
    });
    return { ...h, hub: new Hub(h.web.fetch), policy: () => policy };
  }

  it('that releases more is asked about first, then in force at once', async () => {
    const h = classing();
    const change = { key: 'Checklists', class: 'internal' as Class };
    await expect(h.hub.setClass(change)).rejects.toMatchObject({ status: 409, code: 'confirm_needed' });
    expect(h.policy().keys).toEqual([]);
    await h.hub.setClass({ ...change, confirm_loosen: true });
    expect((await h.hub.sources()).unclassified).toEqual([]);
    await h.hub.setClass({ key: 'Checklists', class: 'private' });
    expect(h.policy().keys).toEqual([['Checklists', 'private']]);
  });

  it('that is none, or that the browser does not keep, changes nothing', async () => {
    const h = classing(() => Promise.reject(new Error('quota')));
    for (const body of [{}, { key: 'a', class: 'x' }, { key: 'bad key', class: 'public', confirm_loosen: true }]) {
      const r = await h.post('sources/class', body);
      expect([r.status, (await errorOf(r)).code], JSON.stringify(body)).toEqual([400, 'bad_request']);
    }
    const r = await h.post('sources/class', { key: 'a', class: 'public', confirm_loosen: true });
    expect([r.status, (await errorOf(r)).code]).toEqual([500, 'write_failed']);
    expect(h.policy().keys).toEqual([]);
  });

  it('works without a snapshot, and two at once both hold', async () => {
    const h = classing(() => new Promise((resolve) => setTimeout(resolve, 1)), { snapshot: refusal('io') });
    const post = (key: string) => h.post('sources/class', { key, class: 'public', confirm_loosen: true });
    expect((await Promise.all([post('a'), post('b')])).map((r) => r.status)).toEqual([200, 200]);
    expect(h.policy().keys.map(([key]) => key)).toEqual(['a', 'b']);
  });
});
