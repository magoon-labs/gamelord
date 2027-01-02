import { EventEmitter } from "node:events";
import { promises as fs } from "node:fs";
import * as fsSync from "node:fs";
import path from "node:path";
import https from "node:https";
import { app } from "electron";

/**
 * Persistent HTTPS agent with keep-alive for artwork image downloads.
 * Reuses TCP+TLS connections across sequential downloads, saving ~200-400ms per request.
 */
const downloadAgent = new https.Agent({
  keepAlive: true,
  maxSockets: 4,
  keepAliveMsecs: 30_000,
});
import { artworkLog } from "../logger";
import { LibraryService } from "./LibraryService";
import {
  ScreenScraperClient,
  ScreenScraperError,
  type ScreenScraperErrorCode,
} from "./ScreenScraperClient";
import {
  ArtworkConfig,
  ArtworkErrorCode,
  ArtworkProgress,
  ArtworkSyncStatus,
  ScreenScraperCredentials,
  ScreenScraperGameInfo,
} from "../../types/artwork";
import { readImageDimensions } from "../utils/readImageDimensions";
import { Game, getRegionalSystemName } from "../../types/library";
import {
  METADATA_FIELDS_VERSION,
  missingFieldUpdates,
  needsMetadataBackfill,
} from "./metadataBackfill";

/**
 * Maximum width for downloaded artwork images (in pixels).
 * ScreenScraper supports `maxwidth` as a URL parameter to serve pre-resized images,
 * reducing download size by 2-3x without visible quality loss on game cards.
 * 640px is generous for card thumbnails while staying well under full-resolution originals.
 */
const ARTWORK_MAX_WIDTH = 640;

/** Retry artworkNotFound games after 7 days in case the failure was transient. */
const ARTWORK_NOT_FOUND_RETRY_MS = 7 * 24 * 60 * 60 * 1000;

/** Minimum delay between API requests in milliseconds. */
export const RATE_LIMIT_DELAY_MS = 1100;

/**
 * Maximum artwork image downloads in flight during a batch sync. Downloads
 * overlap the next game's rate-limited API query; the bound keeps a slow CDN
 * from piling up unbounded work.
 */
export const MAX_CONCURRENT_DOWNLOADS = 2;

/** Backoff delay after a rate limit (429) response. */
const RATE_LIMIT_BACKOFF_MS = 10_000;

/** Failures that every other game would hit too, so a sync stops at the first one. */
const FATAL_ERROR_CODES = new Set<ScreenScraperErrorCode | undefined>([
  "app-rejected",
  "auth-failed",
  "config-error",
  "quota-exceeded",
]);

/** Failures that may pass, so a sync stops only when several games in a row hit them. */
const TRANSIENT_ERROR_CODES = new Set<ScreenScraperErrorCode | undefined>([
  "network-error",
  "rate-limited",
  "service-unavailable",
  "timeout",
]);

/** How many games in a row may fail with a transient error before a sync gives up. */
const MAX_CONSECUTIVE_FAILURES = 3;

/**
 * Most games the metadata backfill looks up per launch. ScreenScraper allows
 * registered users about 20,000 requests a day, so this leaves about 99% of them
 * for syncs the user starts, even after several launches. At one request per
 * RATE_LIMIT_DELAY_MS it takes under four minutes, and a library of 1,000 games
 * is done after five launches.
 */
export const MAX_BACKFILL_LOOKUPS_PER_LAUNCH = 200;

/** Lookups in a row that may fail before the metadata backfill gives up until the next launch. */
export const MAX_BACKFILL_FAILURES_IN_A_ROW = 3;

/** How many backfilled games to collect before writing the library to disk. */
const BACKFILL_FLUSH_INTERVAL = 10;

/**
 * Statuses that mean a ScreenScraper limit was reached: 429 (too many requests
 * per minute), 430 (daily limit) and 431 (daily limit of unrecognized ROMs).
 */
const LIMIT_STATUS_CODES = new Set([429, 430, 431]);

/** Timeout for image downloads in milliseconds (30 seconds). */
const DOWNLOAD_TIMEOUT_MS = 30_000;

