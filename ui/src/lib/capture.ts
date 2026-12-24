// What the buttons of a rule's files need besides the upload (views/AttachBar.svelte): the folder a file goes to, the
// name of a picture taken here, and one picture of the screen. A small part of `ui/src/lib/capture.ts` of
// tasks-desktop: this page records nothing and uses no camera.

/** The folder below `assets/` of the rule set a file goes to; none: the engine sorts it by its ending. */
export type AssetKind = 'video' | 'image' | 'screenshot';

/** Why a picture of the screen cannot be started here. */
export type Blocked = 'unsupported' | 'insecure' | 'policy';

/** What the page asks the browser: replaced in the tests. */
export interface MediaEnv {
  secure: boolean;
  devices: Pick<MediaDevices, 'getDisplayMedia'> | undefined;
  /** Whether the policy of the page lets it capture the display. */
  allows: (feature: string) => boolean;
}

interface PolicyDocument {
  featurePolicy?: { allowsFeature?: (feature: string) => boolean };
}

export function mediaEnv(win: Window = window): MediaEnv {
  const policy = (win.document as unknown as PolicyDocument).featurePolicy;
  return {
    secure: win.isSecureContext,
    devices: win.navigator.mediaDevices,
    // A browser that cannot say what its policy is lets the page ask; the browser then refuses, and that is told.
    allows: (feature) => (typeof policy?.allowsFeature === 'function' ? policy.allowsFeature(feature) : true),
  };
}

/** Whether a picture of the screen can be started, and why not. `null`: the page may ask (the person can say no). */
export function screenshotBlocked(env: MediaEnv): Blocked | null {
  if (!env.secure) return 'insecure';
  if (typeof env.devices?.getDisplayMedia !== 'function') return 'unsupported';
  return env.allows('display-capture') ? null : 'policy';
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
export async function screenFrame(devices: Pick<MediaDevices, 'getDisplayMedia'>, doc: Document = document): Promise<Blob> {
  const stream = await devices.getDisplayMedia({ video: true, audio: false });
  try {
    const video = doc.createElement('video');
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    const canvas = doc.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext('2d');
    if (!context || canvas.width === 0 || canvas.height === 0) throw new Error('no picture');
    context.drawImage(video, 0, 0);
    video.srcObject = null;
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('no picture'))), 'image/png'),
    );
  } finally {
    for (const track of stream.getTracks()) track.stop();
  }
}
