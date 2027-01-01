import { EventEmitter } from "node:events";
import type { BrowserWindow, Rectangle } from "electron";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Game } from "../types/library";

const electron = vi.hoisted(() => ({
  flightWindow: null as unknown,
  ipcMain: null as unknown,
}));

vi.mock("electron", () => ({
  BrowserWindow: function BrowserWindow() {
    return electron.flightWindow;
  },
  get ipcMain() {
    return electron.ipcMain;
  },
  screen: {
    getDisplayMatching: ({ x }: Rectangle) => ({ id: x < 2000 ? 1 : 2, workArea: { y: 25 } }),
  },
}));
vi.mock("./logger", () => ({ gameWindowLog: { warn: vi.fn() } }));

import { flightArea, LaunchFlight } from "./launchFlight";

class FakeWindow extends EventEmitter {
  webContents = { send: vi.fn() };
  isGone = false;
  bounds = { height: 800, width: 1200, x: 100, y: 50 };
  destroy = vi.fn(() => {
    this.isGone = true;
    this.emit("closed");
  });
  getBounds = () => this.bounds;
  getContentBounds = () => this.bounds;
  isDestroyed = () => this.isGone;
  isMinimized = () => false;
  isVisible = () => true;
  loadFile = () => Promise.resolve();
  setAlwaysOnTop = vi.fn();
  setBounds = (bounds: Rectangle) => {
    this.bounds = bounds;
  };
  setIgnoreMouseEvents = vi.fn();
  showInactive = vi.fn();
}

const GAME = { id: "game-1", systemId: "nes", title: "Game" } as Game;
const GAME_WINDOW = { height: 600, width: 800, x: 300, y: 100 };
const CARD = { height: 200, width: 150, x: 40, y: 60 };

describe("LaunchFlight", () => {
  let ipc: EventEmitter;
  let library: FakeWindow;
  let window: FakeWindow;
  let flight: LaunchFlight;

  const reply = (from: FakeWindow, channel: string, value?: unknown) =>
    ipc.emit(channel, { sender: from.webContents }, value);
  const airborne = () =>
    library.webContents.send.mock.calls
      .filter(([channel]) => channel === "launch-flight:airborne")
      .map(([, gameId]) => gameId);

  beforeEach(() => {
    ipc = new EventEmitter();
    library = new FakeWindow();
    window = new FakeWindow();
    electron.ipcMain = ipc;
    electron.flightWindow = window;
    flight = new LaunchFlight(library as unknown as BrowserWindow, GAME, "/preload.js");
  });

  it("starts from where the card is at takeoff, not at launch", async () => {
    const landed = flight.fly(GAME_WINDOW);
    library.bounds = { ...library.bounds, x: 200 };
    reply(library, "launch-flight:card-located", CARD);
    reply(window, "launch-flight:ready");
    await vi.waitFor(() => expect(window.webContents.send).toHaveBeenCalled());

    const [, plan] = window.webContents.send.mock.calls[0];
    expect(plan.from.x + window.bounds.x).toBe(200 + CARD.x);
    expect(plan.to.x + window.bounds.x).toBe(GAME_WINDOW.x);

    reply(window, "launch-flight:started");
    await flight.takeoff;
    expect(airborne()).toEqual(["game-1"]);
    reply(window, "launch-flight:landed");
    await landed;
    flight.destroy();
    expect(airborne()).toEqual(["game-1", null]);
  });

  it.each([
    ["the card is no longer on screen", null],
    ["the card is on another display", { ...CARD, x: 3000 }],
  ])("skips the flight when %s", async (_, card) => {
    const landed = flight.fly(GAME_WINDOW);
    reply(library, "launch-flight:card-located", card);
    reply(window, "launch-flight:ready");
    await landed;
    await flight.takeoff;
    expect(window.showInactive).not.toHaveBeenCalled();
    expect(window.isGone).toBe(true);
  });

  it("gives up when the flight never starts, and leaves no listeners behind", async () => {
    vi.useFakeTimers();
    const landed = flight.fly(GAME_WINDOW);
    await vi.advanceTimersByTimeAsync(1000);
    await landed;
    vi.useRealTimers();
    flight.destroy();
    await flight.takeoff;
    expect(ipc.eventNames()).toEqual([]);
    expect(library.eventNames()).toEqual([]);
  });

  it("ends when the library closes, and can't fly after that", async () => {
    library.destroy();
    expect(window.isGone).toBe(true);
    await flight.fly(GAME_WINDOW);
    await flight.takeoff;
  });
});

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
