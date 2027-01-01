import { app } from "electron";
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import * as path from "node:path";
import * as https from "node:https";
import type { IncomingMessage } from "node:http";
import { pipeline } from "node:stream/promises";
import type { CheatEntry, CheatSource } from "../../types/library";
import { libraryLog } from "../logger";
import { runInBackground } from "../utils/backgroundProcess";
import { readFilesFromZip } from "../utils/zip";

// ---------------------------------------------------------------------------
// .cht parser (pure function, no side effects — easy to test)
// ---------------------------------------------------------------------------

/**
 * Parse a libretro .cht file into structured cheat entries.
 *
 * Format:
 * ```
 * cheats = 3
 * cheat0_desc = "Infinite Lives"
 * cheat0_code = "APEETPEY"
 * cheat0_enable = false
 * ```
 */
export function parseChtFile(content: string): Array<CheatEntry> {
  const lines = content.split(/\r?\n/);
  const kvMap = new Map<string, string>();

  for (const line of lines) {
    const eqIndex = line.indexOf("=");
    if (eqIndex === -1) {
      continue;
    }

    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();

    // Strip surrounding quotes
    if (value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1).replaceAll(String.raw`\"`, '"');
    }

    kvMap.set(key, value);
  }

  const countStr = kvMap.get("cheats");
  if (!countStr) {
    return [];
  }

  const count = Number.parseInt(countStr, 10);
  if (!Number.isFinite(count) || count <= 0) {
    return [];
  }

  const cheats: Array<CheatEntry> = [];

  for (let i = 0; i < count; i++) {
    const code = kvMap.get(`cheat${i}_code`);
    if (!code) {
      continue;
    } // Skip cheats without a code — they're useless

    const description = kvMap.get(`cheat${i}_desc`) || `Cheat ${i}`;
    const enableStr = kvMap.get(`cheat${i}_enable`);
    const enabled = enableStr === "true" || enableStr === "1";

    cheats.push({ index: i, description, code, enabled });
  }

  return cheats;
}

// ---------------------------------------------------------------------------
// DuckStation chtdb parser (pure function, no side effects — easy to test)
// ---------------------------------------------------------------------------

/**
 * Parse a DuckStation chtdb .cht file into structured cheat entries.
 *
 * Format:
 * ```
 * ; comment
 * [Cheat Name]
 * Type = Gameshark
 * Activation = EndFrame
 * 800C51AC 008C
 * D00CF844 0010
 * 800C51AC 00C8
 * ```
 *
 * Each `[Section]` defines one cheat. Hex code lines within a section
 * are joined with `+` to match libretro's `retro_cheat_set` format.
 */
export function parseDuckStationChtFile(content: string): Array<CheatEntry> {
  const lines = content.split(/\r?\n/);
  const cheats: Array<CheatEntry> = [];

  let currentName: string | null = null;
  let currentCodes: Array<string> = [];

  const flush = () => {
    if (currentName !== null && currentCodes.length > 0) {
      cheats.push({
        index: cheats.length,
        description: currentName,
        code: currentCodes.join("+"),
        enabled: false,
      });
    }
    currentName = null;
    currentCodes = [];
  };

  // Matches hex code lines like "800C51AC 008C" or "A7038CCA 10402400"
  const hexCodePattern = /^[0-9A-Fa-f]{8}\s+[0-9A-Fa-f]+$/;
  // Matches metadata lines like "Type = Gameshark" or "Activation = EndFrame"
  const metadataPattern = /^(Type|Activation)\s*=/i;

  for (const line of lines) {
    const trimmed = line.trim();

    // Skip empty lines and comments
    if (trimmed === "" || trimmed.startsWith(";")) {
      continue;
    }

    // Section header: [Cheat Name]
    if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
      flush();
      currentName = trimmed.slice(1, -1);
      continue;
    }

    // Skip metadata lines
    if (metadataPattern.test(trimmed)) {
      continue;
    }

    // Hex code line
    if (currentName !== null && hexCodePattern.test(trimmed)) {
      currentCodes.push(trimmed);
    }
  }

  // Flush last section
  flush();

  return cheats;
}

// ---------------------------------------------------------------------------
// MiSTer .gg binary parser (pure function, no side effects — easy to test)
// ---------------------------------------------------------------------------

/**
 * A single raw code entry from a MiSTer .gg binary cheat file.
 * Each entry is 16 bytes: four little-endian uint32 values.
 */
export interface GgRawCode {
  /** 0 = no compare (unconditional write), 1 = compare before write */
  compareFlag: number;
  /** Memory address to patch */
  address: number;
  /** Value to compare against (only used when compareFlag is 1) */
  compareValue: number;
  /** Value to write at the address */
  replaceValue: number;
}

