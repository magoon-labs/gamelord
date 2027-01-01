import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../types/featureFlags", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../types/featureFlags")>()),
  FEATURE_FLAGS: {
    first: { name: "First", description: "", default: false },
    second: { name: "Second", description: "", default: true },
  },
}));

import { featureFlagStore } from "../lib/featureFlagStore";
import { useFeatureFlag } from "./useFeatureFlag";

// The real list may be empty, so its IDs have no type a test could use.
const useAnyFlag = useFeatureFlag as (id: string) => boolean;

let sendChange: (values: unknown) => void;

beforeEach(() => {
  vi.stubGlobal("gamelord", {
    on: (channel: string, callback: (values: unknown) => void) => {
      if (channel === "featureFlags:changed") {
        sendChange = callback;
      }
    },
    featureFlags: { getAll: () => Promise.resolve({ first: true, second: true }) },
  });
});

describe("useFeatureFlag", () => {
  it("starts with the default, then follows main", async () => {
    const { result } = renderHook(() => useAnyFlag("first"));
    expect(result.current).toBe(false);

    await act(() => featureFlagStore.connect());
    expect(result.current).toBe(true);

    act(() => sendChange({ first: false, second: true }));
    expect(result.current).toBe(false);
  });

  it("re-renders only when its own flag changes", async () => {
    await featureFlagStore.connect();
    let renders = 0;
    const { result } = renderHook(() => {
      renders++;
      return useAnyFlag("first");
    });

    act(() => sendChange({ first: true, second: false }));
    expect(renders).toBe(1);

    act(() => sendChange({ first: false, second: false }));
    expect(renders).toBe(2);
    expect(result.current).toBe(false);
  });
});
