import { describe, expect, it } from "vitest";
import { resolveFlagValues, type FeatureFlagList } from "./featureFlags";

const FLAGS = {
  offByDefault: { name: "Off", description: "Starts off", default: false },
  onByDefault: { name: "On", description: "Starts on", default: true },
} satisfies FeatureFlagList;

const DEFAULTS = { offByDefault: false, onByDefault: true };

describe("resolveFlagValues", () => {
  it("uses saved choices over defaults", () => {
    expect(resolveFlagValues(FLAGS, { offByDefault: true, onByDefault: false })).toEqual({
      offByDefault: true,
      onByDefault: false,
    });
  });

  it("falls back to the default for each missing or invalid value", () => {
    expect(resolveFlagValues(FLAGS, { offByDefault: "true", onByDefault: null })).toEqual(DEFAULTS);
    expect(resolveFlagValues(FLAGS, { offByDefault: true })).toEqual({
      offByDefault: true,
      onByDefault: true,
    });
  });

  it("ignores flags that aren't in the list", () => {
    expect(resolveFlagValues(FLAGS, { removed: true, toString: true })).toEqual(DEFAULTS);
  });

  it.each([undefined, null, "on", 1, true, [true]])("uses defaults when saved is %j", (saved) => {
    expect(resolveFlagValues(FLAGS, saved)).toEqual(DEFAULTS);
  });

  it("makes an unknown flag a type error", () => {
    const values = resolveFlagValues(FLAGS, {});
    // @ts-expect-error -- not in FLAGS
    expect(values.missing).toBeUndefined();
  });
});