/**
 * Parse a MiSTer .gg binary cheat file into structured code entries.
 *
 * Format: each code is exactly 16 bytes (all uint32 little-endian):
 * ```
 * [0-3]   compareFlag   — 0x00000000 = no compare, 0x00000001 = compare
 * [4-7]   address       — memory address
 * [8-11]  compareValue  — value to compare against
 * [12-15] replaceValue  — value to write
 * ```
 *
 * Trailing bytes that don't form a complete 16-byte entry are ignored.
 */
export function parseGgBinary(buffer: Buffer): Array<GgRawCode> {
  const ENTRY_SIZE = 16;
  const entryCount = Math.floor(buffer.length / ENTRY_SIZE);
  const codes: Array<GgRawCode> = [];

  for (let i = 0; i < entryCount; i++) {
    const offset = i * ENTRY_SIZE;
    codes.push({
      compareFlag: buffer.readUInt32LE(offset),
      address: buffer.readUInt32LE(offset + 4),
      compareValue: buffer.readUInt32LE(offset + 8),
      replaceValue: buffer.readUInt32LE(offset + 12),
    });
  }

  return codes;
}

/**
 * Convert a MiSTer .gg raw code to PSX GameShark format.
 *
 * GameShark format: `PPAAAAAA VVVV`
 * - PP: prefix (30 = 8-bit write, 80 = 16-bit write, D0 = 16-bit conditional)
 * - AAAAAA: 24-bit address (PSX RAM base 0x80000000 is masked off)
 * - VVVV: 4-hex value
 *
 * When the compare flag is set, produces a two-line conditional code:
 * `D0AAAAAA CCCC+80AAAAAA VVVV`
 */
export function ggToGameShark(code: GgRawCode): string {
  // Mask off PSX RAM base address (0x80000000) to get the 24-bit offset
  const addr = code.address & 0x00_ff_ff_ff;
  const addrHex = addr.toString(16).toUpperCase().padStart(6, "0");
  const replaceHex = (code.replaceValue & 0xff_ff).toString(16).toUpperCase().padStart(4, "0");

  if (code.compareFlag !== 0) {
    // Conditional: compare + write
    const compareHex = (code.compareValue & 0xff_ff).toString(16).toUpperCase().padStart(4, "0");
    return `D0${addrHex} ${compareHex}+80${addrHex} ${replaceHex}`;
  }

  // Unconditional 16-bit write. The .gg binary format doesn't encode whether
  // the original code was an 8-bit or 16-bit write, so we always emit 80
  // (16-bit). This is safe because a 16-bit write of 0x00XX is equivalent to
  // writing XX to the target byte + 0x00 to the adjacent byte, which is the
  // correct behaviour for the vast majority of PSX GameShark codes.
  return `80${addrHex} ${replaceHex}`;
}

function isGgFile(fileName: string): boolean {
  return fileName.toLowerCase().endsWith(".gg");
}

// ---------------------------------------------------------------------------
// Code compatibility filtering
// ---------------------------------------------------------------------------

/**
 * Standard GameShark code format: `XXXXXXXX XXXX` (8 + 4 hex nybbles = 12 total).
 * Beetle PSX's `retro_cheat_set` only supports this format. DuckStation's extended
 * codes use 8-digit values (`XXXXXXXX XXXXXXXX`) which cause glitchy behaviour
 * when passed to Beetle.
 */
const STANDARD_GAMESHARK_LINE = /^[0-9A-Fa-f]{8}\s+[0-9A-Fa-f]{4}$/;

/**
 * Check whether a cheat's code lines are all in standard GameShark format
 * compatible with Beetle PSX's `retro_cheat_set` implementation.
 *
 * Codes with extended DuckStation prefixes (A7 32-bit patch, F4 advanced
 * conditional, 90 32-bit write, etc.) use 8-digit values that Beetle
 * can't parse, causing memory corruption and glitchy behaviour.
 */
export function isBeetleCompatible(code: string): boolean {
  const lines = code.split("+");
  return lines.every((line) => STANDARD_GAMESHARK_LINE.test(line.trim()));
}

// ---------------------------------------------------------------------------
// Serial formatting
// ---------------------------------------------------------------------------

/**
 * Format a raw CD-ROM serial (e.g. `SLUS00551` from core logs) into
 * the DuckStation chtdb filename format (`SLUS-00551`).
 *
 * If the serial already contains a hyphen in the right place, it's returned
 * uppercased. Non-matching strings are returned as-is.
 */
