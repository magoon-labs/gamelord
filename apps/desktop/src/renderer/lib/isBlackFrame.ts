import type { VideoFrame } from "../types/global";

/** The brightest a color channel can be and still look black, out of 255. */
const BLACK_LEVEL = 24;
/** A few lit pixels, such as a line of boot text, still count as a black picture. */
const MAX_LIT_SHARE = 0.03;
const SAMPLE_COUNT = 4096;

/** Whether the picture is black, or there isn't one yet. Checks a sample of the RGBA pixels. */
export function isBlackFrame(frame: VideoFrame | null): boolean {
  if (!frame) {
    return true;
  }
  const { data, height, width } = frame;
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const pixelCount = width * height;
  // An odd step moves the samples across columns instead of down the same few.
  const step = Math.floor(pixelCount / SAMPLE_COUNT / 2) * 2 + 1;

  let lit = 0;
  let samples = 0;
  for (let pixel = 0; pixel < pixelCount; pixel += step) {
    const i = pixel * 4;
    if (Math.max(bytes[i], bytes[i + 1], bytes[i + 2]) > BLACK_LEVEL) {
      lit++;
    }
    samples++;
  }
  return lit <= samples * MAX_LIT_SHARE;
}
