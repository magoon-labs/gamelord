import { act, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STANDARD_GAMEPAD_MAPPING } from "../lib/gamepad/mappings";
import { InputDebugPanel, UPDATE_INTERVAL_MS } from "./InputDebugPanel";

const mapping = vi.fn<(index: number) => ReadonlyArray<number | null> | null>();
let gamepads: Array<Partial<Gamepad> | null>;
const getGamepads = vi.fn(() => gamepads);

const pad = (overrides: Partial<Gamepad> = {}): Partial<Gamepad> => ({
  axes: [0, 0, 0, 0],
  buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
  id: "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 02fd)",
  index: 0,
  mapping: "standard",
  ...overrides,
});

const key = (
  type: "keydown" | "keyup",
  code: string,
  name = code,
  target: EventTarget = window,
) => {
  const event = new KeyboardEvent(type, { bubbles: true, cancelable: true, code, key: name });
  target.dispatchEvent(event);
  return event;
};
const update = () => act(() => vi.advanceTimersByTime(UPDATE_INTERVAL_MS));
const pressedKeys = () => screen.getByRole("list", { name: "Pressed keys" }).textContent;
const renderPanel = () =>
  render(
    <InputDebugPanel
      coreId="fceumm"
      getGamepadMapping={mapping}
      isPaused={false}
      speedMultiplier={1}
      system="NES"
    />,
  );

describe("InputDebugPanel", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    gamepads = [];
    getGamepads.mockClear();
    mapping.mockReset().mockReturnValue(STANDARD_GAMEPAD_MAPPING);
    Object.defineProperty(navigator, "getGamepads", { configurable: true, value: getGamepads });
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  it("shows held keys with their game buttons, and never cancels a key event", () => {
    renderPanel();
    expect(key("keydown", "KeyX").defaultPrevented).toBe(false);
    key("keydown", "KeyP");
    update();
    expect(pressedKeys()).toBe("KeyX → BKeyP → not mapped");

    expect(key("keyup", "KeyX").defaultPrevented).toBe(false);
    key("keyup", "KeyP");
    update();
    update();
    expect(pressedKeys()).toBe("No keys pressed");
  });

  it("shows a tap that starts and ends between two updates", () => {
    renderPanel();
    key("keydown", "Enter");
    key("keyup", "Enter");
    update();
    expect(pressedKeys()).toBe("Enter → Start");
    update();
    expect(pressedKeys()).toBe("No keys pressed");
  });

  it("clears keys when the window loses focus, and ignores typing", () => {
    renderPanel();
    key("keydown", "KeyX");
    window.dispatchEvent(new Event("blur"));
    const field = document.createElement("input");
    document.body.append(field);
    key("keydown", "KeyZ", "z", field);
    update();
    expect(pressedKeys()).toBe("No keys pressed");
  });

  it("drops unmapped keys when Cmd comes up, since macOS never reports their key-up", () => {
    renderPanel();
    key("keydown", "MetaLeft", "Meta");
    key("keydown", "KeyX");
    key("keydown", "KeyK");
    key("keyup", "MetaLeft", "Meta");
    update();
    update();
    expect(pressedKeys()).toBe("KeyX → B");
  });

  it("shows each controller with the mapping the game uses", () => {
    const buttons = [...(pad().buttons ?? [])];
    buttons[0] = { pressed: true, touched: true, value: 1 };
    gamepads = [
      pad({ axes: [-0.004, 0.5, 0, 0], buttons }),
      null,
      pad({ id: "USB Gamepad", index: 2, mapping: "" }),
    ];
    const remapped = [...STANDARD_GAMEPAD_MAPPING];
    remapped[0] = 8;
    mapping.mockImplementation((index) => (index === 0 ? remapped : null));
    renderPanel();

    const first = within(screen.getByRole("region", { name: "Controller 1" }));
    expect(first.getByText("Xbox Wireless Controller")).toBeTruthy();
    expect(first.getByText("Player 1 · Standard layout, remapped")).toBeTruthy();
    expect(first.getByText("0 → A")).toBeTruthy();
    expect(first.getByRole("list", { name: "Axes" }).textContent).toBe("LX0.00LY0.50RX0.00RY0.00");
    const third = within(screen.getByRole("region", { name: "Controller 3" }));
    expect(third.getByText("Not used · Unknown layout")).toBeTruthy();
  });

  it("stops reading input once it's closed", () => {
    const { unmount } = renderPanel();
    unmount();
    getGamepads.mockClear();
    vi.advanceTimersByTime(1000);
    expect(getGamepads).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