export function formatSerial(raw: string): string {
  const upper = raw.toUpperCase();
  // Already formatted: "SLUS-00551"
  if (/^[A-Z]{4}-\d{5}$/.test(upper)) {
    return upper;
  }
  // Raw from core log: "SLUS00551"
  const match = upper.match(/^([A-Z]{4})(\d{5})$/);
  if (match) {
    return `${match[1]}-${match[2]}`;
  }
  return raw;
}

/** Normalise a cheat code so copies of it compare equal (lowercase, strip whitespace). */
export function normalizeCheatCode(code: string): string {
  return code.toLowerCase().replaceAll(/\s+/g, "");
}

/**
 * Strip all parenthetical groups (region tags, cheat device names, etc.)
 * and normalise whitespace to produce a base game title for fuzzy matching.
 *
 * "Resident Evil - Director's Cut (USA, Europe) (Game Buster)"
 *   → "resident evil - director's cut"
 */
export function baseTitle(name: string): string {
  return name
    .replaceAll(/\([^)]*\)/g, "")
    .trim()
    .replaceAll(/\s+/g, " ")
    .toLowerCase();
}

/**
 * Check if a .cht filename matches a ROM name.
 *
 * Matching strategy (in priority order):
 * 1. Exact match (extension-stripped, case-insensitive)
 * 2. Base-title match — strip all parenthetical groups from both names
 *    and compare the core title. This handles differing region tags and
 *    cheat-device suffixes between ROM filenames and the libretro database.
 */
export function matchChtFilename(romNameNoExt: string, chtFilename: string): boolean {
  if (!chtFilename.toLowerCase().endsWith(".cht")) {
    return false;
  }
  const chtNameNoExt = chtFilename.slice(0, -4);

  // Exact match
  if (chtNameNoExt.toLowerCase() === romNameNoExt.toLowerCase()) {
    return true;
  }

  // Base-title fuzzy match
  return baseTitle(romNameNoExt) === baseTitle(chtNameNoExt);
}

// ---------------------------------------------------------------------------
// System ID mapping: our systemId → libretro-database cht/ folder name(s)
// ---------------------------------------------------------------------------

/**
 * Maps GameLord system IDs to the corresponding folder names in
 * libretro-database/cht/. Some systems have multiple possible folder names
 * due to regional naming differences in the database.
 */
const SYSTEM_CHT_FOLDERS: Record<string, Array<string>> = {
  nes: ["Nintendo - Nintendo Entertainment System"],
  snes: ["Nintendo - Super Nintendo Entertainment System"],
  genesis: ["Sega - Mega Drive - Genesis"],
  gb: ["Nintendo - Game Boy"],
  gbc: ["Nintendo - Game Boy Color"],
  gba: ["Nintendo - Game Boy Advance"],
  n64: ["Nintendo - Nintendo 64"],
  psx: ["Sony - PlayStation"],
  psp: ["Sony - PlayStation Portable"],
  nds: ["Nintendo - Nintendo DS"],
  saturn: ["Sega - Saturn"],
  arcade: ["FBNeo - Arcade Games"],
};

// ---------------------------------------------------------------------------
// gamehacking.org system mapping
// ---------------------------------------------------------------------------

/**
 * Maps GameLord system IDs to the system code used in gamehacking.org's
 * MiSTer cheat pack filenames (`mister_{code}_YYYYMMDD.zip`).
 *
 * PSX-only for now — expand to other systems as needed.
 */
const GAMEHACKING_SYSTEM_CODES: Record<string, string> = {
  psx: "psx",
};

const GAMEHACKING_BASE_URL = "https://gamehacking.org/mister";

// ---------------------------------------------------------------------------
// Download progress
// ---------------------------------------------------------------------------

export interface CheatDatabaseProgress {
  phase: "downloading" | "extracting" | "done" | "error";
  percent: number;
  error?: string;
}

// ---------------------------------------------------------------------------
// Metadata for tracking database freshness
// ---------------------------------------------------------------------------

interface CheatDatabaseMetadata {
  lastDownloaded: number; // ms since epoch
  /** Timestamp of last chtdb download (undefined = never downloaded). */
  chtdbLastDownloaded?: number;
  /** Timestamp of last gamehacking.org download (undefined = never downloaded). */
  gamehackingLastDownloaded?: number;
}

const STALE_THRESHOLD_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

// ---------------------------------------------------------------------------
// CheatDatabaseService
// ---------------------------------------------------------------------------

/** The folder in `<userData>/cheats/` that lookups read for each source. */
const LIVE_FOLDERS = {
  libretro: "cht",
  chtdb: "chtdb",
  gamehacking: "gamehacking",
} satisfies Record<CheatSource, string>;

