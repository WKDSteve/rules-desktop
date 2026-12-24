// The tests of what makes the single file of the web variant (`pnpm web:test`): the pinned engine in a Lua VM behind the
// hub of the page, and the packer. Apart from `pnpm test`, because they need the checkouts of rules.nvim and lib.nvim
// (RULES_ENGINE_DIR, LIB_NVIM_DIR). RULES_WEB_COMPARE=1 also holds every answer against a real nvim.

import { defineConfig } from 'vitest/config';

export default defineConfig({ test: { environment: 'node', include: ['web/**/*.test.mjs'], testTimeout: 60_000 } });
