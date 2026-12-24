// The Trusted Types policy of the web variant lets the worker's address through and nothing else.

import { expect, it } from 'vitest';
import { POLICY_NAME, workerTrust } from './trust';

it('takes the address of a blob it made, and no other string', () => {
  let rules: { createScriptURL(url: string): string } | null = null;
  const names: string[] = [];
  const workerUrl = workerTrust({
    trustedTypes: {
      createPolicy: (name, given) => {
        names.push(name);
        rules = given;
        return { createScriptURL: (url) => `trusted ${given.createScriptURL(url)}` };
      },
    },
  });
  expect(workerUrl(new Blob(['x']), { createObjectURL: () => 'blob:1' })).toBe('trusted blob:1');
  expect(names).toEqual([POLICY_NAME]);
  expect(() => rules?.createScriptURL('blob:2')).toThrow(TypeError);
  expect(() => rules?.createScriptURL('https://example.org/x.js')).toThrow(TypeError);
});

it('passes the address on where the browser has no Trusted Types', () => {
  expect(workerTrust({})(new Blob(['x']), { createObjectURL: () => 'blob:1' })).toBe('blob:1');
});
