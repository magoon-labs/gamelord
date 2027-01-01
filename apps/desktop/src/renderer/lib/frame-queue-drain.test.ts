import { describe, expect, it } from "vitest";
import { FrameQueueDrain } from "./frame-queue-drain";

const PERIOD = 1000 / 60;

/** Runs `count` refreshes after `start` and returns how many draws were held back. */
function run(drain: FrameQueueDrain, start: number, count: number) {
  let held = 0;
  let time = start;
  for (let i = 0; i < count; i++) {
    time += PERIOD;
    drain.onRefresh(time);
    if (drain.shouldHoldBack()) {
      held++;
    }
  }
  return { held, time };
}

describe("FrameQueueDrain", () => {
  it("holds back exactly one draw, once refreshes have settled", () => {
    const drain = new FrameQueueDrain();
    const early = run(drain, 0, 30);
    expect(early.held).toBe(0);
    expect(run(drain, early.time, 1200).held).toBe(1);
  });

  it("holds back one more draw after a long gap", () => {
    const drain = new FrameQueueDrain();
    const first = run(drain, 0, 200);
    const second = run(drain, first.time + 5000, 1200);
    expect(second.held).toBe(1);
  });

  it("still settles when the first interval is a long gap", () => {
    const drain = new FrameQueueDrain();
    drain.onRefresh(1);
    expect(run(drain, 900, 200).held).toBe(1);
  });

  it("ignores normal timestamp jitter", () => {
    const drain = new FrameQueueDrain();
    let held = 0;
    for (let i = 0; i < 1200; i++) {
      drain.onRefresh(i * PERIOD + (i % 2 === 0 ? 2 : -2));
      if (drain.shouldHoldBack()) {
        held++;
      }
    }
    expect(held).toBe(1);
  });
});
