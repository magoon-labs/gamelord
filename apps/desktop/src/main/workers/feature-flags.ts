import {
  FEATURE_FLAGS,
  resolveFlagValues,
  type FeatureFlagId,
  type FeatureFlagValues,
} from "../../types/featureFlags";

let values: FeatureFlagValues = resolveFlagValues(FEATURE_FLAGS, undefined);

/** Called once, with the values main sent when it started this worker. */
export function initFeatureFlags(fromMain: FeatureFlagValues): void {
  values = resolveFlagValues(FEATURE_FLAGS, fromMain);
}

/** The value when the game was launched. Later changes don't reach a running worker. */
export function isFeatureEnabled(id: FeatureFlagId): boolean {
  return values[id];
}
