import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../types/featureFlags", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../types/featureFlags")>()),
  FEATURE_FLAGS: {
    offByDefault: { name: "Off", description: "Starts off", default: false },
    onByDefault: { name: "On", description: "Starts on", default: true },
  },
}));

// The real list may be empty, so its IDs have no type a test could use.
type AnyFlag = (id: string) => boolean;

describe("worker feature flags", () => {
  let initFeatureFlags: typeof import("./feature-flags").initFeatureFlags;
  let isFeatureEnabled: AnyFlag;

  beforeEach(async () => {
    vi.resetModules();
    const module = await import("./feature-flags");
    initFeatureFlags = module.initFeatureFlags;
    isFeatureEnabled = module.isFeatureEnabled as AnyFlag;
  });

  it("has the defaults before main sends values", () => {
    expect(isFeatureEnabled("offByDefault")).toBe(false);
    expect(isFeatureEnabled("onByDefault")).toBe(true);
  });

  it("uses the values main sent", () => {
    initFeatureFlags({ offByDefault: true, onByDefault: false });
    expect(isFeatureEnabled("offByDefault")).toBe(true);
    expect(isFeatureEnabled("onByDefault")).toBe(false);
  });
});
