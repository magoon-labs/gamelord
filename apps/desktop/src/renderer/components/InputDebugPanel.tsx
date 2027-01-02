import React, { useEffect, useState } from "react";
import {
  getButtonLabel,
  getControllerDisplayName,
  InputDebugOverlay,
  type DebugController,
  type DebugKey,
  type InputDebugOverlayProps,
} from "@gamelord/ui";
import { isTypingInInput } from "../hooks/useKeyboardInput";
import { STANDARD_GAMEPAD_MAPPING } from "../lib/gamepad/mappings";
import { retroButtonForKeyEvent } from "../lib/keyboard/keymap";

/** At most 20 updates a second, so the panel can't compete with the game's frames. */
export const UPDATE_INTERVAL_MS = 50;

type GamepadMapping = ReadonlyArray<number | null>;

interface InputDebugPanelProps extends Omit<InputDebugOverlayProps, "controllers" | "keys"> {
  /** The button mapping the game is using, or null if it ignores that gamepad. */
  getGamepadMapping: (gamepadIndex: number) => GamepadMapping | null;
}

const gameButtonLabel = (retroId: number | null | undefined) =>
  typeof retroId === "number" ? getButtonLabel(retroId, "generic") : null;

function describeGamepad(gamepad: Gamepad, mapping: GamepadMapping | null): DebugController {
  const isStandard = gamepad.mapping === "standard";
  const isRemapped = mapping?.some((id, i) => id !== STANDARD_GAMEPAD_MAPPING[i]);
  return {
    // Rounded, so a resting stick's jitter doesn't cause updates. `+ 0` turns -0 into 0.
    axes: gamepad.axes.map((value) => Math.round(value * 100) / 100 + 0),
    buttons: gamepad.buttons.map(({ pressed, value }, i) => ({
      gameButton: gameButtonLabel(mapping?.[i]),
      pressed,
      value: Math.round(value * 100) / 100,
    })),
    index: gamepad.index,
    mapping: !isStandard ? "unsupported" : isRemapped ? "remapped" : "standard",
    name: getControllerDisplayName(gamepad.id),
    player: mapping ? gamepad.index + 1 : null,
  };
}

/**
 * Watches the keyboard and gamepads for the input debug overlay. Mount it only
 * while the overlay is open. It only observes: it never cancels an event, and
 * it keeps its own state so updates don't re-render the game window.
 */
export const InputDebugPanel: React.FC<InputDebugPanelProps> = ({
  getGamepadMapping,
  ...overlayProps
}) => {
  const [input, setInput] = useState<{
    controllers: Array<DebugController>;
    keys: Array<DebugKey>;
  }>({ controllers: [], keys: [] });

  useEffect(() => {
    const keys = new Map<string, DebugKey>();
    /** Keys let go since the last update, kept until then so a quick tap still shows. */
    const released = new Set<string>();
    let shown = "";

    const update = () => {
      const next = {
        controllers: navigator
          .getGamepads()
          .flatMap((pad) => (pad ? [describeGamepad(pad, getGamepadMapping(pad.index))] : [])),
        keys: [...keys.values()],
      };
      for (const code of released) {
        keys.delete(code);
      }
      released.clear();

      const serialized = JSON.stringify(next);
      if (serialized !== shown) {
        shown = serialized;
        setInput(next);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (isTypingInInput(e)) {
        return;
      }
      released.delete(e.code);
      keys.set(e.code, {
        code: e.code,
        gameButton: gameButtonLabel(retroButtonForKeyEvent(e)),
      });
    };
    const handleKeyUp = (e: KeyboardEvent) => {
      released.add(e.code);
      if (e.key === "Meta") {
        // macOS sends no key-up for a key let go while Cmd is down. Mapped keys
        // stay, because the game still sees those as held.
        for (const { code, gameButton } of keys.values()) {
          if (!gameButton) {
            released.add(code);
          }
        }
      }
    };
    // Key-ups go to whichever window has focus, so this one would miss them.
    const handleBlur = () => keys.clear();

    update();
    const timer = setInterval(update, UPDATE_INTERVAL_MS);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleBlur);
    return () => {
      clearInterval(timer);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", handleBlur);
    };
  }, [getGamepadMapping]);

  return <InputDebugOverlay {...overlayProps} {...input} />;
};
