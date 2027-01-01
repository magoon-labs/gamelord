import { app, BrowserWindow, ipcMain, MessageChannelMain, nativeImage, screen } from "electron";
import { createGameWindowStartup, onGameRendererReady } from "./gameWindowStartup";
import path from "node:path";
import { EventEmitter } from "node:events";
import type { Game } from "../types/library";
import { getDisplayType } from "../types/displayType";
import type { EmulationWorkerClient } from "./emulator/EmulationWorkerClient";
import type { AVInfo } from "./workers/core-worker-protocol";
import { animateWindowClose } from "./windowCloseAnimation";
import { animateWindowOpen } from "./windowOpenAnimation";
import { manageWindowState, saveWindowStateNow, type WindowStateConfig } from "./utils/windowState";
import { gameWindowLog } from "./logger";
import { sentryRendererArguments } from "./sentry";

/** Max time to wait for the renderer's shutdown animation + OS window fade before force-closing. */
const SHUTDOWN_ANIMATION_TIMEOUT = 2000;

export class GameWindowManager extends EventEmitter {
  private gameWindows = new Map<string, BrowserWindow>();
  private frameIntervals = new Map<string, ReturnType<typeof setInterval>>();
  private readonly preloadPath: string;
  /** Windows that have completed their shutdown animation and are ready to be destroyed. */
  private readyToCloseWindows = new Set<number>();
  /** Safety timeout handles so we can clear them on cleanup. */
  private shutdownTimeouts = new Map<number, ReturnType<typeof setTimeout>>();

  constructor(preloadPath: string) {
    super();
    this.preloadPath = preloadPath;
    this.setupIpcHandlers();
  }

