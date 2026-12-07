// How a new tab asks the open tabs of the page for their session (`Env.askSession`): one question of
// `appkit-ui/handoff` per start without a session, on the one channel of the page. An answer after the wait still
// reaches the page (`onLate`); the kit ends the late listener of a question when the next one starts, so a page that
// asks again and again holds one late listener, not one per question.

import { askForSession, type ChannelLike } from 'appkit-ui/handoff';

/** What a question needs from the window: its timers and 16 random bytes. */
export interface AskHost {
  random: () => Uint8Array;
  setTimeout: (run: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
}

/** `Env.askSession` on `channel`. */
export function askSessionOn(channel: ChannelLike, host: AskHost): (onLate: (token: string) => void) => Promise<string | null> {
  return (onLate) =>
    askForSession({
      channel,
      random: host.random,
      setTimeout: host.setTimeout,
      clearTimeout: host.clearTimeout,
      onLate,
    });
}
