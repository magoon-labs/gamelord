import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SettingsDialog } from "./SettingsDialog";

vi.mock("../../hooks/useSfx", () => ({
  useSfx: () => ({
    play: vi.fn(),
    preferences: { enabled: false, volume: 0 },
    setEnabled: vi.fn(),
    setVolume: vi.fn(),
  }),
}));

const LONG_ROM_PATH = `C:\\Users\\player\\Documents\\ROMs\\${"nested-collection-folder\\".repeat(12)}final-folder`;

function installMockApi() {
  const api = {
    artwork: {
      clearCredentials: vi.fn(),
      getCredentials: vi.fn().mockResolvedValue({ hasCredentials: false }),
      setCredentials: vi.fn(),
    },
    dialog: { selectDirectory: vi.fn() },
    emulation: { setFastForwardAudio: vi.fn() },
    library: {
      getConfig: vi.fn().mockResolvedValue({ romsBasePath: LONG_ROM_PATH, systems: [] }),
      scanDirectory: vi.fn(),
      setRomsBasePath: vi.fn(),
    },
    updates: { checkNow: vi.fn() },
  };
  Object.defineProperty(window, "gamelord", { configurable: true, value: api, writable: true });
  return api;
}

function renderDialog() {
  return render(
    <SettingsDialog open onOpenChange={vi.fn()} themeMode="dark" onThemeChange={vi.fn()} />,
  );
}

afterEach(() => {
  cleanup();
});

describe("SettingsDialog", () => {
  it("lets the Library tab's content shrink so a long base ROM path cannot push the buttons out", async () => {
    const api = installMockApi();
    renderDialog();

    fireEvent.click(screen.getByRole("button", { name: "Library" }));

    const path = await screen.findByTitle(LONG_ROM_PATH);
    const dialog = screen.getByRole("dialog");
    // The row is the dialog's grid item. Without min-w-0 it grows to the
    // path's min-content width, widening the grid track past the dialog's
    // max-width and clipping the buttons on the right.
    const row = dialog.firstElementChild;
    expect(row?.className).toContain("min-w-0");
    expect(row?.contains(path)).toBe(true);
    expect(path.className).toContain("truncate");
    expect(path.textContent).toBe(LONG_ROM_PATH);
    expect(api.library.getConfig).toHaveBeenCalled();

    const buttons = ["Change", "Add Folder", "Save Credentials"].map((name) =>
      screen.getByRole("button", { name }),
    );
    for (const button of buttons) {
      expect(row?.contains(button)).toBe(true);
      expect((button as HTMLButtonElement).disabled).toBe(false);
    }
  });
});
