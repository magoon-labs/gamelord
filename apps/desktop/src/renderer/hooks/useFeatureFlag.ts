import { useSyncExternalStore } from "react";
import type { FeatureFlagId, FeatureFlagValues } from "../../types/featureFlags";
import { featureFlagStore } from "../lib/featureFlagStore";

/** Every flag's current value. Re-renders when one changes in any window. */
export function useFeatureFlagValues(): FeatureFlagValues {
  return useSyncExternalStore(featureFlagStore.subscribe, featureFlagStore.getValues);
}

/** Whether one flag is on. Re-renders only when that flag changes. */
export function useFeatureFlag(id: FeatureFlagId): boolean {
  return useSyncExternalStore(featureFlagStore.subscribe, () => featureFlagStore.getValues()[id]);
}
