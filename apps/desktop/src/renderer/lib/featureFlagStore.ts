import {
  FEATURE_FLAGS,
  resolveFlagValues,
  type FeatureFlagList,
  type FlagValues,
} from "../../types/featureFlags";
import type { GamelordAPI } from "../types/global";

/** This window's copy of the feature flag values. The main process owns them. */
export class FeatureFlagStore<L extends FeatureFlagList> {
  private values: FlagValues<L>;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly flags: L) {
    this.values = resolveFlagValues(flags, undefined);
  }

  /** Call once when the window loads. Flags have their defaults until main answers. */
  async connect(): Promise<void> {
    const api = (window as unknown as { gamelord: GamelordAPI }).gamelord;
    api.on("featureFlags:changed", (values) => this.update(values));
    this.update(await api.featureFlags.getAll());
  }

  getValues = (): FlagValues<L> => this.values;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private update(values: unknown): void {
    this.values = resolveFlagValues(this.flags, values);
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export const featureFlagStore = new FeatureFlagStore(FEATURE_FLAGS);
