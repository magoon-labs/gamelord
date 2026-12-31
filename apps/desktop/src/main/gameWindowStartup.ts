import { ipcMain, type BrowserWindow, type IpcMainEvent } from "electron";

/** Sent by the game window once its one-shot IPC listeners are registered. */
export const GAME_RENDERER_READY_CHANNEL = "game:renderer-ready";
/** Sent by the game window once the cover that hides the game has painted. */
export const GAME_COVER_PAINTED_CHANNEL = "game:cover-painted";

interface GameWindowStartupOptions {
  hasHeroTransition: boolean;
  /** Send the startup state. Runs on every renderer load, so reloads recover. */
  sendInitialState: () => void;
  /** Show the window and power on. Needs the cover painted and any art flight landed. */
  startBoot: () => void;
}

/**
 * Orders a game window's startup messages.
 *
 * `did-finish-load` can fire before React runs the effect that registers the
 * listeners, and a message sent before then is lost for good. So nothing is
 * sent until the renderer reports that it's listening.
 */
export function createGameWindowStartup({
  hasHeroTransition,
  sendInitialState,
  startBoot,
}: GameWindowStartupOptions) {
  let coverPainted = false;
  let heroFinished = !hasHeroTransition;

  const startBootIfReady = () => {
    if (coverPainted && heroFinished) {
      coverPainted = false;
      startBoot();
    }
  };

  return {
    handleRendererReady() {
      sendInitialState();
    },
    handleCoverPainted() {
      coverPainted = true;
      startBootIfReady();
    },
    handleHeroFinished() {
      heroFinished = true;
      startBootIfReady();
    },
  };
}

/** Calls `callback` each time this window's renderer sends `channel`. */
export function onGameRendererMessage(
  gameWindow: BrowserWindow,
  channel: string,
  callback: () => void,
): void {
  const { webContents } = gameWindow;
  const listener = (event: IpcMainEvent) => {
    if (event.sender === webContents) {
      callback();
    }
  };
  ipcMain.on(channel, listener);
  gameWindow.once("closed", () => {
    ipcMain.removeListener(channel, listener);
  });
}
