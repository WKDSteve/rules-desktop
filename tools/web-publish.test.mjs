// Tests of tools/web-publish.mjs and of the shape of web.yml:  node --test "tools/*.test.mjs"
//
// Against a local rules-web (a bare origin, empty as the real one was, and its clone) whose pre-commit hook refuses a byte
// order mark inside rules.html unless the file has the attribute `control-chars`, as the global hook of the runner does.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { ATTRIBUTES, pageOf, publish } from "./web-publish.mjs";

const HOOK = `#!/bin/sh
bom="$(printf '\\357\\273\\277')"
if git show :rules.html | LC_ALL=C grep -q "$bom"; then
  case "$(git check-attr control-chars -- rules.html)" in
    *": set") ;;
    *) echo "pre-commit: rules.html: byte order mark inside the file" >&2; exit 1 ;;
  esac
fi
`;
const SHA = "a".repeat(40);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

let root, origin, clone, artifact, page;

function git(cwd, ...args) {
  const run = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(run.status, 0, `git ${args.join(" ")}: ${run.stderr}`);
  return run.stdout.trim();
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "rules-desktop-web-publish-"));
  origin = join(root, "origin.git");
  clone = join(root, "clone");
  artifact = join(root, "artifact");
  page = join(artifact, "rules.html");
  const hooks = join(root, "hooks");
  for (const dir of [hooks, artifact]) mkdirSync(dir);
  writeFileSync(join(hooks, "pre-commit"), HOOK);
  chmodSync(join(hooks, "pre-commit"), 0o755);
  git(root, "init", "--quiet", "--bare", "--initial-branch=main", origin);
  git(root, "clone", "--quiet", origin, clone);
  for (const [k, v] of [
    ["user.email", "test@example.invalid"],
    ["user.name", "test"],
    ["commit.gpgsign", "false"],
    ["core.hooksPath", hooks],
    ["core.autocrlf", "true"],
  ])
    git(clone, "config", k, v);
  writeFileSync(page, `<!doctype html>\n<script>const ws = "${String.fromCharCode(0xfeff)}";</script>\n`);
});

afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

test("the hook of the test refuses the page without the attribute (else the next test proves nothing)", () => {
  writeFileSync(join(clone, "rules.html"), readFileSync(page));
  git(clone, "add", "--", "rules.html");
  const run = spawnSync("git", ["commit", "--quiet", "-m", "x"], { cwd: clone, encoding: "utf8" });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /byte order mark/);
});

test("the first page goes into an empty repository, whatever its clone calls the branch", () => {
  git(clone, "symbolic-ref", "HEAD", "refs/heads/master");
  assert.equal(publish({ clone, page, sha: SHA, ref: "main" }), "published");
  assert.equal(git(origin, "log", "-1", "--format=%s", "main"), `rules.html, built from rules-desktop@${SHA} (main)`);
  assert.equal(git(origin, "ls-tree", "--name-only", "main"), [".gitattributes", "LICENSE", "README.md", "SHA256SUMS", "rules.html"].join("\n"));
  assert.equal(`${git(origin, "show", "main:.gitattributes")}\n`, ATTRIBUTES);
  // A checkout that turns line ends into CRLF gets the bytes the sum was made of.
  const other = join(root, "other");
  git(root, "clone", "--quiet", "-c", "core.autocrlf=true", origin, other);
  assert.deepEqual(readFileSync(join(other, "rules.html")), readFileSync(page));
  assert.equal(readFileSync(join(other, "SHA256SUMS"), "utf8"), `${sha256(readFileSync(page))}  rules.html\n`);
});

test("the same page again is not committed again, another one is", () => {
  publish({ clone, page, sha: SHA, ref: "main" });
  const tip = git(origin, "rev-parse", "main");
  assert.equal(publish({ clone, page, sha: "b".repeat(40), ref: "main" }), "same");
  assert.equal(git(origin, "rev-parse", "main"), tip);
  writeFileSync(page, "<!doctype html>\nnewer\n");
  assert.equal(publish({ clone, page, sha: "b".repeat(40), ref: "main" }), "published");
  assert.equal(git(origin, "rev-list", "--count", "main"), "2");
});

test("the artifact is rules.html alone, with the sum the build named; else the command publishes nothing", () => {
  const sum = sha256(readFileSync(page));
  assert.equal(pageOf(artifact, sum), page);
  assert.throws(() => pageOf(artifact, "0".repeat(64)), /the build named 0000/);
  assert.throws(() => pageOf(artifact, ""), /not a SHA-256/);
  const command = (named) => spawnSync(process.execPath, [join(import.meta.dirname, "web-publish.mjs"), `--clone=${clone}`,
    `--artifact=${artifact}`, `--sum=${named}`, `--sha=${SHA}`, "--ref=main"], { encoding: "utf8" });
  assert.equal(command("0".repeat(64)).status, 1);
  writeFileSync(join(artifact, "README.md"), "more");
  assert.throws(() => pageOf(artifact, sum), /not rules\.html alone/);
  assert.equal(command(sum).status, 1);
  assert.equal(git(origin, "for-each-ref"), "");
  // The positive counterpart: the same command with a good artifact.
  rmSync(join(artifact, "README.md"));
  assert.equal(command(sum).stdout, "published\n");
  rmSync(page);
  assert.throws(() => pageOf(artifact, sum), /holds nothing/);
});

test("web.yml: the packages of the page run only on GitHub's machine, and only a push to main starts it by itself", () => {
  const read = (name) => readFileSync(join(import.meta.dirname, "..", ".github", "workflows", name), "utf8").replaceAll("\r\n", "\n");
  const workflow = read("web.yml");
  const [head, body] = workflow.split("\njobs:\n");
  assert.match(head, /workflow_run:\n {4}workflows: \[ci\]\n {4}types: \[completed\]\n {4}branches: \[main\]/);
  assert.doesNotMatch(head, /^ {2}(pull_request|pull_request_target|push|issue_comment):/m);
  const jobs = Object.fromEntries(`\n${body}`.split(/\n(?= {2}[a-z-]+:\n)/).slice(1).map((text) => [/^ {2}([a-z-]+):/.exec(text)[1], text]));
  assert.deepEqual(Object.keys(jobs), ["decide", "build", "publish"]);
  assert.match(jobs.decide, /workflow_run\.event == 'push'/);
  assert.match(jobs.decide, /head_repository\.full_name == github\.repository/);
  assert.match(jobs.build, /runs-on: windows-2025/);
  for (const name of ["decide", "publish"]) {
    assert.match(jobs[name], /runs-on: \[self-hosted, windows\]/);
    assert.doesNotMatch(jobs[name], /pnpm|npm |npx/, name);
  }
  assert.match(jobs.publish, /needs: \[decide, build\]/);
  // `decide` and `publish` ask for the published commit in the same words; tools/web-decide.test.mjs runs those of `decide`.
  const asked = /log -1 --format=%s .*/;
  assert.equal(asked.exec(jobs.publish)[0], asked.exec(jobs.decide)[0]);
  // The artifact of this run and no other.
  assert.doesNotMatch(jobs.publish, /run-id:|github-token:|repository:/);
  // The versions are those of ci.yml, whose job `web` tests the same page.
  for (const key of ["NODE_VERSION", "PNPM_VERSION"]) {
    const line = new RegExp(`^  ${key}: .*$`, "m");
    assert.ok(line.exec(workflow), key);
    assert.equal(line.exec(workflow)[0], line.exec(read("ci.yml"))[0], key);
  }
});
