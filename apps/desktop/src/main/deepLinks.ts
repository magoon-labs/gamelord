import { ipcMain, type BrowserWindow } from "electron";
import { LINK_LAUNCH_REQUESTED_CHANNEL, type LinkLaunchRequest } from "../types/deepLinks";
import type { GameWindowManager } from "./GameWindowManager";
import { mainLog } from "./logger";
import type { LibraryService } from "./services/LibraryService";

export const DEEP_LINK_SCHEME = "gamelord";

export type DeepLink = { route: "library" } | { route: "launch"; gameId: string };

const LIBRARY_LINK = /^gamelord:\/\/library\/?$/i;
/** Game IDs are the SHA-256 of the ROM. */
const LAUNCH_LINK = /^gamelord:\/\/launch\/([\da-f]{64})\/?$/i;

/**
 * Any web page can open a link, so this matches whole links against the two
 * allowed routes and never decodes or normalizes anything.
 */
export function parseDeepLink(url: string): DeepLink | null {
  if (LIBRARY_LINK.test(url)) {
    return { route: "library" };
  }
  const gameId = LAUNCH_LINK.exec(url)?.[1];
  return gameId ? { route: "launch", gameId: gameId.toLowerCase() } : null;
}

/** Windows and Linux pass the link as a command line argument. */
export function findDeepLink(argv: ReadonlyArray<string>): string | undefined {
  return argv.find((argument) => argument.toLowerCase().startsWith(`${DEEP_LINK_SCHEME}:`));
}

/** Escapes line breaks, so a link can't forge log lines. */
const forLog = (url: string) => JSON.stringify(url.slice(0, 200));

/** Opens links, and holds a launch link until the user answers the dialog in the library window. */
export class DeepLinks {
  private waitingGameId: string | null = null;

  constructor(
    private readonly library: Pick<LibraryService, "getGame" | "whenReady">,
    private readonly gameWindows: Pick<GameWindowManager, "closeAndWait" | "getOpenGameIds">,
    /** Opens the library window or brings it to the front. */
    private readonly showLibrary: () => BrowserWindow,
  ) {
    ipcMain.handle("deep-link:get-launch-request", () => this.getLaunchRequest());
    ipcMain.handle("deep-link:answer-launch-request", (_event, accepted: boolean) =>
      this.answerLaunchRequest(accepted),
    );
  }

  async open(url: string): Promise<void> {
    const link = parseDeepLink(url);
    if (!link) {
      mainLog.warn(`Ignored an unknown link: ${forLog(url)}`);
      return;
    }
    if (link.route === "library") {
      this.showLibrary();
      return;
    }

    await this.library.whenReady();
    if (!this.library.getGame(link.gameId)) {
      mainLog.warn(`Ignored a link to a game that isn't in the library: ${forLog(url)}`);
      return;
    }
    // Keep the first request. Replacing it would let a page swap the game
    // just as the user clicks Launch.
    if (this.waitingGameId === null) {
      this.waitingGameId = link.gameId;
    } else {
      mainLog.warn(`Ignored a link while another is waiting for an answer: ${forLog(url)}`);
    }
    // A window that is still loading asks for the request itself.
    this.showLibrary().webContents.send(LINK_LAUNCH_REQUESTED_CHANNEL);
  }

  /** Drops the waiting request, for when the window showing it closes. */
  dismiss(): void {
    this.waitingGameId = null;
  }

  private getLaunchRequest(): LinkLaunchRequest | null {
    const game = this.waitingGameId === null ? undefined : this.library.getGame(this.waitingGameId);
    if (!game) {
      this.waitingGameId = null;
      return null;
    }
    return {
      game,
      runningGameTitles: this.gameWindows
        .getOpenGameIds()
        .map((id) => this.library.getGame(id)?.title ?? "Another game"),
    };
  }

  /** Resolves once the running games are closed, so the library can launch the new one. */
  private async answerLaunchRequest(accepted: boolean): Promise<void> {
    this.waitingGameId = null;
    if (accepted) {
      await this.gameWindows.closeAndWait();
    }
  }
}
