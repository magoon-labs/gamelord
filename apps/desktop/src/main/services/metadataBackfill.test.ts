// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { ScreenScraperGameInfo } from "../../types/artwork";
import type { Game } from "../../types/library";
import {
  METADATA_FIELDS_VERSION,
  missingFieldUpdates,
  needsMetadataBackfill,
} from "./metadataBackfill";

const COMPLETE_METADATA = {
  genre: "Platform",
  players: 2,
  rating: 0,
  releaseDate: "1990-11-21",
};

function makeGame(overrides: Partial<Game> = {}): Game {
  return {
    id: "game1",
    metadata: COMPLETE_METADATA,
    romHashes: { crc32: "c", md5: "m", sha1: "s" },
    romPath: "/roms/game.sfc",
    romRegions: ["us"],
    system: "Super Nintendo Entertainment System",
    systemId: "snes",
    title: "Game",
    ...overrides,
  };
}

function makeInfo(overrides: Partial<ScreenScraperGameInfo> = {}): ScreenScraperGameInfo {
  return { media: {}, title: "Game", ...overrides };
}

describe("needsMetadataBackfill", () => {
  it("skips games with every field, including a rating of 0", () => {
    expect(needsMetadataBackfill(makeGame())).toBe(false);
  });

  it.each(["genre", "players", "rating", "releaseDate"] as const)(
    "picks a game without %s",
    (field) => {
      const metadata = { ...COMPLETE_METADATA, [field]: undefined };
      expect(needsMetadataBackfill(makeGame({ metadata }))).toBe(true);
    },
  );

  it("picks a game without a region", () => {
    expect(needsMetadataBackfill(makeGame({ romRegions: undefined }))).toBe(true);
    expect(needsMetadataBackfill(makeGame({ romRegions: [] }))).toBe(true);
  });

  it("picks a game without a serial only on systems that use one", () => {
    expect(needsMetadataBackfill(makeGame({ systemId: "psx" }))).toBe(true);
    expect(needsMetadataBackfill(makeGame({ serial: "SLUS-00551", systemId: "psx" }))).toBe(false);
  });

  it("leaves games that were never synced to the normal sync", () => {
    expect(needsMetadataBackfill(makeGame({ metadata: undefined }))).toBe(false);
  });

  it("rechecks a game only when the set of fields has changed", () => {
    const game = makeGame({ metadata: {} });
    expect(
      needsMetadataBackfill({ ...game, metadataCheckedVersion: METADATA_FIELDS_VERSION }),
    ).toBe(false);
    expect(
      needsMetadataBackfill({ ...game, metadataCheckedVersion: METADATA_FIELDS_VERSION - 1 }),
    ).toBe(true);
  });
});

describe("missingFieldUpdates", () => {
  it("returns nothing when the game has every field ScreenScraper sent", () => {
    const info = makeInfo({ genre: "Other", players: 4, rating: 1, romRegions: ["jp"] });
    expect(missingFieldUpdates(makeGame(), info)).toEqual({});
  });

  it("adds missing fields and keeps the rest", () => {
    const game = makeGame({ metadata: { description: "Mine", genre: "Platform" } });
    const info = makeInfo({ genre: "Other", players: 4, synopsis: "Theirs" });
    expect(missingFieldUpdates(game, info)).toEqual({
      metadata: { description: "Mine", genre: "Platform", players: 4 },
    });
  });

  it("ignores values ScreenScraper sent in a form that can't be read", () => {
    const game = makeGame({ metadata: {} });
    expect(missingFieldUpdates(game, makeInfo({ genre: "", rating: Number.NaN }))).toEqual({});
  });

  it("names the system after a region it fills in", () => {
    const game = makeGame({ romRegions: undefined });
    expect(missingFieldUpdates(game, makeInfo({ romRegions: ["jp"] }))).toEqual({
      romRegions: ["jp"],
      system: "Super Famicom",
    });
  });

  it("adds the serial and disc group to a disc game", () => {
    const game = makeGame({ systemId: "psx" });
    const info = makeInfo({ discNumber: 2, gameId: "42", romSerial: "SLUS-00551" });
    expect(missingFieldUpdates(game, info)).toEqual({
      discGroup: "ss:42:psx",
      discNumber: 2,
      serial: "SLUS-00551",
    });
    expect(missingFieldUpdates({ ...game, m3uPath: "/roms/game.m3u" }, info)).toEqual({
      serial: "SLUS-00551",
    });
  });

  it("doesn't group cartridge games", () => {
    expect(missingFieldUpdates(makeGame(), makeInfo({ gameId: "42" }))).toEqual({});
  });
});
