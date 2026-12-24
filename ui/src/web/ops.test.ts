// The judgement of a write against the cases of the Rust hub (`crates/rules-hub/src/write.rs`, its tests, and
// `tests/routes.rs`): the same request must be let through or refused, with the same status, in both.

import { describe, expect, it } from 'vitest';
import { SourcePolicy, type Class } from './classes';
import { checkOpsRequest, refusalOf, type OpsRequest, type Places } from './ops';

const ALL = 'new set retire reinstate move waive renew remove create_ruleset archive_ruleset restore_ruleset view_save view_delete'.split(' ');
const policy = (keys: [string, Class][] = [], fallback: Class | null = null): SourcePolicy => SourcePolicy.of(keys, fallback) as SourcePolicy;
const refused = (body: unknown): unknown => checkOpsRequest(typeof body === 'string' ? body : JSON.stringify(body));

describe('the form of a request', () => {
  it('passes for every operation that is served', () => {
    for (const op of ALL) {
      expect(checkOpsRequest(JSON.stringify({ schema: 1, client_op_id: 'c-1', dry_run: true, ops: [{ op }] })), op).toHaveProperty('request');
    }
  });

  it('that is plainly none is refused in the words of the hub', () => {
    expect(refused('nope')).toBe('the body is not JSON');
    expect(refused([])).toBe('the request must be a JSON object');
    expect(refused({ ops: [{ op: 'set' }], x: 1 })).toBe('unknown field x in the request');
    expect(refused({ ops: [{ op: 'set' }], ['y'.repeat(99)]: 1 })).toBe(`unknown field ${'y'.repeat(40)} in the request`);
    expect(refused({ ops: 'set' })).toBe('ops must be a list');
    expect(refused({})).toBe('ops must be a list');
    expect(refused({ ops: [] })).toBe('ops holds 1 to 100 operations');
    expect(refused({ ops: Array(101).fill({ op: 'set' }) })).toBe('ops holds 1 to 100 operations');
    expect(checkOpsRequest(JSON.stringify({ ops: Array(100).fill({ op: 'set' }) }))).toHaveProperty('request');
    for (const op of [{}, { op: 7 }, null, 'set']) expect(refused({ ops: [op] })).toBe('ops[1] has no op');
    expect(refused({ ops: [{ op: 'set' }, { op: 'explode' }] })).toBe('ops[2]: this operation is not served');
    expect(refused({ ops: [{ op: 'set' }], dry_run: 'yes' })).toBe('dry_run must be true or false');
    for (const id of ['', 'a b', 'x/y', 'a'.repeat(65), 7, null]) {
      expect(refused({ client_op_id: id, ops: [{ op: 'set' }] }), String(id)).toMatch(/^client_op_id/);
    }
  });

  it('has an operation on a rule set alone', () => {
    for (const op of ['create_ruleset', 'archive_ruleset', 'restore_ruleset']) {
      expect(refused({ ops: [{ op, name: 'a' }, { op: 'set' }] })).toBe(`ops[1]: ${op} goes alone in a request`);
    }
  });
});

const HELD: Places = {
  places: new Map([
    ['DEP-01', 'Checklists/DEP.md'],
    ['SEC-01', 'secret/SEC.md'],
  ]),
  retired: new Map([
    ['DEP-07', 'Checklists/DEP.md'],
    ['SEC-07', 'secret/SEC.md'],
  ]),
  first: 'Checklists',
  files: [
    { path: 'Checklists/DEP.md', rules: 1 },
    { path: 'secret/SEC.md', rules: 1 },
  ],
};
const OPEN = policy([['Checklists', 'internal']]);

/** The status and the code of the refusal, or null. */
function judged(ops: Record<string, unknown>[], held: Places = HELD, p: SourcePolicy = OPEN): [number, string] | null {
  const refusal = refusalOf(p, held, { ops } as unknown as OpsRequest);
  return refusal && [refusal.status, refusal.code];
}
const BAD: [number, string] = [400, 'bad_request'];
const GONE: [number, string] = [404, 'not_found'];
const CLOSED: [number, string] = [403, 'write_refused'];

