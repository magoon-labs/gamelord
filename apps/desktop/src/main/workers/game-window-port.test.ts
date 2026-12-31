import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GameWindowPortMessage } from "./core-worker-protocol";
import { GameWindowPort } from "./game-window-port";

class FakePort extends EventEmitter {
  close = vi.fn();
  postMessage = vi.fn();
  start = vi.fn();
  receive(data: GameWindowPortMessage) {
    this.emit("message", { data, ports: [] });
  }
}

const asPort = (port: FakePort) => port as unknown as Electron.MessagePortMain;

/** Holds input the way the native core does: whatever it was last given. */
class FakeCore {
  held = new Map<string, number>();
  setInputState(port: number, id: number, value: number) {
    this.set(`button ${port}:${id}`, value);
  }
  setInputAnalog(port: number, index: number, id: number, value: number) {
    this.set(`axis ${port}:${index}:${id}`, value);
  }
  private set(control: string, value: number) {
    if (value === 0) {
      this.held.delete(control);
    } else {
      this.held.set(control, value);
    }
  }
}

describe("GameWindowPort", () => {
  let core: FakeCore | null;
  let onVsync: ReturnType<typeof vi.fn<(time: number, late: boolean) => void>>;
  let gameWindowPort: GameWindowPort;
  let port: FakePort;

  const heldInput = () => Object.fromEntries(core?.held ?? []);
  const holdEverything = () => {
    for (const player of [0, 1]) {
      for (let id = 0; id < 16; id++) {
        port.receive({ type: "input", port: player, id, pressed: true });
      }
      for (const index of [0, 1]) {
        for (const id of [0, 1]) {
          port.receive({ type: "inputAnalog", port: player, index, id, value: -32_767 });
        }
      }
    }
    expect(core?.held.size).toBe(40);
  };

  beforeEach(() => {
    core = new FakeCore();
    onVsync = vi.fn();
    gameWindowPort = new GameWindowPort({ getCore: () => core, onVsync });
    port = new FakePort();
    gameWindowPort.attach(asPort(port));
  });

  it("applies button and analog input to the core", () => {
    port.receive({ type: "input", port: 1, id: 8, pressed: true });
    port.receive({ type: "inputAnalog", port: 0, index: 1, id: 0, value: 12_000 });
    expect(heldInput()).toEqual({ "button 1:8": 1, "axis 0:1:0": 12_000 });

    port.receive({ type: "input", port: 1, id: 8, pressed: false });
    expect(heldInput()).toEqual({ "axis 0:1:0": 12_000 });
  });

  it("reports refreshes", () => {
    port.receive({ type: "vsync", time: 123, late: true });
    expect(onVsync).toHaveBeenCalledWith(123, true);
  });

  it("releases everything when the window's port closes", () => {
    holdEverything();
    port.emit("close");
    expect(heldInput()).toEqual({});
  });

  it("releases everything when a new port replaces the old one", () => {
    holdEverything();
    const next = new FakePort();
    gameWindowPort.attach(asPort(next));

    expect(heldInput()).toEqual({});
    expect(port.close).toHaveBeenCalled();
    next.receive({ type: "input", port: 0, id: 3, pressed: true });
    expect(heldInput()).toEqual({ "button 0:3": 1 });
  });

  it("ignores late messages and the close event from a replaced port", () => {
    const next = new FakePort();
    gameWindowPort.attach(asPort(next));
    next.receive({ type: "input", port: 0, id: 3, pressed: true });

    port.receive({ type: "input", port: 0, id: 0, pressed: true });
    port.emit("close");
    expect(heldInput()).toEqual({ "button 0:3": 1 });
  });

  it("sends output to the current port only, and drops it when there is none", () => {
    const audio = { type: "audioSamples", samples: new Int16Array(2), sampleRate: 44_100 } as const;
    const next = new FakePort();
    gameWindowPort.attach(asPort(next));
    gameWindowPort.send(audio);
    expect(next.postMessage).toHaveBeenCalledWith(audio);
    expect(port.postMessage).not.toHaveBeenCalled();

    next.emit("close");
    gameWindowPort.send(audio);
    expect(next.postMessage).toHaveBeenCalledTimes(1);
  });

  it("ignores input while no core is loaded", () => {
    core = null;
    expect(() => {
      port.receive({ type: "input", port: 0, id: 0, pressed: true });
      port.emit("close");
    }).not.toThrow();
  });
});
