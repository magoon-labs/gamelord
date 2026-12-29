/** Select value meaning "don't filter by decade". */
export const ALL_DECADES = "all";

function parseDecadeStart(releaseDate?: string): number | undefined {
  if (!releaseDate) {
    return undefined;
  }
  const match = /^\s*(\d{4})/.exec(releaseDate);
  if (!match) {
    return undefined;
  }
  const year = Number(match[1]);
  if (!Number.isFinite(year) || year < 1950 || year > 2100) {
    return undefined;
  }
  return Math.floor(year / 10) * 10;
}

function formatDecadeStart(decadeStart: number): string {
  if (decadeStart >= 1900 && decadeStart < 2000) {
    return `${String(decadeStart % 100).padStart(2, "0")}s`;
  }
  return `${decadeStart}s`;
}

/** Formats a game's `releaseDate` into a decade label (e.g. `"80s"`, `"90s"`, `"2000s"`). */
export function getDecadeLabel(releaseDate?: string): string | undefined {
  const decadeStart = parseDecadeStart(releaseDate);
  return decadeStart === undefined ? undefined : formatDecadeStart(decadeStart);
}

/** Distinct decades present in `games`, sorted chronologically. Games without a valid releaseDate are skipped. */
export function getDecades(games: ReadonlyArray<{ releaseDate?: string }>): Array<string> {
  const decadeStarts = new Set<number>();
  for (const game of games) {
    const decadeStart = parseDecadeStart(game.releaseDate);
    if (decadeStart !== undefined) {
      decadeStarts.add(decadeStart);
    }
  }
  return Array.from(decadeStarts)
    .sort((a, b) => a - b)
    .map(formatDecadeStart);
}

/**
 * Narrows `games` to the selected decade. `ALL_DECADES` returns `games` unchanged,
 * so games without a release date only appear when no decade is selected.
 */
export function filterByDecade<T extends { releaseDate?: string }>(
  games: Array<T>,
  selectedDecade: string,
): Array<T> {
  if (selectedDecade === ALL_DECADES) {
    return games;
  }
  return games.filter((game) => getDecadeLabel(game.releaseDate) === selectedDecade);
}