/**
 * Orchestrates the artwork and metadata pipeline:
 * hash ROMs → query ScreenScraper → download images → update library.
 *
 * Extends EventEmitter to report progress to the renderer via IPC forwarding.
 * Emits: 'progress' (ArtworkProgress), 'syncComplete' (ArtworkSyncStatus),
 * 'gameUpdated' ({ gameId, updates }) when the metadata backfill fills in a game
 */
export class ArtworkService extends EventEmitter {
  private libraryService: LibraryService;
  private artworkDirectory: string;
  private configPath: string;
  private config: ArtworkConfig = {};
  private cancelled = false;
  private syncing = false;
  /** Single-game syncs in progress. These don't set `syncing`. */
  private singleSyncs = 0;
  private gameplayActive = false;
  /** When the latest API request was sent, or is due to be sent. */
  private lastRequestTime = 0;
  private configLoaded: Promise<void>;
  /** Game IDs queued while a sync batch was already running. Drained after each batch. */
  private pendingGameIds = new Set<string>();

  constructor(libraryService: LibraryService) {
    super();
    this.libraryService = libraryService;
    const userData = app.getPath("userData");
    this.artworkDirectory = path.join(userData, "artwork");
    this.configPath = path.join(userData, "artwork-config.json");
    this.configLoaded = this.loadConfig();

    // Backfill aspect ratios for games that have cover art but no stored ratio
    void this.backfillAspectRatios();
    // Fill in metadata that previously synced games are missing
    this.backfillMetadata().catch((error: unknown) => {
      artworkLog.error("Metadata backfill failed:", error);
    });
  }

  /**
   * Scans all games with cover art but no `coverArtAspectRatio` and computes
   * the ratio from the cached image file. Runs once on startup to fix legacy
   * games that were synced before aspect ratio tracking was added.
   */
  private async backfillAspectRatios(): Promise<void> {
    const games = this.libraryService.getGames();
    // Also re-check games clamped at the old boundaries (0.5 or 1.2) — they
    // may have been truncated by a tighter clamp range.
    const needsBackfill = games.filter(
      (g) =>
        g.coverArt &&
        (g.coverArtAspectRatio === undefined ||
          g.coverArtAspectRatio === 0.5 ||
          g.coverArtAspectRatio === 1.2),
    );

    if (needsBackfill.length === 0) {
      return;
    }

    artworkLog.info(`Backfilling aspect ratios for ${needsBackfill.length} game(s)`);

    for (const game of needsBackfill) {
      try {
        // Resolve artwork:// URL to filesystem path
        const filename = (game.coverArt ?? "").replace("artwork://", "");
        const filePath = path.join(this.artworkDirectory, filename);

        const dimensions = await readImageDimensions(filePath);
        if (dimensions) {
          const rawRatio = dimensions.width / dimensions.height;
          const coverArtAspectRatio = Math.max(0.4, Math.min(1.8, rawRatio));
          await this.libraryService.updateGame(game.id, { coverArtAspectRatio });
        }
      } catch (error) {
        artworkLog.error(
          `Failed to backfill aspect ratio for ${game.title}:`,
          error instanceof Error ? error.message : error,
        );
      }
    }
  }

