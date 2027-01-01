import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useKeyboardInput } from "./useKeyboardInput";

const B = 0;
const START = 3;

describe("useKeyboardInput", () => {
  let gameInput: ReturnType<typeof vi.fn<(port: number, id: number, pressed: boolean) => void>>;

  const press = (type: "keydown" | "keyup", code: string, target: EventTarget = window) => {
    const event = new KeyboardEvent(type, { bubbles: true, cancelable: true, code });
    target.dispatchEvent(event);
    return event;
  };

  beforeEach(() => {
    gameInput = vi.fn();
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("sends game keys to player 1 and ignores other keys", () => {
    renderHook(() => useKeyboardInput({ enabled: true, gameInput }));
    expect(press("keydown", "KeyX").defaultPrevented).toBe(true);
    press("keyup", "KeyX");
    expect(press("keydown", "KeyP").defaultPrevented).toBe(false);
    expect(gameInput.mock.calls).toEqual([
      [0, B, true],
      [0, B, false],
    ]);
  });

  it("releases held keys when the window loses focus", () => {
    renderHook(() => useKeyboardInput({ enabled: true, gameInput }));
    press("keydown", "KeyX");
    press("keydown", "Enter");
    press("keyup", "Enter");
    gameInput.mockClear();

    window.dispatchEvent(new Event("blur"));
    expect(gameInput.mock.calls).toEqual([[0, B, false]]);
  });

  it("ignores typing, but releases a held key that comes up in a text field", () => {
    renderHook(() => useKeyboardInput({ enabled: true, gameInput }));
    const field = document.createElement("input");
    document.body.append(field);
    press("keydown", "KeyX", field);
    press("keyup", "KeyX", field);
    expect(gameInput).not.toHaveBeenCalled();

    press("keydown", "Enter");
    expect(press("keyup", "Enter", field).defaultPrevented).toBe(false);
    expect(gameInput).toHaveBeenLastCalledWith(0, START, false);
  });

  it("releases held keys and stops listening when disabled", () => {
    const { rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) => useKeyboardInput({ enabled, gameInput }),
      { initialProps: { enabled: true } },
    );
    press("keydown", "KeyX");
    rerender({ enabled: false });
    expect(gameInput).toHaveBeenLastCalledWith(0, B, false);

    gameInput.mockClear();
    press("keydown", "KeyX");
    expect(gameInput).not.toHaveBeenCalled();
  });
});
