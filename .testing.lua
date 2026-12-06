-- .testing.lua -- what the test sheets of this repository run against (testing.nvim, docs/SHEETS.md there).
-- The sheets in TESTS/sheets only name an app; how it starts is here, under testing.nvim's trust gate.
--
-- `ci`: the pipeline of `testing ci` / `testing ci commit` (testing.nvim docs/CI.md, "Native apps") as process steps,
-- so a commit is checked in a worktree of its own and never in the checkout other sessions work in. rules-desktop has
-- no Lua spec, so `--quick` has no spec selection to make: `quick` is the cheap part that reaches every diff (format,
-- the repository's own checks, svelte-check, vitest), `full` adds the page build (the hub embeds ui/dist), clippy and
-- the Rust tests, as the jobs hygiene, ui and rust of the CI. `browser` is the e2e tests (Playwright, the Chrome of the
-- machine, the engine as the machine finds it: RULES_ENGINE_DIR, else the rules.nvim checkout): not in `full`; run it
-- by name (`--profile=browser`). A worktree has no `target/` and no `node_modules`: start the run with
-- CARGO_TARGET_DIR set to the target of the main checkout (cargo locks it), pnpm links from its store. cargo and node
-- live on Windows, not in WSL2: start a quick run with `--no-wsl`.

-- On Windows pnpm is a shell script libuv cannot spawn, so the step starts the pnpm.cmd shim; elsewhere it is `pnpm`.
local pnpm = package.config:sub(1, 1) == "\\" and "pnpm.cmd" or "pnpm"

return {
  ci = {
    default = "full",
    profiles = {
      quick = {
        "fmt",
        "tools-test",
        "control-chars",
        "process-starts",
        "color-literals",
        "ui-install",
        "ui-check",
        "ui-test",
      },
      full = { "quick", "ui-build", "clippy", "rust-test" },
      browser = { "ui-install", "ui-build", "e2e" },
    },
    steps = {
      fmt = { run = { "cargo", "fmt", "--all", "--check" } },
      ["tools-test"] = { run = { "python", "-m", "unittest", "discover", "tools" }, timeout = "5m" },
      ["control-chars"] = { run = { "python", "tools/check-control-chars.py" }, timeout = "2m" },
      ["process-starts"] = { run = { "python", "tools/check-process-starts.py" }, timeout = "2m" },
      ["color-literals"] = {
        run = { "python", "tools/check-color-literals.py", "--root", "ui/src", "--tokens", "ui/src/palette.css" },
        timeout = "2m",
      },
      ["ui-install"] = {
        run = { pnpm, "--dir", "ui", "install", "--frozen-lockfile", "--prefer-offline" },
        timeout = "10m",
      },
      ["ui-check"] = { run = { pnpm, "--dir", "ui", "check" }, timeout = "10m" },
      ["ui-test"] = { run = { pnpm, "--dir", "ui", "test" }, timeout = "15m" },
      ["ui-build"] = { run = { pnpm, "--dir", "ui", "build" }, timeout = "10m" },
      clippy = {
        run = { "cargo", "clippy", "--workspace", "--all-targets", "--locked", "--", "-D", "warnings" },
        timeout = "40m",
      },
      ["rust-test"] = { run = { "cargo", "test", "--workspace", "--locked" }, timeout = "40m" },
      e2e = { run = { pnpm, "--dir", "ui", "e2e" }, timeout = "30m" },
    },
  },
  sheets = {
    -- the Chrome of the machine, as the e2e tests; playwright-core comes at the version of ui/pnpm-lock.yaml
    browser = { playwright_dir = "ui", channel = "chrome" },
    apps = {
      -- The hub of the run on a copy of the fixture vault (tools/sheet-hub.mjs): the debug binary and the real engine
      -- (RULES_ENGINE_DIR, LIB_NVIM_DIR), as ui/e2e/hub.ts starts them, in a folder of the run. The page is built first
      -- (the binary embeds ui/dist). The starter prints the pairing link once the engine answers and ends the hub when
      -- the sheet is done.
      ["hub"] = {
        build = {
          { "pnpm", "--dir", "ui", "build" },
          { "cargo", "build", "-p", "rules-hub", "--locked" },
        },
        run = { "node", "tools/sheet-hub.mjs", "${temp}", "47398" },
        ready = { stdout = "^http://127%.0%.0%.1:%d+/#pair=%x+$", as = "link" },
        env = { NVIM_MACHINE_ROLE = "workstation" },
      },
      -- The release build of rules-hub (a window program) started the way a link starts it (testing.nvim `start =
      -- "link"`: no standard handles, no console of a parent), against a config.json it cannot use in a folder of the
      -- run. The hub in the background ends at once on the config; the start sees that within about 2 s (appkit
      -- v0.62.0) and the program says so in a message box that names the cause from hub.log, its only window. Nothing
      -- outlives the sheet (the hub in the background ends at once on the config), and the person's settings and hub
      -- stay untouched (own folder, own port, no browser).
      ["link-start-error"] = {
        build = { "cargo", "build", "--release", "-p", "rules-hub", "--locked" },
        prepare = {
          "python",
          "-c",
          "import pathlib, sys; p = pathlib.Path(sys.argv[1]); p.parent.mkdir(parents=True, exist_ok=True);"
            .. " p.write_text(sys.argv[2])",
          "${temp}/cfg/config.json",
          '{ "port": ',
        },
        run = { "target/release/rules-hub.exe" },
        start = "link",
        window = "rules-hub",
        window_ms = 15000,
        env = {
          RULES_DESKTOP_CONFIG_DIR = "${temp}/cfg",
          RULES_DESKTOP_PORT = "47396",
          RULES_DESKTOP_NO_LAUNCH = "1",
          NVIM_MACHINE_ROLE = "workstation",
        },
      },
    },
  },
}