  /**
   * Fill in metadata that previously synced games are missing, such as fields
   * added after their sync. Looks games up by hash, never downloads artwork, and
   * never replaces a value the game already has.
   *
   * Runs in the background at startup, for at most MAX_BACKFILL_LOOKUPS_PER_LAUNCH
   * games. Waits while a sync or a game is running. Stops at a ScreenScraper limit
   * or an outage; games that weren't answered are tried again on a later launch.
   */
  private async backfillMetadata(): Promise<void> {
    // Wait for both config and library to load before checking games
    await this.configLoaded;
    await this.libraryService.whenReady();

    try {
      this.createClient();
    } catch {
      return; // No credentials — skip silently
    }

    const candidates = this.libraryService.getGames().filter(needsMetadataBackfill);
    if (candidates.length === 0) {
      return;
    }

    const batch = candidates.slice(0, MAX_BACKFILL_LOOKUPS_PER_LAUNCH);
    artworkLog.info(
      `Checking ${batch.length} of ${candidates.length} game(s) with missing metadata`,
    );

    let unsaved = 0;
    let failuresInARow = 0;

    for (const { id } of batch) {
      // A sync or a game can start while this waits for its turn to send a request
      do {
        await this.waitUntilIdle();
        await this.waitForRateLimit();
      } while (this.isBusy());

      // Removed, or filled in by a sync, since the batch was chosen
      const game = this.libraryService.getGame(id);
      if (!game || !needsMetadataBackfill(game)) {
        continue;
      }

      try {
        // Created per lookup so that changed or removed credentials take effect
        const gameInfo = await this.createClient().fetchByHash(game.romHashes.md5, game.systemId, {
          throwOnUnmatchedLimit: true,
        });
        failuresInARow = 0;
        this.applyBackfill(id, gameInfo);
        unsaved++;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (this.isBackfillBlocked(error)) {
          artworkLog.warn(`Metadata backfill stopped until the next launch: ${message}`);
          break;
        }
        artworkLog.warn(`Metadata backfill failed for "${game.title}": ${message}`);
        // An unreadable answer is about this game, not about ScreenScraper being down
        if (!(error instanceof ScreenScraperError && error.errorCode === "parse-error")) {
          failuresInARow++;
        }
        if (failuresInARow >= MAX_BACKFILL_FAILURES_IN_A_ROW) {
          artworkLog.warn("Metadata backfill stopped until the next launch: too many failures");
          break;
        }
      }

      if (unsaved >= BACKFILL_FLUSH_INTERVAL && !this.gameplayActive) {
        unsaved = 0;
        await this.libraryService.flushSave();
      }
    }

    // Don't write the library to disk while a game is running
    await this.waitUntilIdle();
    await this.libraryService.flushSave();
    artworkLog.info("Metadata backfill finished");
  }

  /** Save what a lookup found, or only that it was answered if it found nothing new. */
  private applyBackfill(gameId: string, gameInfo: ScreenScraperGameInfo | null): void {
    // Re-read the game: a sync may have updated it while the lookup was in flight
    const game = this.libraryService.getGame(gameId);
    if (!game) {
      return;
    }
    const updates = gameInfo ? missingFieldUpdates(game, gameInfo) : {};
    this.libraryService.updateGameBatched(gameId, {
      ...updates,
      metadataCheckedVersion: METADATA_FIELDS_VERSION,
    });
    if (Object.keys(updates).length > 0) {
      this.emit("gameUpdated", { gameId, updates });
    }
  }

  /** Whether an error means every further lookup would fail too. */
  private isBackfillBlocked(error: unknown): boolean {
    return (
      error instanceof ScreenScraperError &&
      (FATAL_ERROR_CODES.has(error.errorCode) ||
        error.errorCode === "service-unavailable" ||
        LIMIT_STATUS_CODES.has(error.statusCode))
    );
  }

  /** Whether the metadata backfill should give way to a sync or a running game. */
  private isBusy(): boolean {
    return this.syncing || this.singleSyncs > 0 || this.gameplayActive;
  }

  private async waitUntilIdle(): Promise<void> {
    while (this.isBusy()) {
      await new Promise<void>((resolve) => this.once("idle", resolve));
    }
  }

  /** Wake the metadata backfill if nothing it gives way to is still running. */
  private notifyIfIdle(): void {
    if (!this.isBusy()) {
      this.emit("idle");
    }
  }

  /** Returns the artwork directory path, creating it if needed. */
  getArtworkDirectory(): string {
    if (!fsSync.existsSync(this.artworkDirectory)) {
      fsSync.mkdirSync(this.artworkDirectory, { recursive: true });
    }
    return this.artworkDirectory;
  }

  /**
   * Validate credentials against ScreenScraper before storing them.
   * Makes a lightweight API call to check if the credentials are accepted.
   */
  async validateCredentials(
    userId: string,
    userPassword: string,
  ): Promise<{ valid: boolean; error?: string; errorCode?: ArtworkErrorCode }> {
    const credentials: ScreenScraperCredentials = {
      devId: process.env.SCREENSCRAPER_DEV_ID ?? "",
      devPassword: process.env.SCREENSCRAPER_DEV_PASSWORD ?? "",
      userId,
      userPassword,
    };

    const client = new ScreenScraperClient(credentials);

    try {
      await client.validateCredentials();
      return { valid: true };
    } catch (error) {
      if (error instanceof ScreenScraperError) {
        return {
          valid: false,
          error: error.message,
          errorCode: error.errorCode as ArtworkErrorCode,
        };
      }
      return {
        valid: false,
        error: error instanceof Error ? error.message : "Unknown error validating credentials.",
      };
    }
  }

