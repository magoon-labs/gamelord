import { describe, it, expect, vi, beforeEach } from "vitest";
import * as fs from "node:fs";

vi.mock("electron", () => ({
  app: { getPath: vi.fn(() => "/tmp/test-cheat-persistence") },
}));

vi.mock("../logger", () => ({ libraryLog: { warn: vi.fn() } }));

// Must import after mocks are set up
import type { CheatEntry } from "../../types/library";
import type { CheatDatabaseService } from "./CheatDatabaseService";
import { CheatPersistenceService } from "./CheatPersistenceService";

// Mock fs for controlled testing
vi.mock("node:fs", async () => {
  const actual = await vi.importActual<typeof import("node:fs")>("node:fs");
  return {
    ...actual,
    readFileSync: vi.fn(),
    writeFileSync: vi.fn(),
    renameSync: vi.fn(),
  };
});

/** The saved config file, or `undefined` if there isn't one yet. */
let configFile: string | undefined;
let service: CheatPersistenceService;

beforeEach(() => {
  vi.resetAllMocks();
  configFile = undefined;
  vi.mocked(fs.readFileSync).mockImplementation(() => {
    if (configFile === undefined) {
      throw new Error("ENOENT");
    }
    return configFile;
  });
  vi.mocked(fs.writeFileSync).mockImplementation((_path, data) => {
    configFile = String(data);
  });
  service = new CheatPersistenceService();
});

type Cheat = Pick<CheatEntry, "code" | "description">;

function entries(cheats: Array<Cheat>): Array<CheatEntry> {
  return cheats.map((cheat, index) => ({ ...cheat, enabled: false, index }));
}

/** Load the saved file again, as an app restart does. */
function restart(): void {
  service = new CheatPersistenceService();
}

/** The cheats applied when a game launches with this database list. */
function launch(cheats: Array<Cheat>): Array<{ index: number; code: string }> {
  const database = { getCheatsForGame: () => entries(cheats) } as unknown as CheatDatabaseService;
  return service.getEnabledCheats("game-1", database, "nes", "Game.nes");
}

/** Which cheats the panel shows as on with this database list. */
function panel(cheats: Array<Cheat>): Array<boolean> {
  return service.getDatabaseCheats("game-1", entries(cheats)).map((cheat) => cheat.enabled);
}

