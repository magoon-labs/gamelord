import assert from "node:assert/strict";
import { test } from "node:test";
import { inputDelays, pacing, percentile } from "./readings.mjs";

const SHADES = [
  [60, 60, 60],
  [0, 30, 116],
  [48, 0, 136],
  [92, 0, 48],
  [32, 42, 0],
];
const PRESSED = [152, 150, 152];

/** A probe log showing `shades` in order, one per 60 Hz refresh. */
const log = (shades, extra = []) =>
  [
    ...shades.map(
      (shade, i) => `F ${i * 16_667} ${(Array.isArray(shade) ? shade : SHADES[shade]).join(" ")}`,
    ),
    ...extra,
  ].join("\n");
const cycle = (length) => Array.from({ length }, (_, i) => i % 5);

test("a log without the test game has no reading", () => {
  assert.equal(pacing(""), null);
  assert.equal(pacing(log(Array.from({ length: 50 }, () => 0))), null);
});

test("a log cut off mid-line is still read", () => {
  assert.equal(pacing(`${log(cycle(100))}\nF 99999`).neverShown, 0);
});

test("steady frames count as all shown", () => {
  const reading = pacing(log(cycle(301)));
  assert.equal(reading.neverShown, 0);
  assert.equal(reading.gameFrames, 300);
  assert.equal(Math.round(reading.displayHz), 60);
});

test("a skipped shade is a frame that never reached the screen", () => {
  const frames = cycle(301);
  frames.splice(150, 1);
  assert.equal(pacing(log(frames)).neverShown, 1);
});

test("a repeated frame is not a lost one", () => {
  const frames = cycle(301);
  frames.splice(150, 0, frames[150]);
  assert.equal(pacing(log(frames)).neverShown, 0);
});

test("slightly different renderings of a shade are the same shade", () => {
  const frames = cycle(300).map((i) => SHADES[i].map((c, channel) => (channel === 0 ? c + 2 : c)));
  assert.equal(pacing(log(frames)).neverShown, 0);
});

test("delay runs from a key press to the first frame that reacts", () => {
  const { shades } = pacing(log(cycle(300)));
  const frames = [...cycle(20), PRESSED, PRESSED, ...cycle(20)];
  const { delays, presses } = inputDelays(log(frames, [`P ${18 * 16_667}`]), shades);
  assert.equal(presses, 1);
  assert.deepEqual(delays.map(Math.round), [33]);
});

test("a press the game never shows counts as missed, not as slow", () => {
  const { shades } = pacing(log(cycle(300)));
  const { delays, presses } = inputDelays(log(cycle(40), ["P 100000"]), shades);
  assert.deepEqual([delays.length, presses], [0, 1]);
});

test("percentiles of nothing are not a number", () => {
  assert.equal(percentile([], 0.5), Number.NaN);
  assert.equal(percentile([3, 1, 2], 0.5), 2);
  assert.equal(percentile([3, 1, 2], 1), 3);
});
