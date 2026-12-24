# The web variant: one file, no installation

`rules.html` is the page of rules-desktop as a single file. It is opened from disk (`file://`) in a browser, asks for the
folder of the rules vault, shows it (families, rules, search, views, coverage) and changes its rules. There is no hub, no
server and nothing to install; Neovim is not needed either.

```
pnpm --dir ui install --frozen-lockfile
pnpm --dir ui web:build      # ui/dist-web/rules.html and SHA256SUMS
```

The build takes the engine from the commits of `engine.lock`, out of the checkouts `RULES_ENGINE_DIR` and `LIB_NVIM_DIR`
(else `$REPOS_DIR/rules.nvim` and `$REPOS_DIR/lib.nvim`).

A built page is in the repository `WKDSteve/rules-web` (private) with its `SHA256SUMS`: clone it, open `rules.html`, and
update with `git pull`. The workflow `web.yml` puts it there after a green CI run of `main`, when something of the page
changed; the comment at the top of the file names the commit it was built from.

## Using it

- The folder is the one with `rulesets` in it. Read are its `.md` files, its `.rules.json` and the
  `.gitkeep` of an empty rule set; hidden folders and `node_modules` are not entered.
- *Options > Choose another folder* leads back to the choice.

Not in this page: the waivers (they belong to a project, a folder beside the vault) and opening a file in the editor.

## Browsers

| | Chrome, Edge | Firefox, Safari (desktop) |
| --- | --- | --- |
| Way to the folder | folder picker | file field that takes a folder; the page gets a copy of the files |
| Read, search, views | yes | yes |
| Change rules | yes | no: the page says *read only* and offers nothing that writes |
| Changes on disk | seen on focus and every 30 seconds | choose the folder again |
| Folders used before | remembered (the browser may ask for the permission again after a restart) | no |

Safari on iPhone and iPad does not say where in the folder a file lies, so a vault cannot be read there. The table stands
on the browser tests, which run in Chrome and in Playwright's Firefox and WebKit (`ui/e2e-web/engines.spec.ts`,
`readonly.spec.ts`); WebKit stands in for Safari, a real one was not tried.

## Writing

- **A rule set is written only when it has a class** (*Sources > Set a class*), as in the hub. The classes are kept in this
  browser for the chosen folder, not in the folder; forgetting the folder forgets them. A browser that does not remember
  the folder (a private window) keeps no class, so there the rules are only shown.
- The engine changes its copy, and the page writes what changed into the folder. **A file that changed on disk since it was
  read is not written over**: nothing is written, and the page shows what is in the folder.
- A write that fails half way is taken back. What could not be taken back is named.
- While a file could not be read (too large, not allowed) nothing is written: the engine would not know of it.
- Nothing is committed: that stays with git.

## How it works

The interface is the same as the hub's. It talks to its hub through one `fetch`, and here that one is answered in the page
(`ui/src/web/hub.ts`), route by route as `crates/rules-hub` does. The engine is the same rules.nvim: its Lua sources run in
a Lua VM as WebAssembly ([wasmoon](https://github.com/ceifa/wasmoon)) in a worker, with a small stand-in for the parts of
Neovim it uses. The worker, the stand-in, the folder and the packer come from appkit's web-kit.

| File | What |
| --- | --- |
| `ui/web/engine-bundle.mjs` | the Lua sources of the pinned commits; a module that is missing refuses the build |
| `ui/web/rules_web.lua` | the door of the engine: `rules.api`, and the texts for the search |
| `ui/web/pack.mjs` | the single file, its policy and the notices of what it carries |
| `tools/web-decide.mjs`, `tools/web-publish.mjs` | whether and how `web.yml` publishes to `rules-web` |
| `ui/src/web/` | the hub of the page, what may be written (`ops.ts`), the folder (`session.ts`), the way in |

## What it may do

- **Nothing leaves the page.** The policy in the file (`default-src 'none'`, no `connect-src`) lets it load and send
  nothing; the browser tests count the requests: none.
- **No string becomes code.** Trusted Types are required; the only policy of the page lets the address of its own worker
  through. A rule's text is shown as text, and a rule's `check` is never run.
- **What is kept is in this browser**: the folders used before (IndexedDB `rules-web`), language, theme and views. Every
  page opened from disk shares this storage in some browsers, so do not open pages you do not trust from disk in the same
  browser profile. The page keeps no text of a rule.

## Tests

```
pnpm --dir ui web:test      # the pinned engine behind the hub of the page, and the packer
pnpm --dir ui web:e2e       # the built file from disk (after web:build); --project=chrome without Playwright's Firefox, WebKit
```

With `RULES_WEB_COMPARE=1` every answer of the engine in the page is held against a real `nvim` on the same vault.