describe("CheatPersistenceService", () => {
  describe("getGameState", () => {
    it("returns empty state for unknown game", () => {
      const service = new CheatPersistenceService();
      const state = service.getGameState("game-123");

      expect(state).toEqual({ enabledCheats: [], customCheats: [] });
    });

    it("returns persisted state from config file", () => {
      const config = {
        games: {
          "game-123": {
            enabledCheats: [{ code: "aaa", description: "A" }],
            customCheats: [{ description: "Custom", code: "ABC", enabled: true }],
          },
        },
      };
      vi.mocked(fs.readFileSync).mockReturnValue(JSON.stringify(config));

      const service = new CheatPersistenceService();
      const state = service.getGameState("game-123");

      expect(state.enabledCheats).toEqual([{ code: "aaa", description: "A" }]);
      expect(state.customCheats).toHaveLength(1);
    });
  });

  describe("database cheats", () => {
    const LIVES = { code: "AAAA 1111", description: "Infinite Lives" };
    const JUMP = { code: "BBBB-2222", description: "Moon Jump" };
    const TIME = { code: "CCCC-3333", description: "Infinite Time" };

    it("applies only the chosen cheat after an update adds one before it", () => {
      launch([LIVES, JUMP]);
      service.setCheatEnabled("game-1", 1, true);

      restart();

      expect(launch([TIME, LIVES, JUMP])).toEqual([{ index: 2, code: JUMP.code }]);
    });

    it("marks the same cheats in the panel as it applies at launch", () => {
      launch([LIVES, JUMP]);
      service.setCheatEnabled("game-1", 1, true);

      restart();

      expect(panel([TIME, LIVES, JUMP])).toEqual([false, false, true]);
    });

    it("ignores the enable flag from the database file", () => {
      const list = entries([LIVES]).map((cheat) => ({ ...cheat, enabled: true }));
      expect(service.getDatabaseCheats("game-1", list)[0]?.enabled).toBe(false);
    });

    it("doesn't apply a removed cheat, and applies it again when it returns", () => {
      launch([LIVES, JUMP]);
      service.setCheatEnabled("game-1", 0, true);

      restart();
      expect(launch([JUMP])).toEqual([]);

      restart();
      expect(launch([JUMP, LIVES])).toEqual([{ index: 1, code: LIVES.code }]);
    });

    it("keeps a removed cheat's entry when another cheat is toggled", () => {
      launch([LIVES, JUMP]);
      service.setCheatEnabled("game-1", 0, true);
      launch([JUMP]);
      service.setCheatEnabled("game-1", 0, true);
      service.setCheatEnabled("game-1", 0, false);

      restart();

      expect(panel([LIVES, JUMP])).toEqual([true, false]);
    });

    it("finds a cheat whose code was only reformatted", () => {
      launch([LIVES]);
      service.setCheatEnabled("game-1", 0, true);

      expect(panel([JUMP, { ...LIVES, code: "aaaa1111" }])).toEqual([false, true]);
    });

    it("finds a renamed cheat by its code, and can switch it off", () => {
      const renamed = { ...LIVES, description: "Never Lose a Life" };
      launch([LIVES, JUMP]);
      service.setCheatEnabled("game-1", 0, true);

      expect(panel([JUMP, renamed])).toEqual([false, true]);
      service.setCheatEnabled("game-1", 1, false);
      expect(panel([JUMP, renamed])).toEqual([false, false]);
    });

    it("tells apart two cheats with the same code", () => {
      const sameCode = { ...LIVES, description: "99 Lives" };
      launch([LIVES, sameCode]);
      service.setCheatEnabled("game-1", 1, true);

      restart();

      expect(panel([LIVES, sameCode])).toEqual([false, true]);
      expect(panel([JUMP, sameCode, LIVES])).toEqual([false, true, false]);
      expect(launch([LIVES, sameCode])).toEqual([{ index: 1, code: LIVES.code }]);
    });

    it("switches off one of two cheats with the same code", () => {
      const sameCode = { ...LIVES, description: "99 Lives" };
      launch([LIVES, sameCode]);
      service.setCheatEnabled("game-1", 0, true);
      service.setCheatEnabled("game-1", 1, true);
      service.setCheatEnabled("game-1", 0, false);

      expect(panel([LIVES, sameCode])).toEqual([false, true]);
    });

    it("tells apart two identical cheats, and falls back to the one that remains", () => {
      launch([LIVES, JUMP, LIVES]);
      service.setCheatEnabled("game-1", 2, true);

      restart();

      expect(panel([LIVES, JUMP, LIVES])).toEqual([false, false, true]);
      expect(panel([JUMP, LIVES])).toEqual([false, true]);
    });

    it("saves a cheat once when it's switched on twice", () => {
      launch([LIVES]);
      service.setCheatEnabled("game-1", 0, true);
      service.setCheatEnabled("game-1", 0, true);

      expect(service.getGameState("game-1").enabledCheats).toHaveLength(1);
    });

    it("rejects a position that isn't in the list", () => {
      launch([LIVES]);

      expect(() => service.setCheatEnabled("game-1", 1, true)).toThrow("No cheat at position 1");
    });

    it("applies custom cheats in the slots after the database cheats", () => {
      service.addCustomCheat("game-1", "Off", "XXX");
      service.addCustomCheat("game-1", "On", "YYY");
      service.setCustomCheatEnabled("game-1", 0, false);
      launch([LIVES, JUMP]);
      service.setCheatEnabled("game-1", 0, true);

      expect(launch([LIVES, JUMP])).toEqual([
        { index: 0, code: LIVES.code },
        { index: 3, code: "YYY" },
      ]);
    });

    describe("with positions saved by an older version", () => {
      const custom = { description: "Custom", code: "ABC", enabled: true };

      beforeEach(() => {
        configFile = JSON.stringify({
          games: { "game-1": { enabledIndices: [1, 7], customCheats: [custom] } },
        });
        service = new CheatPersistenceService();
      });

      it("converts them using the first list it reads", () => {
        expect(launch([LIVES, JUMP])).toEqual([
          { index: 1, code: JUMP.code },
          { index: 2, code: custom.code },
        ]);

        restart();

        expect(panel([JUMP, LIVES])).toEqual([true, false]);
        expect(JSON.parse(configFile!)).toEqual({
          games: {
            "game-1": {
              enabledCheats: [{ code: "bbbb-2222", description: "Moon Jump" }],
              customCheats: [custom],
            },
          },
        });
      });

      it("keeps them until there's a list to convert with", () => {
        expect(launch([])).toEqual([{ index: 0, code: custom.code }]);
        service.addCustomCheat("game-1", "Another", "DEF");

        restart();

        expect(panel([LIVES, JUMP])).toEqual([false, true]);
      });

      it("still applies the cheats when the converted file can't be saved", () => {
        vi.mocked(fs.writeFileSync).mockImplementation(() => {
          throw new Error("ENOSPC");
        });

        expect(panel([LIVES, JUMP])).toEqual([false, true]);
      });
    });
  });

  describe("addCustomCheat", () => {
    it("adds a custom cheat with enabled=true", () => {
      const service = new CheatPersistenceService();
      service.addCustomCheat("game-1", "Infinite Lives", "APEETPEY");

      const state = service.getGameState("game-1");
      expect(state.customCheats).toEqual([
        { description: "Infinite Lives", code: "APEETPEY", enabled: true },
      ]);
    });

    it("appends to existing custom cheats", () => {
      const config = {
        games: {
          "game-1": {
            enabledCheats: [],
            customCheats: [{ description: "First", code: "AAA", enabled: true }],
          },
        },
      };
      vi.mocked(fs.readFileSync).mockReturnValue(JSON.stringify(config));

      const service = new CheatPersistenceService();
      service.addCustomCheat("game-1", "Second", "BBB");

      const state = service.getGameState("game-1");
      expect(state.customCheats).toHaveLength(2);
      expect(state.customCheats[1]?.description).toBe("Second");
    });
  });

  describe("removeCustomCheat", () => {
    it("removes a custom cheat by index", () => {
      const config = {
        games: {
          "game-1": {
            enabledCheats: [],
            customCheats: [
              { description: "A", code: "AAA", enabled: true },
              { description: "B", code: "BBB", enabled: true },
            ],
          },
        },
      };
      vi.mocked(fs.readFileSync).mockReturnValue(JSON.stringify(config));

      const service = new CheatPersistenceService();
      service.removeCustomCheat("game-1", 0);

      const state = service.getGameState("game-1");
      expect(state.customCheats).toHaveLength(1);
      expect(state.customCheats[0]?.description).toBe("B");
    });

    it("ignores out-of-bounds index", () => {
      const service = new CheatPersistenceService();
      service.addCustomCheat("game-1", "Test", "AAA");
      service.removeCustomCheat("game-1", 99);

      const state = service.getGameState("game-1");
      expect(state.customCheats).toHaveLength(1);
    });
  });

  describe("setCustomCheatEnabled", () => {
    it("toggles a custom cheat", () => {
      const service = new CheatPersistenceService();
      service.addCustomCheat("game-1", "Test", "AAA");
      service.setCustomCheatEnabled("game-1", 0, false);

      const state = service.getGameState("game-1");
      expect(state.customCheats[0]?.enabled).toBe(false);
    });
  });

  describe("loadConfig", () => {
    it("handles corrupt config gracefully", () => {
      vi.mocked(fs.readFileSync).mockReturnValue("not json{{{");

      const service = new CheatPersistenceService();
      const state = service.getGameState("any");

      expect(state).toEqual({ enabledCheats: [], customCheats: [] });
    });

    it("handles config with missing games field", () => {
      vi.mocked(fs.readFileSync).mockReturnValue(JSON.stringify({ version: 1 }));

      const service = new CheatPersistenceService();
      const state = service.getGameState("any");

      expect(state).toEqual({ enabledCheats: [], customCheats: [] });
    });
  });
});
