/**
 * Clears a frame stuck in the display queue by holding back one draw.
 *
 * The window can start with an extra frame queued between its draws and the
 * screen. When every refresh gets exactly one new frame, as it does while core
 * frames are locked to the display, that queue never empties and every frame is
 * shown a whole refresh late. Skipping one draw empties it.
 *
 * The queue can't be seen from the page, so this holds back one draw once
 * refreshes have settled: at startup, and again after any long gap between
 * refreshes, such as a stall or a hidden window.
 */

/** Regular refreshes needed before holding back a draw (~1 s at 60 Hz). */
const SETTLE_REFRESHES = 60;
/**
 * A gap this many times the usual refresh interval may have queued a frame. A
 * missed refresh is 2; timestamp jitter alone reaches about 1.6 at 60 Hz.
 */
const LONG_GAP = 1.75;
const PERIOD_SMOOTHING = 0.1;

export class FrameQueueDrain {
  private lastRefresh: number | null = null;
  private period = 0;
  private settled = 0;
  private pending = true;

  /** Records a requestAnimationFrame timestamp, in ms. */
  onRefresh(timestamp: number): void {
    const delta = this.lastRefresh === null ? 0 : timestamp - this.lastRefresh;
    this.lastRefresh = timestamp;
    if (delta <= 0) {
      return;
    }
    // The first interval can itself be a long gap, so a much shorter one replaces it.
    if (this.period === 0 || delta < this.period / LONG_GAP) {
      this.period = delta;
      this.settled = 0;
      return;
    }
    if (delta > this.period * LONG_GAP) {
      this.pending = true;
      this.settled = 0;
      return;
    }
    this.period += (delta - this.period) * PERIOD_SMOOTHING;
    this.settled++;
  }

  /** Whether to skip drawing the frame that's ready now. True once per disturbance. */
  shouldHoldBack(): boolean {
    if (!this.pending || this.settled < SETTLE_REFRESHES) {
      return false;
    }
    this.pending = false;
    return true;
  }
}
