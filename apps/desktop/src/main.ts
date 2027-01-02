import {
  app,
  BrowserWindow,
  ipcMain,
  nativeImage,
  nativeTheme,
  net,
  protocol,
  session,
} from "electron";
import path from "node:path";
import { setupAppMenu } from "./main/appMenu";
import { createArtworkProtocolHandler } from "./main/artworkProtocol";
import { DEEP_LINK_SCHEME, type DeepLinks, findDeepLink } from "./main/deepLinks";
import { registerDemoRecorderCapture } from "./main/demoRecorder";
import { IPCHandlers } from "./main/ipc/handlers";
import { mainLog } from "./main/logger";
import { AutoUpdaterService } from "./main/services/AutoUpdaterService";
import { initSentryMain, sentryRendererArguments } from "./main/sentry";
import {
  getSavedWindowBounds,
  MAIN_WINDOW_CONFIG,
  manageWindowState,
  saveWindowStateNow,
} from "./main/utils/windowState";
import { animateWindowClose } from "./main/windowCloseAnimation";

// Initialize Sentry crash reporting as early as possible.
// SENTRY_DSN is injected at build time via electron.vite.config.ts `define`.
initSentryMain();

// Set app name for macOS menu bar (must be called before app is ready)
app.setName("GameLord");

// Initialize IPC handlers
let ipcHandlers: IPCHandlers;
let autoUpdaterService: AutoUpdaterService | null = null;
let libraryWindow: BrowserWindow | null = null;

// Dev builds skip the lock and the gamelord:// scheme, because several run side by side.
const isSecondInstance = app.isPackaged && !app.requestSingleInstanceLock();
if (isSecondInstance) {
  app.quit();
}

let deepLinks: DeepLinks | null = null;
/** The link the app was started with, until it can be opened. */
let startupLink = app.isPackaged ? findDeepLink(process.argv) : undefined;

const openDeepLink = (url: string) => {
  if (deepLinks) {
    void deepLinks.open(url);
  } else {
    startupLink = url;
  }
};

// macOS sends links as events, including the one that starts the app.
app.on("open-url", (event, url) => {
  event.preventDefault();
  openDeepLink(url);
});

// On Windows and Linux, opening a link starts a second copy, which hands over its arguments.
app.on("second-instance", (_event, argv) => {
  const url = findDeepLink(argv);
  if (url) {
    openDeepLink(url);
  } else {
    showLibrary();
  }
});

const createWindow = () => {
  const savedBounds = getSavedWindowBounds();

  // Create the browser window with saved position/size.
  // `show: false` prevents a flash of unstyled content (FOUC) on cold launch.
  // The window stays hidden until the renderer signals it's ready via `ready-to-show`.
  // No `backgroundColor` — the inline theme script in index.html sets the correct
  // background (light or dark) before first paint, and `ready-to-show` ensures
  // the window isn't revealed until that script has run.
  const isMac = process.platform === "darwin";

  // In dev mode, Electron uses its default icon. Set the app icon explicitly
  // so the taskbar/title bar show the correct icon during development.
  // In production, electron-builder embeds the icon in the binary.
  const devIcon = !app.isPackaged
    ? nativeImage.createFromPath(path.join(__dirname, "../../build/icon.png"))
    : undefined;

  const mainWindow = new BrowserWindow({
    ...savedBounds,
    show: false,
    minWidth: 800,
    minHeight: 600,
    ...(devIcon && !devIcon.isEmpty() ? { icon: devIcon } : {}),
    titleBarStyle: isMac ? "hiddenInset" : "hidden",
    ...(isMac
      ? {}
      : {
          titleBarOverlay: {
            color: "rgba(0,0,0,0)",
            symbolColor: "#999999",
            height: 36,
          },
        }),
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      additionalArguments: sentryRendererArguments(),
    },
  });

  // The renderer sends 'app:contentReady' once the library data has loaded
  // and the UI is rendered at opacity 0. Showing the window at that point
  // lets the CSS transition (opacity 0 → 1) play visibly. If the signal
  // doesn't arrive within 3 seconds (e.g. the renderer crashes), show
  // anyway so the user isn't stuck with an invisible window.
  let shown = false;
  const showOnce = () => {
    if (shown) {
      return;
    }
    shown = true;
    mainWindow.show();
  };
  libraryWindow = mainWindow;
  mainWindow.on("closed", () => {
    libraryWindow = null;
    deepLinks?.dismiss();
  });
  ipcMain.once("app:contentReady", showOnce);
  mainWindow.on("ready-to-show", () => {
    setTimeout(showOnce, 3000);
  });

  // Persist window position, size, and maximize state across sessions.
  // manualCloseSave prevents the auto-close listener from saving bounds
  // after the close animation shrinks the window.
  manageWindowState(mainWindow, { ...MAIN_WINDOW_CONFIG, manualCloseSave: true });

  // Animate the main window on close (fade + shrink toward center).
  // Skip the animation during Cmd+Q / app.quit() — the quit flow handles
  // cleanup and the user expects an instant exit.
  let readyToClose = false;
  mainWindow.on("close", (event) => {
    if (readyToClose || isCleaningUp) {
      return;
    }

    event.preventDefault();
    saveWindowStateNow(mainWindow, MAIN_WINDOW_CONFIG);

    animateWindowClose(mainWindow, { shrink: false }).then(() => {
      readyToClose = true;
      mainWindow.close();
    });
  });

  // and load the index.html of the app.
  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, "../renderer/index.html"));
  }

  if (process.env.OPEN_DEV_TOOLS || process.argv.includes("--dev-tools")) {
    mainWindow.webContents.openDevTools({ mode: "detach" });
  }
  return mainWindow;
};

