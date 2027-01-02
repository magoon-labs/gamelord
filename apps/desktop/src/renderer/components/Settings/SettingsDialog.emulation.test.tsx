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

/** Make the display match only these media queries. */
function stubDisplay(...matching: Array<string>) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: matching.includes(query) }));
}

function openEmulationTab() {
  render(<SettingsDialog open onOpenChange={vi.fn()} themeMode="dark" onThemeChange={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Emulation" }));
}

const valueOf = (label: string) => screen.getByText(label).nextElementSibling?.textContent;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SettingsDialog Emulation tab", () => {
  it("shows what was detected for this display", () => {
    stubDisplay("(color-gamut: p3)");
    openEmulationTab();

    expect(valueOf("HDR display")).toBe("No");
    expect(valueOf("P3 color")).toBe("Yes");
    expect(screen.getByText(/^HDR needs an HDR display/)).toBeTruthy();
  });

  it("detects again each time the tab opens", () => {
    stubDisplay();
    openEmulationTab();
    expect(valueOf("HDR display")).toBe("No");

    stubDisplay("(dynamic-range: high)");
    fireEvent.click(screen.getByRole("button", { name: "General" }));
    fireEvent.click(screen.getByRole("button", { name: "Emulation" }));
    expect(valueOf("HDR display")).toBe("Yes");
  });
});