  /**
   * Store ScreenScraper user credentials to disk.
   * Credentials are validated before saving — call validateCredentials() first
   * if you want to check them, or use this directly to persist already-validated creds.
   */
  async setCredentials(userId: string, userPassword: string): Promise<void> {
    this.config.screenscraper = { userId, userPassword };
    await this.saveConfig();
  }

  /** Check whether user credentials are configured. */
  hasCredentials(): boolean {
    return !!(this.config.screenscraper?.userId && this.config.screenscraper?.userPassword);
  }

  /** Whether this build has the developer credentials that every ScreenScraper request needs. */
  canSync(): boolean {
    return !!(process.env.SCREENSCRAPER_DEV_ID && process.env.SCREENSCRAPER_DEV_PASSWORD);
  }

  /** Remove stored credentials. */
  async clearCredentials(): Promise<void> {
    delete this.config.screenscraper;
    await this.saveConfig();
  }

  /** Whether the user has permanently dismissed the credential setup prompt. */
  isCredentialPromptDismissed(): boolean {
    return this.config.credentialPromptDismissed === true;
  }

  /** Persist the user's choice to never be prompted for credentials again. */
  async dismissCredentialPrompt(): Promise<void> {
    this.config.credentialPromptDismissed = true;
    await this.saveConfig();
  }

  /**
   * Run the full artwork pipeline for a single game.
   * Returns true if artwork was found and downloaded.
   * Throws ScreenScraperError with errorCode 'auth-failed' if credentials are invalid.
   */
  async syncGame(gameId: string, force = false): Promise<boolean> {
    const game = this.libraryService.getGame(gameId);
    if (!game) {
      return false;
    }

    if (game.coverArt && !force) {
      return true;
    }

    this.singleSyncs++;
    try {
      const gameInfo = await this.queryGame(game);
      if (!gameInfo) {
        return false;
      }
      return await this.applyGameInfo(game, gameInfo);
    } finally {
      this.singleSyncs--;
      this.notifyIfIdle();
    }
  }

  /**
   * API step of the pipeline: look the game up on ScreenScraper by hash, then
   * by name. Rate-limited via waitForRateLimit(). Returns null (and marks the
   * game artworkNotFound) when ScreenScraper answers both lookups without a match.
   * Throws ScreenScraperError if either answer is missing, so that an outage
   * never counts as "not found".
   */
  private async queryGame(game: Game): Promise<ScreenScraperGameInfo | null> {
    const client = this.createClient();

    // MD5 is pre-computed at scan time and stored in game.romHashes
    const md5 = game.romHashes.md5;

    // Step 1: Query ScreenScraper by hash
    let gameInfo: ScreenScraperGameInfo | null = null;
    let hashLookupError: ScreenScraperError | undefined;
    try {
      await this.waitForRateLimit();
      gameInfo = await client.fetchByHash(md5, game.systemId);
    } catch (error) {
      if (error instanceof ScreenScraperError) {
        // The name search would fail the same way
        if (FATAL_ERROR_CODES.has(error.errorCode) || error.errorCode === "service-unavailable") {
          throw error;
        }
        hashLookupError = error;
        if (error.errorCode === "rate-limited") {
          await this.sleep(RATE_LIMIT_BACKOFF_MS);
        }
        // Other errors (timeout, network): fall through to name search
      } else {
        throw error;
      }
    }

    // Step 3: Fallback to name search
    if (!gameInfo) {
      await this.waitForRateLimit();
      gameInfo = await client.fetchByName(game.title, game.systemId);
    }

    if (!gameInfo && hashLookupError) {
      throw hashLookupError;
    }

    if (!gameInfo) {
      // Mark this game so we don't re-query the API on the next startup sync
      const notFoundUpdate: Partial<Game> = { artworkNotFound: Date.now() };
      if (this.syncing) {
        this.libraryService.updateGameBatched(game.id, notFoundUpdate);
      } else {
        await this.libraryService.updateGame(game.id, notFoundUpdate);
      }
    }

    return gameInfo;
  }

