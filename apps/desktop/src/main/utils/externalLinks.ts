import { shell, type BrowserWindow } from "electron";
import { ipcLog } from "../logger";

/** Open `target="_blank"` links in the user's browser. Without this, Electron opens a bare window. */
export function openLinksInBrowser(window: BrowserWindow): void {
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) {
      shell.openExternal(url).catch((error) => ipcLog.error("Could not open link:", error));
    }
    return { action: "deny" };
  });
}
