The hub as a program for Windows, Linux and macOS, with the interface inside it. The program reads the rule set and can make, change, retire, reinstate and move rules, with Undo and a conflict center; a rule set with no class on the device is never written.

## Install (Windows)

Without administrator rights, for one user, in your own PowerShell (not elevated). Download, check, install; nothing
runs a script from the internet. No GitHub login or token is needed:

1. Download `rules-hub-<version>-x86_64-pc-windows-msvc.zip` (the version is the tag without its `v`) and
   `SHA256SUMS` from this page in the browser. The browser marks both as coming from the internet, so Windows
   checks them as any download.
2. Check the zip in a PowerShell session in the download folder (`$f` is the file you downloaded, with the version in
   place of `<version>`; a wrong or missing checksum says WRONG):

   ```powershell
   $f = 'rules-hub-<version>-x86_64-pc-windows-msvc.zip'; if ((Get-Content .\SHA256SUMS) -match "^$((Get-FileHash .\$f).Hash)\s+\*?$f$") { 'checksum ok' } else { 'checksum WRONG: delete the file' }
   ```

3. Unpack the zip in the Explorer (that keeps the mark on the files), then install from the unpacked folder:
   `& .\rules-hub.exe install` (`install --shortcut` adds a link on the desktop).

With the GitHub CLI, check the attestation of the file too: `gh attestation verify <file> -R WKDSteve/rules-desktop`.
The menu Options of the page registers the hub with your login, if you want that. To update, install a newer release the
same way (`rules-hub install` replaces the installation that is there); remove the program with `rules-hub uninstall`
or `uninstall.ps1` (your settings stay unless you add `-PurgeSettings` to the script; your vault is never touched).
The uninstall script comes from `scripts/` at this tag and is listed in `SHA256SUMS`.

## Install on Linux and macOS

For the current user, without root; the script takes the archive of your system, checks it against
`SHA256SUMS` and hands over to `rules-hub install`:

```
curl -fsSL https://github.com/WKDSteve/rules-desktop/releases/download/{tag}/install.sh | sh
```

`uninstall.sh` of this release removes it again. The macOS build (Apple silicon) is built,
installed and uninstalled by the CI, not started on a real Mac.

## Files

| System | Archive |
| ------ | ------- |
| Windows (x86-64) | `rules-hub-<version>-x86_64-pc-windows-msvc.zip` |
| Linux (x86-64) | `rules-hub-<version>-x86_64-unknown-linux-gnu.tar.gz` |
| macOS (Apple silicon) | `rules-hub-<version>-aarch64-apple-darwin.tar.gz` |

`SHA256SUMS` lists the checksum of every file (archive and scripts):

```
sha256sum -c SHA256SUMS --ignore-missing
```

The program is not signed yet: Windows may show SmartScreen for the download ("More info", then "Run anyway").

The rules engine (`rules.nvim`, Neovim 0.12 or newer) is not part of the archive.