  /**
   * Download step of the pipeline: fetch the cover art for a matched game and
   * persist it along with the metadata. Makes no API requests, so a batch sync
   * runs it concurrently with the next game's rate-limited query.
   * Returns true if artwork was downloaded. If the download fails, the metadata
   * is still saved (without the not-found marker, so the next sync retries the
   * image) and the download error is rethrown.
   */
  private async applyGameInfo(game: Game, gameInfo: ScreenScraperGameInfo): Promise<boolean> {
    const gameId = game.id;

    // Step 4: Download artwork
    const artworkUrl =
      gameInfo.media.boxArt2d ?? gameInfo.media.boxArt3d ?? gameInfo.media.screenshot;
    let coverArtPath: string | undefined;
    let coverArtAspectRatio: number | undefined;
    let downloadError: unknown;
    if (artworkUrl) {
      try {
        const extension = this.getImageExtension(artworkUrl);
        const resizedUrl = this.withMaxWidth(artworkUrl);
        coverArtPath = await this.downloadArtwork(resizedUrl, `${gameId}${extension}`);

        // Extract image dimensions to compute aspect ratio for dynamic card sizing
        const dimensions = await readImageDimensions(coverArtPath);
        if (dimensions) {
          const rawRatio = dimensions.width / dimensions.height;
          // Clamp to [0.4, 1.8] to accommodate portrait and landscape box art
          coverArtAspectRatio = Math.max(0.4, Math.min(1.8, rawRatio));
        }
      } catch (error) {
        // Download failed — log, still save metadata below, then rethrow
        downloadError = error;
        artworkLog.error(
          `Artwork download failed for ${game.title}:`,
          error instanceof Error ? error.message : error,
        );
      }
    }

    // Step 5: Update game record (including regional system name if applicable)
    // Uses batched update when called from a sync batch to avoid rewriting
    // library.json after every game. The batch loop calls flushSave() periodically.
    // Prefer ROM-level region (from the matched ROM dump) over title-level region
    // (which is biased by REGION_PRIORITY toward US even for JP-only games).
    const effectiveRegion = gameInfo.romRegions?.[0] ?? gameInfo.region;
    const regionalName = getRegionalSystemName(game.systemId, effectiveRegion);
    const hasArtwork = !!coverArtPath && !!artworkUrl;

    // Derive disc grouping from ScreenScraper metadata only when the game doesn't
    // already have .m3u-based grouping (.m3u takes precedence per spec).
    const discUpdates: Partial<Game> = {};
    if (!game.m3uPath && gameInfo.gameId) {
      // discGroup = ScreenScraper game ID + systemId to be unique across systems
      const ssDiscGroup = `ss:${gameInfo.gameId}:${game.systemId}`;
      if (!game.discGroup || game.discGroup === ssDiscGroup) {
        discUpdates.discGroup = ssDiscGroup;
      }
      if (gameInfo.discNumber !== undefined) {
        discUpdates.discNumber = gameInfo.discNumber;
      }
    }

    // A failed download is transient: leave artworkNotFound alone so the next sync retries
    const artworkUpdates: Partial<Game> = hasArtwork
      ? {
          coverArt: `artwork://${gameId}${this.getImageExtension(artworkUrl)}`,
          artworkNotFound: undefined, // Clear any previous not-found marker
        }
      : downloadError === undefined
        ? { artworkNotFound: Date.now() }
        : {};

    const updates: Partial<Game> = {
      ...artworkUpdates,
      ...(coverArtAspectRatio !== undefined ? { coverArtAspectRatio } : {}),
      ...(regionalName ? { system: regionalName } : {}),
      ...(gameInfo.romRegions ? { romRegions: gameInfo.romRegions } : {}),
      ...(gameInfo.romSerial ? { serial: gameInfo.romSerial } : {}),
      ...discUpdates,
      // Only a match by hash carries ROM details. After a match by name, leave the
      // game to the backfill, which asks for its region and serial once.
      ...(gameInfo.romRegions || gameInfo.romSerial
        ? { metadataCheckedVersion: METADATA_FIELDS_VERSION }
        : {}),
      metadata: {
        developer: gameInfo.developer,
        publisher: gameInfo.publisher,
        releaseDate: gameInfo.releaseDate,
        genre: gameInfo.genre,
        description: gameInfo.synopsis,
        players: gameInfo.players,
        rating: gameInfo.rating,
      },
    };

    if (this.syncing) {
      this.libraryService.updateGameBatched(gameId, updates);
    } else {
      await this.libraryService.updateGame(gameId, updates);
    }

    if (downloadError !== undefined) {
      throw downloadError;
    }
    return hasArtwork;
  }

