import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "node:events";
import type { IpcMainInvokeEvent, BrowserWindow as BrowserWindowType } from "electron";

// ---------------------------------------------------------------------------
// Mocks — vi.mock calls are hoisted above imports by vitest
// ---------------------------------------------------------------------------

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  BrowserWindow: {
    getFocusedWindow: vi.fn(),
    getAllWindows: vi.fn(() => []),
    fromWebContents: vi.fn(),
  },
  dialog: { showOpenDialog: vi.fn() },
  app: { getPath: vi.fn(() => "/tmp/test") },
}));

vi.mock("fs");
vi.mock("path", async () => {
  const actual = await vi.importActual<typeof import("node:path")>("path");
  return { ...actual, default: actual };
});

vi.mock("../emulator/EmulatorManager");
vi.mock("../emulator/LibretroNativeCore");
vi.mock("../emulator/EmulationWorkerClient");
vi.mock("../emulator/resolveAddonPath");
vi.mock("../services/LibraryService");
vi.mock("../services/ArtworkService");
vi.mock("../services/CheatDatabaseService");
vi.mock("../services/CheatPersistenceService");
vi.mock("../GameWindowManager");
vi.mock("../../types/featureFlags", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../types/featureFlags")>()),
  FEATURE_FLAGS: { sample: { name: "Sample", description: "For tests", default: false } },
}));
vi.mock("../logger", () => ({
  ipcLog: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import { ipcMain, BrowserWindow, dialog, app } from "electron";
import { EmulatorManager } from "../emulator/EmulatorManager";
import { EmulationWorkerClient } from "../emulator/EmulationWorkerClient";
import { resolveAddonPath } from "../emulator/resolveAddonPath";
import { ArtworkService } from "../services/ArtworkService";
import { LibraryService } from "../services/LibraryService";
import { CheatDatabaseService } from "../services/CheatDatabaseService";
import { CheatPersistenceService } from "../services/CheatPersistenceService";
import { GameWindowManager } from "../GameWindowManager";
import { IPCHandlers } from "./handlers";
import type { Game, GameSystem } from "../../types/library";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type IpcHandler = (...args: Array<unknown>) => unknown;

/**
 * Extract a registered ipcMain.handle handler by channel name.
 * Throws if the channel was not registered.
 */
function getHandler(channel: string): IpcHandler {
  const calls = vi.mocked(ipcMain.handle).mock.calls;
  const match = calls.find(([ch]) => ch === channel);
  if (!match) {
    throw new Error(`No handler registered for channel: ${channel}`);
  }
  return match[1] as IpcHandler;
}

/**
 * Extract a registered ipcMain.on listener by channel name.
 * Throws if the channel was not registered.
 */
function getOnListener(channel: string): IpcHandler {
  const calls = vi.mocked(ipcMain.on).mock.calls;
  const match = calls.find(([ch]) => ch === channel);
  if (!match) {
    throw new Error(`No listener registered for channel: ${channel}`);
  }
  return match[1] as IpcHandler;
}

/** Stub IpcMainInvokeEvent */
const fakeEvent = {} as unknown as IpcMainInvokeEvent;

// ---------------------------------------------------------------------------
// Mock instance interfaces — typed alternatives to `any`
// ---------------------------------------------------------------------------

interface MockEmulatorManager {
  on: ReturnType<typeof vi.fn>;
  emit: (...args: Array<unknown>) => boolean;
  removeListener: (...args: Array<unknown>) => EventEmitter;
  getCoresForSystem: ReturnType<typeof vi.fn>;
  getCoreDownloader: ReturnType<typeof vi.fn>;
  launchGame: ReturnType<typeof vi.fn>;
  stopEmulator: ReturnType<typeof vi.fn>;
  getAvailableEmulators: ReturnType<typeof vi.fn>;
  isEmulatorRunning: ReturnType<typeof vi.fn>;
  getCurrentEmulator: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  resume: ReturnType<typeof vi.fn>;
  reset: ReturnType<typeof vi.fn>;
  saveState: ReturnType<typeof vi.fn>;
  loadState: ReturnType<typeof vi.fn>;
  screenshot: ReturnType<typeof vi.fn>;
  setWorkerClient: ReturnType<typeof vi.fn>;
  validateBios: ReturnType<typeof vi.fn>;
  setSpeed?: ReturnType<typeof vi.fn>;
  [key: string]: unknown;
}

interface MockLibraryService {
  getSystems: ReturnType<typeof vi.fn>;
  addSystem: ReturnType<typeof vi.fn>;
  removeSystem: ReturnType<typeof vi.fn>;
  updateSystemPath: ReturnType<typeof vi.fn>;
  getGames: ReturnType<typeof vi.fn>;
  getGame: ReturnType<typeof vi.fn>;
  addGame: ReturnType<typeof vi.fn>;
  removeGame: ReturnType<typeof vi.fn>;
  updateGame: ReturnType<typeof vi.fn>;
  scanDirectory: ReturnType<typeof vi.fn>;
  scanSystemFolders: ReturnType<typeof vi.fn>;
  getConfig: ReturnType<typeof vi.fn>;
  setRomsBasePath: ReturnType<typeof vi.fn>;
  [key: string]: unknown;
}

interface MockGameWindowManager {
  createNativeGameWindow: ReturnType<typeof vi.fn>;
  prepareLaunchFlight: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  [key: string]: unknown;
}

interface MockWorkerClient {
  init: ReturnType<typeof vi.fn>;
  setInput: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  resume: ReturnType<typeof vi.fn>;
  reset: ReturnType<typeof vi.fn>;
  saveState: ReturnType<typeof vi.fn>;
  loadState: ReturnType<typeof vi.fn>;
  saveSram: ReturnType<typeof vi.fn>;
  screenshot: ReturnType<typeof vi.fn>;
  shutdown: ReturnType<typeof vi.fn>;
  destroy: ReturnType<typeof vi.fn>;
  isRunning: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  [key: string]: unknown;
}

// ---------------------------------------------------------------------------
// Test-level state
// ---------------------------------------------------------------------------

let emulatorManagerInstance: MockEmulatorManager;
let libraryServiceInstance: MockLibraryService;
let gameWindowManagerInstance: MockGameWindowManager;
let workerClientInstance: MockWorkerClient;
let emulatorEmitter: EventEmitter;
let handlers: IPCHandlers;

const fakeAvInfo = {
  geometry: { baseWidth: 256, baseHeight: 240, maxWidth: 256, maxHeight: 240, aspectRatio: 1.333 },
  timing: { fps: 60, sampleRate: 44_100 },
};

beforeEach(() => {
  // Reset mock call history but preserve auto-mock structure
  vi.resetAllMocks();

  // Re-apply electron mock defaults that resetAllMocks wipes
  vi.mocked(BrowserWindow.getAllWindows).mockReturnValue([]);
  vi.mocked(app).getPath = vi.fn(() => "/tmp/test");

  // Fresh EventEmitter for EmulatorManager event forwarding
  emulatorEmitter = new EventEmitter();

  // Configure EmulatorManager mock constructor
  vi.mocked(EmulatorManager).mockImplementation(function (this: Record<string, unknown>) {
    emulatorManagerInstance = Object.assign(this, {
      on: emulatorEmitter.on.bind(emulatorEmitter),
      emit: emulatorEmitter.emit.bind(emulatorEmitter),
      removeListener: emulatorEmitter.removeListener.bind(emulatorEmitter),
      getCoresForSystem: vi.fn(),
      getCoreDownloader: vi.fn(() => ({ downloadCore: vi.fn() })),
      launchGame: vi.fn(),
      stopEmulator: vi.fn(),
      getAvailableEmulators: vi.fn(),
      isEmulatorRunning: vi.fn(),
      getCurrentEmulator: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      reset: vi.fn(),
      saveState: vi.fn(),
      loadState: vi.fn(),
      screenshot: vi.fn(),
      setWorkerClient: vi.fn(),
      validateBios: vi.fn(() => ({ valid: true, missingFiles: [], biosDir: "", systemName: "" })),
    }) as unknown as MockEmulatorManager;
    return emulatorManagerInstance as unknown as EmulatorManager;
  } as unknown as () => EmulatorManager);

  // Configure EmulationWorkerClient mock constructor
  vi.mocked(EmulationWorkerClient).mockImplementation(function (this: Record<string, unknown>) {
    workerClientInstance = Object.assign(this, {
      init: vi.fn().mockResolvedValue({ avInfo: fakeAvInfo, saveStatesSupported: true }),
      setInput: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      reset: vi.fn(),
      saveState: vi.fn().mockResolvedValue(undefined),
      loadState: vi.fn().mockResolvedValue(undefined),
      saveSram: vi.fn().mockResolvedValue(undefined),
      screenshot: vi.fn(),
      shutdown: vi.fn().mockResolvedValue(undefined),
      destroy: vi.fn().mockResolvedValue(undefined),
      isRunning: vi.fn(() => true),
      on: vi.fn(),
    }) as unknown as MockWorkerClient;
    return workerClientInstance as unknown as EmulationWorkerClient;
  } as unknown as () => EmulationWorkerClient);

  // Configure resolveAddonPath mock
  vi.mocked(resolveAddonPath).mockReturnValue("/fake/addon.node");

  // Configure LibraryService mock constructor
  vi.mocked(LibraryService).mockImplementation(function (this: Record<string, unknown>) {
    libraryServiceInstance = Object.assign(this, {
      getSystems: vi.fn(() => []),
      addSystem: vi.fn(),
      removeSystem: vi.fn(),
      updateSystemPath: vi.fn(),
      getGames: vi.fn(() => []),
      getGame: vi.fn(),
      addGame: vi.fn(),
      removeGame: vi.fn(),
      updateGame: vi.fn(),
      scanDirectory: vi.fn(),
      scanSystemFolders: vi.fn(),
      getConfig: vi.fn(),
      setRomsBasePath: vi.fn(),
    }) as unknown as MockLibraryService;
    return libraryServiceInstance as unknown as LibraryService;
  } as unknown as () => LibraryService);

  // Configure GameWindowManager mock constructor
  vi.mocked(GameWindowManager).mockImplementation(function (this: Record<string, unknown>) {
    gameWindowManagerInstance = Object.assign(this, {
      // Returns the created BrowserWindow, whose id keys play sessions.
      createNativeGameWindow: vi.fn(() => ({ id: 0 })),
      prepareLaunchFlight: vi.fn(() => null),
    }) as unknown as MockGameWindowManager;
    gameWindowManagerInstance.on = vi.fn(() => gameWindowManagerInstance);
    return gameWindowManagerInstance as unknown as GameWindowManager;
  } as unknown as () => GameWindowManager);

  // Configure CheatDatabaseService mock constructor
  const cheatEmitter = new EventEmitter();
  vi.mocked(CheatDatabaseService).mockImplementation(function (this: Record<string, unknown>) {
    Object.assign(this, {
      ensureDatabase: vi.fn().mockResolvedValue(undefined),
      getCheatsForGame: vi.fn().mockReturnValue([]),
      isDatabasePresent: vi.fn().mockReturnValue(true),
      isDownloading: vi.fn().mockReturnValue(false),
      dispose: vi.fn(),
      on: cheatEmitter.on.bind(cheatEmitter),
      emit: cheatEmitter.emit.bind(cheatEmitter),
    });
    return this as unknown as CheatDatabaseService;
  } as unknown as () => CheatDatabaseService);

  // Configure CheatPersistenceService mock constructor
  vi.mocked(CheatPersistenceService).mockImplementation(function (this: Record<string, unknown>) {
    Object.assign(this, {
      getGameState: vi.fn().mockReturnValue({ enabledCheats: [], customCheats: [] }),
      getDatabaseCheats: vi.fn((_gameId: string, list: Array<unknown>) => list),
      setCheatEnabled: vi.fn(),
      addCustomCheat: vi.fn(),
      removeCustomCheat: vi.fn(),
      setCustomCheatEnabled: vi.fn(),
      getEnabledCodes: vi.fn().mockReturnValue([]),
    });
    return this as unknown as CheatPersistenceService;
  } as unknown as () => CheatPersistenceService);

  // Instantiate IPCHandlers — triggers all handler registrations
  handlers = new IPCHandlers("/fake/preload.js");
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("IPCHandlers", () => {
  // -----------------------------------------------------------------------
  // 1. Registration
  // -----------------------------------------------------------------------
  describe("constructor", () => {
    it("registers all expected IPC channels", () => {
      const handleCalls = vi.mocked(ipcMain.handle).mock.calls.map(([ch]) => ch);
      const onCalls = vi.mocked(ipcMain.on).mock.calls.map(([ch]) => ch);

      const expectedHandleChannels = [
        "emulator:getCoresForSystem",
        "emulator:downloadCore",
        "emulator:launch",
        "emulator:stop",
        "emulator:getAvailable",
        "emulator:isRunning",
        "emulation:pause",
        "emulation:resume",
        "emulation:reset",
        "emulation:setSpeed",
        "emulation:setFastForwardAudio",
        "savestate:save",
        "savestate:load",
        "emulation:screenshot",
        "library:getSystems",
        "library:addSystem",
        "library:removeSystem",
        "library:updateSystemPath",
        "library:getGames",
        "library:addGame",
        "library:removeGame",
        "library:updateGame",
        "library:scanDirectory",
        "library:scanSystemFolders",
        "library:getConfig",
        "library:setRomsBasePath",
        "dialog:selectDirectory",
        "dialog:selectRomFile",
      ];

      for (const channel of expectedHandleChannels) {
        expect(handleCalls, `Missing handle channel: ${channel}`).toContain(channel);
      }

      expect(onCalls).toContain("dialog:resumeGameResponse");
    });
  });

  // -----------------------------------------------------------------------
  // 2. emulator:getCoresForSystem
  // -----------------------------------------------------------------------
  describe("emulator:getCoresForSystem", () => {
    it("delegates to EmulatorManager.getCoresForSystem", async () => {
      const cores = [{ name: "fceumm", installed: true }];
      emulatorManagerInstance.getCoresForSystem.mockReturnValue(cores);

      const handler = getHandler("emulator:getCoresForSystem");
      const result = await handler(fakeEvent, "nes");

      expect(emulatorManagerInstance.getCoresForSystem).toHaveBeenCalledWith("nes");
      expect(result).toEqual(cores);
    });
  });

  // -----------------------------------------------------------------------
  // 3-4. emulator:downloadCore
  // -----------------------------------------------------------------------
  describe("emulator:downloadCore", () => {
    it("returns success with corePath on successful download", async () => {
      const downloadMock = vi.fn().mockResolvedValue("/cores/fceumm.dylib");
      emulatorManagerInstance.getCoreDownloader.mockReturnValue({ downloadCore: downloadMock });

      const handler = getHandler("emulator:downloadCore");
      const result = await handler(fakeEvent, "fceumm", "nes");

      expect(downloadMock).toHaveBeenCalledWith("fceumm", "nes");
      expect(result).toEqual({ success: true, corePath: "/cores/fceumm.dylib" });
    });

    it("returns { success: false, error } on failure", async () => {
      const downloadMock = vi.fn().mockRejectedValue(new Error("Network error"));
      emulatorManagerInstance.getCoreDownloader.mockReturnValue({ downloadCore: downloadMock });

      const handler = getHandler("emulator:downloadCore");
      const result = await handler(fakeEvent, "fceumm", "nes");

      expect(result).toEqual({ success: false, error: "Network error" });
    });
  });

  describe("feature flags", () => {
    const openWindows = (count: number) => {
      const sends = Array.from({ length: count }, () => vi.fn());
      vi.mocked(BrowserWindow.getAllWindows).mockReturnValue(
        sends.map((send) => ({ webContents: { send } }) as unknown as BrowserWindowType),
      );
      return sends;
    };

    it("sends a change to every open window", async () => {
      const sends = openWindows(2);

      const result = await getHandler("featureFlags:set")(fakeEvent, "sample", true);

      expect(result).toEqual({ success: true });
      for (const send of sends) {
        expect(send).toHaveBeenCalledWith("featureFlags:changed", { sample: true });
      }
      expect(getHandler("featureFlags:getAll")(fakeEvent)).toEqual({ sample: true });
    });

    it("reports an unknown flag and sends nothing", async () => {
      const [send] = openWindows(1);

      const result = await getHandler("featureFlags:set")(fakeEvent, "missing", true);

      expect(result).toEqual({ success: false, error: "Invalid feature flag: missing" });
      expect(send).not.toHaveBeenCalled();
    });
  });

  // -----------------------------------------------------------------------
  // 5-6. emulator:launch
  // -----------------------------------------------------------------------
  describe("emulator:launch", () => {
    const fakeGame: Game = {
      id: "game-1",
      title: "Super Mario Bros",
      system: "NES",
      systemId: "nes",
      romPath: "/roms/smb.nes",
      romHashes: { crc32: "deadbeef", sha1: "a".repeat(40), md5: "b".repeat(32) },
    };

    it("launches successfully", async () => {
      libraryServiceInstance.getGames.mockReturnValue([fakeGame]);
      emulatorManagerInstance.launchGame.mockResolvedValue(undefined);

      const nativeCoreMock = {
        hasAutoSave: vi.fn(() => false),
        deleteAutoSave: vi.fn(),
        getCorePath: vi.fn(() => "/cores/fceumm.dylib"),
        getRomPath: vi.fn(() => "/roms/smb.nes"),
        getSystemDir: vi.fn(() => "/bios"),
        getSaveDir: vi.fn(() => "/saves"),
        getSramDir: vi.fn(() => "/saves"),
        getSaveStatesDir: vi.fn(() => "/savestates"),
      };
      emulatorManagerInstance.getCurrentEmulator.mockReturnValue(nativeCoreMock);
      gameWindowManagerInstance.createNativeGameWindow.mockReturnValue({});

      const handler = getHandler("emulator:launch");
      const result = await handler(fakeEvent, "/roms/smb.nes", "nes", undefined, "fceumm");

      expect(libraryServiceInstance.getGames).toHaveBeenCalledWith("nes");
      expect(emulatorManagerInstance.launchGame).toHaveBeenCalledWith(
        "/roms/smb.nes",
        "nes",
        undefined,
        "fceumm",
      );
      // Worker client should have been initialized with paths from the native core
      expect(workerClientInstance.init).toHaveBeenCalledWith({
        corePath: "/cores/fceumm.dylib",
        romPath: "/roms/smb.nes",
        systemDir: "/bios",
        saveDir: "/saves",
        sramDir: "/saves",
        saveStatesDir: "/savestates",
        addonPath: "/fake/addon.node",
        discPaths: undefined,
        initialDiscIndex: undefined,
        forceHWSaveStates: true,
        featureFlags: { sample: false },
      });
      expect(emulatorManagerInstance.setWorkerClient).toHaveBeenCalledWith(workerClientInstance);
      expect(gameWindowManagerInstance.createNativeGameWindow).toHaveBeenCalledWith(
        fakeGame,
        workerClientInstance,
        fakeAvInfo,
        false,
        undefined,
        true,
        undefined,
      );
      expect(result).toEqual({ success: true });
    });

    it("gives the worker the flag values from when the game is launched", async () => {
      libraryServiceInstance.getGames.mockReturnValue([fakeGame]);
      emulatorManagerInstance.getCurrentEmulator.mockReturnValue({
        hasAutoSave: () => false,
        getCorePath: () => "/cores/fceumm.dylib",
        getRomPath: () => fakeGame.romPath,
        getSystemDir: () => "/bios",
        getSaveDir: () => "/saves",
        getSramDir: () => "/saves",
        getSaveStatesDir: () => "/savestates",
      });
      gameWindowManagerInstance.createNativeGameWindow.mockReturnValue({});

      await getHandler("featureFlags:set")(fakeEvent, "sample", true);
      await getHandler("emulator:launch")(fakeEvent, fakeGame.romPath, "nes");

      expect(workerClientInstance.init).toHaveBeenCalledWith(
        expect.objectContaining({ featureFlags: { sample: true } }),
      );
    });

    describe("cover art flight", () => {
      let flight: { destroy: ReturnType<typeof vi.fn>; takeoff: Promise<void> };
      let takeOff: () => void;
      const launch = () => getHandler("emulator:launch")(fakeEvent, fakeGame.romPath, "nes");

      beforeEach(() => {
        flight = {
          destroy: vi.fn(),
          takeoff: new Promise((resolve) => {
            takeOff = resolve;
          }),
        };
        const library = {} as BrowserWindowType;
        vi.mocked(BrowserWindow.fromWebContents).mockReturnValue(library);
        vi.mocked(BrowserWindow).getFocusedWindow = vi.fn(() => library);
        libraryServiceInstance.getGames.mockReturnValue([fakeGame]);
        gameWindowManagerInstance.prepareLaunchFlight.mockReturnValue(flight);
        emulatorManagerInstance.launchGame.mockResolvedValue(undefined);
        emulatorManagerInstance.getCurrentEmulator.mockReturnValue({
          ...Object.fromEntries(
            ["Core", "Rom", "System", "Save", "Sram", "SaveStates"].flatMap((name) => [
              [`get${name}Path`, vi.fn()],
              [`get${name}Dir`, vi.fn()],
            ]),
          ),
          hasAutoSave: vi.fn(() => false),
        });
      });

      it("ends the flight when the launch fails", async () => {
        emulatorManagerInstance.launchGame.mockRejectedValue(new Error("no core"));
        expect(await launch()).toEqual({ success: false, error: "no core" });
        expect(flight.destroy).toHaveBeenCalled();
      });

      it("ends the flight when the core fails to load", async () => {
        vi.mocked(EmulationWorkerClient).mockImplementationOnce(function (
          this: Record<string, unknown>,
        ) {
          return Object.assign(this, { init: vi.fn().mockRejectedValue(new Error("bad core")) });
        } as unknown as () => EmulationWorkerClient);
        expect(await launch()).toEqual({ success: false, error: "bad core" });
        expect(flight.destroy).toHaveBeenCalled();
      });

      it("keeps the launch pending until the art leaves its card", async () => {
        let isDone = false;
        const result = (launch() as Promise<unknown>).then(() => {
          isDone = true;
        });
        await vi.waitFor(() =>
          expect(gameWindowManagerInstance.createNativeGameWindow).toHaveBeenCalled(),
        );
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(isDone).toBe(false);
        takeOff();
        await result;
        // The game window owns the flight from here.
        expect(flight.destroy).not.toHaveBeenCalled();
      });
    });

    it("returns error when game is not found in library", async () => {
      libraryServiceInstance.getGames.mockReturnValue([]);

      const handler = getHandler("emulator:launch");
      const result = await handler(fakeEvent, "/roms/missing.nes", "nes");

      expect(result).toEqual({ success: false, error: "Game not found in library" });
    });

    it("returns error when launchGame throws", async () => {
      libraryServiceInstance.getGames.mockReturnValue([fakeGame]);
      emulatorManagerInstance.launchGame.mockRejectedValue(new Error("Core not found"));

      const handler = getHandler("emulator:launch");
      const result = await handler(fakeEvent, "/roms/smb.nes", "nes");

      expect(result).toEqual({ success: false, error: "Core not found" });
    });

    describe("lastPlayed", () => {
      const nativeCoreMock = (hasAutoSave: boolean) => ({
        hasAutoSave: vi.fn(() => hasAutoSave),
        deleteAutoSave: vi.fn(),
        getCorePath: vi.fn(() => "/cores/fceumm.dylib"),
        getRomPath: vi.fn(() => "/roms/smb.nes"),
        getSystemDir: vi.fn(() => "/bios"),
        getSaveDir: vi.fn(() => "/saves"),
        getSramDir: vi.fn(() => "/saves"),
        getSaveStatesDir: vi.fn(() => "/savestates"),
      });

      const setUpNativeLaunch = (hasAutoSave = false) => {
        libraryServiceInstance.getGames.mockReturnValue([fakeGame]);
        libraryServiceInstance.updateGame.mockResolvedValue(undefined);
        emulatorManagerInstance.launchGame.mockResolvedValue(undefined);
        emulatorManagerInstance.getCurrentEmulator.mockReturnValue(nativeCoreMock(hasAutoSave));
        gameWindowManagerInstance.createNativeGameWindow.mockReturnValue({});
      };

      it("records lastPlayed after the core initializes", async () => {
        setUpNativeLaunch();
        const before = Date.now();

        const result = await getHandler("emulator:launch")(fakeEvent, "/roms/smb.nes", "nes");

        expect(result).toEqual({ success: true });
        expect(libraryServiceInstance.updateGame).toHaveBeenCalledTimes(1);
        const [gameId, updates] = libraryServiceInstance.updateGame.mock.calls[0];
        expect(gameId).toBe("game-1");
        expect(updates.lastPlayed).toBeInstanceOf(Date);
        expect(updates.lastPlayed.getTime()).toBeGreaterThanOrEqual(before);
        // Stamped only once the worker has initialized
        expect(workerClientInstance.init.mock.invocationCallOrder[0]).toBeLessThan(
          libraryServiceInstance.updateGame.mock.invocationCallOrder[0],
        );
      });

      it("notifies renderer windows so the library view updates without a rescan", async () => {
        setUpNativeLaunch();
        const send = vi.fn();
        vi.mocked(BrowserWindow.getAllWindows).mockReturnValue([
          { webContents: { send } } as unknown as BrowserWindowType,
        ]);

        await getHandler("emulator:launch")(fakeEvent, "/roms/smb.nes", "nes");

        expect(send).toHaveBeenCalledWith("library:gameUpdated", {
          gameId: "game-1",
          updates: { lastPlayed: expect.any(Date), playCount: 1 },
        });
      });

      it("does not record lastPlayed when the resume dialog is cancelled", async () => {
        setUpNativeLaunch(true);
        const send = vi.fn((channel: string, payload: { requestId: string }) => {
          if (channel === "dialog:showResumeGame") {
            getOnListener("dialog:resumeGameResponse")({}, payload.requestId, {
              action: "cancel",
              remember: false,
            });
          }
        });
        vi.mocked(BrowserWindow.getFocusedWindow).mockReturnValue({
          webContents: { send },
        } as unknown as BrowserWindowType);

        const result = await getHandler("emulator:launch")(fakeEvent, "/roms/smb.nes", "nes");

        expect(result).toEqual({ success: false, error: "cancelled" });
        expect(libraryServiceInstance.updateGame).not.toHaveBeenCalled();
      });

      it("does not record lastPlayed when the core fails to initialize", async () => {
        setUpNativeLaunch();
        vi.mocked(EmulationWorkerClient).mockImplementationOnce(function (
          this: Record<string, unknown>,
        ) {
          Object.assign(this, { init: vi.fn().mockRejectedValue(new Error("Core crashed")) });
          return this as unknown as EmulationWorkerClient;
        } as unknown as () => EmulationWorkerClient);

        const result = await getHandler("emulator:launch")(fakeEvent, "/roms/smb.nes", "nes");

        expect(result).toEqual({ success: false, error: "Core crashed" });
        expect(libraryServiceInstance.updateGame).not.toHaveBeenCalled();
      });

      it("does not record lastPlayed when launchGame fails", async () => {
        libraryServiceInstance.getGames.mockReturnValue([fakeGame]);
        emulatorManagerInstance.launchGame.mockRejectedValue(new Error("Core not found"));

        await getHandler("emulator:launch")(fakeEvent, "/roms/smb.nes", "nes");

        expect(libraryServiceInstance.updateGame).not.toHaveBeenCalled();
      });

      it("still reports success if persisting lastPlayed fails", async () => {
        setUpNativeLaunch();
        libraryServiceInstance.updateGame.mockRejectedValue(new Error("disk full"));

        const result = await getHandler("emulator:launch")(fakeEvent, "/roms/smb.nes", "nes");

        expect(result).toEqual({ success: true });
      });
    });

    describe("playCount", () => {
      /** Library games by id; `getGame` reads the live object like the real service. */
      let library: Map<string, Game>;

      const setUpNativeLaunch = (game: Game) => {
        library = new Map([[game.id, { ...game }]]);
        libraryServiceInstance.getGames.mockImplementation(() => [...library.values()]);
        libraryServiceInstance.getGame.mockImplementation((id: string) => library.get(id));
        libraryServiceInstance.updateGame.mockImplementation(
          async (id: string, updates: Partial<Game>) => {
            const stored = library.get(id);
            if (stored) {
              Object.assign(stored, updates);
            }
          },
        );
        emulatorManagerInstance.launchGame.mockResolvedValue(undefined);
        emulatorManagerInstance.getCurrentEmulator.mockReturnValue({
          hasAutoSave: vi.fn(() => false),
          deleteAutoSave: vi.fn(),
          getCorePath: vi.fn(() => "/cores/fceumm.dylib"),
          getRomPath: vi.fn(() => "/roms/smb.nes"),
          getSystemDir: vi.fn(() => "/bios"),
          getSaveDir: vi.fn(() => "/saves"),
          getSramDir: vi.fn(() => "/saves"),
          getSaveStatesDir: vi.fn(() => "/savestates"),
        });
        gameWindowManagerInstance.createNativeGameWindow.mockReturnValue({});
      };

      const launch = () => getHandler("emulator:launch")(fakeEvent, "/roms/smb.nes", "nes");

      it("counts the first successful launch as 1 and the next as 2", async () => {
        setUpNativeLaunch(fakeGame);

        expect(await launch()).toEqual({ success: true });
        expect(library.get("game-1")?.playCount).toBe(1);

        expect(await launch()).toEqual({ success: true });
        expect(library.get("game-1")?.playCount).toBe(2);
      });

      it("leaves playCount and lastPlayed unchanged when the launch fails", async () => {
        const lastPlayed = new Date("2026-03-14T15:09:26.535Z");
        setUpNativeLaunch({ ...fakeGame, playCount: 3, lastPlayed });
        vi.mocked(EmulationWorkerClient).mockImplementationOnce(function (
          this: Record<string, unknown>,
        ) {
          Object.assign(this, { init: vi.fn().mockRejectedValue(new Error("Core crashed")) });
          return this as unknown as EmulationWorkerClient;
        } as unknown as () => EmulationWorkerClient);

        expect(await launch()).toEqual({ success: false, error: "Core crashed" });

        expect(libraryServiceInstance.updateGame).not.toHaveBeenCalled();
        expect(library.get("game-1")).toMatchObject({ playCount: 3, lastPlayed });
      });

      it("sends lastPlayed and playCount together in one library:gameUpdated event", async () => {
        setUpNativeLaunch({ ...fakeGame, playCount: 4 });
        const send = vi.fn();
        vi.mocked(BrowserWindow.getAllWindows).mockReturnValue([
          { webContents: { send } } as unknown as BrowserWindowType,
        ]);

        await launch();

        const gameUpdates = send.mock.calls.filter(
          ([channel]) => channel === "library:gameUpdated",
        );
        expect(gameUpdates).toEqual([
          [
            "library:gameUpdated",
            { gameId: "game-1", updates: { lastPlayed: expect.any(Date), playCount: 5 } },
          ],
        ]);
      });
    });

    describe("playTime", () => {
      const otherGame: Game = {
        ...fakeGame,
        id: "game-2",
        title: "Tetris",
        romPath: "/roms/tetris.nes",
      };

      const nativeCoreMock = (hasAutoSave = false) => ({
        hasAutoSave: vi.fn(() => hasAutoSave),
        deleteAutoSave: vi.fn(),
        getCorePath: vi.fn(() => "/cores/fceumm.dylib"),
        getRomPath: vi.fn(() => "/roms/smb.nes"),
        getSystemDir: vi.fn(() => "/bios"),
        getSaveDir: vi.fn(() => "/saves"),
        getSramDir: vi.fn(() => "/saves"),
        getSaveStatesDir: vi.fn(() => "/savestates"),
      });

      /** Library games by id; `getGame` reads the live object like the real service. */
      let library: Map<string, Game>;

      const setUpNativeLaunch = (...games: Array<Game>) => {
        library = new Map(games.map((g) => [g.id, { ...g }]));
        libraryServiceInstance.getGames.mockImplementation(() => [...library.values()]);
        libraryServiceInstance.getGame = vi.fn((id: string) => library.get(id));
        libraryServiceInstance.updateGame.mockImplementation(
          async (id: string, updates: Partial<Game>) => {
            const game = library.get(id);
            if (game) {
              Object.assign(game, updates);
            }
          },
        );
        emulatorManagerInstance.launchGame.mockResolvedValue(undefined);
        emulatorManagerInstance.getCurrentEmulator.mockReturnValue(nativeCoreMock());
      };

      /** Launch a game whose native window gets the given BrowserWindow id. */
      const launch = async (game: Game, windowId: number) => {
        gameWindowManagerInstance.createNativeGameWindow.mockReturnValueOnce({ id: windowId });
        return getHandler("emulator:launch")(fakeEvent, game.romPath, "nes");
      };

      /** Simulate GameWindowManager reporting a closed game window. */
      const closeWindow = (gameId: string, windowId: number) => {
        const call = gameWindowManagerInstance.on.mock.calls.find(
          ([event]) => event === "gameWindowClosed",
        );
        if (!call) {
          throw new Error("No gameWindowClosed listener registered");
        }
        (call[1] as (data: { gameId: string; windowId: number }) => void)({ gameId, windowId });
      };

      const playTimeWrites = () =>
        libraryServiceInstance.updateGame.mock.calls.filter(
          ([, updates]) => (updates as Partial<Game>).playTime !== undefined,
        );

      beforeEach(() => {
        vi.useFakeTimers();
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      it("adds a 90 s session to a game that has never been played", async () => {
        setUpNativeLaunch(fakeGame);

        await launch(fakeGame, 1);
        vi.advanceTimersByTime(90_000);
        closeWindow("game-1", 1);

        await vi.waitFor(() =>
          expect(libraryServiceInstance.updateGame).toHaveBeenCalledWith("game-1", {
            playTime: 90,
          }),
        );
      });

      it("adds a 90 s session on top of existing playTime", async () => {
        setUpNativeLaunch({ ...fakeGame, playTime: 3600 });

        await launch(fakeGame, 1);
        vi.advanceTimersByTime(90_000);
        closeWindow("game-1", 1);

        await vi.waitFor(() =>
          expect(libraryServiceInstance.updateGame).toHaveBeenCalledWith("game-1", {
            playTime: 3690,
          }),
        );
      });

      it("broadcasts the new playTime total so the library view updates in place", async () => {
        setUpNativeLaunch({ ...fakeGame, playTime: 10 });
        const send = vi.fn();
        vi.mocked(BrowserWindow.getAllWindows).mockReturnValue([
          { webContents: { send } } as unknown as BrowserWindowType,
        ]);

        await launch(fakeGame, 1);
        vi.advanceTimersByTime(90_000);
        closeWindow("game-1", 1);

        await vi.waitFor(() =>
          expect(send).toHaveBeenCalledWith("library:gameUpdated", {
            gameId: "game-1",
            updates: { playTime: 100 },
          }),
        );
      });

      it("rounds down to whole seconds", async () => {
        setUpNativeLaunch(fakeGame);

        await launch(fakeGame, 1);
        vi.advanceTimersByTime(90_999);
        closeWindow("game-1", 1);

        await vi.waitFor(() =>
          expect(libraryServiceInstance.updateGame).toHaveBeenCalledWith("game-1", {
            playTime: 90,
          }),
        );
      });

      it("adds nothing for a session shorter than one second", async () => {
        setUpNativeLaunch(fakeGame);

        await launch(fakeGame, 1);
        vi.advanceTimersByTime(999);
        closeWindow("game-1", 1);
        await vi.runAllTimersAsync();

        expect(playTimeWrites()).toHaveLength(0);
      });

      it("adds nothing when the resume dialog is cancelled", async () => {
        setUpNativeLaunch(fakeGame);
        emulatorManagerInstance.getCurrentEmulator.mockReturnValue(nativeCoreMock(true));
        const send = vi.fn((channel: string, payload: { requestId: string }) => {
          if (channel === "dialog:showResumeGame") {
            getOnListener("dialog:resumeGameResponse")({}, payload.requestId, {
              action: "cancel",
              remember: false,
            });
          }
        });
        vi.mocked(BrowserWindow.getFocusedWindow).mockReturnValue({
          webContents: { send },
        } as unknown as BrowserWindowType);

        const result = await launch(fakeGame, 1);
        vi.advanceTimersByTime(90_000);
        closeWindow("game-1", 1);
        await vi.runAllTimersAsync();

        expect(result).toEqual({ success: false, error: "cancelled" });
        expect(playTimeWrites()).toHaveLength(0);
      });

      it("adds nothing when the core fails to initialize", async () => {
        setUpNativeLaunch(fakeGame);
        vi.mocked(EmulationWorkerClient).mockImplementationOnce(function (
          this: Record<string, unknown>,
        ) {
          Object.assign(this, { init: vi.fn().mockRejectedValue(new Error("Core crashed")) });
          return this as unknown as EmulationWorkerClient;
        } as unknown as () => EmulationWorkerClient);

        const result = await launch(fakeGame, 1);
        vi.advanceTimersByTime(90_000);
        closeWindow("game-1", 1);
        await vi.runAllTimersAsync();

        expect(result).toEqual({ success: false, error: "Core crashed" });
        expect(playTimeWrites()).toHaveLength(0);
      });

      it("records overlapping sessions of different games independently", async () => {
        setUpNativeLaunch(fakeGame, { ...otherGame, playTime: 5 });

        await launch(fakeGame, 1); // t = 0
        vi.advanceTimersByTime(30_000);
        await launch(otherGame, 2); // t = 30
        vi.advanceTimersByTime(60_000);
        closeWindow("game-1", 1); // t = 90: game-1 played 90 s
        vi.advanceTimersByTime(45_000);
        closeWindow("game-2", 2); // t = 135: game-2 played 105 s

        await vi.waitFor(() => expect(playTimeWrites()).toHaveLength(2));
        expect(libraryServiceInstance.updateGame).toHaveBeenCalledWith("game-1", {
          playTime: 90,
        });
        expect(libraryServiceInstance.updateGame).toHaveBeenCalledWith("game-2", {
          playTime: 110,
        });
      });

      it("does not let a relaunched game's old window end the new session", async () => {
        setUpNativeLaunch(fakeGame);

        await launch(fakeGame, 1); // t = 0
        vi.advanceTimersByTime(90_000);
        await launch(fakeGame, 2); // t = 90: relaunch replaces window 1
        closeWindow("game-1", 1); // old window finishes closing
        vi.advanceTimersByTime(60_000);
        closeWindow("game-1", 2); // t = 150

        await vi.waitFor(() => expect(playTimeWrites()).toHaveLength(2));
        expect(playTimeWrites().map(([, updates]) => updates)).toEqual([
          { playTime: 90 },
          { playTime: 150 },
        ]);
      });

      it("persists a session still open at quit before the final library flush", async () => {
        setUpNativeLaunch(fakeGame);
        emulatorManagerInstance.prepareForQuit = vi.fn();
        emulatorManagerInstance.stopEmulator.mockResolvedValue(undefined);
        libraryServiceInstance.flushSave = vi.fn().mockResolvedValue(undefined);

        await launch(fakeGame, 1);
        vi.advanceTimersByTime(90_000);
        await handlers.cleanup();

        expect(libraryServiceInstance.updateGame).toHaveBeenCalledWith("game-1", {
          playTime: 90,
        });
        const playTimeCall = libraryServiceInstance.updateGame.mock.calls.findIndex(
          ([, updates]) => (updates as Partial<Game>).playTime !== undefined,
        );
        expect(
          libraryServiceInstance.updateGame.mock.invocationCallOrder[playTimeCall],
        ).toBeLessThan(
          (libraryServiceInstance.flushSave as ReturnType<typeof vi.fn>).mock
            .invocationCallOrder[0],
        );

        // The window is destroyed after cleanup during quit; that late close
        // must not count the session a second time.
        vi.advanceTimersByTime(5000);
        closeWindow("game-1", 1);
        await vi.runAllTimersAsync();
        expect(playTimeWrites()).toHaveLength(1);
      });
    });
  });

  // -----------------------------------------------------------------------
  // 7. emulator:stop
  // -----------------------------------------------------------------------
  describe("emulator:stop", () => {
    it("returns success on successful stop", async () => {
      emulatorManagerInstance.stopEmulator.mockResolvedValue(undefined);

      const handler = getHandler("emulator:stop");
      const result = await handler(fakeEvent);

      expect(emulatorManagerInstance.stopEmulator).toHaveBeenCalled();
      expect(result).toEqual({ success: true });
    });

    it("returns error on failure", async () => {
      emulatorManagerInstance.stopEmulator.mockRejectedValue(new Error("Stop failed"));

      const handler = getHandler("emulator:stop");
      const result = await handler(fakeEvent);

      expect(result).toEqual({ success: false, error: "Stop failed" });
    });
  });

  // -----------------------------------------------------------------------
  // 8. emulator:getAvailable
  // -----------------------------------------------------------------------
  describe("emulator:getAvailable", () => {
    it("delegates to EmulatorManager.getAvailableEmulators", () => {
      const emulators = [{ id: "libretro-native", name: "LibretroNative" }];
      emulatorManagerInstance.getAvailableEmulators.mockReturnValue(emulators);

      const handler = getHandler("emulator:getAvailable");
      const result = handler(fakeEvent);

      expect(emulatorManagerInstance.getAvailableEmulators).toHaveBeenCalled();
      expect(result).toEqual(emulators);
    });
  });

  // -----------------------------------------------------------------------
  // 9. emulator:isRunning
  // -----------------------------------------------------------------------
  describe("emulator:isRunning", () => {
    it("delegates to EmulatorManager.isEmulatorRunning", () => {
      emulatorManagerInstance.isEmulatorRunning.mockReturnValue(true);

      const handler = getHandler("emulator:isRunning");
      const result = handler(fakeEvent);

      expect(emulatorManagerInstance.isEmulatorRunning).toHaveBeenCalled();
      expect(result).toBe(true);
    });
  });

  // -----------------------------------------------------------------------
  // 10. emulation:pause
  // -----------------------------------------------------------------------
  describe("emulation:pause", () => {
    it("returns success when pause succeeds", async () => {
      emulatorManagerInstance.pause.mockResolvedValue(undefined);

      const handler = getHandler("emulation:pause");
      const result = await handler(fakeEvent);

      expect(emulatorManagerInstance.pause).toHaveBeenCalled();
      expect(result).toEqual({ success: true });
    });

    it("returns error when pause fails", async () => {
      emulatorManagerInstance.pause.mockRejectedValue(new Error("No emulator running"));

      const handler = getHandler("emulation:pause");
      const result = await handler(fakeEvent);

      expect(result).toEqual({ success: false, error: "No emulator running" });
    });
  });

  // -----------------------------------------------------------------------
  // 11. emulation:resume
  // -----------------------------------------------------------------------
  describe("emulation:resume", () => {
    it("returns success when resume succeeds", async () => {
      emulatorManagerInstance.resume.mockResolvedValue(undefined);

      const handler = getHandler("emulation:resume");
      const result = await handler(fakeEvent);

      expect(emulatorManagerInstance.resume).toHaveBeenCalled();
      expect(result).toEqual({ success: true });
    });

    it("returns error when resume fails", async () => {
      emulatorManagerInstance.resume.mockRejectedValue(new Error("No emulator running"));

      const handler = getHandler("emulation:resume");
      const result = await handler(fakeEvent);

      expect(result).toEqual({ success: false, error: "No emulator running" });
    });
  });

  // -----------------------------------------------------------------------
  // 12. emulation:reset
  // -----------------------------------------------------------------------
  describe("emulation:reset", () => {
    it("returns success when reset succeeds", async () => {
      emulatorManagerInstance.reset.mockResolvedValue(undefined);

      const handler = getHandler("emulation:reset");
      const result = await handler(fakeEvent);

      expect(emulatorManagerInstance.reset).toHaveBeenCalled();
      expect(result).toEqual({ success: true });
    });

    it("returns error when reset fails", async () => {
      emulatorManagerInstance.reset.mockRejectedValue(new Error("No emulator running"));

      const handler = getHandler("emulation:reset");
      const result = await handler(fakeEvent);

      expect(result).toEqual({ success: false, error: "No emulator running" });
    });
  });

  // -----------------------------------------------------------------------
  // 12b. emulation:setSpeed
  // -----------------------------------------------------------------------
  describe("emulation:setSpeed", () => {
    it("returns success when setSpeed succeeds", async () => {
      emulatorManagerInstance.setSpeed = vi.fn();

      const handler = getHandler("emulation:setSpeed");
      const result = await handler(fakeEvent, 2);

      expect(emulatorManagerInstance.setSpeed).toHaveBeenCalledWith(2);
      expect(result).toEqual({ success: true });
    });

    it("returns error when setSpeed fails", async () => {
      emulatorManagerInstance.setSpeed = vi.fn(() => {
        throw new Error("No emulator running");
      });

      const handler = getHandler("emulation:setSpeed");
      const result = await handler(fakeEvent, 4);

      expect(result).toEqual({ success: false, error: "No emulator running" });
    });
  });

  // -----------------------------------------------------------------------
  // 13. savestate:save
  // -----------------------------------------------------------------------
  describe("savestate:save", () => {
    it("returns success when save state succeeds", async () => {
      emulatorManagerInstance.saveState.mockResolvedValue(undefined);

      const handler = getHandler("savestate:save");
      const result = await handler(fakeEvent, 2);

      expect(emulatorManagerInstance.saveState).toHaveBeenCalledWith(2);
      expect(result).toEqual({ success: true });
    });

    it("returns error when save state fails", async () => {
      emulatorManagerInstance.saveState.mockRejectedValue(new Error("Save failed"));

      const handler = getHandler("savestate:save");
      const result = await handler(fakeEvent, 1);

      expect(result).toEqual({ success: false, error: "Save failed" });
    });
  });

  // -----------------------------------------------------------------------
  // 14. savestate:load
  // -----------------------------------------------------------------------
  describe("savestate:load", () => {
    it("returns success when load state succeeds", async () => {
      emulatorManagerInstance.loadState.mockResolvedValue(undefined);

      const handler = getHandler("savestate:load");
      const result = await handler(fakeEvent, 3);

      expect(emulatorManagerInstance.loadState).toHaveBeenCalledWith(3);
      expect(result).toEqual({ success: true });
    });

    it("returns error when load state fails", async () => {
      emulatorManagerInstance.loadState.mockRejectedValue(new Error("Slot empty"));

      const handler = getHandler("savestate:load");
      const result = await handler(fakeEvent, 0);

      expect(result).toEqual({ success: false, error: "Slot empty", errorCode: "load_failed" });
    });

    it("returns empty_slot errorCode for missing save state", async () => {
      emulatorManagerInstance.loadState.mockRejectedValue(new Error("No save state in slot 2"));

      const handler = getHandler("savestate:load");
      const result = await handler(fakeEvent, 2);

      expect(result).toEqual({
        success: false,
        error: "No save state in slot 2",
        errorCode: "empty_slot",
      });
    });
  });

  // -----------------------------------------------------------------------
  // 15. emulation:screenshot
  // -----------------------------------------------------------------------
  describe("emulation:screenshot", () => {
    it("returns success with path when screenshot succeeds", async () => {
      emulatorManagerInstance.screenshot.mockResolvedValue("/screenshots/screen.png");

      const handler = getHandler("emulation:screenshot");
      const result = await handler(fakeEvent, "/screenshots/screen.png");

      expect(emulatorManagerInstance.screenshot).toHaveBeenCalledWith("/screenshots/screen.png");
      expect(result).toEqual({ success: true, path: "/screenshots/screen.png" });
    });

    it("uses default output path when none provided", async () => {
      emulatorManagerInstance.screenshot.mockResolvedValue("/tmp/default.png");

      const handler = getHandler("emulation:screenshot");
      const result = await handler(fakeEvent);

      expect(emulatorManagerInstance.screenshot).toHaveBeenCalledWith(undefined);
      expect(result).toEqual({ success: true, path: "/tmp/default.png" });
    });

    it("returns error when screenshot fails", async () => {
      emulatorManagerInstance.screenshot.mockRejectedValue(new Error("No emulator running"));

      const handler = getHandler("emulation:screenshot");
      const result = await handler(fakeEvent);

      expect(result).toEqual({ success: false, error: "No emulator running" });
    });
  });

  // -----------------------------------------------------------------------
  // 16. library:getSystems
  // -----------------------------------------------------------------------
  describe("library:getSystems", () => {
    it("delegates to LibraryService.getSystems", () => {
      const systems: Array<GameSystem> = [
        { id: "nes", name: "NES", shortName: "NES", extensions: [".nes"] },
      ];
      libraryServiceInstance.getSystems.mockReturnValue(systems);

      const handler = getHandler("library:getSystems");
      const result = handler(fakeEvent);

      expect(libraryServiceInstance.getSystems).toHaveBeenCalled();
      expect(result).toEqual(systems);
    });
  });

  // -----------------------------------------------------------------------
  // 17. library:addSystem
  // -----------------------------------------------------------------------
  describe("library:addSystem", () => {
    it("delegates to LibraryService.addSystem and returns success", async () => {
      const newSystem: GameSystem = {
        id: "gba",
        name: "Game Boy Advance",
        shortName: "GBA",
        extensions: [".gba"],
      };
      libraryServiceInstance.addSystem.mockResolvedValue(undefined);

      const handler = getHandler("library:addSystem");
      const result = await handler(fakeEvent, newSystem);

      expect(libraryServiceInstance.addSystem).toHaveBeenCalledWith(newSystem);
      expect(result).toEqual({ success: true });
    });
  });

  // -----------------------------------------------------------------------
  // 18. library:removeSystem
  // -----------------------------------------------------------------------
  describe("library:removeSystem", () => {
    it("delegates to LibraryService.removeSystem and returns success", async () => {
      libraryServiceInstance.removeSystem.mockResolvedValue(undefined);

      const handler = getHandler("library:removeSystem");
      const result = await handler(fakeEvent, "nes");

      expect(libraryServiceInstance.removeSystem).toHaveBeenCalledWith("nes");
      expect(result).toEqual({ success: true });
    });
  });

  // -----------------------------------------------------------------------
  // library:updateSystemPath
  // -----------------------------------------------------------------------
  describe("library:updateSystemPath", () => {
    it("delegates to LibraryService.updateSystemPath and returns success", async () => {
      libraryServiceInstance.updateSystemPath.mockResolvedValue(undefined);

      const handler = getHandler("library:updateSystemPath");
      const result = await handler(fakeEvent, "nes", "/roms/nes");

      expect(libraryServiceInstance.updateSystemPath).toHaveBeenCalledWith("nes", "/roms/nes");
      expect(result).toEqual({ success: true });
    });
  });

  // -----------------------------------------------------------------------
  // 19. library:getGames
  // -----------------------------------------------------------------------
  describe("library:getGames", () => {
    it("delegates with systemId filter", () => {
      const games = [{ id: "g1", title: "SMB", systemId: "nes" }];
      libraryServiceInstance.getGames.mockReturnValue(games);

      const handler = getHandler("library:getGames");
      const result = handler(fakeEvent, "nes");

      expect(libraryServiceInstance.getGames).toHaveBeenCalledWith("nes");
      expect(result).toEqual(games);
    });

    it("delegates without systemId to get all games", () => {
      libraryServiceInstance.getGames.mockReturnValue([]);

      const handler = getHandler("library:getGames");
      const result = handler(fakeEvent);

      expect(libraryServiceInstance.getGames).toHaveBeenCalledWith(undefined);
      expect(result).toEqual([]);
    });
  });

  // -----------------------------------------------------------------------
  // 20. library:addGame
  // -----------------------------------------------------------------------
  describe("library:addGame", () => {
    it("delegates to LibraryService.addGame and returns the game", async () => {
      const game = { id: "g1", title: "Zelda", systemId: "nes", romPath: "/roms/zelda.nes" };
      libraryServiceInstance.addGame.mockResolvedValue(game);

      const handler = getHandler("library:addGame");
      const result = await handler(fakeEvent, "/roms/zelda.nes", "nes");

      expect(libraryServiceInstance.addGame).toHaveBeenCalledWith("/roms/zelda.nes", "nes");
      expect(result).toEqual(game);
    });
  });

  // -----------------------------------------------------------------------
  // library:removeGame
  // -----------------------------------------------------------------------
  describe("library:removeGame", () => {
    it("delegates to LibraryService.removeGame and returns success", async () => {
      libraryServiceInstance.removeGame.mockResolvedValue(undefined);

      const handler = getHandler("library:removeGame");
      const result = await handler(fakeEvent, "game-123");

      expect(libraryServiceInstance.removeGame).toHaveBeenCalledWith("game-123");
      expect(result).toEqual({ success: true });
    });
  });

  // -----------------------------------------------------------------------
  // library:updateGame
  // -----------------------------------------------------------------------
  describe("library:updateGame", () => {
    it("delegates to LibraryService.updateGame and returns success", async () => {
      libraryServiceInstance.updateGame.mockResolvedValue(undefined);

      const handler = getHandler("library:updateGame");
      const result = await handler(fakeEvent, "game-123", { favorite: true });

      expect(libraryServiceInstance.updateGame).toHaveBeenCalledWith("game-123", {
        favorite: true,
      });
      expect(result).toEqual({ success: true });
    });
  });

  // -----------------------------------------------------------------------
  // 21. library:scanDirectory
  // -----------------------------------------------------------------------
  describe("library:scanDirectory", () => {
    it("delegates with directory and optional systemId", async () => {
      const games = [{ id: "g1", title: "SMB" }];
      libraryServiceInstance.scanDirectory.mockResolvedValue(games);

      const handler = getHandler("library:scanDirectory");
      const result = await handler(fakeEvent, "/roms", "nes");

      expect(libraryServiceInstance.scanDirectory).toHaveBeenCalledWith("/roms", "nes");
      expect(result).toEqual(games);
    });

    it("delegates without systemId", async () => {
      libraryServiceInstance.scanDirectory.mockResolvedValue([]);

      const handler = getHandler("library:scanDirectory");
      const result = await handler(fakeEvent, "/roms");

      expect(libraryServiceInstance.scanDirectory).toHaveBeenCalledWith("/roms", undefined);
      expect(result).toEqual([]);
    });
  });

  // -----------------------------------------------------------------------
  // library:scanSystemFolders
  // -----------------------------------------------------------------------
  describe("library:scanSystemFolders", () => {
    it("delegates to LibraryService.scanSystemFolders", async () => {
      const games = [{ id: "g1", title: "SMB" }];
      libraryServiceInstance.scanSystemFolders.mockResolvedValue(games);

      const handler = getHandler("library:scanSystemFolders");
      const result = await handler(fakeEvent);

      expect(libraryServiceInstance.scanSystemFolders).toHaveBeenCalled();
      expect(result).toEqual(games);
    });
  });

  // -----------------------------------------------------------------------
  // library:getConfig
  // -----------------------------------------------------------------------
  describe("library:getConfig", () => {
    it("delegates to LibraryService.getConfig", () => {
      const config = { systems: [], romsBasePath: "/roms" };
      libraryServiceInstance.getConfig.mockReturnValue(config);

      const handler = getHandler("library:getConfig");
      const result = handler(fakeEvent);

      expect(libraryServiceInstance.getConfig).toHaveBeenCalled();
      expect(result).toEqual(config);
    });
  });

  // -----------------------------------------------------------------------
  // library:setRomsBasePath
  // -----------------------------------------------------------------------
  describe("library:setRomsBasePath", () => {
    it("delegates to LibraryService.setRomsBasePath and returns success", async () => {
      libraryServiceInstance.setRomsBasePath.mockResolvedValue(undefined);

      const handler = getHandler("library:setRomsBasePath");
      const result = await handler(fakeEvent, "/new/roms");

      expect(libraryServiceInstance.setRomsBasePath).toHaveBeenCalledWith("/new/roms");
      expect(result).toEqual({ success: true });
    });
  });

  // -----------------------------------------------------------------------
  // 22. dialog:selectDirectory
  // -----------------------------------------------------------------------
  describe("dialog:selectDirectory", () => {
    it("returns the selected directory path", async () => {
      vi.mocked(dialog.showOpenDialog).mockResolvedValue({
        canceled: false,
        filePaths: ["/selected/directory"],
      });

      const handler = getHandler("dialog:selectDirectory");
      const result = await handler(fakeEvent);

      expect(dialog.showOpenDialog).toHaveBeenCalledWith({
        properties: ["openDirectory"],
        title: "Select ROMs Directory",
      });
      expect(result).toBe("/selected/directory");
    });

    it("returns null when dialog is canceled", async () => {
      vi.mocked(dialog.showOpenDialog).mockResolvedValue({
        canceled: true,
        filePaths: [],
      });

      const handler = getHandler("dialog:selectDirectory");
      const result = await handler(fakeEvent);

      expect(result).toBeNull();
    });
  });

  // -----------------------------------------------------------------------
  // 23. dialog:selectRomFile
  // -----------------------------------------------------------------------
  describe("dialog:selectRomFile", () => {
    it("filters by system extensions when system is found", async () => {
      const nesSystem: GameSystem = {
        id: "nes",
        name: "Nintendo Entertainment System",
        shortName: "NES",
        extensions: [".nes", ".fds"],
      };
      libraryServiceInstance.getSystems.mockReturnValue([nesSystem]);

      vi.mocked(dialog.showOpenDialog).mockResolvedValue({
        canceled: false,
        filePaths: ["/roms/smb.nes"],
      });

      const handler = getHandler("dialog:selectRomFile");
      const result = await handler(fakeEvent, "nes");

      expect(dialog.showOpenDialog).toHaveBeenCalledWith({
        properties: ["openFile"],
        title: "Select ROM File",
        filters: [
          {
            name: "Nintendo Entertainment System ROMs",
            extensions: ["nes", "fds", "zip"],
          },
        ],
      });
      expect(result).toBe("/roms/smb.nes");
    });

    it("uses empty filters when system is not found", async () => {
      libraryServiceInstance.getSystems.mockReturnValue([]);

      vi.mocked(dialog.showOpenDialog).mockResolvedValue({
        canceled: false,
        filePaths: ["/roms/game.rom"],
      });

      const handler = getHandler("dialog:selectRomFile");
      const result = await handler(fakeEvent, "unknown");

      expect(dialog.showOpenDialog).toHaveBeenCalledWith({
        properties: ["openFile"],
        title: "Select ROM File",
        filters: [],
      });
      expect(result).toBe("/roms/game.rom");
    });

    it("returns null when dialog is canceled", async () => {
      libraryServiceInstance.getSystems.mockReturnValue([]);

      vi.mocked(dialog.showOpenDialog).mockResolvedValue({
        canceled: true,
        filePaths: [],
      });

      const handler = getHandler("dialog:selectRomFile");
      const result = await handler(fakeEvent, "nes");

      expect(result).toBeNull();
    });
  });

  // -----------------------------------------------------------------------
  // 24. Event forwarding
  // -----------------------------------------------------------------------
  describe("event forwarding", () => {
    it("forwards emulatorManager events to all BrowserWindows", () => {
      const sendMock = vi.fn();
      const fakeWindow = { webContents: { send: sendMock } };
      vi.mocked(BrowserWindow.getAllWindows).mockReturnValue([
        fakeWindow as unknown as BrowserWindowType,
      ]);

      const forwardedEvents = [
        { emitterEvent: "gameLaunched", ipcEvent: "emulator:launched", data: { romPath: "/rom" } },
        { emitterEvent: "emulator:exited", ipcEvent: "emulator:exited", data: { code: 0 } },
        { emitterEvent: "emulator:error", ipcEvent: "emulator:error", data: { message: "oops" } },
        { emitterEvent: "emulator:stateSaved", ipcEvent: "emulator:stateSaved", data: { slot: 1 } },
        {
          emitterEvent: "emulator:stateLoaded",
          ipcEvent: "emulator:stateLoaded",
          data: { slot: 1 },
        },
        {
          emitterEvent: "emulator:screenshotTaken",
          ipcEvent: "emulator:screenshotTaken",
          data: { path: "/img.png" },
        },
        { emitterEvent: "emulator:paused", ipcEvent: "emulator:paused", data: undefined },
        { emitterEvent: "emulator:resumed", ipcEvent: "emulator:resumed", data: undefined },
        { emitterEvent: "emulator:reset", ipcEvent: "emulator:reset", data: undefined },
        {
          emitterEvent: "emulator:speedChanged",
          ipcEvent: "emulator:speedChanged",
          data: { multiplier: 2 },
        },
        { emitterEvent: "emulator:terminated", ipcEvent: "emulator:terminated", data: undefined },
        {
          emitterEvent: "core:downloadProgress",
          ipcEvent: "core:downloadProgress",
          data: { percent: 50 },
        },
      ];

      for (const { emitterEvent, ipcEvent, data } of forwardedEvents) {
        sendMock.mockClear();
        emulatorEmitter.emit(emitterEvent, data);
        expect(sendMock).toHaveBeenCalledWith(ipcEvent, data);
      }
    });

    it("forwards backfilled metadata to the library window, not to game windows", () => {
      const librarySend = vi.fn();
      const gameSend = vi.fn();
      const libraryWindow = { webContents: { send: librarySend } } as unknown as BrowserWindowType;
      const gameWindow = { webContents: { send: gameSend } } as unknown as BrowserWindowType;
      vi.mocked(BrowserWindow.getAllWindows).mockReturnValue([libraryWindow, gameWindow]);
      gameWindowManagerInstance.isGameWindow = vi.fn((window) => window === gameWindow);

      const artworkService = vi.mocked(ArtworkService).mock.instances.at(-1);
      const listener = vi
        .mocked(artworkService!.on)
        .mock.calls.find(([event]) => event === "gameUpdated")?.[1];
      const update = { gameId: "game-1", updates: { metadata: { genre: "Puzzle" } } };
      listener?.(update);

      expect(librarySend).toHaveBeenCalledExactlyOnceWith("library:gameUpdated", update);
      expect(gameSend).not.toHaveBeenCalled();
    });

    it("forwards events to multiple windows", () => {
      const send1 = vi.fn();
      const send2 = vi.fn();
      vi.mocked(BrowserWindow.getAllWindows).mockReturnValue([
        { webContents: { send: send1 } } as unknown as BrowserWindowType,
        { webContents: { send: send2 } } as unknown as BrowserWindowType,
      ]);

      emulatorEmitter.emit("emulator:paused");

      expect(send1).toHaveBeenCalledWith("emulator:paused", undefined);
      expect(send2).toHaveBeenCalledWith("emulator:paused", undefined);
    });
  });

  // -----------------------------------------------------------------------
  // cheats:listForGame
  // -----------------------------------------------------------------------
  describe("cheats:listForGame", () => {
    it("looks the game up by ID and returns its cheats marked on or off", async () => {
      const database = vi.mocked(CheatDatabaseService).mock.instances[0];
      const persistence = vi.mocked(CheatPersistenceService).mock.instances[0];
      const listed = [{ code: "AAA", description: "Lives", enabled: false, index: 0 }];
      const marked = [{ ...listed[0], enabled: true }];
      libraryServiceInstance.getGame.mockReturnValue({ id: "game-1", serial: "SLUS-00551" });
      vi.mocked(database.getCheatsForGame).mockReturnValue(listed);
      vi.mocked(persistence.getDatabaseCheats).mockReturnValue(marked);

      const result = await getHandler("cheats:listForGame")(fakeEvent, "game-1", "psx", "Game.cue");

      expect(libraryServiceInstance.getGame).toHaveBeenCalledWith("game-1");
      expect(database.getCheatsForGame).toHaveBeenCalledWith(
        "psx",
        "Game.cue",
        "SLUS-00551",
        undefined,
      );
      expect(persistence.getDatabaseCheats).toHaveBeenCalledWith("game-1", listed);
      expect(result).toEqual({ success: true, cheats: marked });
    });
  });

  // -----------------------------------------------------------------------
  // Cheats in the running core
  // -----------------------------------------------------------------------
  describe.each([
    { core: "a core that can switch off one slot", ignoresOff: false },
    { core: "a core that ignores switching off one slot", ignoresOff: true },
  ])("cheats in $core", ({ ignoresOff }) => {
    const LIVES = { code: "AAAA-1111", description: "Infinite Lives" };
    const JUMP = { code: "BBBB-2222", description: "Moon Jump" };
    const TIME = { code: "CCCC-3333", description: "Infinite Time" };
    const GAME = { id: "game-1", title: "One", romPath: "/roms/one.nes", systemId: "nes" } as Game;
    const OTHER = { ...GAME, id: "game-2", title: "Two", romPath: "/roms/two.nes" };

    /** The cheats active in the current core, by slot. */
    let slots: Map<number, string>;

    beforeEach(async () => {
      const { CheatPersistenceService: RealPersistence } = await vi.importActual<
        typeof import("../services/CheatPersistenceService")
      >("../services/CheatPersistenceService");
      vi.mocked(CheatPersistenceService).mockImplementation(function () {
        return new RealPersistence();
      } as unknown as () => CheatPersistenceService);
      vi.mocked(ipcMain.handle).mockClear();
      handlers = new IPCHandlers("/fake/preload.js");

      libraryServiceInstance.getGames.mockReturnValue([GAME, OTHER]);
      libraryServiceInstance.updateGame.mockResolvedValue(undefined);
      emulatorManagerInstance.launchGame.mockResolvedValue(undefined);
      emulatorManagerInstance.getCurrentEmulator.mockReturnValue({
        hasAutoSave: vi.fn(() => false),
        getCorePath: vi.fn(),
        getRomPath: vi.fn(),
        getSystemDir: vi.fn(),
        getSaveDir: vi.fn(),
        getSramDir: vi.fn(),
        getSaveStatesDir: vi.fn(),
      });
      emulatorManagerInstance.getActiveCoreId = vi.fn(() => "fceumm");
      emulatorManagerInstance.setWorkerClient.mockImplementation((client: unknown) => {
        emulatorManagerInstance.getWorkerClient = vi.fn(() => client);
      });
      gameWindowManagerInstance.createNativeGameWindow.mockReturnValue({});

      const addBaseMocks = vi.mocked(EmulationWorkerClient).getMockImplementation() as unknown as (
        this: unknown,
      ) => void;
      vi.mocked(EmulationWorkerClient).mockImplementation(function (this: Record<string, unknown>) {
        const coreSlots = new Map<number, string>();
        slots = coreSlots;
        addBaseMocks.call(this);
        return Object.assign(this, {
          getDetectedSerial: vi.fn(() => null),
          cheatReset: vi.fn(async () => coreSlots.clear()),
          cheatSet: vi.fn(async (slot: number, enabled: boolean, code: string) => {
            if (enabled) {
              coreSlots.set(slot, code);
            } else if (!ignoresOff) {
              coreSlots.delete(slot);
            }
          }),
        });
      } as unknown as () => EmulationWorkerClient);
    });

    /** What the cheat database has for every game from now on. */
    function setDatabase(...cheats: Array<typeof LIVES>): void {
      const database = vi.mocked(CheatDatabaseService).mock.instances.at(-1)!;
      vi.mocked(database.getCheatsForGame).mockReturnValue(
        cheats.map((cheat, index) => ({ ...cheat, enabled: false, index })),
      );
    }

    async function invoke(channel: string, ...args: Array<unknown>): Promise<void> {
      const result = await getHandler(channel)(fakeEvent, ...args);
      expect(result).toMatchObject({ success: true });
    }

    const launch = async (game = GAME) => {
      await invoke("emulator:launch", game.romPath, "nes");
      // Launching doesn't wait for the cheats to be applied
      await new Promise((resolve) => setImmediate(resolve));
    };
    const openPanel = (game = GAME) => invoke("cheats:listForGame", game.id, "nes", "one.nes");
    const toggle = (index: number, enabled: boolean, game = GAME) =>
      invoke("cheats:toggleCheat", game.id, index, enabled);
    const toggleCustom = (index: number, enabled: boolean) =>
      invoke("cheats:toggleCustomCheat", GAME.id, index, enabled);
    const addCustom = (code: string) => invoke("cheats:addCustomCheat", GAME.id, code, code);
    const activeCodes = () => [...slots.values()].toSorted();

    it("switches off a cheat that moved in the list since launch", async () => {
      setDatabase(LIVES, JUMP);
      await openPanel();
      await toggle(0, true);
      await launch();
      expect(activeCodes()).toEqual([LIVES.code]);

      setDatabase(TIME, LIVES, JUMP);
      await openPanel();
      await toggle(1, false);

      expect(activeCodes()).toEqual([]);
    });

    it("switches off a custom cheat after the number of database cheats changes", async () => {
      setDatabase(LIVES);
      await addCustom("XXX");
      await launch();
      expect(activeCodes()).toEqual(["XXX"]);

      setDatabase(TIME, LIVES, JUMP);
      await openPanel();
      await toggleCustom(0, false);

      expect(activeCodes()).toEqual([]);
    });

    it("leaves no cheat on after removing one custom cheat and switching off the other", async () => {
      setDatabase(LIVES);
      await launch();
      await addCustom("XXX");
      await addCustom("YYY");
      expect(activeCodes()).toEqual(["XXX", "YYY"]);

      await invoke("cheats:removeCustomCheat", GAME.id, 0);
      expect(activeCodes()).toEqual(["YYY"]);
      await toggleCustom(0, false);

      expect(activeCodes()).toEqual([]);
    });

    it("keeps the other cheats on when one is switched on after the list changed", async () => {
      setDatabase(LIVES, JUMP);
      await openPanel();
      await toggle(0, true);
      await addCustom("XXX");
      await launch();

      setDatabase(TIME, JUMP, LIVES);
      await openPanel();
      await toggle(0, true);

      expect(activeCodes()).toEqual([LIVES.code, TIME.code, "XXX"]);
    });

    it("starts the next game without the last game's cheats", async () => {
      setDatabase(LIVES, JUMP);
      await launch();
      await openPanel();
      await toggle(0, true);
      await toggle(1, true);

      await launch(OTHER);
      expect(activeCodes()).toEqual([]);
      await openPanel(OTHER);
      await toggle(1, true, OTHER);

      expect([...slots]).toEqual([[0, JUMP.code]]);
    });

    it("doesn't apply a change for a game that isn't running", async () => {
      setDatabase(LIVES);
      await launch();
      await launch(OTHER);

      await openPanel();
      await toggle(0, true);

      expect(activeCodes()).toEqual([]);
    });

    it("applies every change when they arrive together", async () => {
      setDatabase(LIVES, JUMP, TIME);
      await launch();
      await openPanel();

      await Promise.all([toggle(0, true), toggle(1, true), toggle(0, false), toggle(2, true)]);

      expect(activeCodes()).toEqual([JUMP.code, TIME.code]);
    });
  });

  // -----------------------------------------------------------------------
  // 25. dialog:resumeGameResponse (ipcMain.on)
  // -----------------------------------------------------------------------
  describe("dialog:resumeGameResponse", () => {
    it("does not throw when called with an unknown requestId", () => {
      const listener = getOnListener("dialog:resumeGameResponse");
      expect(() =>
        listener(fakeEvent, "unknown-id", { action: "resume", remember: false }),
      ).not.toThrow();
    });
  });
});