describe('a rule', () => {
  it('is written in a rule set that has a class, and in no other', () => {
    for (const op of ['set', 'retire', 'move']) {
      expect(judged([{ op, id: 'DEP-01' }]), op).toBeNull();
      expect(judged([{ op, id: 'SEC-01' }]), op).toEqual(CLOSED);
      expect(judged([{ op, id: 'NOPE-1' }]), op).toEqual(GONE);
      expect(judged([{ op }]), op).toEqual(BAD);
      expect(judged([{ op, id: 7 }]), op).toEqual(BAD);
    }
  });

  it('that is retired is looked up among the retired ones, and only to be brought back', () => {
    expect(judged([{ op: 'reinstate', id: 'DEP-07' }])).toBeNull();
    expect(judged([{ op: 'reinstate', id: 'SEC-07' }])).toEqual(CLOSED);
    expect(judged([{ op: 'reinstate', id: 'DEP-01' }])).toEqual(GONE);
    expect(judged([{ op: 'set', id: 'DEP-07' }])).toEqual(GONE);
  });

  it('that is refused refuses the whole request', () => {
    const refusal = refusalOf(OPEN, HELD, { ops: [{ op: 'set', id: 'DEP-01' }, { op: 'set', id: 'SEC-01' }] });
    expect(refusal).toMatchObject({ status: 403 });
    expect(refusal?.message).toMatch(/^ops\[2\]/);
  });

  it('that is new goes into a rule set the snapshot names, the first one when none is named', () => {
    expect(judged([{ op: 'new', family: 'DEP' }])).toBeNull();
    expect(judged([{ op: 'new', family: 'DEP', ruleset: null }])).toBeNull();
    expect(judged([{ op: 'new', family: 'DEP', ruleset: 'Checklists' }])).toBeNull();
    expect(judged([{ op: 'new', family: 'SEC', ruleset: 'secret' }])).toEqual(CLOSED);
    expect(judged([{ op: 'new', family: 'DEP', ruleset: 'checklists' }])).toEqual(GONE);
    expect(judged([{ op: 'new', family: 'DEP', ruleset: 7 }])).toEqual(BAD);
    expect(judged([{ op: 'new' }])).toEqual(BAD);
    expect(judged([{ op: 'new', family: 'DEP' }], { ...HELD, first: null })).toEqual(CLOSED);
    // A key below the rule set holds for the place the rule would get.
    const deeper = policy([['Checklists', 'public'], ['secret', 'public']]);
    expect(judged([{ op: 'new', family: 'SEC', ruleset: 'secret' }], HELD, deeper)).toBeNull();
  });
});

describe('a view', () => {
  it('needs neither a rule nor a class, and a rule beside it still does', () => {
    const none: Places = { places: new Map(), retired: new Map(), first: null, files: null };
    const views = [{ op: 'view_save', view: { title: 't' } }, { op: 'view_delete', id: 't' }];
    expect(judged(views, none, policy())).toBeNull();
    expect(judged([...views, { op: 'set', id: 'A-1' }], none, policy())).toEqual(GONE);
  });
});

describe('a project', () => {
  it('is not here: no waiver is written, and none is named by the page', () => {
    for (const op of ['waive', 'renew', 'remove']) expect(judged([{ op, id: 'DEP-01' }]), op).toEqual([409, 'no_project']);
    for (const op of ['waive', 'set']) expect(judged([{ op, id: 'DEP-01', project: 'C:/x' }]), op).toEqual(BAD);
  });
});

describe('a rule set', () => {
  it('is moved to the archive only with a class', () => {
    const archive = (name?: unknown, held?: Places, p?: SourcePolicy) => judged([{ op: 'archive_ruleset', name }], held, p);
    expect(archive('Checklists')).toBeNull();
    expect(archive('Checklists', HELD, policy([['elsewhere', 'public']]))).toEqual(CLOSED);
    expect(archive('secret')).toEqual(CLOSED);
    expect(archive()).toEqual(BAD);
    expect(archive(7)).toEqual(BAD);
    // Not in the snapshot: it holds no rule, so nothing is protected, and the engine says whether it is there.
    expect(archive('elsewhere')).toBeNull();
    // Another spelling, or a part of another name, is not the name the class was worked out for.
    expect(archive('CHECKLISTS')).toEqual(GONE);
    const nested = { ...HELD, first: 'one/Checklists', files: [{ path: 'one/Checklists/DEP.md', rules: 1 }] };
    expect(archive('Checklists', nested)).toEqual(GONE);
    // Nothing is known of the files: closed.
    expect(archive('anything', { ...HELD, first: null, files: null })).toEqual(CLOSED);
  });

  it('is made and brought back without one', () => {
    for (const op of ['create_ruleset', 'restore_ruleset']) {
      expect(judged([{ op, name: 'secret' }], { ...HELD, files: null }, policy()), op).toBeNull();
      expect(judged([{ op }]), op).toEqual(BAD);
    }
  });
});
