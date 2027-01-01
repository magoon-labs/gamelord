import type { ScreenScraperGameInfo } from "../../types/artwork";
import { type Game, getRegionalSystemName } from "../../types/library";

/**
 * Version of the set of fields the metadata backfill looks for. Each answered
 * lookup stamps it on the game, so a field ScreenScraper has no value for isn't
 * asked for again. Raise it when adding a field, and every game that's missing
 * something is checked once more.
 */
export const METADATA_FIELDS_VERSION = 1;

/** Systems whose games have a disc serial, which cheat lookup needs. */
const DISC_SERIAL_SYSTEMS = new Set(["psx", "saturn"]);

function isMissing(value: unknown): boolean {
  return value === undefined || value === null || value === "" || Number.isNaN(value);
}

function isMissingSerial(game: Game): boolean {
  return DISC_SERIAL_SYSTEMS.has(game.systemId) && isMissing(game.serial);
}

/** Whether a previously synced game lacks a field that hasn't been looked up yet. */
export function needsMetadataBackfill(game: Game): boolean {
  if (!game.metadata || (game.metadataCheckedVersion ?? 0) >= METADATA_FIELDS_VERSION) {
    return false;
  }
  const { genre, players, rating, releaseDate } = game.metadata;
  return (
    [genre, players, rating, releaseDate].some(isMissing) ||
    !game.romRegions?.length ||
    isMissingSerial(game)
  );
}

/**
 * Updates that fill in what `game` is missing from `info`. Fields the game
 * already has are left out, and so is artwork. Empty when there's nothing to add.
 */
export function missingFieldUpdates(game: Game, info: ScreenScraperGameInfo): Partial<Game> {
  const updates: Partial<Game> = {};

  const fetched: NonNullable<Game["metadata"]> = {
    description: info.synopsis,
    developer: info.developer,
    genre: info.genre,
    players: info.players,
    publisher: info.publisher,
    rating: info.rating,
    releaseDate: info.releaseDate,
  };
  const current = game.metadata ?? {};
  const added = Object.entries(fetched).filter(
    ([field, value]) => !isMissing(value) && isMissing(current[field as keyof typeof current]),
  );
  if (added.length > 0) {
    updates.metadata = { ...current, ...Object.fromEntries(added) };
  }

  if (!game.romRegions?.length && info.romRegions?.length) {
    updates.romRegions = info.romRegions;
    // The display name follows the region (e.g. "Super Famicom" for JP SNES ROMs)
    const regionalName = getRegionalSystemName(game.systemId, info.romRegions[0]);
    if (regionalName && regionalName !== game.system) {
      updates.system = regionalName;
    }
  }

  if (isMissingSerial(game)) {
    if (info.romSerial) {
      updates.serial = info.romSerial;
    }
    // Group discs too, unless an .m3u playlist or an earlier sync already did
    if (!game.m3uPath && !game.discGroup && info.gameId) {
      updates.discGroup = `ss:${info.gameId}:${game.systemId}`;
      if (game.discNumber === undefined && info.discNumber !== undefined) {
        updates.discNumber = info.discNumber;
      }
    }
  }

  return updates;
}
