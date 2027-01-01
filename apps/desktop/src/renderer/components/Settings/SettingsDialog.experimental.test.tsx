import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../hooks/useSfx", () => ({
  useSfx: () => ({
    play: vi.fn(),
    preferences: { enabled: false, volume: 0 },
    setEnabled: vi.fn(),
    setVolume: vi.fn(),
  }),
}));

const SAMPLE_FLAGS = {
  live: { name: "Live feature", description: "Changes right away", default: false },
  game: {
    name: "Game feature",
    description: "Changes the emulator",
    default: true,
    appliesOnNextLaunch: true,
  },
};

const setFlag = vi.fn();
let sendChange: (values: unknown) => void;

/** Opens Settings as if `flags` were the app's whole list of flags. */
async function openSettings(flags: Record<string, unknown>) {
  vi.resetModules();
  vi.doMock("../../../types/featureFlags", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../types/featureFlags")>()),
    FEATURE_FLAGS: flags,
  }));
  const { featureFlagStore } = await import("../../lib/featureFlagStore");
  const { SettingsDialog } = await import("./SettingsDialog");
  await featureFlagStore.connect();
  render(<SettingsDialog open onOpenChange={vi.fn()} themeMode="dark" onThemeChange={vi.fn()} />);
}

const isOn = (name: string) =>
  screen.getByRole("switch", { name }).getAttribute("aria-checked") === "true";

beforeEach(() => {
  setFlag.mockReset();
  vi.stubGlobal("gamelord", {
    on: (_channel: string, callback: (values: unknown) => void) => {
      sendChange = callback;
    },
    featureFlags: { getAll: () => Promise.resolve({}), set: setFlag },
  });
});

afterEach(() => {
  cleanup();
  vi.doUnmock("../../../types/featureFlags");
  vi.unstubAllGlobals();
});

describe("SettingsDialog Experimental tab", () => {
  it("is hidden when there are no flags", async () => {
    await openSettings({});
    expect(screen.getByRole("button", { name: "About" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Experimental" })).toBeNull();
  });

  it("lists each flag and says which apply from the next launch", async () => {
    await openSettings(SAMPLE_FLAGS);
    fireEvent.click(screen.getByRole("button", { name: "Experimental" }));

    expect(isOn("Live feature")).toBe(false);
    expect(isOn("Game feature")).toBe(true);
    expect(screen.getAllByText("Applies the next time you launch a game.")).toHaveLength(1);
  });

  it("asks main to save a change, and shows it when main sends the new values", async () => {
    setFlag.mockResolvedValue({ success: true });
    await openSettings(SAMPLE_FLAGS);
    fireEvent.click(screen.getByRole("button", { name: "Experimental" }));

    fireEvent.click(screen.getByRole("switch", { name: "Live feature" }));
    await waitFor(() => expect(setFlag).toHaveBeenCalledWith("live", true));
    act(() => sendChange({ live: true, game: true }));
    expect(isOn("Live feature")).toBe(true);
  });

  it("says so when a change can't be saved, and leaves the switch alone", async () => {
    setFlag.mockResolvedValue({ success: false, error: "ENOSPC" });
    await openSettings(SAMPLE_FLAGS);
    fireEvent.click(screen.getByRole("button", { name: "Experimental" }));

    fireEvent.click(screen.getByRole("switch", { name: "Live feature" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Couldn't save/);
    expect(isOn("Live feature")).toBe(false);
  });
});
