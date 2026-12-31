import { BrowserWindow, ipcMain, type IpcMainEvent, screen } from "electron";
import path from "node:path";
import type { LaunchFlightBounds, LaunchFlightPlan } from "../types/launchFlight";
import { gameWindowLog } from "./logger";

/** Room around the art for its shadow and lift. */
const PADDING = 80;
/** How long the flight may keep the game waiting before it's dropped. */
const LANDING_TIMEOUT_MS = 900;

interface FlyOptions {
  coverArt?: string;
  /** Card position in screen coordinates. */
  from: LaunchFlightBounds;
  /** The art darkens into a switched-off CRT as it lands. */
  landsAsGlass: boolean;
  /** Called when the art covers the card, so the library can hide it. */
  onStarted: () => void;
  title: string;
  /** Final game window position in screen coordinates. */
  to: LaunchFlightBounds;
}

/**
 * The area a flight needs, in screen coordinates. It starts no higher than `minY`:
 * macOS pushes windows down out of the menu bar, which would move the art with it.
 */
export function flightArea(
  from: LaunchFlightBounds,
  to: LaunchFlightBounds,
  minY: number,
): LaunchFlightBounds {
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
  private readonly window: BrowserWindow;
  private readonly ready: Promise<void>;
  private readonly listeners = new Map<string, (event: IpcMainEvent) => void>();

  constructor(preloadPath: string) {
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
    this.ready = new Promise((resolve) => this.listen("launch-flight:ready", resolve));
    this.window.once("closed", () => {
      for (const [channel, listener] of this.listeners) {
        ipcMain.removeListener(channel, listener);
      }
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

  /** Resolves when the art covers `to`, or when the flight couldn't happen in time. */
  async fly({ coverArt, from, landsAsGlass, onStarted, title, to }: FlyOptions): Promise<void> {
    const landed = new Promise<void>((resolve) => {
      this.listen("launch-flight:landed", resolve);
      this.window.once("closed", () => resolve());
      setTimeout(resolve, LANDING_TIMEOUT_MS);
    });
    this.listen("launch-flight:started", onStarted);

    void this.ready.then(() => {
      if (this.window.isDestroyed()) {
        return;
      }
      this.window.setBounds(flightArea(from, to, screen.getDisplayMatching(to).workArea.y));
      // The OS may have moved the window, so place the art from where it really is.
      const origin = this.window.getBounds();
      const place = (bounds: LaunchFlightBounds) => ({
        ...bounds,
        x: bounds.x - origin.x,
        y: bounds.y - origin.y,
      });
      const plan: LaunchFlightPlan = {
        coverArt,
        from: place(from),
        landsAsGlass,
        title,
        to: place(to),
      };
      this.window.showInactive();
      this.window.webContents.send("launch-flight:start", plan);
    });
    await landed;
  }

  destroy(): void {
    if (!this.window.isDestroyed()) {
      this.window.destroy();
    }
  }

  private listen(channel: string, callback: () => void): void {
    const { webContents } = this.window;
    const listener = (event: IpcMainEvent) => {
      if (event.sender === webContents) {
        callback();
      }
    };
    this.listeners.set(channel, listener);
    ipcMain.on(channel, listener);
  }
}

/** macOS shows a window on one display only, so a flight can't cross between two. */
export function isSameDisplay(from: LaunchFlightBounds, to: LaunchFlightBounds): boolean {
  return screen.getDisplayMatching(from).id === screen.getDisplayMatching(to).id;
}
