// The hub of the web variant: what rules-hub answers under `/api/rules/`, answered in the page. The app talks to its
// hub through one `fetch` (`Env.fetchFn`), so it runs unchanged on this one; the engine is the same pinned rules.nvim, in
// a Lua VM instead of Neovim. The checks and the answers are those of the Rust hub (`crates/rules-hub/src/{routes,write,
// live,answer}.rs`), route by route, so the page cannot tell the two apart.
//
// What a page without a server does not have is answered as the hub answers it where it has none: no editor to open a
// file in, no start at login, no project (so no waivers), no other app of the family.
//
// A write is judged here (`ops.ts`) and done by the session, which puts what the engine changed into the folder. A folder
// that came as a copy has no session that writes: `ops` and `sources/class` are refused. No check of a rule is ever run:
// the contract has no call for it, and `Method` names the calls this file makes.

import type { CallResult } from 'appkit-web/lua-vm';
import { applyChange, isLoosening, parseChange, SourcePolicy, type SourceFile } from './classes';
import { checkOpsRequest, refusalOf, type Places } from './ops';
import { corpusOf, parseQuery, parseRequest, search as searchCorpus, type Corpus } from './search';

/** Everything the page asks the engine (`bodies` is the door's own, web/rules_web.lua). */
export type Method = 'hello' | 'snapshot' | 'rule' | 'next_id' | 'rulesets' | 'groupings' | 'views' | 'bodies';

/** What came of a write (`FolderSession.write`). */
export type WriteOutcome =
  /** The engine's `rules.result`; `changed`: files were written into the folder. */
  | { kind: 'done'; text: string; changed: boolean }
  /** The engine refused the request as a whole. */
  | { kind: 'refused'; result: CallResult }
  /** Not, or not wholly, written; the page may stand on another state than before. */
  | { kind: 'failed'; status: number; code: string; message: string };

export interface HubDeps {
  /** Ask the engine. A refusal is a result with a `code`; a throw is an engine that could not answer. */
  call(method: Method, request: string | null): Promise<CallResult>;
  /** Resolves when the folder is not being read: a question never sees half of a vault. */
  idle?(): Promise<void>;
  /** The version of the app. */
  version: string;
  /** The data classes of the chosen folder, as the browser keeps them. */
  policy(): SourcePolicy;
  /** Take the policy over and keep it; throws when it cannot be kept. Without it the page only reads. */
  setPolicy?(next: SourcePolicy): Promise<void>;
  /** Carry out a request of `ops` that was judged already. Without it the page only reads. */
  write?(request: string): Promise<WriteOutcome>;
  /** Look at the folder again; what is found is told with `notify`. */
  rescan(): void;
  /** The most text of the rules the search holds; for a test. */
  maxIndexBytes?: number;
}

export interface WebHub {
  fetch: typeof fetch;
  /** The rule sets or the classes may have changed: what is held is dropped, and every open stream says `resync`. */
  notify(): void;
  /** End every open event stream. */
  close(): void;
}

/** The session every code is traded for: there is no server here to pair with. */
export const SESSION = 'web-session';
const NS = '/api/rules/';
/** The longest id the engine gives a rule, in bytes. */
const MAX_ID_BYTES = 100;
const CONTROL = /\p{Cc}/u;

function respond(status: number, body: string, etag?: string | null): Response {
  return new Response(body, {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...(etag ? { ETag: `"${etag}"` } : {}),
    },
  });
}

