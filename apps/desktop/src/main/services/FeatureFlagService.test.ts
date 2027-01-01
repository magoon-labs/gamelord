import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { FeatureFlagList } from "../../types/featureFlags";

let userData = "";
vi.mock("electron", () => ({ app: { getPath: () => userData } }));

import { FeatureFlagService } from "./FeatureFlagService";

const FLAGS = {
  offByDefault: { name: "Off", description: "Starts off", default: false },
  onByDefault: { name: "On", description: "Starts on", default: true },
} satisfies FeatureFlagList;

const savedPath = () => path.join(userData, "feature-flags.json");

beforeEach(() => {
  userData = fs.mkdtempSync(path.join(os.tmpdir(), "gamelord-flags-"));
});

afterEach(() => {
  fs.rmSync(userData, { recursive: true, force: true });
});

describe("FeatureFlagService", () => {
  it("starts with the defaults", () => {
    const service = new FeatureFlagService(FLAGS);
    expect(service.getAll()).toEqual({ offByDefault: false, onByDefault: true });
  });

  it("keeps choices across restarts", () => {
    new FeatureFlagService(FLAGS).set("offByDefault", true);

    const restarted = new FeatureFlagService(FLAGS);
    expect(restarted.isEnabled("offByDefault")).toBe(true);
    expect(restarted.isEnabled("onByDefault")).toBe(true);
  });

  it("follows a changed default for flags the user never touched", () => {
    new FeatureFlagService(FLAGS).set("offByDefault", true);

    const nextVersion = { ...FLAGS, onByDefault: { ...FLAGS.onByDefault, default: false } };
    expect(new FeatureFlagService(nextVersion).getAll()).toEqual({
      offByDefault: true,
      onByDefault: false,
    });
  });

  it("ignores unknown and invalid saved values", () => {
    fs.writeFileSync(
      savedPath(),
      JSON.stringify({ offByDefault: "yes", onByDefault: false, removed: true }),
    );
    expect(new FeatureFlagService(FLAGS).getAll()).toEqual({
      offByDefault: false,
      onByDefault: false,
    });
  });

  it("uses the defaults when the file is corrupt, and can still save", () => {
    fs.writeFileSync(savedPath(), "{not json");
    const service = new FeatureFlagService(FLAGS);
    expect(service.getAll()).toEqual({ offByDefault: false, onByDefault: true });

    service.set("offByDefault", true);
    expect(new FeatureFlagService(FLAGS).isEnabled("offByDefault")).toBe(true);
  });

  it("rejects unknown flags and values that aren't booleans", () => {
    const service = new FeatureFlagService(FLAGS);
    expect(() => service.set("removed", true)).toThrow("Invalid feature flag");
    expect(() => service.set("toString", true)).toThrow("Invalid feature flag");
    expect(() => service.set("offByDefault", "true")).toThrow("Invalid feature flag");
    expect(fs.existsSync(savedPath())).toBe(false);
  });

  it("keeps the old value when saving fails", () => {
    const service = new FeatureFlagService(FLAGS);
    fs.rmSync(userData, { recursive: true });

    expect(() => service.set("offByDefault", true)).toThrow();
    expect(service.isEnabled("offByDefault")).toBe(false);
  });

  it("makes reading an unknown flag a type error", () => {
    const service = new FeatureFlagService(FLAGS);
    // @ts-expect-error -- not in FLAGS
    expect(service.isEnabled("missing")).toBeUndefined();
  });
});
