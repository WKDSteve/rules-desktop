**This is not a release.** It is the newest state of `main`, rebuilt after every green CI run and replaced each time. Nothing here is signed or tested by hand; use a release for anything that matters. The program reads the rule set and can make, change, retire, reinstate and move rules, with Undo and a conflict center; a rule set with no class on the device is never written.

**Windows** (x86-64), **Linux** (x86-64) and **macOS** (Apple silicon: built and installed by the CI, never started on a real Mac). The files of this page are plain downloads: no GitHub login and no token.

**Linux and macOS:** install for the current user (no root; the script picks the archive of your system, checks it against `SHA256SUMS` and runs `rules-hub install`):

```
curl -fsSL https://github.com/WKDSteve/rules-desktop/releases/download/latest/install.sh | sh
```

Run it again to update. `uninstall.sh` removes it again. The archives are `rules-hub-x86_64-unknown-linux-gnu.tar.gz` and `rules-hub-aarch64-apple-darwin.tar.gz` (the program, its LICENSE and the third-party notices of the page); on macOS an archive downloaded by a browser is quarantined, the script's own download is not.

**Windows:** download, check, install; nothing runs a script from the internet. For the current user, no administrator rights, in your own PowerShell (not elevated):

1. Download `rules-hub-windows-x86_64.exe` and `SHA256SUMS` from this page in the browser. The browser marks both as coming from the internet, so Windows checks them as any download.
2. Check the file in a PowerShell session in the download folder (a wrong or missing checksum says WRONG):

   ```powershell
   $f = 'rules-hub-windows-x86_64.exe'; if ((Get-Content .\SHA256SUMS) -match "^$((Get-FileHash .\$f).Hash)\s+\*?$f$") { 'checksum ok' } else { 'checksum WRONG: delete the file' }
   ```

3. Install it from there: `& .\rules-hub-windows-x86_64.exe install` (`install --shortcut` adds a link on the desktop).

With the GitHub CLI, check the attestation too: `gh attestation verify .\rules-hub-windows-x86_64.exe -R WKDSteve/rules-desktop`. To update, install the newer build the same way.

A double click on the file starts the hub in the background and opens the browser (a second click finds the running hub). Windows SmartScreen warns about an unsigned program: "More info", then "Run anyway". `rules-hub uninstall` or `uninstall.ps1` removes it again; `SHA256SUMS` holds the checksums of all files.

The program needs **Neovim 0.12 or newer**, checkouts of `rules.nvim` and `lib.nvim` (the engine; found through `RULES_ENGINE_DIR` and `LIB_NVIM_DIR`, `REPOS_DIR`, or the settings file) and your rules vault (`RULES_VAULT`). Without them the page says what is missing. `rules-hub --version` names the commit this file was built from; `rules-hub stop` ends the hub. See `docs/USAGE.md` and `docs/WORKFLOW.md`.
