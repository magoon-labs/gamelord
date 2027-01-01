import { BrowserWindow, ipcMain, type IpcMainEvent, type Rectangle, screen } from "electron";
import path from "node:path";
import { getDisplayType } from "../types/displayType";
import type { LaunchFlightPlan } from "../types/launchFlight";
import type { Game } from "../types/library";
import { onRendererMessage } from "./gameWindowStartup";
import { gameWindowLog } from "./logger";

/** Room around the art for its shadow and lift. */
const PADDING = 80;
/** How long the flight may keep the game waiting before it's dropped. */
const LANDING_TIMEOUT_MS = 900;

/**
 * The area a flight needs, in screen coordinates. It starts no higher than `minY`:
 * macOS pushes windows down out of the menu bar, which would move the art with it.
 */
export function flightArea(from: Rectangle, to: Rectangle, minY: number): Rectangle {
  const x = Math.min(from.x, to.x) - PADDING;
  const y = Math.max(minY, Math.min(from.y, to.y) - PADDING);
  return {
    height: Math.max(from.y + from.height, to.y + to.height) + PADDING - y,
    width: Math.max(from.x + from.width, to.x + to.width) + PADDING - x,
    x,
    y,
  };
}

/**
 * A see-through, click-through window that flies the cover art from the library
 * to the game window. The flight can't happen in either of those windows,
 * because it crosses the space between them. It's created as a launch begins, so
 * it loads while the core does, and it's destroyed before gameplay.
 */
export class LaunchFlight {
  /** Resolves once the art has left its card, or if it never will. */
  readonly takeoff: Promise<void>;
  private readonly window: BrowserWindow;
  private readonly ready: Promise<void>;

  constructor(
    private readonly library: BrowserWindow,
    private readonly game: Game,
    preloadPath: string,
  ) {
    this.window = new BrowserWindow({
      focusable: false,
      frame: false,
      hasShadow: false,
      resizable: false,
      roundedCorners: false,
      show: false,
      skipTaskbar: true,
      transparent: true,
      webPreferences: { contextIsolation: true, nodeIntegration: false, preload: preloadPath },
    });
    this.window.setIgnoreMouseEvents(true);
    this.window.setAlwaysOnTop(true, "floating");
    this.ready = new Promise((resolve) => {
      onRendererMessage(this.window, "launch-flight:ready", resolve);
    });
    this.takeoff = new Promise((resolve) => {
      onRendererMessage(this.window, "launch-flight:started", () => {
        this.setAirborne(true);
        resolve();
      });
      this.window.once("closed", resolve);
    });

    // Closing the library ends the flight, so its hidden window can't keep the app open.
    library.once("closed", this.destroy);
    this.window.once("closed", () => {
      library.removeListener("closed", this.destroy);
      this.setAirborne(false);
    });

    const loading = process.env.ELECTRON_RENDERER_URL
      ? this.window.loadURL(`${process.env.ELECTRON_RENDERER_URL}/launch-flight.html`)
      : this.window.loadFile(path.join(__dirname, "../renderer/launch-flight.html"));
    loading.catch((error) => {
      // Destroying the window mid-load rejects too, which is expected.
      if (!this.window.isDestroyed()) {
        gameWindowLog.warn("Launch flight failed to load:", error);
      }
    });
  }

  /**
   * Flies the art to `to`, in screen coordinates. Resolves when it covers that
   * area, or when the flight can't happen.
   */
  async fly(to: Rectangle): Promise<void> {
    if (this.window.isDestroyed()) {
      return;
    }
    const landed = new Promise<void>((resolve) => {
      onRendererMessage(this.window, "launch-flight:landed", resolve);
      this.window.once("closed", resolve);
      setTimeout(resolve, LANDING_TIMEOUT_MS);
    });
    void this.start(to);
    await landed;
  }

  readonly destroy = (): void => {
    if (!this.window.isDestroyed()) {
      this.window.destroy();
    }
  };

  private async start(to: Rectangle): Promise<void> {
    // The core may have taken seconds to load, so the card can have moved since the click.
    const [from] = await Promise.all([this.locateCard(), this.ready]);
    if (this.window.isDestroyed()) {
      return;
    }
    // macOS shows a window on one display only, so a flight can't cross between two.
    const display = screen.getDisplayMatching(to);
    if (!from || screen.getDisplayMatching(from).id !== display.id) {
      this.destroy();
      return;
    }

    this.window.setBounds(flightArea(from, to, display.workArea.y));
    // The OS may have moved the window, so place the art from where it really is.
    const origin = this.window.getBounds();
    const place = (bounds: Rectangle) => ({
      ...bounds,
      x: bounds.x - origin.x,
      y: bounds.y - origin.y,
    });
    const plan: LaunchFlightPlan = {
      coverArt: this.game.coverArt,
      from: place(from),
      landsAsGlass: getDisplayType(this.game.systemId) === "crt",
      title: this.game.title,
      to: place(to),
    };
    this.window.showInactive();
    this.window.webContents.send("launch-flight:start", plan);
  }

  /** Where the game's card is now, in screen coordinates, or null if it can't be seen. */
  private locateCard(): Promise<Rectangle | null> {
    const { library } = this;
    if (library.isDestroyed() || !library.isVisible() || library.isMinimized()) {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      const { webContents } = library;
      const channel = "launch-flight:card-located";
      const handleReply = (event: IpcMainEvent, card: Rectangle | null) => {
        if (event.sender !== webContents) {
          return;
        }
        ipcMain.removeListener(channel, handleReply);
        const { x, y } = library.getContentBounds();
        resolve(card && { ...card, x: x + card.x, y: y + card.y });
      };
      ipcMain.on(channel, handleReply);
      this.window.once("closed", () => ipcMain.removeListener(channel, handleReply));
      webContents.send("launch-flight:locate-card", this.game.id);
    });
  }

  /** Tells the library whether the art is away, so its card can show as empty. */
  private setAirborne(airborne: boolean): void {
    if (!this.library.isDestroyed()) {
      this.library.webContents.send("launch-flight:airborne", airborne ? this.game.id : null);
    }
  }
}