  /**
   * Sync artwork for all games that don't have cover art yet.
   * Queries games one at a time with rate limiting, overlapping image downloads
   * with the next query. Cancellable via cancelSync().
   */
  async syncAllGames(): Promise<ArtworkSyncStatus> {
    if (this.syncing) {
      return { inProgress: true, processed: 0, total: 0, found: 0, notFound: 0, errors: 0 };
    }

    this.syncing = true;
    this.cancelled = false;

    const allGames = this.libraryService.getGames();
    const now = Date.now();
    const gamesToSync = allGames.filter(
      (game) =>
        !game.coverArt &&
        (!game.artworkNotFound || now - game.artworkNotFound > ARTWORK_NOT_FOUND_RETRY_MS),
    );

    return this.runSyncBatch(gamesToSync.map((game) => game.id));
  }

  /**
   * Sync artwork for a specific list of game IDs.
   * Used for auto-sync after ROM import to avoid re-syncing the entire library.
   */
  async syncGames(gameIds: Array<string>): Promise<ArtworkSyncStatus> {
    if (this.syncing) {
      // Queue the IDs so they're processed after the current batch finishes
      for (const id of gameIds) {
        this.pendingGameIds.add(id);
      }
      return { inProgress: true, processed: 0, total: 0, found: 0, notFound: 0, errors: 0 };
    }

    this.syncing = true;
    this.cancelled = false;

    // Filter to only games that exist and don't already have cover art
    const filteredIds = gameIds.filter((id) => {
      const game = this.libraryService.getGame(id);
      return game && !game.coverArt;
    });

    return this.runSyncBatch(filteredIds);
  }

  /** Cancel an in-progress bulk sync and discard any queued game IDs. */
  cancelSync(): void {
    this.cancelled = true;
    this.pendingGameIds.clear();
  }

  /**
   * Signal that a game is actively running (or has stopped).
   * During gameplay, the sync loop continues but defers disk flushes
   * to avoid any event loop pressure from JSON serialization + file I/O.
   * Deferred flushes run automatically when gameplay ends.
   */
  setGameplayActive(active: boolean): void {
    this.gameplayActive = active;
    if (!active && this.syncing) {
      // Gameplay ended — flush any deferred writes immediately
      void this.libraryService.flushSave();
    }
    this.notifyIfIdle();
  }

  /** Returns whether gameplay is currently active. */
  isGameplayActive(): boolean {
    return this.gameplayActive;
  }

  /** Get current sync status. */
  getSyncStatus(): { inProgress: boolean } {
    return { inProgress: this.syncing };
  }

  /**
   * Download an image from a URL to the local artwork directory.
   * Includes a 30-second timeout. Returns the full local path to the saved file.
   */
  downloadArtwork(imageUrl: string, filename: string): Promise<string> {
    const destPath = path.join(this.getArtworkDirectory(), filename);

    return new Promise((resolve, reject) => {
      const follow = (targetUrl: string, redirectCount: number) => {
        if (redirectCount > 5) {
          reject(new Error("Too many redirects while downloading artwork"));
          return;
        }

        const request = https.get(targetUrl, { agent: downloadAgent }, (response) => {
          if (
            response.statusCode &&
            response.statusCode >= 300 &&
            response.statusCode < 400 &&
            response.headers.location
          ) {
            response.destroy();
            follow(response.headers.location, redirectCount + 1);
            return;
          }

          if (response.statusCode !== 200) {
            response.destroy();
            reject(new Error(`Artwork download failed with HTTP ${response.statusCode}`));
            return;
          }

          const file = fsSync.createWriteStream(destPath);
          response.pipe(file);
          file.on("finish", () => {
            file.close();
            resolve(destPath);
          });
          file.on("error", (err) => {
            fsSync.unlink(destPath, (_err) => {
              /* best-effort cleanup */
            });
            reject(err);
          });
        });

        request.on("error", (error) => {
          reject(new Error(`Network error downloading artwork: ${error.message}`));
        });

        request.setTimeout(DOWNLOAD_TIMEOUT_MS, () => {
          request.destroy();
          reject(new Error("Artwork download timed out after 30 seconds"));
        });
      };

      follow(imageUrl, 0);
    });
  }

