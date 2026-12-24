import { describe, expect, it, vi } from 'vitest';
import { cancelled, captureName, mediaEnv, screenFrame, screenshotBlocked, type MediaEnv } from './capture';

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

  it('ends the capture also when no picture comes of it', async () => {
    const stop = vi.fn();
    const stream = { getTracks: () => [{ stop }, { stop }] } as unknown as MediaStream;
    const video = { play: async () => undefined, videoWidth: 0, videoHeight: 0 };
    const canvas = { getContext: () => ({ drawImage: vi.fn() }), width: 0, height: 0 };
    const doc = { createElement: (tag: string) => (tag === 'video' ? video : canvas) } as unknown as Document;
    await expect(screenFrame({ getDisplayMedia: async () => stream }, doc)).rejects.toThrow('no picture');
    expect(stop).toHaveBeenCalledTimes(2);
  });

  it('is the frame of the stream as a PNG, and the capture ends', async () => {
    const stop = vi.fn();
    const stream = { getTracks: () => [{ stop }] } as unknown as MediaStream;
    const video = { play: async () => undefined, videoWidth: 4, videoHeight: 2, srcObject: null as unknown };
    const drawImage = vi.fn();
    const png = new Blob(['p'], { type: 'image/png' });
    const canvas = {
      getContext: () => ({ drawImage }),
      width: 0,
      height: 0,
      toBlob: (done: (blob: Blob | null) => void, type: string) => done(type === 'image/png' ? png : null),
    };
    const doc = { createElement: (tag: string) => (tag === 'video' ? video : canvas) } as unknown as Document;
    expect(await screenFrame({ getDisplayMedia: async () => stream }, doc)).toBe(png);
    expect([canvas.width, canvas.height]).toEqual([4, 2]);
    expect(drawImage).toHaveBeenCalledWith(video, 0, 0);
    expect(video.srcObject).toBeNull();
    expect(stop).toHaveBeenCalledTimes(1);
  });
});
