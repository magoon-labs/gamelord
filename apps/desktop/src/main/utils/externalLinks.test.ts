import type { BrowserWindow } from "electron";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { openExternal } = vi.hoisted(() => ({ openExternal: vi.fn() }));
vi.mock("electron", () => ({ shell: { openExternal } }));

import { openLinksInBrowser } from "./externalLinks";

function openFromWindow(url: string) {
  const setWindowOpenHandler = vi.fn();
  openLinksInBrowser({ webContents: { setWindowOpenHandler } } as unknown as BrowserWindow);
  return setWindowOpenHandler.mock.calls[0][0]({ url });
}

describe("openLinksInBrowser", () => {
  beforeEach(() => {
    openExternal.mockReset().mockResolvedValue(undefined);
  });

  it("opens web links in the browser instead of an app window", () => {
    expect(openFromWindow("https://www.screenscraper.fr/")).toEqual({ action: "deny" });
    expect(openExternal).toHaveBeenCalledExactlyOnceWith("https://www.screenscraper.fr/");
  });

  it.each(["file:///etc/passwd", "http://example.com/", "javascript:alert(1)", "smb://host/x"])(
    "blocks %s",
    (url) => {
      expect(openFromWindow(url)).toEqual({ action: "deny" });
      expect(openExternal).not.toHaveBeenCalled();
    },
  );
});
