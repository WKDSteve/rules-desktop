# rules-web

The page of [rules-desktop](https://github.com/WKDSteve/rules-desktop) as a single HTML file that a browser opens from disk
(`file://`). No install, no program, no server: the file makes no network request (its policy forbids it), the engine of
[rules.nvim](https://github.com/WKDSteve/rules.nvim) runs inside the page, and the rules vault is a folder you pick.

The workflow `web.yml` of rules-desktop writes this repository, this README included. Do not edit the files by hand.

## Using it

```
git clone https://github.com/WKDSteve/rules-web.git
```

1. Check the file: `(Get-FileHash rules.html).Hash` must be the sum in `SHA256SUMS` (the case of the letters does not matter).
2. Open `rules.html` in Chrome or Edge (double click, or `file:///C:/repos/rules-web/rules.html` with your path).
3. Choose the folder of the vault, the one with `rulesets` in it.
4. To change rules, give their rule set a class first (*Sources > Set a class*). The page writes into the files of the
   folder and commits nothing: look at the change with git.

Firefox and Safari read a copy of the folder and only show it. Update with `git pull`, then reload the page.

What the page can and cannot do, and what it keeps in the browser, is in
[docs/WEB.md](https://github.com/WKDSteve/rules-desktop/blob/main/docs/WEB.md) of rules-desktop.

## Licenses

The page is MIT (`LICENSE`). The notices of what it carries, and the commit it was built from, are in the comment of
`rules.html`.
