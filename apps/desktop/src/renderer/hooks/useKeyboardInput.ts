import { useEffect } from "react";
import { retroButtonForKeyEvent } from "../lib/keyboard/keymap";

interface UseKeyboardInputOptions {
  /** Sends a button's state to the emulation worker. Must be a stable function. */
  gameInput: (port: number, id: number, pressed: boolean) => void;
  enabled: boolean;
}

/** True when the event target is a text input (annotation fields, etc.). */
export function isTypingInInput(e: KeyboardEvent): boolean {
  const target = e.target as HTMLElement | null;
  const tag = target?.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || Boolean(target?.isContentEditable);
}

/** Plays player 1 from the keyboard. */
export function useKeyboardInput({ gameInput, enabled }: UseKeyboardInputOptions): void {
  useEffect(() => {
    if (!enabled) {
      return;
    }

    const heldButtons = new Set<number>();

    const handleKeyDown = (e: KeyboardEvent) => {
      const buttonId = retroButtonForKeyEvent(e);
      if (buttonId === undefined || isTypingInInput(e)) {
        return;
      }
      e.preventDefault();
      heldButtons.add(buttonId);
      gameInput(0, buttonId, true);
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      const buttonId = retroButtonForKeyEvent(e);
      if (buttonId === undefined) {
        return;
      }
      // A held button is released even if focus has since moved to a text input.
      if (heldButtons.delete(buttonId)) {
        gameInput(0, buttonId, false);
      }
      if (!isTypingInInput(e)) {
        e.preventDefault();
      }
    };

    // Key-ups go to whichever window has focus, so this one would miss them.
    const releaseAll = () => {
      for (const buttonId of heldButtons) {
        gameInput(0, buttonId, false);
      }
      heldButtons.clear();
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", releaseAll);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", releaseAll);
      releaseAll();
    };
  }, [gameInput, enabled]);
}