const CHEAT_SOURCES = Object.keys(LIVE_FOLDERS) as Array<CheatSource>;

/** Matches a refresh's work folder, which is named `.refresh-<source>-<random>`. */
const WORK_FOLDER_PATTERN = new RegExp(`^\\.refresh-(${CHEAT_SOURCES.join("|")})-`);

/** Archives that versions before work folders left behind when they quit mid-refresh. */
const LEGACY_ARCHIVES = new Set(["libretro-database.tar.gz", "chtdb.tar.gz"]);

/** Give up on a download when no data arrives for this long. */
const DOWNLOAD_IDLE_TIMEOUT_MS = 30_000;

/**
 * Downloads and manages cheat databases:
 * - **libretro-database** — filename-matched .cht files for all systems
 * - **DuckStation chtdb** — serial-matched .cht files for PSX (GameShark format)
 * - **gamehacking.org** — one .zip of .gg files per PSX game, read on lookup
 *
 * Each source has its own live folder under `<userData>/cheats/`. A refresh
 * builds the new copy in a work folder next to it and then swaps the two, so
 * lookups always see one complete copy. The heavy file work runs in separate
 * low-priority processes because a refresh starts when a game is launched.
 */
export class CheatDatabaseService extends EventEmitter {
  private cheatsDir: string;
  private metadataPath: string;
  private refresh: Promise<void> | null = null;
  /** Paths being deleted, or waiting for it. */
  private discarded = new Set<string>();
  private discarding: Promise<void> = Promise.resolve();
  private abortController = new AbortController();

  constructor() {
    super();
    this.cheatsDir = path.join(app.getPath("userData"), "cheats");
    this.metadataPath = path.join(this.cheatsDir, "metadata.json");
  }

  /**
   * Download any cheat database that is missing or stale. Never rejects,
   * because cheats are optional. Calls made during a refresh share it.
   */
  ensureDatabase(): Promise<void> {
    this.refresh ??= this.refreshStaleSources().finally(() => {
      this.refresh = null;
    });
    return this.refresh;
  }

  /**
   * Stop all background work, for quitting. The live cheats stay as they are,
   * and the next session clears what was left unfinished.
   */
  dispose(): void {
    this.abortController.abort();
  }

  private async refreshStaleSources(): Promise<void> {
    const { signal } = this.abortController;
    if (signal.aborted) {
      return;
    }

    this.recoverInterruptedRefreshes();

    const staleSources = CHEAT_SOURCES.filter((source) => !this.isDatabaseFresh(source));
    if (staleSources.length === 0) {
      return;
    }

    this.emitProgress("downloading", 0);
    const results = await Promise.allSettled(
      staleSources.map((source) => this.refreshSource(source)),
    );
    if (signal.aborted) {
      return;
    }

    const errors: Array<string> = [];
    for (const [i, result] of results.entries()) {
      if (result.status === "rejected") {
        const { reason } = result;
        errors.push(reason instanceof Error ? reason.message : String(reason));
        libraryLog.warn(`Cheat database refresh failed (${staleSources[i]}):`, reason);
      }
    }
    if (errors.length > 0) {
      this.emitProgress("error", 0, errors.join("; "));
    } else {
      this.emitProgress("done", 100);
    }
  }

  /** Build a source's new copy in a work folder, then make it live. */
  private async refreshSource(source: CheatSource): Promise<void> {
    await fs.promises.mkdir(this.cheatsDir, { recursive: true });
    const workDir = await fs.promises.mkdtemp(path.join(this.cheatsDir, `.refresh-${source}-`));

    try {
      const stagedDir = path.join(workDir, "staged");
      await fs.promises.mkdir(stagedDir);

      switch (source) {
        case "libretro":
          await this.stageLibretroDatabase(workDir, stagedDir);
          break;
        case "chtdb":
          await this.stageChtdb(workDir, stagedDir);
          break;
        case "gamehacking":
          await this.stageGamehacking(workDir, stagedDir);
          break;
      }

      if ((await fs.promises.readdir(stagedDir)).length === 0) {
        throw new Error(`The ${source} download contained no cheats`);
      }
      this.abortController.signal.throwIfAborted();
      this.makeLive(source, workDir);
    } finally {
      this.discard(workDir);
    }
  }

  /**
   * Swap a staged copy in for the live one. Both renames run in one synchronous
   * step so that no lookup can run between them.
   */
  private makeLive(source: CheatSource, workDir: string): void {
    const liveDir = path.join(this.cheatsDir, LIVE_FOLDERS[source]);
    const previousDir = path.join(workDir, "previous");
    const hadPrevious = fs.existsSync(liveDir);

    if (hadPrevious) {
      fs.renameSync(liveDir, previousDir);
    }
    try {
      fs.renameSync(path.join(workDir, "staged"), liveDir);
    } catch (error) {
      if (hadPrevious) {
        fs.renameSync(previousDir, liveDir);
      }
      throw error;
    }

    this.markDownloaded(source);
  }

