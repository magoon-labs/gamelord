import { describe, expect, it } from "vitest";
import { isBlackFrame } from "./isBlackFrame";

const WIDTH = 256;
const HEIGHT = 240;

function frame(color: [number, number, number], litRows = HEIGHT) {
  const data = new Uint8Array(WIDTH * HEIGHT * 4);
  for (let i = 0; i < data.length; i += 4) {
    data.set(i < litRows * WIDTH * 4 ? [...color, 255] : [0, 0, 0, 255], i);
  }
  return { data, height: HEIGHT, width: WIDTH };
}

describe("isBlackFrame", () => {
  it("treats a missing picture as black", () => {
    expect(isBlackFrame(null)).toBe(true);
  });

  it("recognizes black and near-black pictures", () => {
    expect(isBlackFrame(frame([0, 0, 0]))).toBe(true);
    expect(isBlackFrame(frame([16, 16, 16]))).toBe(true);
  });

  it("treats a dark but colored picture as lit", () => {
    expect(isBlackFrame(frame([0, 50, 20]))).toBe(false);
  });

  it("ignores a line of boot text", () => {
    expect(isBlackFrame(frame([255, 255, 255], 4))).toBe(true);
    expect(isBlackFrame(frame([255, 255, 255], 40))).toBe(false);
  });

  it("reads frames sent as an ArrayBuffer", () => {
    const { data, ...size } = frame([200, 0, 0]);
    expect(isBlackFrame({ ...size, data: data.buffer })).toBe(false);
  });
});
