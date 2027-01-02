import { describe, expect, it } from "vitest";
import { ALL_DECADES, filterByDecade, getDecadeLabel, getDecades } from "./decadeFilter";

const games = [
  { id: "1", releaseDate: "1991-06-23" },
  { id: "2", releaseDate: "1985-10-18" },
  { id: "3" },
  { id: "4", releaseDate: "2001-11-18" },
  { id: "5", releaseDate: "1996-02-27" },
  { id: "6", releaseDate: "2012" },
];

describe("getDecadeLabel", () => {
  it("formats decades as four-digit labels including bare years", () => {
    expect(getDecadeLabel("1979-01-01")).toBe("1970s");
    expect(getDecadeLabel("1985-10-18")).toBe("1980s");
    expect(getDecadeLabel("1991")).toBe("1990s");
    expect(getDecadeLabel("1999-12-31")).toBe("1990s");
    expect(getDecadeLabel("2000-03-04")).toBe("2000s");
    expect(getDecadeLabel("2012")).toBe("2010s");
    expect(getDecadeLabel("2015-05-19")).toBe("2010s");
  });

  it("returns undefined for missing or invalid dates", () => {
    expect(getDecadeLabel()).toBeUndefined();
    expect(getDecadeLabel("")).toBeUndefined();
    expect(getDecadeLabel("unknown")).toBeUndefined();
  });
});

describe("getDecades", () => {
  it("returns unique non-empty decades sorted chronologically", () => {
    expect(getDecades(games)).toEqual(["1980s", "1990s", "2000s", "2010s"]);
  });

  it("returns an empty array when no games have a valid releaseDate", () => {
    expect(getDecades([{ id: "1" }, { id: "2", releaseDate: "" }])).toEqual([]);
  });
});

describe("filterByDecade", () => {
  it("returns every game, including ones without a releaseDate, for ALL_DECADES", () => {
    expect(filterByDecade(games, ALL_DECADES)).toBe(games);
  });

  it("matches only games in the selected decade, including bare years", () => {
    expect(filterByDecade(games, "1990s").map((game) => game.id)).toEqual(["1", "5"]);
    expect(filterByDecade(games, "2000s").map((game) => game.id)).toEqual(["4"]);
    expect(filterByDecade(games, "2010s").map((game) => game.id)).toEqual(["6"]);
  });

  it("returns an empty array when no games match", () => {
    expect(filterByDecade(games, "1970s")).toEqual([]);
  });
});
