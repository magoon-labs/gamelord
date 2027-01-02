// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from "vitest";

// Mock electron before importing ArtworkService
vi.mock("electron", () => ({
  app: {
    getPath: (name: string) => {
      if (name === "userData") {
        return "/tmp/gamelord-test";
      }
      return "/tmp";
    },
  },
}));

// vi.hoisted ensures these are available when vi.mock factory runs (which is hoisted)
const {
  mockCreateReadStream,
  mockCreateWriteStream,
  mockExistsSync,
  mockMkdirSync,
  mockUnlink,
  mockReadFile,
  mockWriteFile,
} = vi.hoisted(() => ({
  mockCreateReadStream: vi.fn(),
  mockCreateWriteStream: vi.fn(),
  mockExistsSync: vi.fn().mockReturnValue(true),
  mockMkdirSync: vi.fn(),
  mockUnlink: vi.fn(),
  mockReadFile: vi.fn().mockResolvedValue("{}"),
  mockWriteFile: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("fs", () => ({
  default: {
    existsSync: mockExistsSync,
    mkdirSync: mockMkdirSync,
    createReadStream: mockCreateReadStream,
    createWriteStream: mockCreateWriteStream,
    unlink: mockUnlink,
  },
  existsSync: mockExistsSync,
  mkdirSync: mockMkdirSync,
  createReadStream: mockCreateReadStream,
  createWriteStream: mockCreateWriteStream,
  unlink: mockUnlink,
  promises: {
    readFile: mockReadFile,
    writeFile: mockWriteFile,
  },
}));

// vi.hoisted mock for ScreenScraperClient — lets us control API responses per test
const { mockFetchByHash, mockFetchByName, mockValidateCredentials } = vi.hoisted(() => ({
  mockFetchByHash: vi.fn(),
  mockFetchByName: vi.fn(),
  mockValidateCredentials: vi.fn(),
}));

vi.mock("./ScreenScraperClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ScreenScraperClient")>();

  // Use a real class so `new ScreenScraperClient(...)` works
  class MockScreenScraperClient {
    fetchByHash = mockFetchByHash;
    fetchByName = mockFetchByName;
    validateCredentials = mockValidateCredentials;
  }

  return {
    ...actual,
    ScreenScraperClient: MockScreenScraperClient,
  };
});

import {
  ArtworkService,
  MAX_BACKFILL_FAILURES_IN_A_ROW,
  MAX_BACKFILL_LOOKUPS_PER_LAUNCH,
  MAX_CONCURRENT_DOWNLOADS,
  RATE_LIMIT_DELAY_MS,
} from "./ArtworkService";
import { METADATA_FIELDS_VERSION } from "./metadataBackfill";
import { ScreenScraperError } from "./ScreenScraperClient";
import { LibraryService } from "./LibraryService";
import type { Game } from "../../types/library";
import type { ArtworkProgress } from "../../types/artwork";

function createMockLibraryService(games: Array<Game> = []): LibraryService {
  const gameMap = new Map(games.map((g) => [g.id, { ...g }]));
  return {
    getGame: vi.fn((id: string) => gameMap.get(id)),
    getGames: vi.fn(() => [...gameMap.values()]),
    updateGame: vi.fn(async (id: string, updates: Partial<Game>) => {
      const game = gameMap.get(id);
      if (game) {
        Object.assign(game, updates);
      }
    }),
    updateGameBatched: vi.fn((id: string, updates: Partial<Game>) => {
      const game = gameMap.get(id);
      if (game) {
        Object.assign(game, updates);
      }
    }),
    flushSave: vi.fn(async () => {}),
    whenReady: vi.fn(async () => {}),
  } as unknown as LibraryService;
}

function makeGame(overrides: Partial<Game> = {}): Game {
  return {
    id: "game1",
    title: "Super Mario Bros.",
    system: "Nintendo Entertainment System",
    systemId: "nes",
    romPath: "/roms/smb.nes",
    romHashes: {
      crc32: "deadbeef",
      sha1: "da39a3ee5e6b4b0d3255bfef95601890afd80709",
      md5: "d41d8cd98f00b204e9800998ecf8427e",
    },
    ...overrides,
  };
}

/**
 * Wait for any pending microtasks/promises so the constructor's
 * async loadConfig() resolves before we interact with the service.
 */
async function flushPromises(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("ArtworkService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockReadFile.mockResolvedValue("{}");
    mockWriteFile.mockResolvedValue(undefined);
    mockFetchByHash.mockResolvedValue(null);
    mockFetchByName.mockResolvedValue(null);
    mockValidateCredentials.mockResolvedValue(undefined);

    // Provide dev credentials so createClient() doesn't bail out.
    // The ScreenScraperClient is mocked, so these values are never sent to the API.
    process.env.SCREENSCRAPER_DEV_ID = "test-dev-id";
    process.env.SCREENSCRAPER_DEV_PASSWORD = "test-dev-password";

    // Stub the internal sleep/rate-limit to avoid real delays in tests.
    // The prototype methods are patched so every ArtworkService instance is fast.
    vi.spyOn(
      ArtworkService.prototype as unknown as Record<string, () => Promise<void>>,
      "sleep",
    ).mockResolvedValue(undefined);
    vi.spyOn(
      ArtworkService.prototype as unknown as Record<string, () => Promise<void>>,
      "waitForRateLimit",
    ).mockResolvedValue(undefined);
  });

  describe("credentials management", () => {
    it("reports no credentials initially", async () => {
      const service = new ArtworkService(createMockLibraryService());
      await flushPromises();

      expect(service.hasCredentials()).toBe(false);
    });

    it("reports credentials after setting them", async () => {
      const service = new ArtworkService(createMockLibraryService());
      await flushPromises();

      await service.setCredentials("user", "pass");
      expect(service.hasCredentials()).toBe(true);
    });

    it("removes credentials on clear", async () => {
      const service = new ArtworkService(createMockLibraryService());
      await flushPromises();

      await service.setCredentials("user", "pass");
      await service.clearCredentials();
      expect(service.hasCredentials()).toBe(false);
    });

    it("persists credentials to config file", async () => {
      const service = new ArtworkService(createMockLibraryService());
      await flushPromises();

      await service.setCredentials("myuser", "mypass");
      expect(mockWriteFile).toHaveBeenCalledWith(
        "/tmp/gamelord-test/artwork-config.json",
        expect.stringContaining('"myuser"'),
      );
    });
  });

  describe("canSync", () => {
    it("is true when the build has developer credentials", () => {
      expect(new ArtworkService(createMockLibraryService()).canSync()).toBe(true);
    });

    it.each(["SCREENSCRAPER_DEV_ID", "SCREENSCRAPER_DEV_PASSWORD"])(
      "is false when %s is missing",
      (name) => {
        process.env[name] = "";
        expect(new ArtworkService(createMockLibraryService()).canSync()).toBe(false);
      },
    );
  });

  describe("credential prompt dismissal", () => {
    it("is not dismissed by default", async () => {
      const service = new ArtworkService(createMockLibraryService());
      await flushPromises();

      expect(service.isCredentialPromptDismissed()).toBe(false);
    });

    it("reports dismissed after calling dismissCredentialPrompt", async () => {
      const service = new ArtworkService(createMockLibraryService());
      await flushPromises();

      await service.dismissCredentialPrompt();
      expect(service.isCredentialPromptDismissed()).toBe(true);
    });

    it("persists dismissal to config file", async () => {
      const service = new ArtworkService(createMockLibraryService());
      await flushPromises();

      await service.dismissCredentialPrompt();
      expect(mockWriteFile).toHaveBeenCalledWith(
        "/tmp/gamelord-test/artwork-config.json",
        expect.stringContaining('"credentialPromptDismissed": true'),
      );
    });

    it("loads dismissed state from persisted config", async () => {
      mockReadFile.mockResolvedValue(JSON.stringify({ credentialPromptDismissed: true }));
      const service = new ArtworkService(createMockLibraryService());
      await flushPromises();

      expect(service.isCredentialPromptDismissed()).toBe(true);
    });
  });

  describe("syncAllGames", () => {
    it("returns immediately if already syncing", async () => {
      const game = makeGame();
      const service = new ArtworkService(createMockLibraryService([game]));
      await flushPromises();

      (service as unknown as Record<string, boolean>).syncing = true;

      const status = await service.syncAllGames();
      expect(status.inProgress).toBe(true);
      expect(status.total).toBe(0);
    });

    it("skips games that already have cover art", async () => {
      const game = makeGame({ coverArt: "artwork://game1.png" });
      const service = new ArtworkService(createMockLibraryService([game]));
      await flushPromises();

      const status = await service.syncAllGames();
      expect(status.processed).toBe(0);
      expect(status.total).toBe(0);
    });

    it("skips games marked artworkNotFound less than 7 days ago", async () => {
      const games = [
        makeGame({
          id: "recent-not-found",
          title: "Recently Not Found",
          artworkNotFound: Date.now() - 1000, // 1 second ago
        }),
        makeGame({ id: "never-synced", title: "Never Synced" }),
      ];
      const service = new ArtworkService(createMockLibraryService(games));
      await flushPromises();

      const progressEvents: Array<ArtworkProgress> = [];
      service.on("progress", (p: ArtworkProgress) => progressEvents.push(p));

      const status = await service.syncAllGames();

      // Only the never-synced game should be in the batch
      expect(status.total).toBe(1);
      const syncedIds = new Set(progressEvents.map((p) => p.gameId));
      expect(syncedIds.has("recent-not-found")).toBe(false);
      expect(syncedIds.has("never-synced")).toBe(true);
    });

    it("retries games marked artworkNotFound more than 7 days ago", async () => {
      const eightDaysAgo = Date.now() - 8 * 24 * 60 * 60 * 1000;
      const games = [
        makeGame({
          id: "stale-not-found",
          title: "Stale Not Found",
          artworkNotFound: eightDaysAgo,
        }),
        makeGame({ id: "never-synced", title: "Never Synced" }),
      ];
      const service = new ArtworkService(createMockLibraryService(games));
      await flushPromises();
      await service.setCredentials("user1", "pass1");
      await flushPromises();

      mockFetchByHash.mockResolvedValue(null);
      mockFetchByName.mockResolvedValue(null);

      const progressEvents: Array<ArtworkProgress> = [];
      service.on("progress", (p: ArtworkProgress) => progressEvents.push(p));

      const status = await service.syncAllGames();

      // Both games should be in the batch — the stale one is retried
      expect(status.total).toBe(2);
      const syncedIds = new Set(progressEvents.map((p) => p.gameId));
      expect(syncedIds.has("stale-not-found")).toBe(true);
      expect(syncedIds.has("never-synced")).toBe(true);
    });

    it("emits syncComplete event when done", async () => {
      const service = new ArtworkService(createMockLibraryService([]));
      await flushPromises();

      const syncCompletePromise = new Promise<{ inProgress: boolean }>((resolve) => {
        service.on("syncComplete", resolve);
      });

      await service.syncAllGames();
      const status = await syncCompletePromise;
      expect(status.inProgress).toBe(false);
    });

    it("respects cancellation between games", async () => {
      const games = [
        makeGame({ id: "game1", title: "Game 1" }),
        makeGame({ id: "game2", title: "Game 2" }),
        makeGame({ id: "game3", title: "Game 3" }),
      ];
      const service = new ArtworkService(createMockLibraryService(games));
      await flushPromises();

      const progressEvents: Array<ArtworkProgress> = [];
      service.on("progress", (p: ArtworkProgress) => {
        progressEvents.push(p);
        if (p.current === 1) {
          service.cancelSync();
        }
      });

      await service.syncAllGames();

      // Should have processed at most 1 game before cancellation took effect
      const uniqueGames = new Set(progressEvents.map((p) => p.gameId));
      expect(uniqueGames.size).toBeLessThanOrEqual(1);
    });
  });

  describe("getSyncStatus", () => {
    it("reports not syncing by default", async () => {
      const service = new ArtworkService(createMockLibraryService());
      await flushPromises();

      expect(service.getSyncStatus().inProgress).toBe(false);
    });
  });

  describe("getImageExtension", () => {
    it("extracts .png extension from URL", async () => {
      const service = new ArtworkService(createMockLibraryService());
      const ext = (service as unknown as Record<string, (url: string) => string>).getImageExtension(
        "https://example.com/image.png",
      );
      expect(ext).toBe(".png");
    });

    it("extracts .jpg extension from URL", async () => {
      const service = new ArtworkService(createMockLibraryService());
      const ext = (service as unknown as Record<string, (url: string) => string>).getImageExtension(
        "https://example.com/image.jpg",
      );
      expect(ext).toBe(".jpg");
    });

    it("defaults to .png for unknown extensions", async () => {
      const service = new ArtworkService(createMockLibraryService());
      const ext = (service as unknown as Record<string, (url: string) => string>).getImageExtension(
        "https://example.com/image.bmp",
      );
      expect(ext).toBe(".png");
    });

    it("handles URLs with query parameters", async () => {
      const service = new ArtworkService(createMockLibraryService());
      const ext = (service as unknown as Record<string, (url: string) => string>).getImageExtension(
        "https://example.com/image.jpeg?quality=80",
      );
      expect(ext).toBe(".jpeg");
    });
  });

  describe("withMaxWidth", () => {
    it("appends maxwidth param to URL without query string", async () => {
      const service = new ArtworkService(createMockLibraryService());
      const result = (service as unknown as Record<string, (url: string) => string>).withMaxWidth(
        "https://screenscraper.fr/medias/box2d.png",
      );
      expect(result).toBe("https://screenscraper.fr/medias/box2d.png?maxwidth=640");
    });

    it("appends maxwidth param to URL with existing query string", async () => {
      const service = new ArtworkService(createMockLibraryService());
      const result = (service as unknown as Record<string, (url: string) => string>).withMaxWidth(
        "https://screenscraper.fr/medias/box2d.png?format=png",
      );
      expect(result).toBe("https://screenscraper.fr/medias/box2d.png?format=png&maxwidth=640");
    });
  });

  describe("syncGame", () => {
    it("skips game that already has cover art when force is false", async () => {
      const game = makeGame({ coverArt: "artwork://game1.png" });
      const service = new ArtworkService(createMockLibraryService([game]));
      await flushPromises();

      const result = await service.syncGame("game1", false);
      expect(result).toBe(true);
    });

    it("returns false for unknown game ID", async () => {
      const service = new ArtworkService(createMockLibraryService([]));
      await flushPromises();

      const result = await service.syncGame("nonexistent");
      expect(result).toBe(false);
    });

    it("throws when no credentials are configured", async () => {
      const game = makeGame();
      const service = new ArtworkService(createMockLibraryService([game]));
      await flushPromises();

      await expect(service.syncGame("game1")).rejects.toThrow(
        "ScreenScraper user credentials are not configured",
      );
    });

    it("throws ScreenScraperError when hash lookup returns auth error", async () => {
      const game = makeGame();
      const service = new ArtworkService(createMockLibraryService([game]));
      await flushPromises();
      await service.setCredentials("user", "pass");

      mockFetchByHash.mockRejectedValue(
        new ScreenScraperError("Invalid username or password.", 403, "auth-failed"),
      );

      await expect(service.syncGame("game1")).rejects.toThrow("Invalid username or password.");
      // Should NOT fall through to name search after auth failure
      expect(mockFetchByName).not.toHaveBeenCalled();
    });

    it("throws ScreenScraperError when name search returns auth error", async () => {
      const game = makeGame();
      const service = new ArtworkService(createMockLibraryService([game]));
      await flushPromises();
      await service.setCredentials("user", "pass");

      // Hash lookup returns null (not found), but name search hits auth error
      mockFetchByHash.mockResolvedValue(null);
      mockFetchByName.mockRejectedValue(
        new ScreenScraperError("Invalid username or password.", 403, "auth-failed"),
      );

      await expect(service.syncGame("game1")).rejects.toThrow("Invalid username or password.");
    });

    it("updates system to regional name when ScreenScraper returns JP region for SNES game", async () => {
      const game = makeGame({
        id: "jp-snes-game",
        title: "Some Japanese Game",
        system: "Super Nintendo Entertainment System",
        systemId: "snes",
      });
      const libraryService = createMockLibraryService([game]);
      const service = new ArtworkService(libraryService);
      await flushPromises();
      await service.setCredentials("user", "pass");

      mockFetchByHash.mockResolvedValue({
        title: "スーパーマリオワールド",
        region: "jp",
        developer: "Nintendo",
        publisher: "Nintendo",
        genre: "Platform",
        players: 1,
        rating: 0.9,
        releaseDate: "1990-11-21",
        media: {},
      });

      await service.syncGame("jp-snes-game");

      expect(libraryService.updateGame).toHaveBeenCalledWith(
        "jp-snes-game",
        expect.objectContaining({ system: "Super Famicom" }),
      );
    });

    it("prefers ROM-level region over title-level region for system name", async () => {
      const game = makeGame({
        id: "jp-rom-ss-title",
        title: "Albert Odyssey",
        system: "Super Nintendo Entertainment System",
        systemId: "snes",
      });
      const libraryService = createMockLibraryService([game]);
      const service = new ArtworkService(libraryService);
      await flushPromises();
      await service.setCredentials("user", "pass");

      // Simulates a JP-only game where the title region resolves to "ss"
      // (ScreenScraper default) because of REGION_PRIORITY, but the ROM's
      // actual region is "jp".
      mockFetchByHash.mockResolvedValue({
        title: "Albert Odyssey",
        region: "ss",
        romRegions: ["jp"],
        developer: "Sunsoft",
        publisher: "Sunsoft",
        genre: "RPG",
        players: 1,
        rating: 0.7,
        releaseDate: "1993-03-05",
        media: {},
      });

      await service.syncGame("jp-rom-ss-title");

      expect(libraryService.updateGame).toHaveBeenCalledWith(
        "jp-rom-ss-title",
        expect.objectContaining({ system: "Super Famicom" }),
      );
    });

    it("persists romRegions on the game record when present in API response", async () => {
      const game = makeGame({
        id: "persist-rom-regions",
        title: "Albert Odyssey",
        system: "Super Nintendo Entertainment System",
        systemId: "snes",
      });
      const libraryService = createMockLibraryService([game]);
      const service = new ArtworkService(libraryService);
      await flushPromises();
      await service.setCredentials("user", "pass");

      mockFetchByHash.mockResolvedValue({
        title: "Albert Odyssey",
        region: "ss",
        romRegions: ["jp"],
        developer: "Sunsoft",
        publisher: "Sunsoft",
        genre: "RPG",
        players: 1,
        rating: 0.7,
        releaseDate: "1993-03-05",
        media: {},
      });

      await service.syncGame("persist-rom-regions");

      expect(libraryService.updateGame).toHaveBeenCalledWith(
        "persist-rom-regions",
        expect.objectContaining({ romRegions: ["jp"] }),
      );
    });

    it("does not include romRegions in update when absent from API response", async () => {
      const game = makeGame({
        id: "no-rom-regions",
        title: "Search Result Game",
        system: "Super Nintendo Entertainment System",
        systemId: "snes",
      });
      const libraryService = createMockLibraryService([game]);
      const service = new ArtworkService(libraryService);
      await flushPromises();
      await service.setCredentials("user", "pass");

      mockFetchByHash.mockResolvedValue({
        title: "Search Result Game",
        region: "us",
        developer: "Dev",
        publisher: "Pub",
        genre: "Action",
        players: 1,
        rating: 0.8,
        releaseDate: "1993-01-01",
        media: {},
      });

      await service.syncGame("no-rom-regions");

      const updateCall = vi.mocked(libraryService.updateGame).mock.calls[0][1];
      expect(updateCall).not.toHaveProperty("romRegions");
    });

    it("falls back to title region when romRegions is absent", async () => {
      const game = makeGame({
        id: "jp-title-only",
        title: "Some Japanese Game",
        system: "Super Nintendo Entertainment System",
        systemId: "snes",
      });
      const libraryService = createMockLibraryService([game]);
      const service = new ArtworkService(libraryService);
      await flushPromises();
      await service.setCredentials("user", "pass");

      mockFetchByHash.mockResolvedValue({
        title: "Some Japanese Game",
        region: "jp",
        developer: "Dev",
        publisher: "Pub",
        genre: "RPG",
        players: 1,
        rating: 0.8,
        releaseDate: "1993-01-01",
        media: {},
      });

      await service.syncGame("jp-title-only");

      expect(libraryService.updateGame).toHaveBeenCalledWith(
        "jp-title-only",
        expect.objectContaining({ system: "Super Famicom" }),
      );
    });

    it("updates system to Mega Drive for Genesis game with EU region", async () => {
      const game = makeGame({
        id: "eu-genesis-game",
        title: "Sonic The Hedgehog",
        system: "Sega Genesis",
        systemId: "genesis",
      });
      const libraryService = createMockLibraryService([game]);
      const service = new ArtworkService(libraryService);
      await flushPromises();
      await service.setCredentials("user", "pass");

      mockFetchByHash.mockResolvedValue({
        title: "Sonic The Hedgehog",
        region: "eu",
        developer: "Sonic Team",
        publisher: "Sega",
        genre: "Platform",
        players: 1,
        rating: 0.85,
        releaseDate: "1991-06-23",
        media: {},
      });

      await service.syncGame("eu-genesis-game");

      expect(libraryService.updateGame).toHaveBeenCalledWith(
        "eu-genesis-game",
        expect.objectContaining({ system: "Mega Drive" }),
      );
    });

    it("does not set system field when region has no variant for that system", async () => {
      const game = makeGame({
        id: "jp-gb-game",
        title: "Pokemon Red",
        system: "Game Boy",
        systemId: "gb",
      });
      const libraryService = createMockLibraryService([game]);
      const service = new ArtworkService(libraryService);
      await flushPromises();
      await service.setCredentials("user", "pass");

      mockFetchByHash.mockResolvedValue({
        title: "Pocket Monsters Red",
        region: "jp",
        developer: "Game Freak",
        publisher: "Nintendo",
        genre: "RPG",
        players: 1,
        rating: 0.9,
        releaseDate: "1996-02-27",
        media: {},
      });

      await service.syncGame("jp-gb-game");

      // updateGame should NOT contain a 'system' key since Game Boy has no regional variants
      const updateCall = vi.mocked(libraryService.updateGame).mock.calls[0][1];
      expect(updateCall).not.toHaveProperty("system");
    });

    it("sets artworkNotFound when game is not found in API", async () => {
      const game = makeGame();
      const libraryService = createMockLibraryService([game]);
      const service = new ArtworkService(libraryService);
      await flushPromises();
      await service.setCredentials("user", "pass");

      mockFetchByHash.mockResolvedValue(null);
      mockFetchByName.mockResolvedValue(null);

      const result = await service.syncGame("game1");
      expect(result).toBe(false);

      expect(libraryService.updateGame).toHaveBeenCalledWith(
        "game1",
        expect.objectContaining({ artworkNotFound: expect.any(Number) }),
      );
    });

    it("sets artworkNotFound when game found but has no artwork URL", async () => {
      const game = makeGame();
      const libraryService = createMockLibraryService([game]);
      const service = new ArtworkService(libraryService);
      await flushPromises();
      await service.setCredentials("user", "pass");

      mockFetchByHash.mockResolvedValue({
        title: "Some Game",
        developer: "Dev",
        publisher: "Pub",
        genre: "Action",
        players: 1,
        rating: 0.8,
        releaseDate: "1990-01-01",
        media: {}, // No artwork URLs
      });

      const result = await service.syncGame("game1");
      expect(result).toBe(false);

      expect(libraryService.updateGame).toHaveBeenCalledWith(
        "game1",
        expect.objectContaining({ artworkNotFound: expect.any(Number) }),
      );
    });

    it("clears artworkNotFound when artwork is successfully found", async () => {
      const game = makeGame({ artworkNotFound: Date.now() - 86_400_000 });
      const libraryService = createMockLibraryService([game]);
      const service = new ArtworkService(libraryService);
      await flushPromises();
      await service.setCredentials("user", "pass");

      mockFetchByHash.mockResolvedValue({
        title: "Some Game",
        developer: "Dev",
        publisher: "Pub",
        genre: "Action",
        players: 1,
        rating: 0.8,
        releaseDate: "1990-01-01",
        media: { boxArt2d: "https://screenscraper.fr/medias/box2d.png" },
      });

      // Mock the download to succeed
      vi.spyOn(service, "downloadArtwork").mockResolvedValue(
        "/tmp/gamelord-test/artwork/game1.png",
      );

      const result = await service.syncGame("game1", true);
      expect(result).toBe(true);

      expect(libraryService.updateGame).toHaveBeenCalledWith(
        "game1",
        expect.objectContaining({ artworkNotFound: undefined }),
      );
    });

    it("falls back to name search when the hash lookup times out", async () => {
      const game = makeGame();
      const service = new ArtworkService(createMockLibraryService([game]));
      await flushPromises();
      await service.setCredentials("user", "pass");

      mockFetchByHash.mockRejectedValue(new ScreenScraperError("Timed out", 0, "timeout"));
      mockFetchByName.mockResolvedValue({
        media: { boxArt2d: "https://screenscraper.fr/medias/box2d.png" },
        title: "Some Game",
      });
      vi.spyOn(service, "downloadArtwork").mockResolvedValue(
        "/tmp/gamelord-test/artwork/game1.png",
      );

      await expect(service.syncGame("game1")).resolves.toBe(true);
    });

    it.each([
      "timeout",
      "network-error",
      "rate-limited",
      "quota-exceeded",
      "service-unavailable",
      "app-rejected",
      "parse-error",
    ] as const)("does not mark a game not found when a lookup fails with %s", async (errorCode) => {
      const libraryService = createMockLibraryService([makeGame()]);
      const service = new ArtworkService(libraryService);
      await flushPromises();
      await service.setCredentials("user", "pass");
      const failure = new ScreenScraperError("boom", 0, errorCode);

      // Both lookups fail
      mockFetchByHash.mockRejectedValue(failure);
      mockFetchByName.mockRejectedValue(failure);
      await expect(service.syncGame("game1")).rejects.toMatchObject({ errorCode });

      // Only the name search fails
      mockFetchByHash.mockResolvedValue(null);
      await expect(service.syncGame("game1")).rejects.toMatchObject({ errorCode });

      // Only the hash lookup fails, so its answer is still unknown
      mockFetchByHash.mockRejectedValue(failure);
      mockFetchByName.mockResolvedValue(null);
      await expect(service.syncGame("game1")).rejects.toMatchObject({ errorCode });

      expect(libraryService.updateGame).not.toHaveBeenCalled();
    });
  });

  describe("validateCredentials", () => {
    it("returns valid: true when credentials are accepted", async () => {
      const service = new ArtworkService(createMockLibraryService());
      await flushPromises();

      mockValidateCredentials.mockResolvedValue(undefined);

      const result = await service.validateCredentials("user", "pass");
      expect(result.valid).toBe(true);
      expect(result.error).toBeUndefined();
    });

    it("returns valid: false with auth-failed errorCode on 403", async () => {
      const service = new ArtworkService(createMockLibraryService());
      await flushPromises();

      mockValidateCredentials.mockRejectedValue(
        new ScreenScraperError("Invalid username or password.", 403, "auth-failed"),
      );

      const result = await service.validateCredentials("baduser", "badpass");
      expect(result.valid).toBe(false);
      expect(result.error).toBe("Invalid username or password.");
      expect(result.errorCode).toBe("auth-failed");
    });

    it("returns valid: false with timeout errorCode on timeout", async () => {
      const service = new ArtworkService(createMockLibraryService());
      await flushPromises();

      mockValidateCredentials.mockRejectedValue(
        new ScreenScraperError("Request timed out.", 0, "timeout"),
      );

      const result = await service.validateCredentials("user", "pass");
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe("timeout");
    });

    it("handles non-ScreenScraperError exceptions", async () => {
      const service = new ArtworkService(createMockLibraryService());
      await flushPromises();

      mockValidateCredentials.mockRejectedValue(new Error("DNS resolution failed"));

      const result = await service.validateCredentials("user", "pass");
      expect(result.valid).toBe(false);
      expect(result.error).toBe("DNS resolution failed");
      expect(result.errorCode).toBeUndefined();
    });
  });

  describe("syncGames (targeted sync)", () => {
    it("only processes specified game IDs", async () => {
      const games = [
        makeGame({ id: "game1", title: "Game 1" }),
        makeGame({ id: "game2", title: "Game 2" }),
        makeGame({ id: "game3", title: "Game 3" }),
      ];
      const service = new ArtworkService(createMockLibraryService(games));
      await flushPromises();

      const progressEvents: Array<ArtworkProgress> = [];
      service.on("progress", (p: ArtworkProgress) => progressEvents.push(p));

      const status = await service.syncGames(["game1", "game3"]);

      // Should only have progress for game1 and game3, not game2
      const syncedIds = new Set(progressEvents.map((p) => p.gameId));
      expect(syncedIds.has("game2")).toBe(false);
      expect(status.total).toBe(2);
    });

    it("skips games that already have cover art", async () => {
      const games = [
        makeGame({ id: "game1", title: "Game 1", coverArt: "artwork://game1.png" }),
        makeGame({ id: "game2", title: "Game 2" }),
      ];
      const service = new ArtworkService(createMockLibraryService(games));
      await flushPromises();

      const status = await service.syncGames(["game1", "game2"]);
      // game1 should be filtered out since it has cover art
      expect(status.total).toBe(1);
    });

    it("queues game IDs when already syncing and processes them after batch completes", async () => {
      const games = [
        makeGame({ id: "game1", title: "Game 1" }),
        makeGame({ id: "game2", title: "Game 2" }),
        makeGame({ id: "game3", title: "Game 3" }),
      ];
      const lib = createMockLibraryService(games);
      const service = new ArtworkService(lib);
      await flushPromises();
      await service.setCredentials("user1", "pass1");
      await flushPromises();

      mockFetchByHash.mockResolvedValue(null);
      mockFetchByName.mockResolvedValue(null);

      const progressEvents: Array<ArtworkProgress> = [];
      service.on("progress", (p: ArtworkProgress) => progressEvents.push(p));

      // Start syncing game1 — then while it's running, queue game3
      let queuedDuringSync = false;
      service.on("progress", (p: ArtworkProgress) => {
        if (p.gameId === "game1" && p.phase === "querying" && !queuedDuringSync) {
          queuedDuringSync = true;
          // This should queue game3 since sync is in progress
          void service.syncGames(["game3"]);
        }
      });

      await service.syncGames(["game1"]);

      // game3 should have been processed as part of the continuation batch
      const syncedIds = new Set(progressEvents.map((p) => p.gameId));
      expect(syncedIds.has("game1")).toBe(true);
      expect(syncedIds.has("game3")).toBe(true);
      expect(syncedIds.has("game2")).toBe(false);
    });

    it("skips already-covered games when draining pending queue", async () => {
      const games = [
        makeGame({ id: "game1", title: "Game 1" }),
        makeGame({ id: "game2", title: "Game 2", coverArt: "artwork://game2.png" }),
      ];
      const lib = createMockLibraryService(games);
      const service = new ArtworkService(lib);
      await flushPromises();
      await service.setCredentials("user1", "pass1");
      await flushPromises();

      mockFetchByHash.mockResolvedValue(null);
      mockFetchByName.mockResolvedValue(null);

      // Queue game2 (which has artwork) during game1's sync
      service.on("progress", (p: ArtworkProgress) => {
        if (p.gameId === "game1" && p.phase === "querying") {
          void service.syncGames(["game2"]);
        }
      });

      const progressEvents: Array<ArtworkProgress> = [];
      service.on("progress", (p: ArtworkProgress) => progressEvents.push(p));

      await service.syncGames(["game1"]);

      // game2 should NOT have been processed since it already has artwork
      const syncedIds = new Set(progressEvents.map((p) => p.gameId));
      expect(syncedIds.has("game2")).toBe(false);
    });

    it("clears pending queue on cancel", async () => {
      const games = [
        makeGame({ id: "game1", title: "Game 1" }),
        makeGame({ id: "game2", title: "Game 2" }),
      ];
      const service = new ArtworkService(createMockLibraryService(games));
      await flushPromises();
      await service.setCredentials("user1", "pass1");
      await flushPromises();

      mockFetchByHash.mockResolvedValue(null);
      mockFetchByName.mockResolvedValue(null);

      // Queue game2 then cancel during game1's sync
      service.on("progress", (p: ArtworkProgress) => {
        if (p.gameId === "game1" && p.phase === "querying") {
          void service.syncGames(["game2"]);
          service.cancelSync();
        }
      });

      const progressEvents: Array<ArtworkProgress> = [];
      service.on("progress", (p: ArtworkProgress) => progressEvents.push(p));

      await service.syncGames(["game1"]);

      // game2 should NOT have been processed because sync was cancelled
      const syncedIds = new Set(progressEvents.map((p) => p.gameId));
      expect(syncedIds.has("game2")).toBe(false);
    });
  });

  describe("batch sync error handling", () => {
    it("stops batch on auth-failed error", async () => {
      const games = [
        makeGame({ id: "game1", title: "Game 1" }),
        makeGame({ id: "game2", title: "Game 2" }),
        makeGame({ id: "game3", title: "Game 3" }),
      ];
      const service = new ArtworkService(createMockLibraryService(games));
      await flushPromises();
      await service.setCredentials("baduser", "badpass");

      mockFetchByHash.mockRejectedValue(
        new ScreenScraperError("Invalid username or password.", 403, "auth-failed"),
      );

      const progressEvents: Array<ArtworkProgress> = [];
      service.on("progress", (p: ArtworkProgress) => progressEvents.push(p));

      const status = await service.syncAllGames();

      // Should stop after first game's auth failure — not process all 3
      expect(status.errors).toBe(1);
      expect(status.processed).toBeLessThanOrEqual(1);

      // Verify the error event has the correct errorCode
      const errorEvent = progressEvents.find((p) => p.phase === "error");
      if (!errorEvent) {
        throw new Error("Expected an error progress event");
      }
      expect(errorEvent.errorCode).toBe("auth-failed");
    });

    /** A service with five uncovered games and an account. */
    async function createBatchService() {
      const games = Array.from({ length: 5 }, (_, i) =>
        makeGame({ id: `game${i + 1}`, title: `Game ${i + 1}` }),
      );
      const libraryService = createMockLibraryService(games);
      const service = new ArtworkService(libraryService);
      await flushPromises();
      await service.setCredentials("user", "pass");
      return { libraryService, service };
    }

    it.each(["app-rejected", "quota-exceeded", "auth-failed"] as const)(
      "stops at the first %s and reports it as the reason",
      async (errorCode) => {
        const { libraryService, service } = await createBatchService();
        mockFetchByHash.mockRejectedValue(new ScreenScraperError("boom", 0, errorCode));

        const status = await service.syncAllGames();

        expect(status).toMatchObject({ errors: 1, processed: 1, stoppedBy: errorCode });
        expect(libraryService.updateGameBatched).not.toHaveBeenCalled();
      },
    );

    it.each(["timeout", "network-error", "rate-limited", "service-unavailable"] as const)(
      "gives up after three games in a row fail with %s",
      async (errorCode) => {
        const { libraryService, service } = await createBatchService();
        const failure = new ScreenScraperError("boom", 0, errorCode);
        mockFetchByHash.mockRejectedValue(failure);
        mockFetchByName.mockRejectedValue(failure);

        const status = await service.syncAllGames();

        expect(status).toMatchObject({ errors: 3, notFound: 0, stoppedBy: errorCode });
        expect(libraryService.updateGameBatched).not.toHaveBeenCalled();
      },
    );

    it("keeps going when failures are not consecutive", async () => {
      const { service } = await createBatchService();
      const failure = new ScreenScraperError("Timed out", 0, "timeout");
      mockFetchByHash
        .mockRejectedValueOnce(failure)
        .mockRejectedValueOnce(failure)
        .mockResolvedValueOnce(null)
        .mockRejectedValueOnce(failure)
        .mockRejectedValueOnce(failure);

      const status = await service.syncAllGames();

      expect(status).toMatchObject({ errors: 4, notFound: 1, processed: 5 });
      expect(status.stoppedBy).toBeUndefined();
    });

    it("does not start queued games after stopping", async () => {
      const { service } = await createBatchService();
      mockFetchByHash.mockImplementation(async () => {
        await service.syncGames(["game5"]);
        throw new ScreenScraperError("Quota", 430, "quota-exceeded");
      });

      const status = await service.syncAllGames();

      expect(mockFetchByHash).toHaveBeenCalledTimes(1);
      expect(status.stoppedBy).toBe("quota-exceeded");
    });
  });

  describe("gameplay-aware sync", () => {
    it("defers flushSave during gameplay", async () => {
      // Create 12 games so we cross the 10-game flush threshold
      const games = Array.from({ length: 12 }, (_, i) =>
        makeGame({ id: `g${i}`, title: `Game ${i}`, coverArt: undefined }),
      );
      const lib = createMockLibraryService(games);
      const service = new ArtworkService(lib);
      await flushPromises();
      await service.setCredentials("user1", "pass1");
      await flushPromises();

      mockFetchByHash.mockResolvedValue(null);

      // Activate gameplay mode before starting sync
      service.setGameplayActive(true);
      expect(service.isGameplayActive()).toBe(true);

      await service.syncAllGames();

      // flushSave should NOT have been called at the 10-game checkpoint
      // (only the final flush at the end of the batch)
      expect(lib.flushSave).toHaveBeenCalledTimes(1);
    });

    it("flushes normally when gameplay is not active", async () => {
      const games = Array.from({ length: 12 }, (_, i) =>
        makeGame({ id: `g${i}`, title: `Game ${i}`, coverArt: undefined }),
      );
      const lib = createMockLibraryService(games);
      const service = new ArtworkService(lib);
      await flushPromises();
      await service.setCredentials("user1", "pass1");
      await flushPromises();

      mockFetchByHash.mockResolvedValue(null);

      await service.syncAllGames();

      // 10-game checkpoint flush + final flush = 2 calls
      expect(lib.flushSave).toHaveBeenCalledTimes(2);
    });

    it("flushes deferred writes when gameplay ends", async () => {
      const lib = createMockLibraryService([]);
      const _service = new ArtworkService(lib);
      await flushPromises();

      // Simulate: sync is running and gameplay was active
      // setGameplayActive(false) should trigger a flush
      // We need to fake the syncing state
      const games = [makeGame({ id: "g1", title: "Game 1", coverArt: undefined })];
      const libWithGame = createMockLibraryService(games);
      const serviceWithGame = new ArtworkService(libWithGame);
      await flushPromises();
      await serviceWithGame.setCredentials("user1", "pass1");
      await flushPromises();

      // Stall the sync so we can test gameplay toggle mid-sync
      const stallControl = { resolve: () => {} };
      mockFetchByHash.mockImplementation(
        () =>
          new Promise<null>((resolve) => {
            stallControl.resolve = () => resolve(null);
          }),
      );

      serviceWithGame.setGameplayActive(true);
      const syncPromise = serviceWithGame.syncAllGames();
      await flushPromises();

      // End gameplay while sync is in progress — should trigger flush
      serviceWithGame.setGameplayActive(false);
      expect(libWithGame.flushSave).toHaveBeenCalled();

      stallControl.resolve();
      await syncPromise;
    });

    it("getSyncStatus reflects inProgress state", async () => {
      const lib = createMockLibraryService([]);
      const service = new ArtworkService(lib);
      await flushPromises();

      const status = service.getSyncStatus();
      expect(status).toEqual({ inProgress: false });
    });

    it("continues syncing during gameplay instead of pausing", async () => {
      const games = [
        makeGame({ id: "g1", title: "Game 1", coverArt: undefined }),
        makeGame({ id: "g2", title: "Game 2", coverArt: undefined }),
      ];
      const lib = createMockLibraryService(games);
      const service = new ArtworkService(lib);
      await flushPromises();
      await service.setCredentials("user1", "pass1");
      await flushPromises();

      let callCount = 0;
      mockFetchByHash.mockImplementation(async () => {
        callCount++;
        return null;
      });

      // Activate gameplay before sync
      service.setGameplayActive(true);

      await service.syncAllGames();

      // Both games should have been processed — sync was not blocked
      // Each game: 1 fetchByHash call, 2 games = 2 calls
      expect(callCount).toBe(2);
    });
  });

  describe("batched saves during sync", () => {
    it("uses updateGameBatched during sync instead of updateGame", async () => {
      const game = makeGame({ id: "g1", coverArt: undefined });
      const lib = createMockLibraryService([game]);
      const service = new ArtworkService(lib);
      await flushPromises();
      await service.setCredentials("user1", "pass1");
      await flushPromises();

      mockFetchByHash.mockResolvedValue({
        title: "Test Game",
        media: {},
      });

      await service.syncAllGames();

      expect(lib.updateGameBatched).toHaveBeenCalled();
      expect(lib.updateGame).not.toHaveBeenCalled();
      expect(lib.flushSave).toHaveBeenCalled();
    });

    it("uses updateGame for single syncGame (not batch)", async () => {
      const game = makeGame({ id: "g1", coverArt: undefined });
      const lib = createMockLibraryService([game]);
      const service = new ArtworkService(lib);
      await flushPromises();
      await service.setCredentials("user1", "pass1");
      await flushPromises();

      mockFetchByHash.mockResolvedValue({
        title: "Test Game",
        media: {},
      });

      await service.syncGame("g1");

      expect(lib.updateGame).toHaveBeenCalled();
      expect(lib.updateGameBatched).not.toHaveBeenCalled();
    });
  });

  describe("metadata backfill", () => {
    const savedLogin = JSON.stringify({ screenscraper: { userId: "u", userPassword: "p" } });
    const fullAnswer = {
      title: "Found",
      genre: "Platform",
      players: 2,
      rating: 0.8,
      releaseDate: "1985-09-13",
      romRegions: ["us"],
      media: { boxArt2d: "https://example.com/box.png" },
    };

    /** Previously synced games with only a genre. */
    function syncedGames(count: number): Array<Game> {
      return Array.from({ length: count }, (_, i) =>
        makeGame({
          id: `g${i}`,
          title: `Game ${i}`,
          coverArt: `artwork://g${i}.png`,
          metadata: { genre: "Original" },
          romHashes: { crc32: "c", sha1: "s", md5: `md5-${i}` },
        }),
      );
    }

    /** Resolves once the backfill has run to its end, which always saves. */
    async function backfillEnd(lib: LibraryService): Promise<void> {
      await vi.waitFor(() => expect(lib.flushSave).toHaveBeenCalled());
      await flushPromises();
    }

    function checkedIds(lib: LibraryService): Array<string> {
      return lib
        .getGames()
        .filter((game) => game.metadataCheckedVersion === METADATA_FIELDS_VERSION)
        .map((game) => game.id);
    }

    beforeEach(() => {
      mockReadFile.mockResolvedValue(savedLogin);
    });

    it("fills missing fields, keeps existing ones and doesn't touch artwork", async () => {
      const lib = createMockLibraryService(syncedGames(1));
      const download = vi.spyOn(ArtworkService.prototype, "downloadArtwork");
      const service = new ArtworkService(lib);
      const updated = vi.fn();
      service.on("gameUpdated", updated);
      mockFetchByHash.mockResolvedValue(fullAnswer);

      await backfillEnd(lib);

      expect(lib.getGame("g0")).toMatchObject({
        coverArt: "artwork://g0.png",
        metadata: { genre: "Original", players: 2, rating: 0.8, releaseDate: "1985-09-13" },
        romRegions: ["us"],
      });
      expect(mockFetchByHash).toHaveBeenCalledExactlyOnceWith("md5-0", "nes", {
        throwOnUnmatchedLimit: true,
      });
      expect(mockFetchByName).not.toHaveBeenCalled();
      expect(download).not.toHaveBeenCalled();
      // The library window patches the card from this event
      expect(updated).toHaveBeenCalledExactlyOnceWith({
        gameId: "g0",
        updates: {
          metadata: { genre: "Original", players: 2, rating: 0.8, releaseDate: "1985-09-13" },
          romRegions: ["us"],
          system: "NES",
        },
      });
      download.mockRestore();
    });

    it.each([
      ["no match", null],
      ["a match without the missing fields", { title: "Found", media: {} }],
    ])("doesn't ask again on the next launch after %s", async (_name, answer) => {
      const lib = createMockLibraryService(syncedGames(2));
      mockFetchByHash.mockResolvedValue(answer);
      const first = new ArtworkService(lib);
      const updated = vi.fn();
      first.on("gameUpdated", updated);
      await backfillEnd(lib);
      expect(mockFetchByHash).toHaveBeenCalledTimes(2);
      expect(updated).not.toHaveBeenCalled();

      const _second = new ArtworkService(lib);
      await flushPromises();
      expect(mockFetchByHash).toHaveBeenCalledTimes(2);
    });

    it("counts a sync that matched by hash as a check, but not one that matched by name", async () => {
      const lib = createMockLibraryService([makeGame({ id: "hash" }), makeGame({ id: "name" })]);
      const service = new ArtworkService(lib);
      await flushPromises();
      mockFetchByHash.mockResolvedValueOnce({ title: "Found", media: {}, romRegions: ["us"] });
      mockFetchByName.mockResolvedValue({ title: "Found", media: {} });
      await service.syncAllGames();
      expect(checkedIds(lib)).toEqual(["hash"]);
    });

    it.each([
      ["the per-minute limit", new ScreenScraperError("slow down", 429, "rate-limited")],
      ["the daily limit", new ScreenScraperError("HTTP 430", 430, "quota-exceeded")],
      ["the unrecognized ROM limit", new ScreenScraperError("HTTP 431", 431, "network-error")],
      ["a rejected login", new ScreenScraperError("login", 403, "auth-failed")],
      ["a refused app", new ScreenScraperError("refused", 403, "app-rejected")],
      ["a busy server", new ScreenScraperError("busy", 401, "service-unavailable")],
    ])("stops at %s and resumes on the next launch", async (_name, error) => {
      const lib = createMockLibraryService(syncedGames(3));
      mockFetchByHash.mockResolvedValueOnce(fullAnswer).mockRejectedValueOnce(error);
      const _first = new ArtworkService(lib);
      await backfillEnd(lib);
      expect(mockFetchByHash).toHaveBeenCalledTimes(2);
      // Without this option the client would report the unrecognized ROM limit as no match
      expect(mockFetchByHash).toHaveBeenLastCalledWith(expect.any(String), "nes", {
        throwOnUnmatchedLimit: true,
      });
      expect(checkedIds(lib)).toEqual(["g0"]);

      mockFetchByHash.mockResolvedValue(fullAnswer);
      const _second = new ArtworkService(lib);
      await vi.waitFor(() => expect(checkedIds(lib)).toEqual(["g0", "g1", "g2"]));
      expect(mockFetchByHash).toHaveBeenCalledTimes(4);
    });

    it("gives up when several lookups in a row fail", async () => {
      const lib = createMockLibraryService(syncedGames(MAX_BACKFILL_FAILURES_IN_A_ROW + 2));
      mockFetchByHash.mockRejectedValue(new ScreenScraperError("offline", 0, "network-error"));
      const _service = new ArtworkService(lib);
      await backfillEnd(lib);
      expect(mockFetchByHash).toHaveBeenCalledTimes(MAX_BACKFILL_FAILURES_IN_A_ROW);
      expect(checkedIds(lib)).toEqual([]);
    });

    it("skips past answers it can't read", async () => {
      const unreadable = MAX_BACKFILL_FAILURES_IN_A_ROW + 1;
      const lib = createMockLibraryService(syncedGames(unreadable + 1));
      for (let i = 0; i < unreadable; i++) {
        mockFetchByHash.mockRejectedValueOnce(new ScreenScraperError("bad", 0, "parse-error"));
      }
      mockFetchByHash.mockResolvedValue(fullAnswer);
      const _service = new ArtworkService(lib);
      await backfillEnd(lib);
      expect(checkedIds(lib)).toEqual([`g${unreadable}`]);
    });

    it("looks up a limited number of games per launch", async () => {
      const lib = createMockLibraryService(syncedGames(MAX_BACKFILL_LOOKUPS_PER_LAUNCH + 5));
      mockFetchByHash.mockResolvedValue(null);
      const _service = new ArtworkService(lib);
      await vi.waitFor(() =>
        expect(mockFetchByHash).toHaveBeenCalledTimes(MAX_BACKFILL_LOOKUPS_PER_LAUNCH),
      );
      await flushPromises();
      expect(mockFetchByHash).toHaveBeenCalledTimes(MAX_BACKFILL_LOOKUPS_PER_LAUNCH);
    });

    it("waits for a sync the user starts, then carries on", async () => {
      const games = [...syncedGames(2), makeGame({ id: "new", title: "New" })];
      const lib = createMockLibraryService(games);
      const order: Array<string> = [];
      const pending = new Map<string, () => void>();
      mockFetchByHash.mockImplementation((md5: string) => {
        order.push(md5);
        return new Promise((resolve) => pending.set(md5, () => resolve(null)));
      });

      const service = new ArtworkService(lib);
      await vi.waitFor(() => expect(order).toEqual(["md5-0"]));

      const sync = service.syncAllGames();
      const newGameMd5 = makeGame().romHashes.md5;
      await vi.waitFor(() => expect(order).toEqual(["md5-0", newGameMd5]));

      // The lookup already in flight finishes, but the next one isn't sent
      pending.get("md5-0")?.();
      await flushPromises();
      expect(order).toEqual(["md5-0", newGameMd5]);

      pending.get(newGameMd5)?.();
      await sync;
      await vi.waitFor(() => expect(order).toEqual(["md5-0", newGameMd5, "md5-1"]));
    });

    it("waits for a single-game sync", async () => {
      const lib = createMockLibraryService([...syncedGames(1), makeGame({ id: "new" })]);
      let finish = () => {};
      mockFetchByHash.mockImplementationOnce(
        () => new Promise((resolve) => (finish = () => resolve(null))),
      );
      // Hold the backfill back until the sync has started
      const service = new ArtworkService(lib);
      service.setGameplayActive(true);
      await flushPromises();
      const sync = service.syncGame("new");
      service.setGameplayActive(false);
      await flushPromises();
      expect(mockFetchByHash).toHaveBeenCalledTimes(1);

      finish();
      await sync;
      await vi.waitFor(() =>
        expect(mockFetchByHash).toHaveBeenLastCalledWith("md5-0", "nes", {
          throwOnUnmatchedLimit: true,
        }),
      );
    });

    it("waits while a game is running, even when a sync ends meanwhile", async () => {
      const lib = createMockLibraryService(syncedGames(1));
      const service = new ArtworkService(lib);
      service.setGameplayActive(true);
      await service.syncAllGames();
      await flushPromises();
      expect(mockFetchByHash).not.toHaveBeenCalled();

      service.setGameplayActive(false);
      await vi.waitFor(() => expect(mockFetchByHash).toHaveBeenCalledTimes(1));
    });

    it("does nothing without a saved login or without developer credentials", async () => {
      const lib = createMockLibraryService(syncedGames(1));
      mockReadFile.mockResolvedValue("{}");
      const _withoutLogin = new ArtworkService(lib);
      await flushPromises();

      mockReadFile.mockResolvedValue(savedLogin);
      delete process.env.SCREENSCRAPER_DEV_ID;
      const _withoutDevCredentials = new ArtworkService(lib);
      await flushPromises();

      expect(mockFetchByHash).not.toHaveBeenCalled();
      expect(lib.updateGameBatched).not.toHaveBeenCalled();
    });
  });

  describe("rate limit", () => {
    it("gives callers that wait at the same time separate slots", async () => {
      vi.mocked(
        (ArtworkService.prototype as unknown as { waitForRateLimit: MockInstance })
          .waitForRateLimit,
      ).mockRestore();
      const service = new ArtworkService(createMockLibraryService());
      await flushPromises();
      const internals = service as unknown as {
        sleep: MockInstance;
        waitForRateLimit: () => Promise<void>;
      };

      vi.useFakeTimers({ now: 1_000_000 });
      try {
        await Promise.all([
          internals.waitForRateLimit(),
          internals.waitForRateLimit(),
          internals.waitForRateLimit(),
        ]);
      } finally {
        vi.useRealTimers();
      }
      expect(internals.sleep.mock.calls).toEqual([
        [RATE_LIMIT_DELAY_MS],
        [2 * RATE_LIMIT_DELAY_MS],
      ]);
    });
  });

  describe("pipelined batch sync", () => {
    const DOWNLOAD_MS = 5000;

    /** Timeline of API calls, download starts/ends and progress, stamped with fake time. */
    let timeline: Array<{ event: string; gameId: string; at: number }>;

    function foundInfo(gameId: string) {
      return {
        title: `Title ${gameId}`,
        media: { boxArt2d: `https://screenscraper.fr/medias/${gameId}.png` },
      };
    }

    /** md5 per game so the fake client can tell which game a request is for. */
    function makeBatchGames(count: number): Array<Game> {
      return Array.from({ length: count }, (_, i) =>
        makeGame({
          id: `game${i + 1}`,
          title: `Game ${i + 1}`,
          romHashes: { crc32: "", sha1: "", md5: `md5-game${i + 1}` },
        }),
      );
    }

    async function createSyncService(games: Array<Game>) {
      const service = new ArtworkService(createMockLibraryService(games));
      await flushPromises();
      await service.setCredentials("user", "pass");
      await flushPromises();
      service.on("progress", (p: ArtworkProgress) => {
        timeline.push({ event: p.phase, gameId: p.gameId, at: Date.now() });
      });
      return service;
    }

    /** Download fake that takes DOWNLOAD_MS of fake time; `fail` rejects instead. */
    function stubSlowDownloads(service: ArtworkService, fail = new Set<string>()) {
      return vi.spyOn(service, "downloadArtwork").mockImplementation((_url, filename) => {
        const gameId = filename.replace(/\.png$/, "");
        timeline.push({ event: "download-start", gameId, at: Date.now() });
        return new Promise((resolve, reject) => {
          setTimeout(() => {
            timeline.push({ event: "download-end", gameId, at: Date.now() });
            if (fail.has(gameId)) {
              reject(new Error(`CDN exploded for ${gameId}`));
            } else {
              resolve(`/tmp/gamelord-test/artwork/${filename}`);
            }
          }, DOWNLOAD_MS);
        });
      });
    }

    function indexOf(event: string, gameId: string): number {
      return timeline.findIndex((e) => e.event === event && e.gameId === gameId);
    }

    beforeEach(() => {
      timeline = [];
      // Use the real rate limiter and sleep, driven by fake timers
      const proto = ArtworkService.prototype as unknown as Record<string, MockInstance>;
      proto.sleep.mockRestore();
      proto.waitForRateLimit.mockRestore();

      mockFetchByHash.mockImplementation(async (md5: string) => {
        const gameId = md5.replace("md5-", "");
        timeline.push({ event: "api", gameId, at: Date.now() });
        return foundInfo(gameId);
      });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    async function runBatch(service: ArtworkService, gameIds: Array<string>) {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
      const syncPromise = service.syncGames(gameIds);
      await vi.runAllTimersAsync();
      return syncPromise;
    }

    it("queries the next game while the previous game's download is still running", async () => {
      const service = await createSyncService(makeBatchGames(3));
      stubSlowDownloads(service);

      const status = await runBatch(service, ["game1", "game2", "game3"]);

      expect(indexOf("api", "game2")).toBeGreaterThan(-1);
      expect(indexOf("api", "game2")).toBeLessThan(indexOf("download-end", "game1"));
      expect(indexOf("api", "game3")).toBeLessThan(indexOf("download-end", "game2"));
      expect(status).toMatchObject({ processed: 3, found: 3, notFound: 0, errors: 0 });
    });

    it("emits each game's done only after its own download settles, in per-game order", async () => {
      const service = await createSyncService(makeBatchGames(3));
      stubSlowDownloads(service);

      await runBatch(service, ["game1", "game2", "game3"]);

      for (const gameId of ["game1", "game2", "game3"]) {
        const phases = timeline
          .filter((e) => e.gameId === gameId && !["api", "download-start"].includes(e.event))
          .map((e) => e.event);
        expect(phases).toEqual(["hashing", "querying", "download-end", "done"]);
      }
    });

    it("bounds concurrent downloads", async () => {
      const service = await createSyncService(makeBatchGames(6));
      let active = 0;
      let maxActive = 0;
      vi.spyOn(service, "downloadArtwork").mockImplementation((_url, filename) => {
        active++;
        maxActive = Math.max(maxActive, active);
        return new Promise((resolve) => {
          // Much slower than the rate limit so downloads would pile up if unbounded
          setTimeout(() => {
            active--;
            resolve(`/tmp/gamelord-test/artwork/${filename}`);
          }, 20_000);
        });
      });

      const status = await runBatch(
        service,
        makeBatchGames(6).map((g) => g.id),
      );

      expect(maxActive).toBe(MAX_CONCURRENT_DOWNLOADS);
      expect(status.found).toBe(6);
    });

    it("keeps consecutive API requests at least RATE_LIMIT_DELAY_MS apart, one at a time", async () => {
      const service = await createSyncService(makeBatchGames(4));
      stubSlowDownloads(service);

      let inFlight = 0;
      let maxInFlight = 0;
      const requestTimes: Array<number> = [];
      const trackRequest = async <T>(result: T): Promise<T> => {
        requestTimes.push(Date.now());
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 300));
        inFlight--;
        return result;
      };
      // game2 misses by hash so it also exercises the rate-limited name fallback
      mockFetchByHash.mockImplementation((md5: string) => {
        const gameId = md5.replace("md5-", "");
        return trackRequest(gameId === "game2" ? null : foundInfo(gameId));
      });
      mockFetchByName.mockImplementation(() => trackRequest(foundInfo("game2")));

      const status = await runBatch(service, ["game1", "game2", "game3", "game4"]);

      expect(requestTimes).toHaveLength(5);
      for (let i = 1; i < requestTimes.length; i++) {
        expect(requestTimes[i] - requestTimes[i - 1]).toBeGreaterThanOrEqual(RATE_LIMIT_DELAY_MS);
      }
      expect(maxInFlight).toBe(1);
      expect(status.found).toBe(4);
    });

    it("reports a rejected download as an error for that game and finishes the rest", async () => {
      const service = await createSyncService(makeBatchGames(3));
      stubSlowDownloads(service, new Set(["game1"]));
      const progress: Array<ArtworkProgress> = [];
      service.on("progress", (p: ArtworkProgress) => progress.push(p));

      const status = await runBatch(service, ["game1", "game2", "game3"]);

      const terminal = (gameId: string) =>
        progress.filter(
          (p) => p.gameId === gameId && ["done", "not-found", "error"].includes(p.phase),
        );
      expect(terminal("game1")).toEqual([
        expect.objectContaining({ phase: "error", error: "CDN exploded for game1", current: 1 }),
      ]);
      expect(terminal("game2")).toEqual([expect.objectContaining({ phase: "done", current: 2 })]);
      expect(terminal("game3")).toEqual([expect.objectContaining({ phase: "done", current: 3 })]);
      expect(status).toMatchObject({ processed: 3, found: 2, notFound: 0, errors: 1 });
    });

    it("stops querying on cancel, settles in-flight downloads, and emits nothing for unstarted games", async () => {
      const service = await createSyncService(makeBatchGames(4));
      stubSlowDownloads(service);
      mockFetchByHash.mockImplementation(async (md5: string) => {
        const gameId = md5.replace("md5-", "");
        timeline.push({ event: "api", gameId, at: Date.now() });
        if (gameId === "game2") {
          service.cancelSync();
        }
        return foundInfo(gameId);
      });

      await runBatch(service, ["game1", "game2", "game3", "game4"]);

      const touched = new Set(timeline.map((e) => e.gameId));
      expect(touched).toEqual(new Set(["game1", "game2"]));
      expect(mockFetchByHash).toHaveBeenCalledTimes(2);
      // Games already started still finish once their downloads settle
      expect(indexOf("done", "game1")).toBeGreaterThan(indexOf("download-end", "game1"));
      expect(indexOf("done", "game2")).toBeGreaterThan(indexOf("download-end", "game2"));
    });
  });
});
