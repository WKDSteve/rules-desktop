#!/usr/bin/env node
// Publishes the built page into a clone of rules-web (the last step of .github/workflows/web.yml):
//
//   node tools/web-publish.mjs --clone=<dir> --artifact=<dir> --sum=<sha256> --sha=<full id> --ref=<branch>
//
// The page was built and tested on another machine (job `build`) and comes as an artifact: `--artifact` must hold
// rules.html and nothing else, with the SHA-256 the build named in its output, or nothing is published.
// rules-web holds the page, SHA256SUMS, and what this repository keeps for it (ui/web/pages/README.md, LICENSE,
// .gitattributes); the notices of what the page carries are in the page. An empty rules-web is enough to start from.
// Nothing is committed when nothing changed.
//
// `-text`: a checkout with core.autocrlf must not change a byte, or the sum no longer fits. `control-chars`: the page
// holds a byte order mark on purpose (the whitespace list of the Svelte runtime), which the global pre-commit hook of the
// runner refuses in a file without this attribute.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, lstatSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ATTRIBUTES = "rules.html -text control-chars\nSHA256SUMS -text\n";

const repo = resolve(import.meta.dirname, "..");
const KEYS = ["clone", "artifact", "sum", "sha", "ref"];

function parse(argv) {
  const out = {};
  for (const arg of argv) {
    const m = /^--([a-z]+)=(.+)$/.exec(arg);
    if (!m || !KEYS.includes(m[1])) throw new Error(`unknown argument: ${arg}`);
    out[m[1]] = m[2];
  }
  for (const key of KEYS) if (!out[key]) throw new Error(`missing --${key}=`);
  return out;
}

function git(cwd, ...args) {
  const run = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (run.error) throw run.error;
  return run;
}

function must(cwd, ...args) {
  const run = git(cwd, ...args);
  if (run.status !== 0) throw new Error(`git ${args.join(" ")} failed (${run.status}):\n${run.stderr}${run.stdout}`);
}

const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

/** The page of the artifact folder `dir`: rules.html alone, a plain file with the SHA-256 `sum`. Throws otherwise. */
export function pageOf(dir, sum) {
  const names = readdirSync(dir);
  if (names.length !== 1 || names[0] !== "rules.html") throw new Error(`the artifact holds ${names.join(", ") || "nothing"}, not rules.html alone`);
  const page = join(dir, "rules.html");
  if (!lstatSync(page).isFile()) throw new Error("rules.html of the artifact is not a plain file");
  if (!/^[0-9a-f]{64}$/.test(sum)) throw new Error(`not a SHA-256: ${sum}`);
  const got = sha256(page);
  if (got !== sum) throw new Error(`rules.html of the artifact has the SHA-256 ${got}, the build named ${sum}`);
  return page;
}

/** Commits and pushes `page` to main of the clone's origin; "same" when that changed nothing. */
export function publish({ clone, page, sha, ref }) {
  copyFileSync(page, join(clone, "rules.html"));
  copyFileSync(join(repo, "ui", "web", "pages", "README.md"), join(clone, "README.md"));
  copyFileSync(join(repo, "LICENSE"), join(clone, "LICENSE"));
  writeFileSync(join(clone, ".gitattributes"), ATTRIBUTES);
  writeFileSync(join(clone, "SHA256SUMS"), `${sha256(page)}  rules.html\n`);
  must(clone, "add", "--", ".gitattributes", "LICENSE", "README.md", "SHA256SUMS", "rules.html");
  const diff = git(clone, "diff", "--cached", "--quiet").status;
  if (diff === 0) return "same";
  if (diff !== 1) throw new Error(`git diff failed (${diff})`);
  must(clone, "commit", "--quiet", "-m", `rules.html, built from rules-desktop@${sha} (${ref})`);
  // Named: what git calls the first branch of an empty repository is the machine's setting.
  must(clone, "push", "--quiet", "origin", "HEAD:refs/heads/main");
  return "published";
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const o = parse(process.argv.slice(2));
    const result = publish({ ...o, page: pageOf(o.artifact, o.sum) });
    console.log(result === "same" ? "rules-web holds this page already" : "published");
  } catch (e) {
    console.error(`web-publish: ${e.message}`);
    process.exit(1);
  }
}