  /**
   * Create a ScreenScraperClient with the stored credentials.
   * Throws ScreenScraperError with a structured errorCode when configuration
   * is incomplete so callers can surface a meaningful message instead of
   * silently treating every game as "not found".
   */
  private createClient(): ScreenScraperClient {
    if (!this.config.screenscraper?.userId || !this.config.screenscraper?.userPassword) {
      throw new ScreenScraperError(
        "ScreenScraper user credentials are not configured. Please set your account in the credentials dialog.",
        0,
        "auth-failed",
      );
    }

    const devId = process.env.SCREENSCRAPER_DEV_ID ?? "";
    const devPassword = process.env.SCREENSCRAPER_DEV_PASSWORD ?? "";

    if (!devId || !devPassword) {
      throw new ScreenScraperError(
        "ScreenScraper developer credentials are not configured in .env — artwork sync will not work.",
        0,
        "config-error",
      );
    }

    const credentials: ScreenScraperCredentials = {
      devId,
      devPassword,
      userId: this.config.screenscraper.userId,
      userPassword: this.config.screenscraper.userPassword,
    };

    return new ScreenScraperClient(credentials);
  }

  /**
   * Internal batch sync implementation shared by syncAllGames() and syncGames().
   *
   * Pipelined: API queries run strictly one at a time (rate-limited, in batch
   * order), while each matched game's image download runs in the background so
   * it overlaps the next game's rate-limit wait and query. At most
   * MAX_CONCURRENT_DOWNLOADS downloads are in flight. A game's terminal progress
   * event (done / not-found / error) is emitted only once its own download settles.
   * Cancellation stops new queries; downloads already in flight still settle.
   * So does a fatal error, or MAX_CONSECUTIVE_FAILURES transient ones in a row.
   */
  private async runSyncBatch(gameIds: Array<string>): Promise<ArtworkSyncStatus> {
    const total = gameIds.length;
    let processed = 0;
    let found = 0;
    let notFound = 0;
    let errors = 0;
    let processedAtLastFlush = 0;
    let consecutiveFailures = 0;
    let stoppedBy: ArtworkErrorCode | undefined;
    const downloads = new Set<Promise<void>>();

    const finishGame = (
      game: Game,
      current: number,
      outcome: { found: boolean } | { error: unknown },
    ): void => {
      processed++;

      if ("error" in outcome) {
        errors++;
        const { error } = outcome;
        this.emitProgress({
          gameId: game.id,
          gameTitle: game.title,
          phase: "error",
          current,
          total,
          error: error instanceof Error ? error.message : String(error),
          errorCode:
            error instanceof ScreenScraperError ? (error.errorCode as ArtworkErrorCode) : undefined,
        });
      } else if (outcome.found) {
        found++;
        // Re-fetch the game to get the coverArt URL that applyGameInfo() just set
        const updatedGame = this.libraryService.getGame(game.id);
        this.emitProgress({
          gameId: game.id,
          gameTitle: game.title,
          phase: "done",
          current,
          total,
          coverArt: updatedGame?.coverArt,
          coverArtAspectRatio: updatedGame?.coverArtAspectRatio,
        });
      } else {
        notFound++;
        this.emitProgress({
          gameId: game.id,
          gameTitle: game.title,
          phase: "not-found",
          current,
          total,
        });
      }
    };

    for (const [index, gameId] of gameIds.entries()) {
      // Flush batched saves to disk every 10 games to bound data loss on crash.
      // During gameplay, defer flushing to avoid any event loop pressure —
      // the in-memory state is already updated and flushes when gameplay ends.
      if (processed - processedAtLastFlush >= 10 && !this.gameplayActive) {
        processedAtLastFlush = processed;
        await this.libraryService.flushSave();
      }

      if (this.cancelled) {
        break;
      }

      const game = this.libraryService.getGame(gameId);
      if (!game) {
        processed++;
        continue;
      }

      const current = index + 1;
      this.emitProgress({
        gameId: game.id,
        gameTitle: game.title,
        phase: "hashing",
        current,
        total,
      });
      this.emitProgress({
        gameId: game.id,
        gameTitle: game.title,
        phase: "querying",
        current,
        total,
      });

      // Covered since the batch was assembled (e.g. a manual single-game sync)
      if (game.coverArt) {
        finishGame(game, current, { found: true });
        continue;
      }

      let gameInfo: ScreenScraperGameInfo | null;
      try {
        gameInfo = await this.queryGame(game);
        consecutiveFailures = 0;
      } catch (error) {
        finishGame(game, current, { error });
        const errorCode = error instanceof ScreenScraperError ? error.errorCode : undefined;
        consecutiveFailures = TRANSIENT_ERROR_CODES.has(errorCode) ? consecutiveFailures + 1 : 0;
        if (FATAL_ERROR_CODES.has(errorCode) || consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
          stoppedBy = errorCode as ArtworkErrorCode;
          // Queued games would fail the same way. They stay eligible for the next sync.
          this.pendingGameIds.clear();
          break;
        }
        continue;
      }

      if (!gameInfo) {
        finishGame(game, current, { found: false });
        continue;
      }

      // Wait for a download slot, then let the download run while the loop
      // moves on to the next game's rate-limited query.
      while (downloads.size >= MAX_CONCURRENT_DOWNLOADS) {
        await Promise.race(downloads);
      }
      const download: Promise<void> = this.applyGameInfo(game, gameInfo)
        .then(
          (hasArtwork) => finishGame(game, current, { found: hasArtwork }),
          (error: unknown) => finishGame(game, current, { error }),
        )
        .finally(() => downloads.delete(download));
      downloads.add(download);
    }

    // Let in-flight downloads settle (also after cancel or an auth failure)
    await Promise.all(downloads);

    // Final flush for any remaining batched updates
    await this.libraryService.flushSave();

    // Drain any game IDs that were queued while this batch was running.
    // Filter to games that still need artwork (the current batch may have covered some).
    if (this.pendingGameIds.size > 0 && !this.cancelled) {
      const queued = [...this.pendingGameIds];
      this.pendingGameIds.clear();
      const needsSync = queued.filter((id) => {
        const game = this.libraryService.getGame(id);
        return game && !game.coverArt;
      });
      if (needsSync.length > 0) {
        return this.runSyncBatch(needsSync);
      }
    }

    this.syncing = false;
    const status: ArtworkSyncStatus = {
      inProgress: false,
      processed,
      total,
      found,
      notFound,
      errors,
      ...(stoppedBy ? { stoppedBy } : {}),
    };
    this.emit("syncComplete", status);
    this.notifyIfIdle();
    return status;
  }

