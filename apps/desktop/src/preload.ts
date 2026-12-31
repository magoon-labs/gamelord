import { contextBridge, ipcRenderer } from "electron";
import { SENTRY_ENABLED_ARG } from "./types/sentry";
import { GAME_FRAME_PORT_MESSAGE } from "./types/gameFramePort";
import { REDUCED_MOTION_ARG } from "./types/launchFlight";

// Hands the worker's video and audio port to the page. It goes through
// window.postMessage because contextBridge would copy every frame.
ipcRenderer.on("game:frame-port", (event) => {
  window.postMessage(GAME_FRAME_PORT_MESSAGE, "*", event.ports);
});

// Expose protected APIs to the renderer process
contextBridge.exposeInMainWorld("gamelord", {
  // Emulator management
  emulator: {
    launch: (
      romPath: string,
      systemId: string,
      emulatorId?: string,
      coreName?: string,
      cardBounds?: { x: number; y: number; width: number; height: number },
    ) => ipcRenderer.invoke("emulator:launch", romPath, systemId, emulatorId, coreName, cardBounds),
    stop: () => ipcRenderer.invoke("emulator:stop"),
    getAvailable: () => ipcRenderer.invoke("emulator:getAvailable"),
    isRunning: () => ipcRenderer.invoke("emulator:isRunning"),
    getCoresForSystem: (systemId: string) =>
      ipcRenderer.invoke("emulator:getCoresForSystem", systemId),
    downloadCore: (coreName: string, systemId: string) =>
      ipcRenderer.invoke("emulator:downloadCore", coreName, systemId),
  },

  // Emulation control
  emulation: {
    pause: () => ipcRenderer.invoke("emulation:pause"),
    resume: () => ipcRenderer.invoke("emulation:resume"),
    reset: () => ipcRenderer.invoke("emulation:reset"),
    screenshot: (outputPath?: string) => ipcRenderer.invoke("emulation:screenshot", outputPath),
    setSpeed: (multiplier: number) => ipcRenderer.invoke("emulation:setSpeed", multiplier),
    setFastForwardAudio: (enabled: boolean) =>
      ipcRenderer.invoke("emulation:setFastForwardAudio", enabled),
    swapDisc: (index: number) => ipcRenderer.invoke("emulation:swapDisc", index),
    getDiscInfo: () =>
      ipcRenderer.invoke("emulation:getDiscInfo") as Promise<{
        success: boolean;
        total?: number;
        currentIndex?: number;
        labels?: Array<string | null>;
        error?: string;
      }>,
    browseForDisc: (index: number) =>
      ipcRenderer.invoke("emulation:browseForDisc", index) as Promise<{
        success: boolean;
        canceled?: boolean;
        path?: string;
        error?: string;
      }>,
  },

  // Save states
  saveState: {
    save: (slot: number) => ipcRenderer.invoke("savestate:save", slot),
    load: (slot: number) => ipcRenderer.invoke("savestate:load", slot),
    list: () => ipcRenderer.invoke("savestate:list"),
  },

  // Cheats
  cheats: {
    listForGame: (systemId: string, romFilename: string) =>
      ipcRenderer.invoke("cheats:listForGame", systemId, romFilename),
    databaseStatus: () =>
      ipcRenderer.invoke("cheats:databaseStatus") as Promise<{
        present: boolean;
        downloading: boolean;
      }>,
    downloadDatabase: () => ipcRenderer.invoke("cheats:downloadDatabase"),
    set: (index: number, enabled: boolean, code: string) =>
      ipcRenderer.invoke("cheats:set", index, enabled, code),
    reset: () => ipcRenderer.invoke("cheats:reset"),
    getGameState: (gameId: string) => ipcRenderer.invoke("cheats:getGameState", gameId),
    toggleCheat: (gameId: string, index: number, enabled: boolean) =>
      ipcRenderer.invoke("cheats:toggleCheat", gameId, index, enabled),
    toggleCustomCheat: (gameId: string, customIndex: number, enabled: boolean) =>
      ipcRenderer.invoke("cheats:toggleCustomCheat", gameId, customIndex, enabled),
    addCustomCheat: (gameId: string, description: string, code: string) =>
      ipcRenderer.invoke("cheats:addCustomCheat", gameId, description, code),
    removeCustomCheat: (gameId: string, customIndex: number) =>
      ipcRenderer.invoke("cheats:removeCustomCheat", gameId, customIndex),
  },

  // Run one frame and return video+audio data (called from requestAnimationFrame)
  tick: () => ipcRenderer.invoke("game:tick"),

  // Game input forwarding (native mode)
  notifyGameWindowReady: () => ipcRenderer.send("game:renderer-ready"),
  notifyLaunchCoverPainted: () => ipcRenderer.send("game:cover-painted"),
  gameInput: (port: number, id: number, pressed: boolean) =>
    ipcRenderer.send("game:input", port, id, pressed),
  gameInputAnalog: (port: number, index: number, id: number, value: number) =>
    ipcRenderer.send("game:input-analog", port, index, id, value),

  // Event listeners
  on: (channel: string, callback: (...args: Array<unknown>) => void) => {
    const validChannels = [
      "emulator:launched",
      "emulator:exited",
      "emulator:error",
      "emulator:stateSaved",
      "emulator:stateLoaded",
      "emulator:screenshotTaken",
      "emulator:paused",
      "emulator:resumed",
      "emulator:reset",
      "emulator:speedChanged",
      "emulator:discChanged",
      "emulator:terminated",
      "game:loaded",
      "game:mode",
      "game:av-info",
      "game:save-states-supported",
      "game:disc-info",
      "overlay:show-controls",
      "core:downloadProgress",
      "cheats:downloadProgress",
      "library:scanProgress",
      "library:scanAmbiguous",
      "library:homebrewImported",
      "library:gameUpdated",
      "artwork:progress",
      "artwork:syncComplete",
      "artwork:syncError",
      "dialog:showResumeGame",
      "game:prepare-close",
      "game:emulation-error",
      "game:ready-for-boot",
      "launch-flight:start",
      "launch-flight:airborne",
      "theme:systemChanged",
      "menu:openSettings",
      "menu:scanLibrary",
      "menu:addRomFolder",
      "updates:checking",
      "updates:available",
      "updates:not-available",
      "updates:download-progress",
      "updates:downloaded",
      "updates:error",
    ];

    if (validChannels.includes(channel)) {
      // Remove any existing listeners first to prevent accumulation
      // from React Strict Mode double-mounts and Vite HMR reloads.
      ipcRenderer.removeAllListeners(channel);
      ipcRenderer.on(channel, (event, ...args) => callback(...args));
    }
  },

  removeAllListeners: (channel: string) => {
    ipcRenderer.removeAllListeners(channel);
  },

  // Cover art flight from the library to the game window (launch-flight.html)
  launchFlight: {
    ready: () => ipcRenderer.send("launch-flight:ready"),
    started: () => ipcRenderer.send("launch-flight:started"),
    landed: () => ipcRenderer.send("launch-flight:landed"),
  },

  // Game window controls
  gameWindow: {
    minimize: () => ipcRenderer.send("game-window:minimize"),
    maximize: () => ipcRenderer.send("game-window:maximize"),
    close: () => ipcRenderer.send("game-window:close"),
    toggleFullscreen: () => ipcRenderer.send("game-window:toggle-fullscreen"),
    setClickThrough: (value: boolean) => ipcRenderer.send("game-window:set-click-through", value),
    setTrafficLightVisible: (visible: boolean) =>
      ipcRenderer.send("game-window:set-traffic-light-visible", visible),
    readyToClose: () => ipcRenderer.send("game-window:ready-to-close"),
  },

  // Library management
  library: {
    getSystems: () => ipcRenderer.invoke("library:getSystems"),
    addSystem: (system: unknown) => ipcRenderer.invoke("library:addSystem", system),
    removeSystem: (systemId: string) => ipcRenderer.invoke("library:removeSystem", systemId),
    updateSystemPath: (systemId: string, romsPath: string) =>
      ipcRenderer.invoke("library:updateSystemPath", systemId, romsPath),

    getGames: (systemId?: string) => ipcRenderer.invoke("library:getGames", systemId),
    addGame: (romPath: string, systemId: string) =>
      ipcRenderer.invoke("library:addGame", romPath, systemId),
    removeGame: (gameId: string) => ipcRenderer.invoke("library:removeGame", gameId),
    updateGame: (gameId: string, updates: unknown) =>
      ipcRenderer.invoke("library:updateGame", gameId, updates),

    scanDirectory: (directoryPath: string, systemId?: string) =>
      ipcRenderer.invoke("library:scanDirectory", directoryPath, systemId),
    scanSystemFolders: () => ipcRenderer.invoke("library:scanSystemFolders"),

    getConfig: () => ipcRenderer.invoke("library:getConfig"),
    setRomsBasePath: (basePath: string) => ipcRenderer.invoke("library:setRomsBasePath", basePath),
    isHomebrewDone: () => ipcRenderer.invoke("library:isHomebrewDone") as Promise<boolean>,
  },

  // Artwork & metadata
  artwork: {
    syncGame: (gameId: string) => ipcRenderer.invoke("artwork:syncGame", gameId),
    syncAll: () => ipcRenderer.invoke("artwork:syncAll"),
    syncGames: (gameIds: Array<string>) => ipcRenderer.invoke("artwork:syncGames", gameIds),
    cancelSync: () => ipcRenderer.invoke("artwork:cancelSync"),
    getSyncStatus: () => ipcRenderer.invoke("artwork:getSyncStatus"),
    getCredentials: () => ipcRenderer.invoke("artwork:getCredentials"),
    setCredentials: (userId: string, userPassword: string) =>
      ipcRenderer.invoke("artwork:setCredentials", userId, userPassword),
    clearCredentials: () => ipcRenderer.invoke("artwork:clearCredentials"),
    isCredentialPromptDismissed: () =>
      ipcRenderer.invoke("artwork:isCredentialPromptDismissed") as Promise<boolean>,
    dismissCredentialPrompt: () => ipcRenderer.invoke("artwork:dismissCredentialPrompt"),
  },

  // Platform info for conditional UI (e.g. window controls on non-macOS)
  platform: process.platform as "darwin" | "win32" | "linux",

  // Whether the main process initialized Sentry. The renderer SDK only starts
  // when this is true (see SENTRY_ENABLED_ARG).
  sentryEnabled: process.argv.includes(SENTRY_ENABLED_ARG),

  // The OS reduced motion setting when this window opened, for game windows only.
  prefersReducedMotion: process.argv.includes(REDUCED_MOTION_ARG),

  // Auto-updates
  updates: {
    checkNow: () => ipcRenderer.invoke("updates:checkNow"),
    quitAndInstall: () => ipcRenderer.invoke("updates:quitAndInstall"),
  },

  // Signal that the renderer has loaded content and is ready to be shown.
  // The main process keeps the window hidden until this fires, so the CSS
  // opacity transition (0 → 1) plays visibly on cold launch.
  contentReady: () => ipcRenderer.send("app:contentReady"),

  // Dialog
  dialog: {
    selectDirectory: () => ipcRenderer.invoke("dialog:selectDirectory"),
    selectRomFile: (systemId: string) => ipcRenderer.invoke("dialog:selectRomFile", systemId),
    respondResumeGame: (
      requestId: string,
      response: { action: "resume" | "start-fresh" | "cancel"; remember: boolean },
    ) => ipcRenderer.send("dialog:resumeGameResponse", requestId, response),
    respondDisambiguate: (
      requestId: string,
      resolved: Array<{ fullPath: string; systemId: string; mtimeMs: number }>,
    ) => ipcRenderer.send("dialog:disambiguateResponse", requestId, resolved),
  },
});
