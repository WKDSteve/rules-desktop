import { describe, expect, it, vi } from 'vitest';
import { cancelled, captureName, mediaEnv, screenPicture, screenshotBlocked, type MediaEnv } from './capture';

const env = (over: Partial<MediaEnv> = {}): MediaEnv => ({
  secure: true,
  devices: { getDisplayMedia: async () => new MediaStream() },
  allows: () => true,
  ...over,
});

describe('a picture of the screen', () => {
  it('can be asked for on a secure page of a browser that knows it and whose policy allows it', () => {
    expect(screenshotBlocked(env())).toBeNull();
    expect(screenshotBlocked(env({ secure: false }))).toBe('insecure');
    expect(screenshotBlocked(env({ devices: undefined }))).toBe('unsupported');
    expect(screenshotBlocked(env({ devices: {} as never }))).toBe('unsupported');
    const asked: string[] = [];
    expect(screenshotBlocked(env({ allows: (f) => (asked.push(f), false) }))).toBe('policy');
    expect(asked).toEqual(['display-capture']);
  });

  it('a browser that cannot say what its policy is lets the page ask', () => {
    const win = { isSecureContext: true, navigator: { mediaDevices: undefined }, document: {} } as unknown as Window;
    expect(mediaEnv(win).allows('display-capture')).toBe(true);
    const strict = { ...win, document: { featurePolicy: { allowsFeature: () => false } } } as unknown as Window;
    expect(mediaEnv(strict).allows('display-capture')).toBe(false);
  });

  it('is named by the local time, two digits each', () => {
    expect(captureName(new Date(2026, 0, 5, 7, 8, 9))).toBe('screenshot-2026-01-05-070809.png');
  });

  it('a no of the person is nothing to tell, another failure is', () => {
    expect(cancelled(new DOMException('no', 'NotAllowedError'))).toBe(true);
    expect(cancelled(new DOMException('no', 'AbortError'))).toBe(true);
    expect(cancelled(new Error('broken'))).toBe(false);
    expect(cancelled('x')).toBe(false);
  });

  it('ends the capture when the picture is taken, and also when no picture comes of it', async () => {
    const png = new Blob(['p'], { type: 'image/png' });
    for (const frame of [async () => png, async () => Promise.reject(new Error('no picture'))]) {
      const stop = vi.fn();
      const stream = { getTracks: () => [{ stop }, { stop }] } as unknown as MediaStream;
      const video = { srcObject: stream } as unknown as HTMLVideoElement;
      const asked: unknown[] = [];
      const devices = { getDisplayMedia: async (what: unknown) => (asked.push(what), stream) };
      const taken = await screenPicture(devices, video, frame).catch((error: Error) => error.message);
      expect(taken === png || taken === 'no picture').toBe(true);
      expect(asked).toEqual([{ video: true, audio: false }]);
      expect(video.srcObject).toBeNull();
      expect(stop).toHaveBeenCalledTimes(2);
    }
  });
});
