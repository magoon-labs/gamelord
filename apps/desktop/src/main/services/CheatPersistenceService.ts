import { app } from "electron";
import * as fs from "node:fs";
import * as path from "node:path";
import type { CheatEntry, GameCheatState, SavedCheat } from "../../types/library";
import { libraryLog } from "../logger";
import { type CheatDatabaseService, normalizeCheatCode } from "./CheatDatabaseService";

interface CheatConfig {
  games: Record<string, GameCheatState>;
}

/** Describe a listed cheat in a way that survives changes to the list. */
function toSavedCheat(cheat: CheatEntry, list: ReadonlyArray<CheatEntry>): SavedCheat {
  const code = normalizeCheatCode(cheat.code);
  const { description } = cheat;
  const copy = list
    .filter((c) => c.description === description && normalizeCheatCode(c.code) === code)
    .indexOf(cheat);
  return copy > 0 ? { code, description, copy } : { code, description };
}

/**
 * Find the listed cheat each saved one refers to, or `undefined` if its code is
 * no longer listed. A cheat that was only renamed is still found by its code.
 */
function findSavedCheats(
  saved: ReadonlyArray<SavedCheat>,
  list: ReadonlyArray<CheatEntry>,
): Array<CheatEntry | undefined> {
  const byCode = Map.groupBy(list, (cheat) => normalizeCheatCode(cheat.code));
  return saved.map(({ code, copy = 0, description }) => {
    const sameCode = byCode.get(code) ?? [];
    const sameCheat = sameCode.filter((cheat) => cheat.description === description);
    return sameCheat[copy] ?? sameCheat[0] ?? sameCode[0];
  });
}

// ---------------------------------------------------------------------------
// CheatPersistenceService
// ---------------------------------------------------------------------------

/**
 * Persists per-game cheat state: which database cheats are enabled and
 * any user-defined custom cheats. Stored in `<userData>/cheat-config.json`.
 */
export class CheatPersistenceService {
  private configPath: string;
  private config: CheatConfig;
  /**
   * Each game's cheat list as last returned by `getDatabaseCheats`. The cheat
   * panel toggles by position in the list it was given, which a database refresh
   * can change while the panel is open.
   */
  private lastLists = new Map<string, ReadonlyArray<CheatEntry>>();

  constructor() {
    this.configPath = path.join(app.getPath("userData"), "cheat-config.json");
    this.config = this.loadConfig();
  }

  /** Get the persisted cheat state for a game. */
  getGameState(gameId: string): GameCheatState {
    return (
      this.config.games[gameId] ?? {
        enabledCheats: [],
        customCheats: [],
      }
    );
  }

  /**
   * Mark which of a game's database cheats are switched on. Launch and the cheat
   * panel both use this, so they always agree.
   */
  getDatabaseCheats(gameId: string, list: ReadonlyArray<CheatEntry>): Array<CheatEntry> {
    this.convertSavedPositions(gameId, list);
    this.lastLists.set(gameId, list);

    const on = new Set(findSavedCheats(this.getGameState(gameId).enabledCheats, list));
    return list.map((cheat) => ({ ...cheat, enabled: on.has(cheat) }));
  }

  /**
   * Toggle a database cheat on or off for a game.
   *
   * @param index - Its position in the list last returned by `getDatabaseCheats`.
   */
  setCheatEnabled(gameId: string, index: number, enabled: boolean): void {
    const list = this.lastLists.get(gameId) ?? [];
    const cheat = list[index];
    if (!cheat) {
      throw new Error(`No cheat at position ${index} for this game`);
    }

    const state = this.ensureGameState(gameId);
    // Drop every saved cheat shown as this one, including one saved under an old name
    const shownAs = findSavedCheats(state.enabledCheats, list);
    state.enabledCheats = state.enabledCheats.filter((_, i) => shownAs[i] !== cheat);
    if (enabled) {
      state.enabledCheats.push(toSavedCheat(cheat, list));
    }
    this.saveConfig();
  }

  /** Add a custom cheat for a game. */
  addCustomCheat(gameId: string, description: string, code: string): void {
    const state = this.ensureGameState(gameId);
    state.customCheats.push({ description, code, enabled: true });
    this.saveConfig();
  }

  /** Remove a custom cheat by index within the customCheats array. */
  removeCustomCheat(gameId: string, customIndex: number): void {
    const state = this.ensureGameState(gameId);
    if (customIndex >= 0 && customIndex < state.customCheats.length) {
      state.customCheats.splice(customIndex, 1);
      this.saveConfig();
    }
  }

  /** Toggle a custom cheat on or off. */
  setCustomCheatEnabled(gameId: string, customIndex: number, enabled: boolean): void {
    const state = this.ensureGameState(gameId);
    const cheat = state.customCheats[customIndex];
    if (cheat) {
      cheat.enabled = enabled;
      this.saveConfig();
    }
  }

  /**
   * Get all enabled cheats for a game, merged from database + custom.
   * Used to auto-apply cheats on game launch.
   */
  getEnabledCheats(
    gameId: string,
    cheatDatabaseService: CheatDatabaseService,
    systemId: string,
    romFilename: string,
    serial?: string,
    coreId?: string,
  ): Array<{ index: number; code: string }> {
    const dbCheats = this.getDatabaseCheats(
      gameId,
      cheatDatabaseService.getCheatsForGame(systemId, romFilename, serial, coreId),
    );

    const result: Array<{ index: number; code: string }> = [];
    let cheatIndex = 0;

    // Database cheats, in list order
    for (const cheat of dbCheats) {
      if (cheat.enabled) {
        result.push({ index: cheatIndex, code: cheat.code });
      }
      cheatIndex++;
    }

    // Custom cheats appended after database cheats
    for (const custom of this.getGameState(gameId).customCheats) {
      if (custom.enabled) {
        result.push({ index: cheatIndex, code: custom.code });
      }
      cheatIndex++;
    }

    return result;
  }

  // -------------------------------------------------------------------------
  // Private
  // -------------------------------------------------------------------------

  /**
   * Convert positions saved by an older version, using the first list available.
   * With no list (no database yet) they stay, to be converted later.
   */
  private convertSavedPositions(gameId: string, list: ReadonlyArray<CheatEntry>): void {
    const state = this.config.games[gameId];
    if (!state?.enabledIndices || list.length === 0) {
      return;
    }

    for (const index of state.enabledIndices) {
      const cheat = list[index];
      if (cheat) {
        state.enabledCheats.push(toSavedCheat(cheat, list));
      }
    }
    delete state.enabledIndices;

    try {
      this.saveConfig();
    } catch (error) {
      // The cheats still work for this session, and the next change saves them
      libraryLog.warn("Could not save the converted cheat settings:", error);
    }
  }

  private ensureGameState(gameId: string): GameCheatState {
    let state = this.config.games[gameId];
    if (!state) {
      state = { enabledCheats: [], customCheats: [] };
      this.config.games[gameId] = state;
    }
    return state;
  }

  private loadConfig(): CheatConfig {
    try {
      const raw = fs.readFileSync(this.configPath, "utf8");
      const parsed = JSON.parse(raw) as CheatConfig;
      if (parsed.games && typeof parsed.games === "object") {
        for (const state of Object.values(parsed.games)) {
          state.enabledCheats ??= []; // Missing in files from older versions
        }
        return parsed;
      }
    } catch {
      // File doesn't exist or is corrupt — start fresh
    }
    return { games: {} };
  }

  private saveConfig(): void {
    const tmpPath = `${this.configPath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.config, null, 2), "utf8");
    fs.renameSync(tmpPath, this.configPath);
  }
}
