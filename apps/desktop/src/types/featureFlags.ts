/**
 * Local feature flags: ship a feature switched off, and let people turn it on
 * in Settings > Experimental.
 *
 * To add a flag, add an entry to FEATURE_FLAGS. The key is its ID. Read it with:
 * - main: `featureFlags.isEnabled(id)` on the FeatureFlagService
 * - renderer: `useFeatureFlag(id)`
 * - emulation worker: `isFeatureEnabled(id)` from workers/feature-flags
 */
export interface FeatureFlag {
  name: string;
  description: string;
  default: boolean;
  /**
   * Set this when a running game keeps the old value. That includes every flag
   * the emulation worker reads, because it gets the values once, when it starts.
   */
  appliesOnNextLaunch?: boolean;
}

export type FeatureFlagList = Readonly<Record<string, FeatureFlag>>;
export type FlagId<L extends FeatureFlagList> = keyof L & string;
export type FlagValues<L extends FeatureFlagList> = Readonly<Record<FlagId<L>, boolean>>;

export const FEATURE_FLAGS = {} satisfies FeatureFlagList;

export type FeatureFlagId = FlagId<typeof FEATURE_FLAGS>;
export type FeatureFlagValues = FlagValues<typeof FEATURE_FLAGS>;

/** The saved choices that are valid: flags in the list with a boolean value. */
export function validFlagChoices<L extends FeatureFlagList>(
  flags: L,
  saved: unknown,
): Partial<FlagValues<L>> {
  if (typeof saved !== "object" || saved === null) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(saved).filter(
      ([id, value]) => Object.hasOwn(flags, id) && typeof value === "boolean",
    ),
  ) as Partial<FlagValues<L>>;
}

/** A value for every flag: the saved choice if it's valid, otherwise the default. */
export function resolveFlagValues<L extends FeatureFlagList>(
  flags: L,
  saved: unknown,
): FlagValues<L> {
  const defaults = Object.fromEntries(
    Object.entries(flags).map(([id, flag]) => [id, flag.default]),
  ) as FlagValues<L>;
  return { ...defaults, ...validFlagChoices(flags, saved) };
}
