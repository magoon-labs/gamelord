import { describe, expect, it, vi } from "vitest";
import { GameInput } from "./game-input";

const createPort = () => ({ postMessage: vi.fn() });

describe("GameInput", () => {
  it("sends buttons and sticks to the connected port", () => {
    const input = new GameInput();
    const port = createPort();
    input.connect(port);

    input.sendButton(1, 8, true);
    input.sendAnalog(0, 1, 0, -500);

    expect(port.postMessage.mock.calls).toEqual([
      [{ type: "input", port: 1, id: 8, pressed: true }],
      [{ type: "inputAnalog", port: 0, index: 1, id: 0, value: -500 }],
    ]);
  });

  it("sends what is still held to a new port, and nothing that was released", () => {
    const input = new GameInput();
    const first = createPort();
    input.connect(first);
    input.sendButton(0, 0, true);
    input.sendButton(0, 1, true);
    input.sendButton(0, 1, false);
    input.sendAnalog(0, 0, 0, 100);
    input.sendAnalog(0, 0, 0, 200);
    input.sendAnalog(0, 0, 1, 300);
    input.sendAnalog(0, 0, 1, 0);
    first.postMessage.mockClear();

    const second = createPort();
    input.connect(second);
    expect(second.postMessage.mock.calls).toEqual([
      [{ type: "input", port: 0, id: 0, pressed: true }],
      [{ type: "inputAnalog", port: 0, index: 0, id: 0, value: 200 }],
    ]);

    input.sendButton(0, 0, false);
    expect(second.postMessage).toHaveBeenLastCalledWith({
      type: "input",
      port: 0,
      id: 0,
      pressed: false,
    });
    expect(first.postMessage).not.toHaveBeenCalled();
  });

  it("delivers a button held before the port arrived", () => {
    const input = new GameInput();
    input.sendButton(0, 3, true);
    const port = createPort();
    input.connect(port);
    expect(port.postMessage).toHaveBeenCalledWith({ type: "input", port: 0, id: 3, pressed: true });
  });
});
