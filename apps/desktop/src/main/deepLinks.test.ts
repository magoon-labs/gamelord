// @vitest-environment node
import type { BrowserWindow } from "electron";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LINK_LAUNCH_REQUESTED_CHANNEL, type LinkLaunchRequest } from "../types/deepLinks";
import type { Game } from "../types/library";

const ipcHandlers = new Map<string, (...args: Array<unknown>) => unknown>();

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: (...args: Array<unknown>) => unknown) => {
      ipcHandlers.set(channel, handler);
    },
  },
}));
vi.mock("./logger", () => ({ mainLog: { warn: vi.fn() } }));

import { DeepLinks, findDeepLink, parseDeepLink } from "./deepLinks";
import { mainLog } from "./logger";

const ID = "0123456789abcdef".repeat(4);
const OTHER_ID = "fedcba9876543210".repeat(4);
const LAUNCH = `gamelord://launch/${ID}`;

describe("parseDeepLink", () => {
  it.each(["gamelord://library", "gamelord://library/", "GameLord://library"])(
    "opens the library for %s",
    (url) => {
      expect(parseDeepLink(url)).toEqual({ route: "library" });
    },
  );

  it.each([LAUNCH, `${LAUNCH}/`, `gamelord://launch/${ID.toUpperCase()}`])(
    "launches the game for %s",
    (url) => {
      expect(parseDeepLink(url)).toEqual({ gameId: ID, route: "launch" });
    },
  );

  it.each([
    ["nothing", ""],
    ["only the scheme", "gamelord://"],
    ["no slashes", "gamelord:library"],
    ["another scheme", `https://launch/${ID}`],
    ["an unknown route", "gamelord://settings"],
    ["an unknown route with an ID", `gamelord://delete/${ID}`],
    ["a route that only starts like a known one", "gamelord://library-evil"],
    ["a launch with no ID", "gamelord://launch"],
    ["a launch with an empty ID", "gamelord://launch/"],
    ["a short ID", `gamelord://launch/${ID.slice(1)}`],
    ["a long ID", `${LAUNCH}0`],
    ["an ID that isn't hex", `gamelord://launch/${"z".repeat(64)}`],
    ["path traversal", "gamelord://launch/../../etc/passwd"],
    ["path traversal before an ID", `gamelord://launch/../${ID}`],
    ["path traversal after an ID", `${LAUNCH}/../${OTHER_ID}`],
    ["a file path", "gamelord://launch//Users/me/game.nes"],
    ["Windows path traversal", `gamelord://launch\\..\\${ID}`],
    ["an encoded slash", `gamelord://launch%2F${ID}`],
    ["encoded path traversal", `gamelord://launch/%2e%2e%2f${ID}`],
    ["an encoded digit", `gamelord://launch/%30${ID.slice(1)}`],
    ["an encoded null byte", `${LAUNCH}%00`],
    ["a null byte", `${LAUNCH}\0`],
    ["an extra path segment", `${LAUNCH}/extra`],
    ["an extra library segment", "gamelord://library/extra"],
    ["an extra slash", `${LAUNCH}//`],
    ["a query string", `${LAUNCH}?core=evil`],
    ["an empty query string", `${LAUNCH}?`],
    ["a library query string", "gamelord://library?x=1"],
    ["a fragment", `${LAUNCH}#x`],
    ["a username", "gamelord://user@library"],
    ["a port", "gamelord://library:80"],
    ["an extra argument", `${LAUNCH} --inspect`],
    ["a leading space", ` ${LAUNCH}`],
    ["a trailing line break", `${LAUNCH}\n`],
    ["a second line", `${LAUNCH}\ngamelord://library`],
    ["a very long ID", `gamelord://launch/${"a".repeat(1_000_000)}`],
    ["a very long run of slashes", `gamelord://library${"/".repeat(1_000_000)}`],
  ])("rejects %s", (_name, url) => {
    expect(parseDeepLink(url)).toBeNull();
  });
});

describe("findDeepLink", () => {
  it("finds the link among the arguments", () => {
    expect(findDeepLink(["/opt/GameLord/gamelord", "--no-sandbox", LAUNCH])).toBe(LAUNCH);
  });

  it("finds nothing when the app was started without a link", () => {
    expect(findDeepLink(["/opt/GameLord/gamelord", "/home/me/gamelord.txt"])).toBeUndefined();
  });
});

