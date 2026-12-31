import type {
  FramePortMessage,
  GameWindowPortMessage,
  NativeLibretroCore,
} from "./core-worker-protocol";

type InputCore = Pick<NativeLibretroCore, "setInputState" | "setInputAnalog">;

interface GameWindowPortOptions {
  /** The loaded core, or null before init and after shutdown. */
  getCore: () => InputCore | null;
  onVsync: (time: number, late: boolean) => void;
}

const PLAYER_PORTS = 2;
const JOYPAD_BUTTONS = 16;
const ANALOG_STICKS = 2;
const ANALOG_AXES = 2;

/**
 * The worker's direct line to the game window: video and audio go out, input
 * and refresh timestamps come in. Nothing on it passes through the main
 * process, so main process work can't delay it.
 *
 * The core keeps whatever input it was last given. When the window goes away
 * its key-ups never arrive, so all input is released whenever the port closes
 * or is replaced.
 */
export class GameWindowPort {
  private port: Electron.MessagePortMain | null = null;

  constructor(private readonly options: GameWindowPortOptions) {}

  /** Connects a game window, replacing any previous one (e.g. after a reload). */
  attach(port: Electron.MessagePortMain): void {
    const previous = this.port;
    this.port = port;
    previous?.close();
    this.releaseAllInput();

    port.on("message", ({ data }: Electron.MessageEvent) => {
      // A replaced port can still deliver queued messages. Applying them could
      // press a button that nothing will release.
      if (this.port === port) {
        this.handleMessage(data as GameWindowPortMessage);
      }
    });
    port.on("close", () => {
      if (this.port === port) {
        this.port = null;
        this.releaseAllInput();
      }
    });
    port.start();
  }

  /** Dropped until a window has connected, since it has nowhere to draw before that. */
  send(message: FramePortMessage): void {
    this.port?.postMessage(message);
  }

  private handleMessage(message: GameWindowPortMessage): void {
    switch (message.type) {
      case "vsync":
        this.options.onVsync(message.time, message.late);
        break;
      // The native addon ignores out-of-range ports, buttons and axes.
      case "input":
        this.options.getCore()?.setInputState(message.port, message.id, message.pressed ? 1 : 0);
        break;
      case "inputAnalog":
        this.options
          .getCore()
          ?.setInputAnalog(message.port, message.index, message.id, message.value);
        break;
    }
  }

  private releaseAllInput(): void {
    const core = this.options.getCore();
    if (!core) {
      return;
    }
    for (let port = 0; port < PLAYER_PORTS; port++) {
      for (let id = 0; id < JOYPAD_BUTTONS; id++) {
        core.setInputState(port, id, 0);
      }
      for (let index = 0; index < ANALOG_STICKS; index++) {
        for (let id = 0; id < ANALOG_AXES; id++) {
          core.setInputAnalog(port, index, id, 0);
        }
      }
    }
  }
}
