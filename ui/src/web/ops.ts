// The checks of a write before the engine is asked, as the Rust hub makes them (`crates/rules-hub/src/write.rs`; the
// reasons are told there): the form and the size of the request, and whether the rule set may be written at all. A rule
// set that has no class in this browser is shown and never written.
//
// A waiver is written into the file of a project, and this page has none: like a hub without a project it refuses the
// three operations on waivers, and a `project` of the page in any operation.

import type { SourceFile, SourcePolicy } from './classes';

const FIELDS: readonly string[] = ['schema', 'client_op_id', 'dry_run', 'ops'];
/** The most operations in one request (the engine's limit too). */
const OPS_MAX = 100;
const WAIVER_OPS: readonly string[] = ['waive', 'renew', 'remove'];
const VIEW_OPS: readonly string[] = ['view_save', 'view_delete'];
const RULESET_OPS: readonly string[] = ['create_ruleset', 'archive_ruleset', 'restore_ruleset'];
const ALLOWED: readonly string[] = ['new', 'set', 'retire', 'reinstate', 'move', ...WAIVER_OPS, ...RULESET_OPS, ...VIEW_OPS];

type Op = Record<string, unknown> & { op: string };

export interface OpsRequest {
  dry_run?: boolean;
  ops: Op[];
}

/** What a write is judged by: the places the held snapshot gives its rules. */
export interface Places {
  /** The `source` of each rule that has one, and of each retired one. */
  places: ReadonlyMap<string, string>;
  retired: ReadonlyMap<string, string>;
  /** The name of the first rule set: where `new` writes when it names none. */
  first: string | null;
  /** null: not known. */
  files: readonly SourceFile[] | null;
}

export interface Refusal {
  status: number;
  code: string;
  message: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The request of a body, or a short reason that holds no more of it than the name of a field. */
export function checkOpsRequest(body: string): { request: OpsRequest } | string {
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return 'the body is not JSON';
  }
  if (!isRecord(value)) return 'the request must be a JSON object';
  const unknown = Object.keys(value).find((key) => !FIELDS.includes(key));
  if (unknown !== undefined) return `unknown field ${Array.from(unknown).slice(0, 40).join('')} in the request`;
  const { ops, client_op_id: id, dry_run: dry } = value;
  if (!Array.isArray(ops)) return 'ops must be a list';
  if (ops.length === 0 || ops.length > OPS_MAX) return `ops holds 1 to ${OPS_MAX} operations`;
  for (const [i, op] of (ops as unknown[]).entries()) {
    const name = isRecord(op) ? op['op'] : undefined;
    if (typeof name !== 'string') return `ops[${i + 1}] has no op`;
    if (!ALLOWED.includes(name)) return `ops[${i + 1}]: this operation is not served`;
    // What a later operation of the same request would be judged against would be out of date.
    if (RULESET_OPS.includes(name) && ops.length > 1) return `ops[${i + 1}]: ${name} goes alone in a request`;
  }
  if ('client_op_id' in value && !(typeof id === 'string' && /^[A-Za-z0-9._:-]{1,64}$/.test(id))) {
    return 'client_op_id is 1 to 64 letters, digits and . _ : -';
  }
  if ('dry_run' in value && typeof dry !== 'boolean') return 'dry_run must be true or false';
  return { request: value as unknown as OpsRequest };
}

const bad = (message: string): Refusal => ({ status: 400, code: 'bad_request', message });
const notHeld = (message: string): Refusal => ({ status: 404, code: 'not_found', message });
const notWritten = (n: number): Refusal => ({
  status: 403,
  code: 'write_refused',
  message: `ops[${n}]: this rule set has no class in this browser, so it is shown and not written`,
});

/** Is `name` the name the snapshot gives a rule set: the first one, or the start of the `source` of a file? */
const namesRuleset = (held: Places, name: string): boolean =>
  held.first === name || (held.files ?? []).some((file) => file.path.startsWith(`${name}/`));

/** Is `name` one of the first two parts of the `source` of a file, in any letter case (ASCII)? */
const mentionsRuleset = (held: Places, name: string): boolean => {
  const lower = (text: string): string => text.replace(/[A-Z]+/g, (m) => m.toLowerCase());
  return (held.files ?? []).some((file) =>
    file.path
      .split('/')
      .slice(0, 2)
      .some((part) => lower(part) === lower(name)),
  );
};

/** Making a rule set, and bringing one back, needs no class; a rule set without one is never moved to the archive. */
function rulesetRefusal(policy: SourcePolicy, held: Places, n: number, op: Op): Refusal | null {
  const { name } = op;
  if (typeof name !== 'string') return bad(`ops[${n}]: ${op.op} needs a name`);
  if (op.op !== 'archive_ruleset') return null;
  if (namesRuleset(held, name)) return policy.shown(name) === 'unclassified' ? notWritten(n) : null;
  // Without the files of the snapshot nothing is known of what the folder holds: closed.
  if (held.files === null) return notWritten(n);
  // Named only inside another name: the class worked out here would not be that of the folder the engine moves. Not
  // named at all: it holds no rule, so there is nothing to protect.
  return mentionsRuleset(held, name) ? notHeld(`ops[${n}]: no rule set of that name is held`) : null;
}

/** The `source` the class of an operation on a rule is worked out from, or the refusal. */
function sourceOf(held: Places, n: number, op: Op): string | Refusal {
  const text = (key: string): string | null => (typeof op[key] === 'string' ? (op[key] as string) : null);
  if (op.op !== 'new') {
    const id = text('id');
    if (id === null) return bad(`ops[${n}]: ${op.op} needs an id`);
    return (op.op === 'reinstate' ? held.retired : held.places).get(id) ?? notHeld(`ops[${n}]: no such rule is held`);
  }
  const named = op['ruleset'] ?? null;
  if (named !== null && typeof named !== 'string') return bad(`ops[${n}]: ruleset must be a name`);
  // The engine also finds a rule set by the last folder of its path: the name has to be one the snapshot uses.
  if (named !== null && !namesRuleset(held, named)) return notHeld(`ops[${n}]: no rule set of that name is held`);
  const family = text('family');
  if (family === null) return bad(`ops[${n}]: new needs a family`);
  const ruleset = named ?? held.first;
  return ruleset === null ? notWritten(n) : `${ruleset}/_rules/${family}/${family}-new.md`;
}

/** Why the request may not be written, or null. The whole request is answered, never a part of it. */
export function refusalOf(policy: SourcePolicy, held: Places, request: OpsRequest): Refusal | null {
  for (const [i, op] of request.ops.entries()) {
    if ('project' in op) return bad(`ops[${i + 1}]: this page names no project`);
  }
  if (request.ops.some((op) => WAIVER_OPS.includes(op.op))) {
    return { status: 409, code: 'no_project', message: 'this page reads one folder and no project' };
  }
  for (const [i, op] of request.ops.entries()) {
    const n = i + 1;
    if (VIEW_OPS.includes(op.op)) continue;
    if (RULESET_OPS.includes(op.op)) {
      const refusal = rulesetRefusal(policy, held, n, op);
      if (refusal) return refusal;
      continue;
    }
    const source = sourceOf(held, n, op);
    if (typeof source !== 'string') return source;
    if (policy.shown(source) === 'unclassified') return notWritten(n);
  }
  return null;
}