  /** Restore or clear what a session that ended mid-refresh left behind. */
  private recoverInterruptedRefreshes(): void {
    let entries: Array<string>;
    try {
      entries = fs.readdirSync(this.cheatsDir);
    } catch {
      return; // Nothing downloaded yet
    }

    for (const entry of entries) {
      const entryPath = path.join(this.cheatsDir, entry);
      const source = entry.match(WORK_FOLDER_PATTERN)?.[1] as CheatSource | undefined;

      if (source) {
        // Only possible if the session ended between the two renames of a swap
        const liveDir = path.join(this.cheatsDir, LIVE_FOLDERS[source]);
        const previousDir = path.join(entryPath, "previous");
        if (!fs.existsSync(liveDir) && fs.existsSync(previousDir)) {
          try {
            fs.renameSync(previousDir, liveDir);
          } catch (error) {
            libraryLog.warn(`Could not restore the ${source} cheats:`, error);
            continue; // Don't delete the only copy
          }
        }
      }

      if (source || LEGACY_ARCHIVES.has(entry)) {
        this.discard(entryPath);
      }
    }
  }

  /**
   * Delete a path in the background, one at a time. The first refresh after an
   * upgrade discards hundreds of thousands of files.
   */
  private discard(target: string): void {
    if (this.discarded.has(target)) {
      return;
    }
    this.discarded.add(target);
    this.discarding = this.discarding.then(async () => {
      const { signal } = this.abortController;
      if (signal.aborted) {
        return;
      }
      try {
        if (process.platform === "win32") {
          await fs.promises.rm(target, { recursive: true, force: true });
        } else {
          await runInBackground("rm", ["-rf", target], signal);
        }
      } catch (error) {
        if (!signal.aborted) {
          libraryLog.warn(`Could not delete old cheat files at ${target}:`, error);
        }
      } finally {
        this.discarded.delete(target);
      }
    });
  }

  /**
   * Get cheats for a specific game, merging all databases.
   *
   * Merge priority: chtdb > gamehacking > libretro.
   *
   * @param coreId - The libretro core identifier (e.g. "mednafen_psx_hw",
   *   "swanstation"). When set to "swanstation", chtdb cheats are included
   *   unfiltered. For all other cores, chtdb is skipped because its extended
   *   code types (A7, F4, 90, etc.) cause glitchy behaviour.
   */
  getCheatsForGame(
    systemId: string,
    romFilename: string,
    serial?: string,
    coreId?: string,
  ): Array<CheatEntry> {
    // Chtdb cheats are only safe with SwanStation's cheat engine (DuckStation
    // fork) — even "standard format" codes use DuckStation-specific activation
    // semantics that cause incorrect behaviour on Beetle PSX / PCSX ReARMed.
    const useChtdb = serial && coreId === "swanstation";
    const chtdbCheats = useChtdb ? this.getCheatsFromChtdb(serial) : [];

    // gamehacking.org cheats — matched by serial or title, standard GameShark format
    const ghCheats = this.getCheatsFromGamehacking(systemId, romFilename, serial);

    // Filename-matched libretro cheats (works with all cores)
    const libreCheats = this.getCheatsFromLibretro(systemId, romFilename);

    // Merge: chtdb first (serial-matched DuckStation format), then
    // gamehacking (serial/title-matched GameShark), then libretro.
    return this.mergeCheats(this.mergeCheats(chtdbCheats, ghCheats), libreCheats);
  }

  /** Look up cheats from the libretro-database by filename matching. */
  private getCheatsFromLibretro(systemId: string, romFilename: string): Array<CheatEntry> {
    const romNameNoExt = path.basename(romFilename, path.extname(romFilename));
    const folders = SYSTEM_CHT_FOLDERS[systemId];

    if (!folders) {
      return [];
    }

    const allCheats: Array<CheatEntry> = [];

    for (const folder of folders) {
      const systemDir = path.join(this.cheatsDir, "cht", folder);
      if (!fs.existsSync(systemDir)) {
        continue;
      }

      let entries: Array<string>;
      try {
        entries = fs.readdirSync(systemDir);
      } catch {
        continue;
      }

      for (const entry of entries) {
        if (matchChtFilename(romNameNoExt, entry)) {
          const chtPath = path.join(systemDir, entry);
          try {
            const content = fs.readFileSync(chtPath, "utf8");
            const cheats = parseChtFile(content);
            for (const cheat of cheats) {
              allCheats.push({
                ...cheat,
                index: allCheats.length,
                source: "libretro" as CheatSource,
              });
            }
          } catch {
            // Skip unreadable files
          }
        }
      }
    }

    return allCheats;
  }