function errorBody(status: number, code: string, message: string): Response {
  return respond(status, JSON.stringify({ error: { code, message } }));
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** A refusal of the engine (`engine_failure` of the hub): its code and its message, cut to a word and a line. */
export function failureResponse(result: CallResult): Response {
  const doc = parsed(result.text);
  const told = isRecord(doc) ? doc : {};
  const raw = typeof told['code'] === 'string' ? told['code'] : (result.code ?? '');
  const status = raw === 'invalid_argument' || raw === 'unsupported_schema' ? 400 : raw === 'not_found' ? 404 : 502;
  const words = typeof told['message'] === 'string' ? told['message'] : '';
  const message = Array.from(words.replace(/\p{Cc}/gu, '')).slice(0, 512).join('');
  const code = /^[a-z_]{1,48}$/.test(raw) ? raw : 'engine_failed';
  return respond(status, JSON.stringify({ error: { code, message, retryable: told['retryable'] === true } }));
}

/** The id of `rule?id=<id>` (`rule_id` of the hub), or why it is none. */
export function ruleId(query: string): { id: string } | string {
  if (query === '') return 'id is missing';
  let raw: string | null = null;
  for (const pair of query.split('&')) {
    const cut = pair.indexOf('=');
    if (cut < 0) return 'a query part has no value';
    if (pair.slice(0, cut) !== 'id') return 'unknown query parameter';
    if (raw !== null) return 'a query parameter is given twice';
    raw = pair.slice(cut + 1);
  }
  if (raw === null) return 'id is missing';
  if (raw.length > 3 * MAX_ID_BYTES) return 'id is too long';
  let id: string;
  try {
    id = decodeURIComponent(raw.replaceAll('+', ' '));
  } catch {
    return 'id is not escaped right';
  }
  const bytes = new TextEncoder().encode(id).length;
  if (bytes === 0 || bytes > MAX_ID_BYTES) return 'id is 1 to 100 bytes';
  if (CONTROL.test(id)) return 'id holds a control character';
  return { id };
}

/** The family of `next_id?family=<family>`, null for every family, or why it is none. */
export function familyOf(query: string): { family: string | null } | string {
  if (query === '') return { family: null };
  const cut = query.indexOf('=');
  if (cut < 0) return 'a query part has no value';
  const value = query.slice(cut + 1);
  if (query.slice(0, cut) !== 'family' || value.includes('&')) return 'unknown query parameter';
  return /^[A-Za-z0-9_-]{1,32}$/.test(value) ? { family: value } : 'family is 1 to 32 letters, digits, _ or -';
}

/** What the routes read of a snapshot (`read_held` of the hub). */
interface Held extends Places {
  text: string;
  etag: string | null;
  rev: string | null;
  ids: Set<string>;
}

function filesOf(value: unknown): SourceFile[] | null {
  if (!Array.isArray(value)) return null;
  const out: SourceFile[] = [];
  for (const file of value as unknown[]) {
    if (!isRecord(file)) return null;
    const { path, rules } = file;
    if (typeof path !== 'string' || !Number.isSafeInteger(rules) || (rules as number) < 0) return null;
    out.push({ path, rules: rules as number });
  }
  return out;
}

/** The places of the retired rules; none when the list is not right. */
function retiredOf(value: unknown): Map<string, string> {
  const out = new Map<string, string>();
  for (const rule of Array.isArray(value) ? (value as unknown[]) : []) {
    if (!isRecord(rule) || typeof rule['id'] !== 'string') return new Map();
    if (typeof rule['source'] === 'string') out.set(rule['id'], rule['source']);
  }
  return out;
}

/** null without a list of rules that all have an id. */
export function readHeld(text: string): Held | null {
  const doc = parsed(text);
  if (!isRecord(doc) || !Array.isArray(doc['rules'])) return null;
  const ids = new Set<string>();
  const places = new Map<string, string>();
  for (const rule of doc['rules'] as unknown[]) {
    if (!isRecord(rule) || typeof rule['id'] !== 'string') return null;
    ids.add(rule['id']);
    if (typeof rule['source'] === 'string') places.set(rule['id'], rule['source']);
  }
  const { digest, rev, source } = doc;
  return {
    text,
    etag: typeof digest === 'string' && /^[A-Za-z0-9:]{1,128}$/.test(digest) ? digest : null,
    rev: typeof rev === 'string' ? rev : null,
    ids,
    places,
    retired: retiredOf(doc['retired']),
    first: isRecord(source) && typeof source['id'] === 'string' ? source['id'] : null,
    files: filesOf(doc['sources']),
  };
}

function etagMatches(header: string, etag: string): boolean {
  return header.split(',').some((part) => {
    const tag = part.trim();
    return tag === '*' || tag.replace(/^W\//, '') === `"${etag}"`;
  });
}

const engineFailed = (): Response => errorBody(502, 'engine_failed', 'the engine could not answer');
const noQuery = (query: string): Response | null =>
  query === '' ? null : errorBody(400, 'bad_query', 'this route takes no query');
const readOnly = (): Response =>
  errorBody(403, 'write_refused', 'this browser gave the page a copy of the folder, which it cannot write');

export function createWebHub(deps: HubDeps): WebHub {
  const streams = new Set<ReadableStreamDefaultController<Uint8Array>>();
  const encoder = new TextEncoder();
  // A scan of a real vault takes seconds in the VM, so the snapshot is asked for once and held until `notify`; the
  // texts of the search likewise. One that failed is not held.
  let held: Promise<Held | Response> | null = null;
  let corpus: Promise<Corpus> | null = null;

  async function engine(method: Method, params?: Record<string, unknown>): Promise<CallResult | Response> {
    let result: CallResult;
    try {
      await deps.idle?.();
      result = await deps.call(method, params ? JSON.stringify({ params }) : null);
    } catch {
      return engineFailed();
    }
    return result.code === null ? result : failureResponse(result);
  }

  async function passOn(method: Method, params?: Record<string, unknown>): Promise<Response> {
    const reply = await engine(method, params);
    return reply instanceof Response ? reply : respond(200, reply.text);
  }

  async function current(): Promise<Held | Response> {
    const reading = (held ??= (async () => {
      const reply = await engine('snapshot');
      return reply instanceof Response ? reply : (readHeld(reply.text) ?? engineFailed());
    })());
    const got = await reading;
    if (!(got instanceof Response)) return got;
    if (held === reading) held = null;
    // Several requests may wait for the same reading, and a body is read once.
    return got.clone();
  }

  async function texts(): Promise<Corpus> {
    const reading = (corpus ??= (async () => {
      const reply = await engine('bodies');
      if (reply instanceof Response) throw new Error('the engine did not hand over the texts');
      return corpusOf(reply.text, deps.maxIndexBytes);
    })());
    try {
      return await reading;
    } catch (error) {
      if (corpus === reading) corpus = null;
      throw error;
    }
  }

  async function search(query: string): Promise<Response> {
    const request = parseRequest(query);
    if (typeof request === 'string') return errorBody(400, 'bad_query', request);
    const words = parseQuery(request.text);
    if (typeof words === 'string') return errorBody(400, 'bad_query', words);
    const head = { schema: 1, kind: 'hub.search' };
    let found: Corpus;
    try {
      found = await texts();
    } catch {
      return respond(200, JSON.stringify({ ...head, status: 'failed', indexed: 0, partial: false, total: 0, hits: [] }));
    }
    const { total, hits } = searchCorpus(found, words, request.limit);
    const { partial, entries } = found;
    return respond(200, JSON.stringify({ ...head, status: 'ready', indexed: entries.length, partial, total, hits }));
  }

  /** `hello` with where the stream stands, then `resync` on `notify`. */
  async function events(signal: AbortSignal | null | undefined): Promise<Response> {
    const at = await current();
    if (at instanceof Response) return at;
    signal?.throwIfAborted();
    let mine: ReadableStreamDefaultController<Uint8Array> | undefined;
    const hello = JSON.stringify({ rev: at.rev, seq: 0, instance: 'web' });
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        mine = controller;
        streams.add(controller);
        controller.enqueue(encoder.encode(`event: hello\ndata: ${hello}\n\n`));
        // A request that is aborted ends its stream, as a real connection does: the reader sees the AbortError.
        signal?.addEventListener(
          'abort',
          () => {
            if (streams.delete(controller)) controller.error(signal.reason);
          },
          { once: true },
        );
      },
      cancel() {
        if (mine) streams.delete(mine);
      },
    });
    return new Response(body, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' },
    });
  }

  /** The `engine` object of the engine's `hello`, or a word for why there is none. */
  async function engineHello(): Promise<{ doc: Record<string, unknown> } | { problem: string }> {
    const reply = await engine('hello');
    if (reply instanceof Response) return { problem: 'engine_failed' };
    const doc = parsed(reply.text);
    return isRecord(doc) && isRecord(doc['engine']) ? { doc } : { problem: 'engine_protocol' };
  }

  async function get(name: string, query: string, init: RequestInit | undefined): Promise<Response> {
    if (name === 'rule') {
      const asked = ruleId(query);
      if (typeof asked === 'string') return errorBody(400, 'bad_query', asked);
      const at = await current();
      if (at instanceof Response) return at;
      if (!at.ids.has(asked.id)) return errorBody(404, 'not_found', 'no rule with this id');
      return passOn('rule', { id: asked.id });
    }
    if (name === 'next_id') {
      const asked = familyOf(query);
      if (typeof asked === 'string') return errorBody(400, 'bad_query', asked);
      return passOn('next_id', asked.family === null ? undefined : { family: asked.family });
    }
    if (name === 'search') return search(query);
    if (name === 'autostart') return respond(200, JSON.stringify({ on: null }));

    const refused = noQuery(query);
    switch (name) {
      case 'hello': {
        const told = await engineHello();
        const ready = 'doc' in told;
        const capabilities = ready ? (told.doc['capabilities'] ?? null) : null;
        const state = { ready, problem: ready ? null : told.problem, capabilities };
        return respond(
          200,
          JSON.stringify({ schema: 1, kind: 'hub.hello', app: 'rules-desktop', version: deps.version, instance: 'web', engine: state }),
        );
      }
      case 'snapshot': {
        if (refused) return refused;
        const at = await current();
        if (at instanceof Response) return at;
        const seen = new Headers(init?.headers).get('If-None-Match');
        if (at.etag !== null && seen !== null && etagMatches(seen, at.etag)) {
          return new Response(null, { status: 304, headers: { ETag: `"${at.etag}"` } });
        }
        return respond(200, at.text, at.etag);
      }
      case 'sources': {
        if (refused) return refused;
        const at = await current();
        if (at instanceof Response) return at;
        // Not an empty list: that would read as "nothing to classify" instead of "not known".
        return at.files === null ? engineFailed() : respond(200, JSON.stringify(deps.policy().document(at.files)));
      }
      case 'about': {
        if (refused) return refused;
        const told = await engineHello();
        const engineDoc = 'doc' in told ? (told.doc['engine'] as Record<string, unknown>) : null;
        const word = (key: string): unknown => engineDoc?.[key] ?? null;
        return respond(
          200,
          JSON.stringify({
            schema: 1,
            kind: 'hub.about',
            app: 'rules-desktop',
            version: deps.version,
            engine: engineDoc && { version: word('version'), git: word('git'), nvim: word('nvim') },
            engine_problem: 'doc' in told ? null : told.problem,
          }),
        );
      }
      case 'events':
        return refused ?? events(init?.signal);
      case 'rulesets':
      case 'groupings':
      case 'views':
        return refused ?? passOn(name);
      case 'waivers':
        // The waivers are those of a project, a folder beside the vault; this page reads one folder.
        return refused ?? errorBody(409, 'no_project', 'this page reads one folder and no project');
      default:
        return errorBody(404, 'not_found', 'no such route');
    }
  }

  function drop(): void {
    held = null;
    corpus = null;
    tell('event: resync\ndata: {}\n\n');
  }

  /** `ops`: judged against the held snapshot, then carried out. */
  async function ops(body: string): Promise<Response> {
    if (!deps.write) return readOnly();
    const asked = checkOpsRequest(body);
    if (typeof asked === 'string') return errorBody(400, 'bad_request', asked);
    const at = await current();
    if (at instanceof Response) return at;
    const refusal = refusalOf(deps.policy(), at, asked.request);
    if (refusal) return errorBody(refusal.status, refusal.code, refusal.message);
    let outcome: WriteOutcome;
    try {
      outcome = await deps.write(body);
    } catch {
      drop();
      return engineFailed();
    }
    // Told before the answer, so that the next read of the page is the new state.
    if (outcome.kind === 'failed' || (outcome.kind === 'done' && outcome.changed)) drop();
    if (outcome.kind === 'refused') return failureResponse(outcome.result);
    if (outcome.kind === 'done') return respond(200, outcome.text);
    return errorBody(outcome.status, outcome.code, outcome.message);
  }

  // One change of a class at a time: read the policy in force, change it, keep it.
  let classing: Promise<unknown> = Promise.resolve();

  async function setClass(body: string): Promise<Response> {
    if (!deps.setPolicy) return readOnly();
    const change = parseChange(body);
    if (change === null) return errorBody(400, 'bad_request', 'the body is not a change of a class');
    // Best effort, as in the hub: without a snapshot the keys alone are asked.
    const at = await current();
    const files = at instanceof Response ? [] : (at.files ?? []).map((file) => file.path);
    const old = deps.policy();
    const next = applyChange(old, change);
    if (typeof next === 'string') return errorBody(400, 'bad_request', next);
    if (isLoosening(old, next, files) && !change.confirmed) {
      return errorBody(409, 'confirm_needed', 'this releases more than before: ask again with confirm_loosen');
    }
    try {
      await deps.setPolicy(next);
    } catch {
      return errorBody(500, 'write_failed', 'the browser did not keep the class');
    }
    return respond(200, JSON.stringify({ ok: true }));
  }

  async function post(name: string, body: string): Promise<Response> {
    switch (name) {
      case 'rescan':
        deps.rescan();
        return respond(202, JSON.stringify({ ok: true }));
      case 'open':
        return errorBody(404, 'open_unavailable', 'this page cannot open a file in an editor');
      case 'autostart':
        return errorBody(404, 'autostart_unavailable', 'this page has no login entry');
      case 'ops':
        return ops(body);
      case 'sources/class': {
        const mine = classing.then(() => setClass(body));
        classing = mine.catch(() => {});
        return mine;
      }
      default:
        return errorBody(404, 'not_found', 'no such route');
    }
  }

  async function answer(url: URL, method: string, init: RequestInit | undefined): Promise<Response> {
    if (method !== 'GET' && method !== 'POST') return errorBody(405, 'method_not_allowed', 'GET or POST');
    const query = url.search.slice(1);
    switch (`${method} ${url.pathname}`) {
      case 'POST /auth/exchange':
        return respond(200, JSON.stringify({ token: SESSION }));
      case 'POST /api/session/logout':
        return respond(200, JSON.stringify({ ok: true }));
      case 'GET /api/family':
        return respond(200, JSON.stringify({ schema: 1, kind: 'hub.family', apps: [] }));
    }
    if (!url.pathname.startsWith(NS)) return errorBody(404, 'not_found', 'no such route');
    const name = url.pathname.slice(NS.length);
    return method === 'GET' ? get(name, query, init) : post(name, typeof init?.body === 'string' ? init.body : '');
  }

  function tell(message: string): void {
    for (const controller of streams) controller.enqueue(encoder.encode(message));
  }

  return {
    fetch: async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), 'http://web.invalid');
      init?.signal?.throwIfAborted();
      const response = await answer(url, (init?.method ?? 'GET').toUpperCase(), init);
      // The engine cannot be interrupted, but a request that was dropped is not answered.
      init?.signal?.throwIfAborted();
      return response;
    },
    notify: drop,
    close: () => {
      for (const controller of streams) controller.close();
      streams.clear();
    },
  };
}
