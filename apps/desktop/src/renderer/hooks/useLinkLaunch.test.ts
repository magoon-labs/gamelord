import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LINK_LAUNCH_REQUESTED_CHANNEL, type LinkLaunchRequest } from "../../types/deepLinks";
import type { Game } from "../../types/library";
import type { GamelordAPI } from "../types/global";
import { useLinkLaunch } from "./useLinkLaunch";

const request: LinkLaunchRequest = {
  game: { id: "a", title: "Game A" } as Game,
  runningGameTitles: [],
};

describe("useLinkLaunch", () => {
  const listeners = new Map<string, () => void>();
  const getLaunchRequest = vi.fn<() => Promise<LinkLaunchRequest | null>>();
  const answerLaunchRequest = vi.fn<(accepted: boolean) => Promise<void>>();
  const api = {
    deepLinks: { answerLaunchRequest, getLaunchRequest },
    on: (channel: string, listener: () => void) => listeners.set(channel, listener),
    removeAllListeners: (channel: string) => listeners.delete(channel),
  } as unknown as GamelordAPI;

  beforeEach(() => {
    listeners.clear();
    getLaunchRequest.mockReset().mockResolvedValue(null);
    answerLaunchRequest.mockReset().mockResolvedValue();
  });

  it("finds a link that arrived before the window loaded", async () => {
    getLaunchRequest.mockResolvedValue(request);
    const { result } = renderHook(() => useLinkLaunch(api, false));
    await waitFor(() => expect(result.current.request).toBe(request));
  });

  it("shows a link that arrives later, until it's answered", async () => {
    const { result } = renderHook(() => useLinkLaunch(api, false));
    await act(async () => {});
    expect(result.current.request).toBeNull();

    getLaunchRequest.mockResolvedValue(request);
    await act(async () => listeners.get(LINK_LAUNCH_REQUESTED_CHANNEL)?.());
    expect(result.current.request).toBe(request);

    await act(() => result.current.answer(true));
    expect(result.current.request).toBeNull();
    expect(answerLaunchRequest).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("holds a link back while a game is launching", async () => {
    getLaunchRequest.mockResolvedValue(request);
    const { rerender, result } = renderHook(({ isLaunching }) => useLinkLaunch(api, isLaunching), {
      initialProps: { isLaunching: true },
    });
    await act(async () => listeners.get(LINK_LAUNCH_REQUESTED_CHANNEL)?.());
    expect(result.current.request).toBeNull();

    rerender({ isLaunching: false });
    await waitFor(() => expect(result.current.request).toBe(request));
  });
});
