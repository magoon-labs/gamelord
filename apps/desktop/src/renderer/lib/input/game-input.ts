import type { GameWindowPortMessage } from "../../../main/workers/core-worker-protocol";

type InputMessage = Extract<GameWindowPortMessage, { type: "input" | "inputAnalog" }>;

/**
 * Sends button and stick input straight to the emulation worker.
 *
 * The worker releases all input when its port is replaced, so this remembers
 * what is held and sends it again on each new port. Input from before the first
 * port arrives is sent then too.
 */
export class GameInput {
  private port: Pick<MessagePort, "postMessage"> | null = null;
  /** Pressed buttons and off-center axes, by control. */
  private held = new Map<string, InputMessage>();

  connect(port: Pick<MessagePort, "postMessage">): void {
    this.port = port;
    for (const message of this.held.values()) {
      port.postMessage(message);
    }
  }

  // Arrow functions, so they can be passed around as callbacks.
  sendButton = (port: number, id: number, pressed: boolean): void => {
    this.send(`button:${port}:${id}`, pressed, { type: "input", port, id, pressed });
  };

  sendAnalog = (port: number, index: number, id: number, value: number): void => {
    this.send(`analog:${port}:${index}:${id}`, value !== 0, {
      type: "inputAnalog",
      port,
      index,
      id,
      value,
    });
  };

  private send(control: string, isHeld: boolean, message: InputMessage): void {
    if (isHeld) {
      this.held.set(control, message);
    } else {
      this.held.delete(control);
    }
    this.port?.postMessage(message);
  }
}
