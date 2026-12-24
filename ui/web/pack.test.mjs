// The packer of the single file: whose licences it carries, and that its policy names the policy of the page.

import { describe, expect, it } from 'vitest';
import { packageDir, packageNotice } from './bundled-packages.mjs';
import { CSP, notices } from './pack.mjs';
import { POLICY_NAME } from '../src/web/trust.ts';

const MIT = 'MIT License\n\nCopyright (c) A\n\nPermission is hereby granted, and so on.';
const lock = { commit: 'c1', lib_commit: 'c2' };
const wasmoon = { name: 'wasmoon', version: '1', license: 'MIT', text: MIT };
const own = { name: 'appkit-ui', version: '0', license: 'MIT', text: null };

describe('the notices', () => {
  it('name every package with the text of its licence, and the engine with its commits', () => {
    const text = notices([own, { name: 'a', version: '1.2', license: 'MIT', text: MIT }], { lock, wasmoon });
    for (const part of ['rules.nvim c1', 'lib.nvim c2', 'a 1.2 (MIT)', 'wasmoon 1 (MIT)', 'Lua.org', 'Emscripten', 'inspect.lua']) {
      expect(text).toContain(part);
    }
    expect(text).not.toContain('appkit-ui');
  });

  it('refuse a package without a licence text', () => {
    const bare = { name: 'bare', version: '1', license: 'MIT', text: null };
    expect(() => notices([wasmoon, bare], { lock, wasmoon })).toThrow(/bare/);
  });
});

it('a module is traced to its package, one of the app to none', () => {
  const dir = packageDir(`${import.meta.dirname.replaceAll('\\', '/')}/../node_modules/svelte/src/index-client.js?x=1`);
  expect(packageNotice(dir)).toMatchObject({ name: 'svelte', license: 'MIT', text: expect.stringContaining('Permission') });
  expect(packageDir('E:/x/ui/src/main.web.ts')).toBeNull();
  expect(() => packageDir('/nowhere/node_modules/gone/index.js')).toThrow(/gone/);
});

it('the policy of the file names the policy the page makes, and wants one for every script', () => {
  expect(CSP).toContain("require-trusted-types-for 'script'");
  expect(CSP.match(/trusted-types ([^;]+)$/)?.[1]?.split(' ')).toContain(POLICY_NAME);
});
