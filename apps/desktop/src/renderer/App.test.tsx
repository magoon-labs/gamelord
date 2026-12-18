import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Game, GameSystem } from "../types/library";
import App from "./App";
import type { CoreInfo } from "./types/global";

const { play } = vi.hoisted(() => ({ play: vi.fn() }));
vi.mock("./hooks/useSfx", () => ({ useSfx: () => ({ play }) }));

const game: Game = {
  id: "test-game",
  romHashes: { crc32: "", md5: "", sha1: "" },
  romPath: "/test/example.nes",
  system: "Nintendo Entertainment System",
  systemId: "nes",
  title: "Example Game",
};

const system: GameSystem = {
  extensions: [".nes"],
  id: "nes",
  name: "Nintendo Entertainment System",
  shortName: "NES",
};

const updateGame = vi.fn().mockResolvedValue(undefined);
const syncGame = vi.fn().mockResolvedValue({ success: true });
const getCoresForSystem = vi.fn<() => Promise<Array<CoreInfo>>>();

beforeEach(() => {
  vi.clearAllMocks();
  getCoresForSystem.mockReset().mockResolvedValue([]);
  vi.stubGlobal("__DEV_GIT_BRANCH__", null);
  vi.stubGlobal("__DEV_WORKTREE_NAME__", null);
  vi.stubGlobal("__DEV_WORKTREE_PATH__", null);
  vi.stubGlobal("gamelord", {
    artwork: {
      getCredentials: vi.fn().mockResolvedValue({ hasCredentials: false }),
      isCredentialPromptDismissed: vi.fn().mockResolvedValue(true),
      syncGame,
    },
    contentReady: vi.fn(),
    emulator: {
      getCoresForSystem,
      launch: vi.fn().mockResolvedValue({ success: false, error: "cancelled" }),
    },
    library: {
      getConfig: vi.fn().mockResolvedValue({ systems: [] }),
      getGames: vi.fn().mockResolvedValue([game]),
      getSystems: vi.fn().mockResolvedValue([system]),
      updateGame,
    },
    on: vi.fn(),
    platform: "linux",
    removeAllListeners: vi.fn(),
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.removeItem(`gamelord:core-preference:${system.id}`);
});

async function chooseOption(name: string) {
  const options = await screen.findByRole("button", { name: "Options for Example Game" });
  fireEvent.pointerDown(options, { button: 0, ctrlKey: false, pointerType: "mouse" });
  fireEvent.click(await screen.findByRole("menuitem", { name }));
}

describe("Game card options", () => {
  it("toggles the heart and persists the new value from the menu in both directions", async () => {
    render(<App />);

    await chooseOption("Favorite");
    expect(updateGame).toHaveBeenNthCalledWith(1, game.id, { favorite: true });
    await screen.findByRole("button", { name: "Unfavorite Example Game" });

    await chooseOption("Unfavorite");
    await screen.findByRole("button", { name: "Favorite Example Game" });
    expect(updateGame).toHaveBeenNthCalledWith(2, game.id, { favorite: false });
    expect(updateGame).toHaveBeenCalledTimes(2);
    expect(play.mock.calls.filter(([sound]) => sound === "favoritePop")).toHaveLength(2);
  });

  it("keeps the heart button and the other menu actions working", async () => {
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "Favorite Example Game" }));
    await screen.findByRole("button", { name: "Unfavorite Example Game" });
    expect(updateGame).toHaveBeenCalledWith(game.id, { favorite: true });

    await chooseOption("Download Artwork");
    expect(syncGame).toHaveBeenCalledWith(game.id);

    // A saved preference keeps the unrelated click-to-launch bug (#629)
    // from opening the same chooser through the card's play handler.
    const preference = `gamelord:core-preference:${system.id}`;
    localStorage.setItem(preference, "core-a");
    getCoresForSystem.mockResolvedValue([
      { name: "core-a", displayName: "Core A", description: "", installed: true },
      { name: "core-b", displayName: "Core B", description: "", installed: true },
    ]);
    await chooseOption("Change Core");
    await waitFor(() => expect(localStorage.getItem(preference)).toBeNull());
    await screen.findByRole("alertdialog", { name: "Choose Emulator Core" });
    expect(updateGame).toHaveBeenCalledTimes(1);
  });
});