describe("DeepLinks", () => {
  const game = { id: ID, romPath: "/roms/a.nes", title: "Game A" } as Game;
  const other = { id: OTHER_ID, romPath: "/roms/b.nes", title: "Game B" } as Game;
  const send = vi.fn();
  const showLibrary = vi.fn(() => ({ webContents: { send } }) as unknown as BrowserWindow);
  let games: Map<string, Game>;
  let openGameIds: Array<string>;
  const closeAndWait = vi.fn<() => Promise<void>>();
  const whenReady = vi.fn<() => Promise<void>>();
  let deepLinks: DeepLinks;

  const getRequest = () =>
    ipcHandlers.get("deep-link:get-launch-request")!() as LinkLaunchRequest | null;
  const answer = (accepted: boolean) =>
    ipcHandlers.get("deep-link:answer-launch-request")!({}, accepted) as Promise<void>;

  beforeEach(() => {
    vi.clearAllMocks();
    games = new Map([game, other].map((entry) => [entry.id, entry]));
    openGameIds = [];
    closeAndWait.mockResolvedValue();
    whenReady.mockResolvedValue();
    deepLinks = new DeepLinks(
      { getGame: (id) => games.get(id), whenReady },
      { closeAndWait, getOpenGameIds: () => openGameIds },
      showLibrary,
    );
  });

  it("shows the library", async () => {
    await deepLinks.open("gamelord://library");
    expect(showLibrary).toHaveBeenCalledOnce();
    expect(getRequest()).toBeNull();
  });

  it("asks the library window about a game, using only what the library knows", async () => {
    await deepLinks.open(LAUNCH);
    expect(showLibrary).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledExactlyOnceWith(LINK_LAUNCH_REQUESTED_CHANNEL);
    expect(getRequest()).toEqual({ game, runningGameTitles: [] });
  });

  it("waits for the library to load before looking up the game", async () => {
    games.clear();
    whenReady.mockImplementation(async () => {
      games.set(ID, game);
    });
    await deepLinks.open(LAUNCH);
    expect(getRequest()?.game).toBe(game);
  });

  it("names the games that would be closed", async () => {
    openGameIds = [OTHER_ID];
    await deepLinks.open(LAUNCH);
    expect(getRequest()?.runningGameTitles).toEqual(["Game B"]);
  });

  it.each([
    ["an unknown link", "gamelord://launch/../../etc/passwd"],
    ["a game that isn't in the library", `gamelord://launch/${"a".repeat(64)}`],
  ])("ignores and logs %s", async (_name, url) => {
    await deepLinks.open(url);
    expect(showLibrary).not.toHaveBeenCalled();
    expect(getRequest()).toBeNull();
    expect(mainLog.warn).toHaveBeenCalledOnce();
  });

  it("logs a hostile link on one short line", async () => {
    await deepLinks.open(`gamelord://x\n[error] forged${"a".repeat(10_000)}`);
    const line = vi.mocked(mainLog.warn).mock.calls[0][0] as string;
    expect(line).not.toContain("\n");
    expect(line.length).toBeLessThan(300);
  });

  it("keeps the first game when more links arrive before the answer", async () => {
    await deepLinks.open(LAUNCH);
    await deepLinks.open(`gamelord://launch/${OTHER_ID}`);
    await deepLinks.open(LAUNCH);
    expect(getRequest()?.game).toBe(game);

    await answer(false);
    expect(getRequest()).toBeNull();
  });

  it("closes the running games before an accepted launch goes ahead", async () => {
    await deepLinks.open(LAUNCH);
    let finishClosing = () => {};
    closeAndWait.mockReturnValue(
      new Promise((resolve) => {
        finishClosing = resolve;
      }),
    );
    const answered = vi.fn();
    const answering = answer(true).then(answered);
    await Promise.resolve();
    expect(closeAndWait).toHaveBeenCalledOnce();
    expect(answered).not.toHaveBeenCalled();

    finishClosing();
    await answering;
    expect(answered).toHaveBeenCalledOnce();
  });

  it("leaves running games alone when cancelled", async () => {
    await deepLinks.open(LAUNCH);
    await answer(false);
    expect(closeAndWait).not.toHaveBeenCalled();
  });

  it("drops the request when its window closes", async () => {
    await deepLinks.open(LAUNCH);
    deepLinks.dismiss();
    expect(getRequest()).toBeNull();
  });

  it("drops the request when the game is removed from the library", async () => {
    await deepLinks.open(LAUNCH);
    games.delete(ID);
    expect(getRequest()).toBeNull();
  });
});
