// What the buttons of a rule's files need besides the upload (views/AttachBar.svelte): the folder a file goes to, the
// name of a picture taken here, and one picture of the screen (`appkit-ui/capture`). This page records nothing and uses
// no camera.
import { policyOf, screenBlocked, screenFrame, stopStream, type Blocked as KitBlocked, type ScreenEnv } from 'appkit-ui/capture';

/** The folder below `assets/` of the rule set a file goes to; none: the engine sorts it by its ending. */
export type AssetKind = 'video' | 'image' | 'screenshot';

/** Why a picture of the screen cannot be started here. */
export type Blocked = KitBlocked | 'insecure';

/** What the page asks the browser: replaced in the tests. */
export interface MediaEnv extends ScreenEnv {
  secure: boolean;
}

export function mediaEnv(win: Window = window): MediaEnv {
  return { secure: win.isSecureContext, devices: win.navigator.mediaDevices, allows: policyOf(win.document) };
}

/** Whether a picture of the screen can be started, and why not. `null`: the page may ask (the person can say no). */
export function screenshotBlocked(env: MediaEnv): Blocked | null {
  return env.secure ? screenBlocked(env) : 'insecure';
}

const two = (n: number): string => String(n).padStart(2, '0');

/** `screenshot-2026-12-25-101502.png`: the local time, so that two pictures of a day do not clash. */
export function captureName(at: Date): string {
  const day = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  return `screenshot-${day}-${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}.png`;
}

/** The person closed the choice of the screen, or said no: nothing to tell. */
export function cancelled(error: unknown): boolean {
  const name = error instanceof Error ? error.name : '';
  return name === 'NotAllowedError' || name === 'AbortError' || name === 'SecurityError';
}

/**
 * One picture of what the person chooses to show (a screen, a window, a tab), as a PNG. The capture ends as soon as
 * the picture is taken, also when taking it fails.
 */
export async function screenPicture(
  devices: Pick<MediaDevices, 'getDisplayMedia'>,
  video: HTMLVideoElement = document.createElement('video'),
  frame: (video: HTMLVideoElement, stream: MediaStream) => Promise<Blob> = screenFrame,
): Promise<Blob> {
  const stream = await devices.getDisplayMedia({ video: true, audio: false });
  try {
    return await frame(video, stream);
  } finally {
    video.srcObject = null;
    stopStream(stream);
  }
}
