![rules-desktop](assets/icons/rules-desktop/png/rules-desktop-128.png)

# rules-desktop

[![wkd](https://img.shields.io/badge/wkd-family-c6ff3d)](https://wkdsteve.github.io/wkd/apps/rules-desktop/)

A local web UI and desktop app for the rule set of [rules.nvim](https://github.com/WKDSteve/rules.nvim):
browse the rules, search them, create, change, retire and move them, in the browser first and as a small
native app after that. The sibling of [tasks-desktop](https://github.com/WKDSteve/tasks-desktop), built on the same
parts and meant to look and behave like it.

**Status: alpha, early development. No release yet.** The newest state of `main` is on the pre-release [`latest`](https://github.com/WKDSteve/rules-desktop/releases/tag/latest) (builds for Windows, Linux and macOS, rebuilt after every green CI run, unsigned; a plain download, no GitHub login needed). The interface reads and writes: you can make, change, retire, reinstate and move rules, several at once, with Undo and a conflict center. It reads: the hub serves families, rules,
search, findings and the rule detail, follows the rule files live and passes its security matrix, axe and a corpus of
hostile rules in the browser. The native shell follows the phases below. It is not a release: use it to look, not to rely on. How to
use it: [docs/USAGE.md](docs/USAGE.md), a walk through one sitting in [docs/WORKFLOW.md](docs/WORKFLOW.md); what it does about security: [docs/SECURITY.md](docs/SECURITY.md).

## What it is for

`rules.nvim` loads a rule set from Markdown files, where every rule is a fenced `rule` block with the prose under it,
and checks a project against it. It is an engine with no rules of its own. What it does not have yet is a way to *write*
rules: find the next free id of a family, add a block without touching the text around it, retire a rule without ever
reusing its id. That is what `tasks.nvim` has for tasks, and this app is the window onto it.

It is **not** a place to run the checks or to let an agent work the manual rules: that stays in
[docmap-desktop](https://github.com/WKDSteve/docmap-desktop). This app is about the rule set itself.

## Principles

- **The engine is the only writer.** The app never parses or formats a rule block. It talks to rules.nvim through
  versioned documents (`rules-export/1` to read, `rules-ops/1` to write), the same shape tasks.nvim uses for tasks.
- **The text around a rule is not touched.** Writing replaces exactly one block; everything else in the file stays
  byte for byte. A block that holds code (a function, a comment) is shown, not rewritten.
- **Loopback only, token always.** Host and Origin are checked, there is no data endpoint without a session.
- **Data classes fail closed.** A rule set source without an entry in the per-device configuration is treated as not
  released; public and private rule sets are never mixed.
- **No console window, nothing left behind.** Every program the hub starts is a child bound to it, a program of
  somebody else started visibly, or a link the system opens; the list is in [docs/PROCESSES.md](docs/PROCESSES.md).
- **A rule set is code.** The app never runs a rule's `check`, and rule text is shown as text.
- rules.nvim stays a pure Lua plugin. This repository holds the hub, the UI and the native shell.

## Plan

| Phase | What |
| --- | --- |
| format | decide the storage format by measuring a round trip over every rule block of the real rule sets |
| lib, engine | the shared contract modules in lib.nvim, then `rules-export/1` and `rules-ops/1` in rules.nvim |
| nvim | `:Rules new`, `set`, `retire`, `move`, `list` in Neovim, useful without this app |
| shared | the parts this app has in common with tasks-desktop (server guard, sessions, shell, design tokens) move into one shared kit |
| ui-read | the hub and a read-only interface: families, rules, findings, search |
| ui-write | create, change, retire and move rules, conflict center, undo |
| shell | a thin native shell (Tauri), installer |
| waiver | waivers and coverage |

The planning notes live outside this repository, in the maintainer's task vault.

## Without an installation

The page also exists as one file, `rules.html`: it is opened from disk in a browser, reads and writes the folder of the rules
vault you choose, and needs no hub, no server and no Neovim. Every green state of `main` that changes it is put into the
repository `rules-web` (private); `pnpm --dir ui web:build` makes it from a checkout. What it can and cannot do:
[docs/WEB.md](docs/WEB.md).

## Running the hub

`install` (every way: the install line, `scripts\build-install.ps1`) makes the program a command named after the
app, `rules-desktop`, in every new terminal (PowerShell, cmd, Git Bash): a starter in
`%LOCALAPPDATA%\appkit-family\bin`, which goes on the PATH of your user once; `uninstall` takes it away. It is the
same program as `rules-hub` below, so every command works under both names, and the verbs are those of the other hub
apps:

```
rules-desktop                 start the hub when it does not run, and open the page
rules-desktop open            the same: open the page, starting the hub first when needed
rules-desktop open --rule <id>  the page at that rule (another app of the family asks for it)
rules-desktop start [--open]  run the hub in the background (log in the config folder)
rules-desktop stop | quit     end it
rules-desktop restart [--open]  stop, then start
rules-desktop status [--json] does it run (process, port, version)? exit code 0 yes, 1 no
rules-desktop link            print a one-time pairing link (for a phone, a tunnel or a script)
rules-desktop logs [-f] [-n N]  the end of the log of the hub in the background
rules-desktop paths           where the program, the settings and the log are
rules-desktop version         the version
rules-desktop help [<cmd>]    all commands, or one
rules-desktop completions <shell>  tab completion script for powershell or bash
rules-desktop serve [--port N]                 run the hub until Ctrl-C
rules-desktop autostart on|off|status
rules-desktop install [--autostart] [--shortcut] [--no-path]
rules-desktop uninstall [--purge-settings]
```

Tab completion: put `rules-desktop completions powershell | Out-String | Invoke-Expression` in your PowerShell profile (`$PROFILE`),
or `source <(rules-desktop completions bash)` in `~/.bashrc`.

Exit codes: 0 done, 1 failed, 2 wrong arguments. `open` printed the pairing link in earlier versions; that is `link`
now, and `open --launch` still works and does what `open` does.

Without an argument (a double click, the link in the Start menu) it starts the hub in the background and opens
the browser. The program of a rolling build or a release is a window program: a double click, the link and the
login entry open no console window, and an error shows in a message box (a debug build is a console program).
Called as `rules-hub.exe` from a terminal it writes its output there, but the prompt comes back at once (the shell
does not wait for a window program), so a script needs `(& rules-hub --version | Out-String).Trim()`. The command
`rules-desktop` has no such trap: its starter waits for the program and hands its output and exit code back.

A hub in the background has no window to close, so it ends itself: a while after the last page closed (ten minutes;
`RULES_DESKTOP_ALONE_SECS` sets it), unless it has an order to stay: it starts with your login, a device is paired
with it, `"keep_running": true` stands in `config.json`, or what started it says so (hub-desktop, for the hubs it starts itself). A start that opens the page (a double click, `start
--open`) stops the hub it started again when the page cannot be opened. A hub in a terminal (`serve`) is ended there,
with Ctrl-C or `rules-hub stop`.

To install it for your user without administrator rights, see [Install](#install) below.

It needs a Neovim (0.12 or newer), a rules.nvim checkout and the rules vault: `RULES_NVIM`,
`RULES_ENGINE_DIR` (else `$REPOS_DIR/rules.nvim`) and `RULES_VAULT`, or the same as keys of
`config.json` in the config folder (`%APPDATA%\rules-desktop`, `~/.config/rules-desktop`;
`RULES_DESKTOP_CONFIG_DIR` moves it). The default port is 17616 (`RULES_DESKTOP_PORT`). Which rule set
may be shown as what is decided per device in `sources.json` in the same folder; a rule set without an
entry is shown as unclassified, and a `sources.json` that cannot be read stops the start.

## Install

There are two channels, and both carry an install script that installs exactly their build:

- **A release** (a tag `vX.Y.Z`, published by hand after a draft was tried).
- **The rolling build** (the pre-release `latest`): the newest green commit of `main`, rebuilt after every CI run,
  for trying what is new and not for anything that matters.

Both carry Windows (x86-64), Linux (x86-64) and macOS (Apple silicon): Windows builds on the
maintainer's self-hosted Windows runner, Linux and macOS on GitHub-hosted runners (see
[docs/RELEASING.md](docs/RELEASING.md)).

**Linux and macOS:** install for the current user (no root; the script picks the archive of your system, checks it
against `SHA256SUMS` and runs `rules-hub install`):

```
curl -fsSL https://github.com/WKDSteve/rules-desktop/releases/download/latest/install.sh | sh
# a release: the same with the tag in place of latest, e.g. .../releases/download/v0.1.0/install.sh
```

The script takes the archive of your system (`rules-hub-x86_64-unknown-linux-gnu.tar.gz` or
`rules-hub-aarch64-apple-darwin.tar.gz` on `latest`, `rules-hub-<version>-<triple>.tar.gz` in a release); run it
again to update, `uninstall.sh` of the same page removes it (`sh uninstall.sh [--purge-settings]`). Linux is built on
x86-64 (ubuntu 22.04); the macOS build (Apple silicon) is required like the others: the CI builds, installs and
uninstalls it, but it has not been started on a real Mac.

**Windows:** for one user, without administrator rights, in your own terminal (not elevated, not from inside a
program that sandboxes AppData). Download, check, install; nothing runs a script from the internet:

1. Download the program and `SHA256SUMS` in the browser: on the
   [rolling build](https://github.com/WKDSteve/rules-desktop/releases/tag/latest) `rules-hub-windows-x86_64.exe`, in a
   [release](https://github.com/WKDSteve/rules-desktop/releases) `rules-hub-<version>-x86_64-pc-windows-msvc.zip`
   (the browser marks both as coming from the internet, so Windows checks them as any download).
2. Check it in a PowerShell session in the download folder (`$f` is the file you downloaded; a wrong or missing
   checksum says WRONG):

   ```powershell
   $f = 'rules-hub-windows-x86_64.exe'; if ((Get-Content .\SHA256SUMS) -match "^$((Get-FileHash .\$f).Hash)\s+\*?$f$") { 'checksum ok' } else { 'checksum WRONG: delete the file' }
   ```

3. Install it from there: `& .\rules-hub-windows-x86_64.exe install` (a release: unpack the zip in the Explorer,
   then `& .\rules-hub.exe install`); `install --shortcut` adds a link on the desktop.

`rules-hub install` copies the program to its place in one step and brings a running hub back. It ends with the whole
call that starts it: the command `rules-desktop`, or the program with its whole path (install does not put the
program's own folder on `PATH`; the Start menu entry starts it too). The installation that is there is found and
replaced, never a second one beside it: to update, download the newer program and install it the same way. Nothing
registers the hub with your login by itself: the menu Options of the page has a switch, as have
`rules-hub autostart on|off` and the tile of hub-desktop. All three show the same state: while hub-desktop starts with
your login it starts the hub (`start_with_hub`), otherwise the hub's own login entry does. With the GitHub CLI, check
the attestation of the file too: `gh attestation verify <file> -R WKDSteve/rules-desktop`. Every build also carries
the install script of appkit's [release-kit](https://github.com/WKDSteve/appkit/tree/main/release-kit), stamped for
this app and the channel: it is for build machines (`scripts/test-install.*` try it against the hub in the CI of every
commit and in the build of every release), not the way a person installs.

**Or build this checkout and install it** (Rust and Node):
the same steps as the rolling build, then `rules-hub install` of the program built here. Nothing is downloaded but the packages
of the lock files, and a file built on the machine carries no mark for SmartScreen to stop.

```
.\scripts\build-install.ps1 [-BuildOnly] [-InstallArgs '--shortcut']
scripts/build-install.sh [--build-only] [-- --shortcut]      # Linux/macOS
```

```
.\scripts\uninstall.ps1 [-PurgeSettings]
sh scripts/uninstall.sh [--purge-settings]        # Linux/macOS (also attached to every build as uninstall.sh)
```

Uninstalling stops the hub, takes away the login entry and the link, and removes the program. Your settings stay
unless you ask; your vault and your rule sets are never touched. How a release is made:
[docs/RELEASING.md](docs/RELEASING.md).

## Working on it

How the repository is laid out, what comes from the shared kit and how the tests keep the temp dir clean:
[docs/DEVELOPING.md](docs/DEVELOPING.md).

## License

MIT, see [LICENSE](LICENSE).

<!-- connections:begin (written by the app-icons tool of the workshop; change integrations.json there, not this block) -->
## Connections

![rules-desktop: what it uses and what uses it](assets/graphs/rules-desktop.png)

**Uses**

- [appkit](https://github.com/WKDSteve/appkit): rules-desktop is built on appkit: guard, pairing and install (`appkit-core`, `appkit-hub`) and the page kit (`appkit-ui`). ([picture](assets/graphs/pair/rules-desktop--appkit.png))
- [rules.nvim](https://github.com/WKDSteve/rules.nvim): rules-desktop talks to rules.nvim as its engine (`rules-export/1`, `rules-ops/1`), pinned in `engine.lock`; the app never writes a rule itself. ([picture](assets/graphs/pair/rules-desktop--rules.nvim.png))

**Used by**

- [hub-desktop](https://github.com/WKDSteve/hub-desktop): hub-desktop shows rules-desktop as a tile and starts it, native or as a web app. ([picture](assets/graphs/pair/hub-desktop--rules-desktop.png))
<!-- connections:end -->

## Release channels

The rolling build has one channel, `latest`: the newest commit of `main` whose CI is green, rebuilt after every
green CI run and only ever moving forward. Releases are separate (`vX.Y.Z`). The channels an app has switched on
are the `channels:` line of the prepare step in `.github/workflows/rolling.yml`; `nightly` (the tip of `main`) and
`stable` (a `latest` that has stayed up for 14 days) are not switched on.
