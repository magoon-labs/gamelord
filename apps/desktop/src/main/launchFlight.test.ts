import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ BrowserWindow: class {}, ipcMain: {}, screen: {} }));
vi.mock("./logger", () => ({ gameWindowLog: { warn: vi.fn() } }));

import { flightArea } from "./launchFlight";

describe("flightArea", () => {
  it("covers the card and the game window with room for the shadow", () => {
    const card = { height: 200, width: 150, x: 900, y: 500 };
    const game = { height: 600, width: 800, x: 200, y: 100 };
    const area = flightArea(card, game, 25);

    for (const bounds of [card, game]) {
      expect(area.x).toBeLessThan(bounds.x);
      expect(area.y).toBeLessThan(bounds.y);
      expect(area.x + area.width).toBeGreaterThan(bounds.x + bounds.width);
      expect(area.y + area.height).toBeGreaterThan(bounds.y + bounds.height);
    }
  });

  it("stays below the menu bar", () => {
    const card = { height: 200, width: 150, x: 900, y: 500 };
    const game = { height: 600, width: 800, x: 200, y: 77 };
    const area = flightArea(card, game, 34);

    expect(area.y).toBe(34);
    expect(area.y + area.height).toBeGreaterThan(677);
  });
});