/** Opens the library window, or brings it to the front. */
const showLibrary = () => {
  if (!libraryWindow) {
    return createWindow();
  }
  if (libraryWindow.isMinimized()) {
    libraryWindow.restore();
  }
  // While it loads, it stays hidden until its content is ready.
  if (libraryWindow.isVisible()) {
    libraryWindow.focus();
  }
  return libraryWindow;
};

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.on("ready", () => {
  if (isSecondInstance) {
    return;
  }

  // Set the Dock icon in dev mode. In production, electron-builder embeds icon.icns
  // in the app bundle automatically. In dev mode, Electron shows its default icon
  // unless we set it explicitly.
  if (!app.isPackaged && process.platform === "darwin") {
    const iconPath = path.join(__dirname, "../../build/icon.png");
    const icon = nativeImage.createFromPath(iconPath);
    if (!icon.isEmpty()) {
      app.dock?.setIcon(icon);
    }
  }

  // Enable SharedArrayBuffer by setting cross-origin isolation headers.
  // Required for zero-copy frame transfer between the emulation worker
  // and the renderer. Only affects local responses (file:// and dev server).
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Cross-Origin-Opener-Policy": ["same-origin"],
        "Cross-Origin-Embedder-Policy": ["require-corp"],
      },
    });
  });

  // Auto-approve most permission requests. Cross-origin isolation (COEP)
  // causes Chromium to prompt for AudioContext permissions that are normally
  // auto-granted in Electron. Since this is a local desktop app (not a
  // web browser), most permissions are safe to grant automatically.
  // Deny microphone/camera to prevent macOS system permission dialogs —
  // AudioContext only needs audio output, not input.
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    if (permission === "media") {
      // 'media' covers both mic and camera — deny to avoid macOS prompts.
      // AudioContext playback works without media capture permission.
      callback(false);
      return;
    }
    callback(true);
  });

  // Dev-only: let scripts/record-demo.mjs capture the app with getDisplayMedia.
  // Inert in packaged builds and unless GAMELORD_DEMO_RECORDER=1.
  if (registerDemoRecorderCapture(session.defaultSession, app.isPackaged, process.env)) {
    mainLog.info("Demo recorder enabled: getDisplayMedia auto-approves the requesting frame");
  }

  // Register artwork:// protocol to serve cached cover art images.
  protocol.handle(
    "artwork",
    createArtworkProtocolHandler(path.join(app.getPath("userData"), "artwork"), (url) =>
      net.fetch(url),
    ),
  );

  // Initialize IPC handlers before creating window
  const preloadPath = path.join(__dirname, "../preload/index.cjs");
  ipcHandlers = new IPCHandlers(preloadPath);
  setupAppMenu();
  createWindow();

  deepLinks = ipcHandlers.createDeepLinks(showLibrary);
  if (startupLink) {
    openDeepLink(startupLink);
  }
  // The macOS and Linux packages declare the scheme themselves (electron-builder.yml).
  if (app.isPackaged && process.platform === "win32") {
    app.setAsDefaultProtocolClient(DEEP_LINK_SCHEME);
  }

  // Start auto-updater in production builds only. In dev mode the
  // updater has no packaged app to diff against and would error.
  if (app.isPackaged) {
    autoUpdaterService = new AutoUpdaterService();
    ipcHandlers.setAutoUpdater(autoUpdaterService);
    autoUpdaterService.start();
  }

  // Forward OS theme changes to the renderer so "system" mode updates live.
  // Electron's Chromium doesn't reliably fire matchMedia change events for
  // prefers-color-scheme, so we use nativeTheme as the source of truth.
  // The short delay works around a macOS timing issue where
  // shouldUseDarkColors may not reflect the new value immediately.
  nativeTheme.on("updated", () => {
    setTimeout(() => {
      const isDark = nativeTheme.shouldUseDarkColors;
      mainLog.info(`OS theme changed: ${isDark ? "dark" : "light"}`);
      for (const window of BrowserWindow.getAllWindows()) {
        window.webContents.send("theme:systemChanged", isDark);
      }
    }, 50);
  });
});

// Gracefully shut down the emulation worker before quitting so its exit
// doesn't fire an unhandled error event (the worker exits with code 0
// when Electron tears down utility processes, but EmulationWorkerClient
// still has `running = true` if shutdown() was never called).
let isCleaningUp = false;
app.on("before-quit", async (event) => {
  if (isCleaningUp || !ipcHandlers) {
    return;
  }
  event.preventDefault();
  isCleaningUp = true;
  autoUpdaterService?.cleanup();
  await ipcHandlers.cleanup();
  app.quit();
});

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on("window-all-closed", () => {
  app.quit();
});

app.on("activate", () => {
  // On OS X it's common to re-create a window in the app when the
  // dock icon is clicked and there are no other windows open.
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and import them here.
