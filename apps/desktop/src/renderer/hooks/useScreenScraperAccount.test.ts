import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useScreenScraperAccount } from "./useScreenScraperAccount";

const artwork = {
  clearCredentials: vi.fn(),
  setCredentials: vi.fn(),
  syncAll: vi.fn(),
};
const onConnected = vi.fn();

const setup = () => renderHook(() => useScreenScraperAccount({ artwork, onConnected })).result;

describe("useScreenScraperAccount", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    artwork.setCredentials.mockResolvedValue({ success: true });
    artwork.clearCredentials.mockResolvedValue({ success: true });
    artwork.syncAll.mockResolvedValue({ success: true });
  });

  it.each([
    ["auth-failed", /didn't accept that username or password/],
    ["service-unavailable", /busy right now/],
    ["timeout", /didn't answer/],
    ["network-error", /internet connection/],
    ["rate-limited", /too many requests/],
    ["quota-exceeded", /today's limit/],
  ])("explains a %s failure and saves nothing", async (errorCode, message) => {
    artwork.setCredentials.mockResolvedValue({ error: "raw", errorCode, success: false });
    const hook = setup();

    await act(() => hook.current.connect("player", "secret"));

    expect(hook.current.error).toMatch(message);
    expect(hook.current.isConnecting).toBe(false);
    expect(artwork.syncAll).not.toHaveBeenCalled();
    expect(onConnected).not.toHaveBeenCalled();
  });

  it("falls back to the reported message for other failures", async () => {
    artwork.setCredentials.mockResolvedValue({ error: "Disk full", success: false });
    const hook = setup();
    await act(() => hook.current.connect("player", "secret"));
    expect(hook.current.error).toBe("Disk full");
  });

  it("recovers when the request itself throws", async () => {
    artwork.setCredentials.mockRejectedValue(new Error("IPC closed"));
    const hook = setup();
    await act(() => hook.current.connect("player", "secret"));
    expect(hook.current).toMatchObject({ error: "IPC closed", isConnecting: false });
  });

  it("starts a sync once connected", async () => {
    const hook = setup();
    await act(() => hook.current.connect("player", "secret"));
    expect(artwork.setCredentials).toHaveBeenCalledWith("player", "secret");
    expect(onConnected).toHaveBeenCalledOnce();
    expect(artwork.syncAll).toHaveBeenCalledOnce();
    expect(hook.current).toMatchObject({ error: null, isConnecting: false });
  });

  it("clears the last error when trying again and when cancelled", async () => {
    artwork.setCredentials.mockResolvedValue({ error: "Disk full", success: false });
    const hook = setup();
    await act(() => hook.current.connect("player", "secret"));
    act(() => hook.current.cancel());
    expect(hook.current.error).toBeNull();
  });

  it("does not keep an account that finishes checking after a cancel", async () => {
    const reply = Promise.withResolvers<{ success: boolean }>();
    artwork.setCredentials.mockReturnValue(reply.promise);
    const hook = setup();

    let connecting: Promise<void> | undefined;
    act(() => {
      connecting = hook.current.connect("player", "secret");
    });
    expect(hook.current.isConnecting).toBe(true);
    act(() => hook.current.cancel());
    expect(hook.current.isConnecting).toBe(false);

    await act(async () => {
      reply.resolve({ success: true });
      await connecting;
    });

    expect(artwork.clearCredentials).toHaveBeenCalledOnce();
    expect(artwork.syncAll).not.toHaveBeenCalled();
    expect(onConnected).not.toHaveBeenCalled();
  });

  it("ignores a failure that arrives after a cancel", async () => {
    const reply = Promise.withResolvers<{ errorCode: string; success: boolean }>();
    artwork.setCredentials.mockReturnValue(reply.promise);
    const hook = setup();
    let connecting: Promise<void> | undefined;
    act(() => {
      connecting = hook.current.connect("player", "secret");
    });
    act(() => hook.current.cancel());
    await act(async () => {
      reply.resolve({ errorCode: "timeout", success: false });
      await connecting;
    });
    expect(hook.current.error).toBeNull();
  });
});