  /** Look up cheats from DuckStation chtdb by CD-ROM serial. */
  private getCheatsFromChtdb(serial: string): Array<CheatEntry> {
    const formatted = formatSerial(serial);
    const chtPath = path.join(this.cheatsDir, "chtdb", `${formatted}.cht`);

    if (!fs.existsSync(chtPath)) {
      return [];
    }

    try {
      const content = fs.readFileSync(chtPath, "utf8");
      const cheats = parseDuckStationChtFile(content);
      return cheats.map((cheat, i) => ({
        ...cheat,
        index: i,
        source: "chtdb" as CheatSource,
      }));
    } catch {
      return [];
    }
  }

  /**
   * Look up cheats from gamehacking.org's MiSTer cheat packs.
   *
   * Matching strategy (in priority order):
   * 1. Serial match — pack name matches the formatted serial (e.g. "SLUS-00551")
   * 2. Title match — base title of pack name matches base title of ROM filename
   */
  private getCheatsFromGamehacking(
    systemId: string,
    romFilename: string,
    serial?: string,
  ): Array<CheatEntry> {
    const systemCode = GAMEHACKING_SYSTEM_CODES[systemId];
    if (!systemCode) {
      return [];
    }

    const systemDir = path.join(this.cheatsDir, "gamehacking", systemCode);
    if (!fs.existsSync(systemDir)) {
      return [];
    }

    const packs = this.listGamehackingPacks(systemDir);
    const romNameNoExt = path.basename(romFilename, path.extname(romFilename));
    const formattedSerial = serial ? formatSerial(serial) : undefined;
    const romBase = baseTitle(romNameNoExt);

    let match: string | undefined;

    for (const [name, packPath] of packs) {
      // Serial match (highest priority)
      if (formattedSerial && name.toUpperCase() === formattedSerial) {
        match = packPath;
        break;
      }

      // Title match
      if (baseTitle(name) === romBase) {
        match = packPath;
        // Don't break — a serial match could still come
      }
    }

    return match ? this.readGamehackingPack(match) : [];
  }

  /**
   * List a system's cheat packs as [game name, path], sorted by name.
   *
   * A pack is a `<game>.zip`. Copies downloaded by older versions hold extracted
   * `<game>/` folders instead, and both if extraction was cut short. The zip
   * wins then, because the folder may be incomplete.
   */
  private listGamehackingPacks(systemDir: string): Array<[string, string]> {
    let entries: Array<fs.Dirent>;
    try {
      entries = fs.readdirSync(systemDir, { withFileTypes: true });
    } catch {
      return [];
    }

    const packs = new Map<string, string>();
    for (const entry of entries) {
      const entryPath = path.join(systemDir, entry.name);
      if (entry.name.toLowerCase().endsWith(".zip")) {
        packs.set(entry.name.slice(0, -4), entryPath);
      } else if (entry.isDirectory() && !packs.has(entry.name)) {
        packs.set(entry.name, entryPath);
      }
    }
    return [...packs].sort(([a], [b]) => (a < b ? -1 : 1));
  }

  /**
   * Convert a pack's .gg files to CheatEntry items. Each .gg file becomes one
   * CheatEntry with the filename stem as description and all codes joined with `+`.
   */
  private readGamehackingPack(packPath: string): Array<CheatEntry> {
    let files: Array<{ data: Buffer; fileName: string }>;
    try {
      files = packPath.toLowerCase().endsWith(".zip")
        ? this.readZippedPack(packPath)
        : this.readExtractedPack(packPath);
    } catch {
      return []; // Unreadable or corrupt pack
    }

    const cheats: Array<CheatEntry> = [];

    for (const { data, fileName } of files) {
      const rawCodes = parseGgBinary(data);
      if (rawCodes.length === 0) {
        continue;
      }

      cheats.push({
        index: cheats.length,
        description: path.basename(fileName, ".gg"),
        code: rawCodes.map(ggToGameShark).join("+"),
        enabled: false,
        source: "gamehacking" as CheatSource,
      });
    }

    return cheats;
  }