  /**
   * Wait for the next free request slot. The slot is taken before waiting, so a
   * sync and the metadata backfill waiting at the same time get separate ones.
   */
  private async waitForRateLimit(): Promise<void> {
    const now = Date.now();
    const slot = Math.max(now, this.lastRequestTime + RATE_LIMIT_DELAY_MS);
    this.lastRequestTime = slot;
    if (slot > now) {
      await this.sleep(slot - now);
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private emitProgress(progress: ArtworkProgress): void {
    this.emit("progress", progress);
  }

  /**
   * Append a `maxwidth` parameter to a ScreenScraper media URL so the server
   * returns a pre-resized image. This typically cuts download size by 2-3x.
   */
  private withMaxWidth(url: string): string {
    const separator = url.includes("?") ? "&" : "?";
    return `${url}${separator}maxwidth=${ARTWORK_MAX_WIDTH}`;
  }

  /** Extract the file extension from an image URL. */
  private getImageExtension(url: string): string {
    const urlPath = new URL(url).pathname;
    const ext = path.extname(urlPath).toLowerCase();
    return [".png", ".jpg", ".jpeg", ".webp"].includes(ext) ? ext : ".png";
  }

  private async loadConfig(): Promise<void> {
    try {
      const data = await fs.readFile(this.configPath, "utf8");
      this.config = JSON.parse(data);
    } catch {
      this.config = {};
    }
  }

  private async saveConfig(): Promise<void> {
    await fs.writeFile(this.configPath, JSON.stringify(this.config, null, 2));
  }
}
