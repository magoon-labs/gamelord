import { describe, expect, it } from "vitest";
import { fitArt } from "./fitArt";

const TV = { height: 600, width: 800 };

describe("fitArt", () => {
  it("fills the screen when the crop is small", () => {
    expect(fitArt({ height: 500, width: 500 }, TV)).toEqual({
      height: 600,
      width: 800,
      x: 0,
      y: 0,
    });
  });

  it.each([
    ["2:3", 2 / 3],
    ["5:7", 5 / 7],
  ])("shows tall %s art whole and centered", (_, ratio) => {
    const fit = fitArt({ height: 1000, width: 1000 * ratio }, TV);
    expect(fit.height).toBeCloseTo(600);
    expect(fit.width).toBeCloseTo(600 * ratio);
    expect(fit.x).toBeCloseTo((800 - 600 * ratio) / 2);
    expect(fit.y).toBeCloseTo(0);
  });

  it("shows very wide art whole", () => {
    expect(fitArt({ height: 100, width: 200 }, TV)).toEqual({
      height: 400,
      width: 800,
      x: 0,
      y: 100,
    });
  });

  it("fills the screen when the art failed to load", () => {
    expect(fitArt({ height: 0, width: 0 }, TV)).toEqual({ height: 600, width: 800, x: 0, y: 0 });
  });
});
