import { describe, expect, it } from "vitest";
import {
  isBlockingSyncError,
  presentBlockingSyncError,
  presentGameSync,
  presentSyncError,
  presentSyncSummary,
} from "./artworkSyncError";

describe("presentBlockingSyncError", () => {
  it.each([true, false])("shows auth-failed in the dialog (dev build: %s)", (isDevBuild) => {
    expect(presentBlockingSyncError("auth-failed", isDevBuild)).toEqual({
      errorCode: "auth-failed",
      kind: "dialog",
    });
  });

  it("shows config-error in the dialog in dev builds", () => {
    expect(presentBlockingSyncError("config-error", true)).toEqual({
      errorCode: "config-error",
      kind: "dialog",
    });
  });

  it("never shows config-error's .env instructions outside dev builds", () => {
    const presentation = presentBlockingSyncError("config-error", false);
    expect(presentation).toEqual({
      kind: "banner",
      message: "Artwork sync is unavailable in this build.",
    });
  });
});

describe("presentSyncError", () => {
  it("routes blocking errors through the blocking presentation", () => {
    expect(presentSyncError("auth-failed", "boom")).toEqual({
      errorCode: "auth-failed",
      kind: "dialog",
    });
    expect(presentSyncError("config-error", "boom")).toEqual(
      presentBlockingSyncError("config-error"),
    );
  });

  it.each([
    "rate-limited",
    "timeout",
    "network-error",
    "service-unavailable",
    "quota-exceeded",
    "app-rejected",
  ])("keeps %s in the banner, not the dialog", (errorCode) => {
    const presentation = presentSyncError(errorCode, "boom");
    expect(presentation.kind).toBe("banner");
    expect(presentation).toHaveProperty("message", expect.stringContaining("ScreenScraper"));
  });

  it("does not blame the account when ScreenScraper refuses the app", () => {
    expect(presentSyncError("app-rejected", "boom")).toHaveProperty(
      "message",
      expect.stringContaining("isn't a problem with your account"),
    );
  });

  it("shows unknown errors in the banner with the raw message", () => {
    expect(presentSyncError(undefined, "disk full")).toEqual({
      kind: "banner",
      message: "Artwork sync failed: disk full",
    });
  });
});

describe("presentSyncSummary", () => {
  const counts = { errors: 0, found: 0, notFound: 0 };

  it("says nothing when there was nothing to sync", () => {
    expect(presentSyncSummary(counts)).toBeNull();
  });

  it("names the reason a sync stopped, even if some games succeeded first", () => {
    expect(
      presentSyncSummary({ ...counts, errors: 1, found: 4, stoppedBy: "quota-exceeded" }),
    ).toEqual({ ...presentSyncError("quota-exceeded", ""), variant: "error" });
  });

  it("opens the dialog when a sync stopped on a blocking error", () => {
    expect(presentSyncSummary({ ...counts, errors: 1, stoppedBy: "auth-failed" })).toEqual({
      errorCode: "auth-failed",
      kind: "dialog",
      variant: "error",
    });
  });

  it("reports single failures without claiming the sync stopped", () => {
    const summary = presentSyncSummary({
      errors: 1,
      found: 2,
      lastError: "Timed out",
      notFound: 0,
    });
    expect(summary).toEqual({
      kind: "banner",
      message:
        "Artwork sync finished with errors: 2 found, 1 failed (Timed out), 0 not in database.",
      variant: "warning",
    });
  });

  it("blames recognition only when ScreenScraper answered for every game", () => {
    expect(presentSyncSummary({ ...counts, notFound: 1 })).toEqual({
      kind: "banner",
      message: "No artwork found. 1 game not recognized by ScreenScraper.",
      variant: "warning",
    });
  });

  it("reports success", () => {
    expect(presentSyncSummary({ ...counts, found: 2, notFound: 1 })).toEqual({
      kind: "banner",
      message: "Downloaded artwork for 2 games. 1 not found.",
      variant: "success",
    });
  });
});

describe("presentGameSync", () => {
  it("reports a download", () => {
    expect(presentGameSync("Tetris", { success: true })).toEqual({
      kind: "banner",
      message: "Downloaded artwork for Tetris.",
      variant: "success",
    });
  });

  it("reports a game ScreenScraper has no artwork for", () => {
    expect(presentGameSync("Tetris", { success: false })).toEqual({
      kind: "banner",
      message: "ScreenScraper has no artwork for Tetris.",
      variant: "warning",
    });
  });

  it("reports a failure with its reason", () => {
    expect(
      presentGameSync("Tetris", { error: "boom", errorCode: "timeout", success: false }),
    ).toEqual({ ...presentSyncError("timeout", "boom"), variant: "error" });
  });
});

describe("isBlockingSyncError", () => {
  it("only treats auth and config failures as blocking", () => {
    expect(isBlockingSyncError("auth-failed")).toBe(true);
    expect(isBlockingSyncError("config-error")).toBe(true);
    expect(isBlockingSyncError("timeout")).toBe(false);
    expect(isBlockingSyncError(undefined)).toBe(false);
  });
});