  /**
   * Create a game window — the game renders inside the
   * BrowserWindow via canvas. Single window, single title bar.
   *
   * The emulation loop runs in a utility process managed by the worker
   * client. This method wires frame/audio/error events from the worker
   * to the renderer via IPC.
   */
  createNativeGameWindow(
    game: Game,
    workerClient: EmulationWorkerClient,
    avInfo: AVInfo,
    shouldResume = false,
    cardScreenBounds?: { x: number; y: number; width: number; height: number },
    discInfo?: { paths: Array<string>; initialIndex: number; missingIndices?: Array<number> },
    saveStatesSupported = true,
  ): BrowserWindow {
    const existingWindow = this.gameWindows.get(game.id);
    if (existingWindow && !existingWindow.isDestroyed()) {
      existingWindow.close();
    }

    const baseWidth = avInfo.geometry.baseWidth || 256;
    const baseHeight = avInfo.geometry.baseHeight || 240;
    // Use the core's reported aspect ratio (accounts for non-square pixels).
    // When the core reports 0, CRT systems (Genesis, SNES, etc.) default to 4:3
    // since their pixels were non-square and designed for TV display. Handhelds
    // have square pixels so baseWidth/baseHeight is correct for them.
    const coreAspectRatio = avInfo.geometry.aspectRatio;
    const fallbackRatio = getDisplayType(game.systemId) === "crt" ? 4 / 3 : baseWidth / baseHeight;
    const aspectRatio = coreAspectRatio && coreAspectRatio > 0 ? coreAspectRatio : fallbackRatio;
    // Size the window to fill ~80% of the primary display height so it's
    // immediately prominent instead of feeling tiny on large monitors.
    // Floor is baseHeight * 3 (~720p for NES) so the window never opens
    // smaller than it used to. The WebGL renderer handles arbitrary sizes
    // cleanly via its viewport/shader pipeline — integer scaling isn't required.
    const displayHeight = screen.getPrimaryDisplay().workAreaSize.height;
    const defaultHeight = Math.max(baseHeight * 3, Math.round(displayHeight * 0.8));
    // Width is calculated from height using the correct aspect ratio
    const defaultWidth = Math.round(defaultHeight * aspectRatio);

    // Build state config for this game window (per-system so different aspect
    // ratios don't clash — e.g. a wide GBA size won't be restored for 4:3 NES).
    const gameWindowConfig: WindowStateConfig = {
      stateFile: `game-window-state-${game.systemId}.json`,
      defaults: {
        x: -1,
        y: -1,
        width: defaultWidth,
        height: defaultHeight,
        isMaximized: false,
        isFullScreen: false,
      },
      trackFullScreen: true,
      manualCloseSave: true,
    };

    const hasHeroTransition = !!cardScreenBounds;

    const isMac = process.platform === "darwin";

    // Dev-mode icon for taskbar/title bar (production embeds via electron-builder)
    const devIcon = !app.isPackaged
      ? nativeImage.createFromPath(path.join(__dirname, "../../../build/icon.png"))
      : undefined;

    const gameWindow = new BrowserWindow({
      width: defaultWidth,
      height: defaultHeight,
      minWidth: Math.round(baseHeight * 2 * aspectRatio),
      minHeight: baseHeight * 2,
      useContentSize: true, // Ensure width/height refer to content area, not window frame
      title: `GameLord - ${game.title}`,
      ...(devIcon && !devIcon.isEmpty() ? { icon: devIcon } : {}),
      titleBarStyle: "hidden",
      ...(isMac ? { trafficLightPosition: { x: 10, y: 10 } } : {}),
      backgroundColor: "#000000",
      show: !hasHeroTransition, // Hide initially if hero transition will animate it
      webPreferences: {
        preload: this.preloadPath,
        additionalArguments: sentryRendererArguments(),
        contextIsolation: true,
        nodeIntegration: false,
        // Required for WebGL drawingBufferToneMapping({ mode: 'extended' })
        // which enables EDR (>1.0 luminance) on HDR displays.
        experimentalFeatures: true,
      },
    });

    // Lock window to the core's aspect ratio
    gameWindow.setAspectRatio(aspectRatio);

    // Restore saved position/size and attach resize/move state tracking.
    // Must come after setAspectRatio so subsequent user resizes stay correct.
    manageWindowState(gameWindow, gameWindowConfig);

    if (process.env.ELECTRON_RENDERER_URL) {
      gameWindow.loadURL(`${process.env.ELECTRON_RENDERER_URL}/game-window.html`);
    } else {
      gameWindow.loadFile(path.join(__dirname, "../renderer/game-window.html"));
    }

    const startup = createGameWindowStartup({
      hasHeroTransition,
      sendInitialState: () => {
        // Connect the worker straight to this window, so main process work
        // can't delay video, audio or input.
        const { port1, port2 } = new MessageChannelMain();
        workerClient.attachFramePort(port1);
        gameWindow.webContents.postMessage("game:frame-port", null, [port2]);

        gameWindow.webContents.send("game:loaded", game);
        gameWindow.webContents.send("game:av-info", avInfo);
        gameWindow.webContents.send("game:save-states-supported", saveStatesSupported);
        if (discInfo) {
          gameWindow.webContents.send("game:disc-info", {
            total: discInfo.paths.length,
            currentIndex: discInfo.initialIndex,
            missingIndices: discInfo.missingIndices ?? [],
          });
        }

        if (shouldResume) {
          workerClient.loadState(99).catch((error) => {
            gameWindowLog.error("Failed to load autosave:", error);
          });
        }
      },
      startBoot: () => {
        gameWindow.webContents.send("game:ready-for-boot");
        // With a card animation, the animation has already focused the window.
        if (!hasHeroTransition) {
          gameWindow.focus();
        }
      },
    });
    onGameRendererReady(gameWindow, startup.handleRendererReady);

    // Run the hero transition if card bounds were provided.
    // The window starts at the card's screen position and morphs to its
    // final bounds, then signals the renderer to start the boot animation.
    if (hasHeroTransition) {
      const finalBounds = gameWindow.getBounds();
      gameWindow.once("ready-to-show", () => {
        animateWindowOpen(gameWindow, cardScreenBounds, finalBounds).then(() => {
          if (!gameWindow.isDestroyed()) {
            startup.handleHeroFinished();
          }
        });
      });
    }

    // Forward fatal errors to renderer
    workerClient.on("error", (err: { message: string; fatal: boolean }) => {
      if (err.fatal && !gameWindow.isDestroyed()) {
        gameWindow.webContents.send("game:emulation-error", { message: err.message });
      }
    });

    gameWindow.on("close", (event) => {
      const windowId = gameWindow.id;

      // If renderer already signalled ready-to-close, allow the close to proceed
      if (this.readyToCloseWindows.has(windowId)) {
        this.readyToCloseWindows.delete(windowId);
        return;
      }

      // Save window state before the shutdown animation (which shrinks the
      // window and would corrupt the saved bounds if we saved after).
      saveWindowStateNow(gameWindow, gameWindowConfig);

      // Prevent the default close so we can play the shutdown animation
      event.preventDefault();

      // Pause the worker to stop new frames while we save + animate
      workerClient.pause();

      // Save game data in the worker (async). We proceed with the close
      // animation even if saves fail — data loss is better than a hung window.
      Promise.all([
        workerClient.saveSram().catch((error) => {
          gameWindowLog.error("Failed to save SRAM on close:", error);
        }),
        workerClient.saveState(99).catch((error) => {
          gameWindowLog.error("Failed to autosave on close:", error);
        }),
      ]).then(() => {
        // Tell the renderer to start the shutdown animation
        if (!gameWindow.isDestroyed()) {
          gameWindow.webContents.send("game:prepare-close");
        }
      });

      // Safety timeout: force-close if the renderer doesn't respond in time
      const timeout = setTimeout(() => {
        this.shutdownTimeouts.delete(windowId);
        if (!gameWindow.isDestroyed()) {
          this.readyToCloseWindows.add(windowId);
          gameWindow.close();
        }
      }, SHUTDOWN_ANIMATION_TIMEOUT);
      this.shutdownTimeouts.set(windowId, timeout);
    });

    gameWindow.on("closed", () => {
      const windowId = gameWindow.id;
      // Clean up any pending shutdown timeout
      const timeout = this.shutdownTimeouts.get(windowId);
      if (timeout) {
        clearTimeout(timeout);
        this.shutdownTimeouts.delete(windowId);
      }
      this.readyToCloseWindows.delete(windowId);
      this.gameWindows.delete(game.id);

      // Shut down the utility process now that the window is gone.
      // Without this, the worker stays alive and its eventual exit
      // triggers an unhandled 'error' event (ERR_UNHANDLED_ERROR)
      // because the listener on the destroyed window is already gone.
      workerClient.shutdown().catch((error) => {
        gameWindowLog.warn("Worker shutdown after window close failed:", error);
      });

      this.emit("gameWindowClosed", { gameId: game.id, windowId });
    });

    this.gameWindows.set(game.id, gameWindow);
    return gameWindow;
  }

