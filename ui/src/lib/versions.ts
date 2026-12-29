// What the page "About" of the options shows (the panel is the kit's, the same in every app): the build of this page
// (`__BUILD__`, buildInfo.ts) put together with what the hub says of itself and of the engine that answers (`about`).

import type { Versions } from 'appkit-ui/versions';
import type { About } from './api';
import type { BuildInfo } from './buildInfo';
import { REPO_URL } from './docs';

const KIT_REPO = 'https://github.com/WKDSteve/appkit';

/** The words of this app around the panel. */
export interface VersionsWords {
  /** `Neovim {version}`: what runs the engine of the hub. */
  neovim: (version: string) => string;
  /** The engine answers, but names no commit. */
  noCommit: string;
  /** Why the engine did not answer (`engine_timeout`), as a sentence; the word itself when there is none. */
  problem: (word: string) => string;
}

/** The operating system the browser names, where it does (Chromium); null elsewhere, never a guess from the agent string. */
export function systemOf(nav: object): string | null {
  const platform = (nav as { userAgentData?: { platform?: unknown } }).userAgentData?.platform;
  return typeof platform === 'string' && platform !== '' ? platform : null;
}

/**
 * `about`: what the hub answered, null when it did not. `variant`: the page of the hub, or the single file without one
 * (there the version of the app is the commit of the page: it has no program with a number).
 */
export function versionsOf(
  about: About | null,
  build: BuildInfo,
  variant: 'desktop' | 'web',
  system: string | null,
  words: VersionsWords,
): Versions {
  const engine = about?.engine ?? null;
  const problem = about?.engineProblem ?? null;
  return {
    app: {
      name: about?.app ?? 'rules-desktop',
      version: variant === 'web' ? null : (about?.version ?? null),
      commit: build.commit,
      buildNumber: build.buildNumber,
      date: build.date,
      channel: build.channel,
      tag: build.tag,
      repo: REPO_URL,
    },
    parts: [
      { name: 'appkit', version: build.kit.version, commit: build.kit.commit, repo: KIT_REPO },
      { name: 'lib.nvim', version: null, commit: build.lib.commit, repo: build.lib.repo },
    ],
    engines: [
      {
        name: 'rules.nvim',
        repo: build.engine.repo,
        pinned: build.engine.commit,
        running: engine?.git ?? null,
        version: engine?.version ?? null,
        runtime: engine?.nvim ? (variant === 'web' ? engine.nvim : words.neovim(engine.nvim)) : null,
        problem: engine ? (engine.git ? null : words.noCommit) : problem ? words.problem(problem) : null,
      },
    ],
    env: { variant, os: system, arch: null },
  };
}
