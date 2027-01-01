// @vitest-environment node
import { expect, it, vi } from "vitest";
import { LINK_LAUNCH_REQUESTED_CHANNEL } from "./types/deepLinks";
import type { GamelordAPI } from "./renderer/types/global";

const electron = vi.hoisted(() => ({
  contextBridge: { exposeInMainWorld: vi.fn() },
  ipcRenderer: { on: vi.fn(), removeAllListeners: vi.fn() },
}));
vi.mock("electron", () => electron);

// The preload ignores channels it doesn't list, without an error.
it("lets the library hear about launch links", async () => {
  await import("./preload");
  const api = electron.contextBridge.exposeInMainWorld.mock.calls[0][1] as GamelordAPI;

  const listener = vi.fn();
  api.on(LINK_LAUNCH_REQUESTED_CHANNEL, listener);
  const call = electron.ipcRenderer.on.mock.calls.find(
    ([channel]) => channel === LINK_LAUNCH_REQUESTED_CHANNEL,
  );
  call?.[1]({});
  expect(listener).toHaveBeenCalledOnce();
});