  /**
   * Read a zipped pack in the same order as an extracted one. Older versions saved
   * enabled cheats by position, so converting those needs the order they were saved
   * in. That means copying what `unzip` did to names on macOS and Windows: drop
   * control characters, and keep only the last of the names that differ just in case.
   */
  private readZippedPack(zipPath: string): Array<{ data: Buffer; fileName: string }> {
    const files = new Map<string, { data: Buffer; fileName: string }>();
    for (const { data, fileName: rawName } of readFilesFromZip(fs.readFileSync(zipPath))) {
      const fileName = rawName.replaceAll(/\p{Cc}/gu, "");
      if (isGgFile(fileName)) {
        files.set(fileName.toLowerCase(), { data, fileName });
      }
    }
    return [...files.values()].sort((a, b) => (a.fileName < b.fileName ? -1 : 1));
  }

  private readExtractedPack(dirPath: string): Array<{ data: Buffer; fileName: string }> {
    return fs
      .readdirSync(dirPath)
      .filter(isGgFile)
      .map((fileName) => ({ data: fs.readFileSync(path.join(dirPath, fileName)), fileName }));
  }

  /**
   * Merge cheats from two sources, deduplicating by normalised code string.
   * Primary cheats take priority (they appear first and block secondary duplicates).
   */
  private mergeCheats(primary: Array<CheatEntry>, secondary: Array<CheatEntry>): Array<CheatEntry> {
    if (primary.length === 0) {
      return secondary;
    }
    if (secondary.length === 0) {
      return primary;
    }

    // Build a set of normalised codes from the primary source
    const seenCodes = new Set<string>();
    for (const cheat of primary) {
      seenCodes.add(normalizeCheatCode(cheat.code));
    }

    const merged = [...primary];
    for (const cheat of secondary) {
      const norm = normalizeCheatCode(cheat.code);
      if (!seenCodes.has(norm)) {
        seenCodes.add(norm);
        merged.push({ ...cheat, index: merged.length });
      }
    }

    return merged;
  }

  /** Whether at least one database has been downloaded (may be stale). */
  isDatabasePresent(): boolean {
    return fs.existsSync(this.metadataPath);
  }

  /** Whether the database is currently being downloaded. */
  isDownloading(): boolean {
    return this.refresh !== null;
  }

  /** Whether a specific database source has been downloaded and is not stale. */
  private isDatabaseFresh(source: CheatSource): boolean {
    if (!fs.existsSync(this.metadataPath)) {
      return false;
    }

    try {
      const raw = fs.readFileSync(this.metadataPath, "utf8");
      const metadata: CheatDatabaseMetadata = JSON.parse(raw);
      const timestampMap: Record<string, number | undefined> = {
        libretro: metadata.lastDownloaded,
        chtdb: metadata.chtdbLastDownloaded,
        gamehacking: metadata.gamehackingLastDownloaded,
      };
      const timestamp = timestampMap[source];
      if (!timestamp) {
        return false;
      }
      return Date.now() - timestamp < STALE_THRESHOLD_MS;
    } catch {
      return false;
    }
  }

  /** Read current metadata from disk, or return a fresh object. */
  private readMetadata(): CheatDatabaseMetadata {
    if (fs.existsSync(this.metadataPath)) {
      try {
        return JSON.parse(fs.readFileSync(this.metadataPath, "utf8")) as CheatDatabaseMetadata;
      } catch {
        // Corrupt — start fresh
      }
    }
    return { lastDownloaded: 0 };
  }