  private stopFramePush(gameId: string): void {
    const interval = this.frameIntervals.get(gameId);
    if (interval) {
      clearInterval(interval);
      this.frameIntervals.delete(gameId);
    }
  }

  closeGameWindow(gameId: string): void {
    this.stopFramePush(gameId);
    const window = this.gameWindows.get(gameId);
    if (window && !window.isDestroyed()) {
      window.close();
    }
  }

  closeAllGameWindows(): void {
    for (const [gameId] of this.frameIntervals) {
      this.stopFramePush(gameId);
    }
    for (const window of this.gameWindows.values()) {
      if (!window.isDestroyed()) {
        window.close();
      }
    }
    this.gameWindows.clear();
  }

  getGameWindow(gameId: string): BrowserWindow | undefined {
    return this.gameWindows.get(gameId);
  }

  /** Returns true if the given BrowserWindow is a game window managed by this class. */
  isGameWindow(window: BrowserWindow): boolean {
    for (const gw of this.gameWindows.values()) {
      if (gw === window) {
        return true;
      }
    }
    return false;
  }

  private setupIpcHandlers(): void {
    ipcMain.on("game-window:minimize", (event) => {
      const window = BrowserWindow.fromWebContents(event.sender);
      window?.minimize();
    });

    ipcMain.on("game-window:maximize", (event) => {
      const window = BrowserWindow.fromWebContents(event.sender);
      if (window?.isMaximized()) {
        window.unmaximize();
      } else {
        window?.maximize();
      }
    });

    ipcMain.on("game-window:close", (event) => {
      const window = BrowserWindow.fromWebContents(event.sender);
      window?.close();
    });

    ipcMain.on("game-window:toggle-fullscreen", (event) => {
      const window = BrowserWindow.fromWebContents(event.sender);
      if (window) {
        window.setFullScreen(!window.isFullScreen());
      }
    });

    ipcMain.on("game-window:set-traffic-light-visible", (event, visible: boolean) => {
      const window = BrowserWindow.fromWebContents(event.sender);
      // setWindowButtonVisibility is macOS-only (controls traffic light buttons)
      if (window && process.platform === "darwin") {
        window.setWindowButtonVisibility(visible);
      }
    });

    // Renderer signals that the shutdown animation has completed
    ipcMain.on("game-window:ready-to-close", (event) => {
      const window = BrowserWindow.fromWebContents(event.sender);
      if (window && !window.isDestroyed()) {
        const windowId = window.id;
        // Clear the safety timeout since the renderer responded in time
        const timeout = this.shutdownTimeouts.get(windowId);
        if (timeout) {
          clearTimeout(timeout);
          this.shutdownTimeouts.delete(windowId);
        }
        // Fade/shrink the OS window, then destroy it
        animateWindowClose(window).then(() => {
          if (!window.isDestroyed()) {
            this.readyToCloseWindows.add(windowId);
            window.close();
          }
        });
      }
    });
  }

  destroy(): void {
    // Clear all pending shutdown timeouts
    for (const timeout of this.shutdownTimeouts.values()) {
      clearTimeout(timeout);
    }
    this.shutdownTimeouts.clear();
    this.readyToCloseWindows.clear();

    this.closeAllGameWindows();
    ipcMain.removeAllListeners("game-window:minimize");
    ipcMain.removeAllListeners("game-window:maximize");
    ipcMain.removeAllListeners("game-window:close");
    ipcMain.removeAllListeners("game-window:toggle-fullscreen");
    ipcMain.removeAllListeners("game-window:set-traffic-light-visible");
    ipcMain.removeAllListeners("game-window:ready-to-close");
  }
}
