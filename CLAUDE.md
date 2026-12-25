# rules-desktop

A local web UI and desktop app for the rule set of rules.nvim: the hub (`crates/rules-hub`, Rust on appkit) and the
browser interface (`ui/`, Svelte 5, Vite, TypeScript). What it is and why: [README.md](README.md); usage, security,
processes and releasing: [docs/](docs/).

## What an agent must know

- **The engine is the only writer.** The app never parses or formats a rule block; it talks to rules.nvim through
  `rules-export/1` and `rules-ops/1` only. `ui/src/lib/contract.d.ts` is a copy of the engine's schema (CI compares
  them); `engine.lock` pins the engine.
- **Rule text is shown as text** and a rule's `check` is never run. Loopback only, token always (see
  [docs/SECURITY.md](docs/SECURITY.md)).
- **Every program the hub starts** is listed in [docs/PROCESSES.md](docs/PROCESSES.md); `tools/check-process-starts.py`
  enforces it.
- **Colours** are tokens of appkit-ui or of `ui/src/palette.css` (generated, never edited here);
  `tools/check-color-literals.py` refuses literals. No inline script, no `data:` URL (CSP `'self'`).
- **appkit** is pinned by one tag in `Cargo.toml` and `ui/package.json`; `tools/check-appkit-pin.py` checks both lock
  files. The `github:` dependency needs codeload.github.com for `pnpm install`.
  After every `pnpm add`/`pnpm update` in `ui/` run `python <appkit>/ci-kit/check_pnpm_resolution.py --lock
  ui/pnpm-lock.yaml` (the CI step `ci-kit/pnpm-resolution` runs the same): pnpm 10 can rewrite the `resolution:` of
  `appkit-ui`/`appkit-web` in `pnpm-lock.yaml` without `path:` (it works locally, a fresh `--frozen-lockfile` install
  extracts the whole appkit repository). Restore the lines from the base lock. It does not demand `gitHosted: true` or
  `integrity`: pnpm 10.29.2 writes `{path, tarball}`.
- **A fresh worktree** has no `ui/node_modules`: run `pnpm --dir ui install --frozen-lockfile` there (pnpm links from
  its store, seconds), never link the `node_modules` of another checkout (its kit can be older than this pin).
  `pnpm check`, `test` and `build` stop first when the installed kit is not the one of `ui/pnpm-lock.yaml`
  (`tools/check-installed-kit.mjs`, also after a pull that raised the pin). `testing ci commit` (`.testing.lua`, step
  `ui-install`) does the install itself.
- **Temp folders** in tests come from `Scratch` (Rust) or `ui/e2e/cleanup.ts`, never named by hand.
- **Checks** (see `.github/workflows/ci.yml`): `cargo fmt --all --check`, `cargo clippy --workspace --all-targets
  --locked -- -D warnings`, `cargo test --workspace --locked`; in `ui/`: `pnpm install --frozen-lockfile`,
  `pnpm check`, `pnpm test`, `pnpm build`, `pnpm e2e`; and `python -m unittest discover tools`,
  `node --test tools/check-installed-kit.test.mjs`,
  `python tools/check-start-size.py` and `python tools/check-dist-size.py ui/dist --budget 510` (after `pnpm build`; what is
  not needed at the start comes with a dynamic `import()`, as the help window does in `ui/src/lib/docs.ts`),
  `python tools/check-control-chars.py`, `python tools/check-process-starts.py`, `python tools/check-color-literals.py
  --root ui/src --tokens ui/src/palette.css`. Test sheets: `TESTS/sheets/` with `.testing.lua` (testing.nvim); they run
  with `--strict` in the profile `browser`, as the CI job `e2e` runs them.
- **Which system checks what** (hosted CI): Linux runs `hygiene`, `ui` and `rust-linux` (clippy and `cargo test
  --workspace`); Windows runs `rust` (the same, the release build as a window program, the install scripts), `e2e` and
  `web`. The local profiles run on the machine they are started on, so a branch for Unix is checked by `rust-linux`
  only. A test that does not apply to a system is `#[ignore = "n/a: <reason>"]` there, not compiled away.
- **Priority of the browser tests**: under Windows `pnpm e2e` raises itself to normal priority (`ui/e2e/priority.ts`,
  checked by `e2e/priority.spec.ts`), also below `testing ci commit`, which runs lowered: a BelowNormal process gets no CPU
  while processes of normal priority fill every core, and no longer wait helps against that.
- **Check cadence** with `testing ci commit` (`.testing.lua`): the default profile `full` contains **neither e2e nor
  the sheets**; the hosted CI runs both. Before a push that changes `ui/`, the hub or `TESTS/sheets`, also run
  `testing ci commit HEAD --base=@{upstream} --profile=browser` (in a worktree without upstream `--base=origin/main`):
  build, stage, e2e and the sheets of the `browser` engine with `--strict`. A CLEAN of `full` alone is not enough.

## Web platform
- Browser Support: Baseline Widely available (`.mwgrc`, `browserslist`). Newer features only behind feature detection with a fallback; polyfills where browsers still in use need them (rather one too many), run only after the check: dynamic `import()`, or bundled in a `file://` page.
- Before writing or changing HTML, CSS or client-side JS, use the `modern-web-guidance` skill (`search` → `retrieve` → verify). Not for Rust, backend, CI or build config.
- For open-ended modernisation: `npx -y modern-web-guidance@latest legacy-scan ui/src --json`, check each finding against `keepWhen`/`dropWhen`.
- Rules: the maintainer's ruleset for the web platform (private, so not named or cited here by id).
- `cd ui && pnpm lint:legacy` is a CI gate: the legacy scan of the pinned scanner (an exact devDependency of `ui`, the
  policy of `ui/pnpm-workspace.yaml` applies) finds nothing beyond `ui/lint/legacy-scan.baseline.json`. A new finding is
  fixed, or goes there with its reason; a new version of the scanner renews the file in the same commit.
  `.claude/settings.json` turns the tool's telemetry off and allows only `npx -y modern-web-guidance@latest *`.
- CSS is checked against the target of `.mwgrc` by Biome's `useBaseline` (`ui/biome.jsonc`, exact devDependency): `cd ui && pnpm lint:css`, a CI gate. A feature outside Baseline widely available goes behind `@supports` with its fallback before it.
- Git: in a cloud session (`CLAUDE_CODE_REMOTE` is set) never push to `main`, only to your own `claude/…` branch; a local session lands it by rebase and the device key re-signs it (`GIT-09`). "Push to main" (`GIT-01`) applies locally only.