  /** Record that a source's live copy is new. */
  private markDownloaded(source: CheatSource): void {
    const metadata = this.readMetadata();
    const now = Date.now();
    switch (source) {
      case "libretro":
        metadata.lastDownloaded = now;
        break;
      case "chtdb":
        metadata.chtdbLastDownloaded = now;
        break;
      case "gamehacking":
        metadata.gamehackingLastDownloaded = now;
        break;
    }

    const tempPath = `${this.metadataPath}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(metadata, null, 2));
    fs.renameSync(tempPath, this.metadataPath);
  }

  /** Stage the cht/ folder of the libretro-database archive. */
  private async stageLibretroDatabase(workDir: string, stagedDir: string): Promise<void> {
    const tarballPath = path.join(workDir, "libretro-database.tar.gz");
    await this.downloadFile(
      "https://github.com/libretro/libretro-database/archive/refs/heads/master.tar.gz",
      tarballPath,
      // Other sources are much smaller, so only this one reports progress
      (percent) => this.emitProgress("downloading", percent),
    );

    this.emitProgress("extracting", 85);
    await this.extractTarball(tarballPath, stagedDir, "*/cht/*");
  }

  /** Stage the cheats/ folder of the DuckStation chtdb archive ("SLUS-00551.cht" etc.). */
  private async stageChtdb(workDir: string, stagedDir: string): Promise<void> {
    const tarballPath = path.join(workDir, "chtdb.tar.gz");
    await this.downloadFile(
      "https://github.com/duckstation/chtdb/archive/refs/heads/master.tar.gz",
      tarballPath,
    );
    await this.extractTarball(tarballPath, stagedDir, "*/cheats/*");
  }

  /**
   * Stage gamehacking.org's MiSTer cheat packs for all configured systems.
   *
   * Each system has one timestamped archive (mister_psx_YYYYMMDD.zip) that holds
   * a .zip per game. Those stay zipped: extracted, the PSX packs are more than
   * 450,000 files, and a lookup only ever needs one game's.
   */
  private async stageGamehacking(workDir: string, stagedDir: string): Promise<void> {
    const listPath = path.join(workDir, "index.html");
    await this.downloadFile(`${GAMEHACKING_BASE_URL}/?script=fetchcheats`, listPath);
    const listing = await fs.promises.readFile(listPath, "utf8");

    for (const systemCode of Object.values(GAMEHACKING_SYSTEM_CODES)) {
      const zipFilename = listing.match(new RegExp(`mister_${systemCode}_\\d{8}\\.zip`))?.[0];
      if (!zipFilename) {
        throw new Error(`gamehacking.org lists no cheat pack for ${systemCode}`);
      }

      const zipPath = path.join(workDir, zipFilename);
      await this.downloadFile(`${GAMEHACKING_BASE_URL}/${zipFilename}?script=fetchcheats`, zipPath);
      await runInBackground(
        "unzip",
        ["-o", "-q", zipPath, "-d", path.join(stagedDir, systemCode)],
        this.abortController.signal,
      );
    }
  }

  /** Download a file, reporting whole-percent progress up to 85. */
  private async downloadFile(
    url: string,
    dest: string,
    onProgress?: (percent: number) => void,
  ): Promise<void> {
    const response = await this.openDownload(url);
    const totalBytes = Number.parseInt(response.headers["content-length"] || "0", 10);
    let downloadedBytes = 0;
    let lastPercent = 0;

    await pipeline(
      response,
      async function* (chunks: AsyncIterable<Buffer>) {
        for await (const chunk of chunks) {
          downloadedBytes += chunk.length;
          const percent = totalBytes > 0 ? Math.round((downloadedBytes / totalBytes) * 85) : 0;
          if (percent > lastPercent) {
            lastPercent = percent;
            onProgress?.(percent);
          }
          yield chunk;
        }
      },
      fs.createWriteStream(dest),
      { signal: this.abortController.signal },
    );
  }

  /** Request a URL, following redirects, and resolve with the 200 response. */
  private openDownload(url: string, redirectCount = 0): Promise<IncomingMessage> {
    return new Promise((resolve, reject) => {
      let activeResponse: IncomingMessage | undefined;

      const request = https.get(url, { signal: this.abortController.signal }, (response) => {
        const { statusCode = 0, headers } = response;

        if (statusCode >= 300 && statusCode < 400) {
          response.destroy();
          if (!headers.location) {
            reject(new Error("Redirect without Location header"));
          } else if (redirectCount >= 5) {
            reject(new Error("Too many redirects downloading cheat database"));
          } else {
            const target = new URL(headers.location, url).href;
            resolve(this.openDownload(target, redirectCount + 1));
          }
          return;
        }

        if (statusCode !== 200) {
          response.destroy();
          reject(new Error(`HTTP ${statusCode} downloading cheat database`));
          return;
        }

        activeResponse = response;
        resolve(response);
      });

      request.on("error", reject);
      request.setTimeout(DOWNLOAD_IDLE_TIMEOUT_MS, () => {
        (activeResponse ?? request).destroy(new Error("Cheat database download timed out"));
      });
    });
  }

  /**
   * Extract the files matching a pattern from a GitHub archive, without the
   * repository and folder names in front of them. Uses the system `tar` to avoid
   * adding a dependency. GNU tar (Linux) and bsdtar (macOS, Windows) take
   * patterns differently.
   */
  private async extractTarball(
    tarballPath: string,
    destDir: string,
    pattern: string,
  ): Promise<void> {
    const patternArgs =
      process.platform === "linux" ? ["--wildcards", pattern] : [`--include=${pattern}`];
    await runInBackground(
      "tar",
      ["-xzf", tarballPath, "-C", destDir, "--strip-components=2", ...patternArgs],
      this.abortController.signal,
    );
  }

  private emitProgress(
    phase: CheatDatabaseProgress["phase"],
    percent: number,
    error?: string,
  ): void {
    const progress: CheatDatabaseProgress = { phase, percent, error };
    this.emit("progress", progress);
  }
}
