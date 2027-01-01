import { app } from "electron";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  resolveFlagValues,
  validFlagChoices,
  type FeatureFlagList,
  type FlagId,
  type FlagValues,
} from "../../types/featureFlags";

/**
 * Owns the feature flag values. Only what the user chose is saved, in
 * `<userData>/feature-flags.json`, so a flag they never touched follows its
 * default even if a later version changes it.
 */
export class FeatureFlagService<L extends FeatureFlagList> {
  private readonly filePath = path.join(app.getPath("userData"), "feature-flags.json");
  private choices: Partial<FlagValues<L>>;

  constructor(private readonly flags: L) {
    this.choices = this.load();
  }

  getAll(): FlagValues<L> {
    return resolveFlagValues(this.flags, this.choices);
  }

  isEnabled(id: FlagId<L>): boolean {
    return this.getAll()[id];
  }

  /** Takes unchecked input from the renderer. Throws if it's invalid or can't be saved. */
  set(id: string, enabled: unknown): void {
    if (!Object.hasOwn(this.flags, id) || typeof enabled !== "boolean") {
      throw new Error(`Invalid feature flag: ${id}`);
    }
    const choices = { ...this.choices, [id]: enabled };
    const tempPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(choices, null, 2), "utf8");
    fs.renameSync(tempPath, this.filePath);
    this.choices = choices;
  }

  private load(): Partial<FlagValues<L>> {
    try {
      return validFlagChoices(this.flags, JSON.parse(fs.readFileSync(this.filePath, "utf8")));
    } catch {
      // Nothing saved yet, or the file is corrupt
      return {};
    }
  }
}
