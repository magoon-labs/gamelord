// @vitest-environment node
import { EventEmitter } from "node:events";
import https from "node:https";
import { PassThrough } from "node:stream";
import { afterEach, describe, it, expect, vi } from "vitest";
import { ScreenScraperClient, ScreenScraperError } from "./ScreenScraperClient";

const dummyCredentials = {
  devId: "testdev",
  devPassword: "testpass",
  userId: "testuser",
  userPassword: "testuserpass",
};

/** Realistic fixture based on actual ScreenScraper jeuInfos responses. */
function makeGameResponseFixture(overrides?: Record<string, unknown>) {
  return {
    header: { APIversion: "2", success: "true" },
    response: {
      jeu: {
        id: "12345",
        noms: [
          { region: "jp", text: "Super Mario Bros." },
          { region: "us", text: "Super Mario Bros." },
          { region: "eu", text: "Super Mario Bros." },
        ],
        synopsis: [
          { langue: "fr", text: "Un jeu de plateforme classique." },
          { langue: "en", text: "A classic platform game featuring Mario." },
          { langue: "de", text: "Ein klassisches Plattformspiel." },
        ],
        developpeur: { text: "Nintendo R&D4" },
        editeur: { text: "Nintendo" },
        joueurs: { text: "2" },
        note: { text: "18" },
        dates: [
          { region: "jp", text: "1985-09-13" },
          { region: "us", text: "1985-10-18" },
          { region: "eu", text: "1987-05-15" },
        ],
        genres: [
          {
            noms: [
              { langue: "en", text: "Platform" },
              { langue: "fr", text: "Plateforme" },
            ],
          },
          {
            noms: [
              { langue: "en", text: "Action" },
              { langue: "fr", text: "Action" },
            ],
          },
        ],
        medias: [
          {
            type: "box-2D",
            region: "us",
            url: "https://screenscraper.fr/medias/box2d-us.png",
            format: "png",
          },
          {
            type: "box-2D",
            region: "jp",
            url: "https://screenscraper.fr/medias/box2d-jp.png",
            format: "png",
          },
          {
            type: "box-2D",
            region: "eu",
            url: "https://screenscraper.fr/medias/box2d-eu.png",
            format: "png",
          },
          {
            type: "box-3D",
            region: "us",
            url: "https://screenscraper.fr/medias/box3d-us.png",
            format: "png",
          },
          {
            type: "ss",
            region: "us",
            url: "https://screenscraper.fr/medias/ss-us.png",
            format: "png",
          },
          {
            type: "fanart",
            region: "wor",
            url: "https://screenscraper.fr/medias/fanart-wor.png",
            format: "png",
          },
        ],
        ...overrides,
      },
    },
  };
}

function makeSearchResponseFixture() {
  return {
    header: { APIversion: "2", success: "true" },
    response: {
      jeux: [
        {
          id: "12345",
          noms: [{ region: "us", text: "Super Mario Bros." }],
          developpeur: { text: "Nintendo R&D4" },
          editeur: { text: "Nintendo" },
          joueurs: { text: "2" },
          note: { text: "18" },
          dates: [{ region: "us", text: "1985-10-18" }],
          genres: [{ noms: [{ langue: "en", text: "Platform" }] }],
          synopsis: [{ langue: "en", text: "A classic platformer." }],
          medias: [
            {
              type: "box-2D",
              region: "us",
              url: "https://screenscraper.fr/medias/box2d-us.png",
              format: "png",
            },
          ],
        },
      ],
    },
  };
}

/** Assert a value is non-null and return it with narrowed type. */
function assertDefined<T>(
  value: T | null | undefined,
  message = "Expected value to be defined",
): T {
  if (value === null || value === undefined) {
    throw new Error(message);
  }
  return value;
}

/** Make every HTTPS request answer with the given status and body. */
function respondWith(statusCode: number, body = "{}") {
  vi.spyOn(https, "get").mockImplementation(((...args: Array<unknown>) => {
    const onResponse = args.at(-1) as (response: PassThrough) => void;
    const response = Object.assign(new PassThrough(), { headers: {}, statusCode });
    queueMicrotask(() => {
      onResponse(response);
      response.end(body);
    });
    return Object.assign(new EventEmitter(), { destroy: vi.fn(), setTimeout: vi.fn() });
  }) as unknown as typeof https.get);
}

describe("ScreenScraperClient", () => {
  describe("HTTP status handling", () => {
    afterEach(() => vi.restoreAllMocks());

    const client = new ScreenScraperClient(dummyCredentials);
    const requests = [
      ["the login check", () => client.validateCredentials()],
      ["a hash lookup", () => client.fetchByHash("abc", "nes")],
      ["a name search", () => client.fetchByName("Mario", "nes")],
    ] as const;

    describe.each(requests)("%s", (_name, request) => {
      it.each([
        [401, "service-unavailable"],
        [423, "service-unavailable"],
        [500, "service-unavailable"],
        [503, "service-unavailable"],
        [426, "app-rejected"],
        [429, "rate-limited"],
        [430, "quota-exceeded"],
      ])("reports HTTP %i as %s", async (statusCode, errorCode) => {
        respondWith(statusCode);
        await expect(request()).rejects.toMatchObject({ errorCode, statusCode });
      });
    });

    it("blames the account for a 403 only on the login check", async () => {
      respondWith(403);
      await expect(client.validateCredentials()).rejects.toMatchObject({
        errorCode: "auth-failed",
      });
      await expect(client.fetchByHash("abc", "nes")).rejects.toMatchObject({
        errorCode: "app-rejected",
      });
      await expect(client.fetchByName("Mario", "nes")).rejects.toMatchObject({
        errorCode: "app-rejected",
      });
    });

    it.each([400, 404, 431])("treats HTTP %i on a lookup as no match", async (statusCode) => {
      respondWith(statusCode);
      await expect(client.fetchByHash("abc", "nes")).resolves.toBeNull();
      await expect(client.fetchByName("Mario", "nes")).resolves.toBeNull();
    });

    it("reports a 431 to callers that ask for it, but still not a 404", async () => {
      const options = { throwOnUnmatchedLimit: true };
      respondWith(431);
      await expect(client.fetchByHash("abc", "nes", options)).rejects.toMatchObject({
        statusCode: 431,
      });
      respondWith(404);
      await expect(client.fetchByHash("abc", "nes", options)).resolves.toBeNull();
    });
  });

  describe("parseGameResponse", () => {
    it("parses a full game response with all fields", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeGameResponseFixture();
      const result = client.parseGameResponse(fixture);

      expect(result).not.toBeNull();
      expect(assertDefined(result).title).toBe("Super Mario Bros.");
      expect(assertDefined(result).region).toBe("us");
      expect(assertDefined(result).developer).toBe("Nintendo R&D4");
      expect(assertDefined(result).publisher).toBe("Nintendo");
      expect(assertDefined(result).genre).toBe("Platform");
      expect(assertDefined(result).synopsis).toBe("A classic platform game featuring Mario.");
      expect(assertDefined(result).players).toBe(2);
      expect(assertDefined(result).rating).toBeCloseTo(0.9); // 18/20
      expect(assertDefined(result).releaseDate).toBe("1985-10-18"); // US preferred
    });

    it("selects US region for box art and screenshots", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeGameResponseFixture();
      const result = client.parseGameResponse(fixture);

      expect(assertDefined(result).media.boxArt2d).toBe(
        "https://screenscraper.fr/medias/box2d-us.png",
      );
      expect(assertDefined(result).media.boxArt3d).toBe(
        "https://screenscraper.fr/medias/box3d-us.png",
      );
      expect(assertDefined(result).media.screenshot).toBe(
        "https://screenscraper.fr/medias/ss-us.png",
      );
    });

    it("falls back to world region when US is not available", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeGameResponseFixture();
      const result = client.parseGameResponse(fixture);

      // fanart only has 'wor' region in fixture
      expect(assertDefined(result).media.fanart).toBe(
        "https://screenscraper.fr/medias/fanart-wor.png",
      );
    });

    it("prefers English synopsis over other languages", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeGameResponseFixture();
      const result = client.parseGameResponse(fixture);

      expect(assertDefined(result).synopsis).toBe("A classic platform game featuring Mario.");
    });

    it("falls back to French synopsis when English is unavailable", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeGameResponseFixture({
        synopsis: [
          { langue: "fr", text: "Un jeu de plateforme." },
          { langue: "de", text: "Ein Plattformspiel." },
        ],
      });
      const result = client.parseGameResponse(fixture);

      expect(assertDefined(result).synopsis).toBe("Un jeu de plateforme.");
    });

    it("returns null for empty response", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const result = client.parseGameResponse({});
      expect(result).toBeNull();
    });

    it("returns null when response has no jeu", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const result = client.parseGameResponse({ response: {} });
      expect(result).toBeNull();
    });

    it("handles missing optional fields gracefully", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeGameResponseFixture({
        synopsis: undefined,
        developpeur: undefined,
        editeur: undefined,
        joueurs: undefined,
        note: undefined,
        genres: undefined,
        medias: undefined,
      });
      const result = client.parseGameResponse(fixture);

      expect(result).not.toBeNull();
      expect(assertDefined(result).title).toBe("Super Mario Bros.");
      expect(assertDefined(result).synopsis).toBeUndefined();
      expect(assertDefined(result).developer).toBeUndefined();
      expect(assertDefined(result).publisher).toBeUndefined();
      expect(assertDefined(result).players).toBeUndefined();
      expect(assertDefined(result).rating).toBeUndefined();
      expect(assertDefined(result).genre).toBeUndefined();
      expect(assertDefined(result).media.boxArt2d).toBeUndefined();
    });

    it("normalizes rating from 0-20 scale to 0-1", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeGameResponseFixture({ note: { text: "10" } });
      const result = client.parseGameResponse(fixture);

      expect(assertDefined(result).rating).toBeCloseTo(0.5);
    });

    it("handles non-numeric players text", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeGameResponseFixture({ joueurs: { text: "N/A" } });
      const result = client.parseGameResponse(fixture);

      expect(assertDefined(result).players).toBeUndefined();
    });
  });

  describe("parseSearchResponse", () => {
    it("returns the first game from search results", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeSearchResponseFixture();
      const result = client.parseSearchResponse(fixture);

      expect(result).not.toBeNull();
      expect(assertDefined(result).title).toBe("Super Mario Bros.");
      expect(assertDefined(result).media.boxArt2d).toBe(
        "https://screenscraper.fr/medias/box2d-us.png",
      );
    });

    it("returns null for empty search results", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const result = client.parseSearchResponse({
        header: { APIversion: "2", success: "true" },
        response: { jeux: [] },
      });
      expect(result).toBeNull();
    });

    it("returns null when search response has no jeux", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const result = client.parseSearchResponse({ response: {} });
      expect(result).toBeNull();
    });
  });

  describe("region preference", () => {
    it("prefers US over EU over JP for titles", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeGameResponseFixture({
        noms: [
          { region: "jp", text: "JP Title" },
          { region: "eu", text: "EU Title" },
          { region: "us", text: "US Title" },
        ],
      });
      const result = client.parseGameResponse(fixture);
      expect(assertDefined(result).title).toBe("US Title");
    });

    it("falls back through region priority when preferred region is missing", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeGameResponseFixture({
        noms: [
          { region: "jp", text: "JP Title" },
          { region: "eu", text: "EU Title" },
        ],
      });
      const result = client.parseGameResponse(fixture);
      // 'wor' is second priority, not present, then 'eu' is third
      expect(assertDefined(result).title).toBe("EU Title");
    });

    it("falls back to first available entry when no preferred region matches", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeGameResponseFixture({
        noms: [{ region: "br", text: "BR Title" }],
      });
      const result = client.parseGameResponse(fixture);
      expect(assertDefined(result).title).toBe("BR Title");
      expect(assertDefined(result).region).toBe("br");
    });

    it("returns jp region when only Japanese title is available", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeGameResponseFixture({
        noms: [{ region: "jp", text: "スーパーマリオブラザーズ" }],
      });
      const result = client.parseGameResponse(fixture);
      expect(assertDefined(result).title).toBe("スーパーマリオブラザーズ");
      expect(assertDefined(result).region).toBe("jp");
    });

    it("returns eu region when EU is the best match", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeGameResponseFixture({
        noms: [
          { region: "jp", text: "JP Title" },
          { region: "eu", text: "EU Title" },
        ],
      });
      const result = client.parseGameResponse(fixture);
      expect(assertDefined(result).title).toBe("EU Title");
      expect(assertDefined(result).region).toBe("eu");
    });
  });

  describe("ROM-level region extraction", () => {
    it("extracts romRegions from jeu.rom.regions.regions_shortname", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeGameResponseFixture({
        rom: {
          id: "28582",
          rommd5: "8131F775F2802410A27F0579F5AB93BD",
          regions: {
            regions_shortname: ["jp"],
            regions_en: ["Japan"],
          },
        },
      });
      const result = client.parseGameResponse(fixture);
      expect(assertDefined(result).romRegions).toEqual(["jp"]);
    });

    it("extracts multi-region ROMs", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeGameResponseFixture({
        rom: {
          id: "1234",
          regions: {
            regions_shortname: ["eu", "us"],
          },
        },
      });
      const result = client.parseGameResponse(fixture);
      expect(assertDefined(result).romRegions).toEqual(["eu", "us"]);
    });

    it("omits romRegions when jeu.rom is absent (search results)", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeGameResponseFixture();
      const result = client.parseGameResponse(fixture);
      expect(assertDefined(result).romRegions).toBeUndefined();
    });

    it("omits romRegions when rom has no regions field", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeGameResponseFixture({
        rom: { id: "1234", rommd5: "abc" },
      });
      const result = client.parseGameResponse(fixture);
      expect(assertDefined(result).romRegions).toBeUndefined();
    });

    it("omits romRegions when regions_shortname is empty", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeGameResponseFixture({
        rom: {
          id: "1234",
          regions: { regions_shortname: [] },
        },
      });
      const result = client.parseGameResponse(fixture);
      expect(assertDefined(result).romRegions).toBeUndefined();
    });

    it("filters out non-string entries in regions_shortname", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeGameResponseFixture({
        rom: {
          id: "1234",
          regions: { regions_shortname: ["jp", "", null, 42, "us"] },
        },
      });
      const result = client.parseGameResponse(fixture);
      expect(assertDefined(result).romRegions).toEqual(["jp", "us"]);
    });
  });

  describe("ROM serial extraction", () => {
    it("extracts romSerial from jeu.rom.romserial", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeGameResponseFixture({
        rom: { id: "1234", romserial: "SLUS-00551" },
      });
      const result = client.parseGameResponse(fixture);
      expect(assertDefined(result).romSerial).toBe("SLUS-00551");
    });

    it("trims whitespace from romSerial", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeGameResponseFixture({
        rom: { id: "1234", romserial: "  SLUS-00170  " },
      });
      const result = client.parseGameResponse(fixture);
      expect(assertDefined(result).romSerial).toBe("SLUS-00170");
    });

    it("omits romSerial when jeu.rom is absent", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeGameResponseFixture();
      const result = client.parseGameResponse(fixture);
      expect(assertDefined(result).romSerial).toBeUndefined();
    });

    it("omits romSerial when romserial is empty string", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeGameResponseFixture({
        rom: { id: "1234", romserial: "" },
      });
      const result = client.parseGameResponse(fixture);
      expect(assertDefined(result).romSerial).toBeUndefined();
    });
  });

  describe("media selection", () => {
    it("returns undefined when no media of requested type exists", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeGameResponseFixture({
        medias: [{ type: "box-2D", region: "us", url: "https://example.com/box.png" }],
      });
      const result = client.parseGameResponse(fixture);

      expect(assertDefined(result).media.boxArt2d).toBe("https://example.com/box.png");
      expect(assertDefined(result).media.fanart).toBeUndefined();
    });

    it("selects media with region fallback", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeGameResponseFixture({
        medias: [{ type: "box-2D", region: "eu", url: "https://example.com/box-eu.png" }],
      });
      const result = client.parseGameResponse(fixture);
      expect(assertDefined(result).media.boxArt2d).toBe("https://example.com/box-eu.png");
    });
  });

  describe("disc metadata extraction", () => {
    it("extracts gameId from jeu.id", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      // The fixture already has id: "12345" at the jeu level
      const fixture = makeGameResponseFixture();
      const result = client.parseGameResponse(fixture);
      expect(assertDefined(result).gameId).toBe("12345");
    });

    it("omits gameId when jeu.id is absent", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeGameResponseFixture({ id: undefined });
      const result = client.parseGameResponse(fixture);
      expect(assertDefined(result).gameId).toBeUndefined();
    });

    it("extracts discNumber from jeu.rom.discnum", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeGameResponseFixture({
        rom: {
          id: "55001",
          rommd5: "AABBCCDD",
          discnum: "2",
          regions: { regions_shortname: ["us"] },
        },
      });
      const result = client.parseGameResponse(fixture);
      expect(assertDefined(result).discNumber).toBe(2);
    });

    it("omits discNumber when jeu.rom.discnum is absent", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeGameResponseFixture({
        rom: { id: "55001", rommd5: "AABBCCDD" },
      });
      const result = client.parseGameResponse(fixture);
      expect(assertDefined(result).discNumber).toBeUndefined();
    });

    it("omits discNumber when jeu.rom is absent", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeGameResponseFixture();
      const result = client.parseGameResponse(fixture);
      expect(assertDefined(result).discNumber).toBeUndefined();
    });

    it("handles non-numeric discnum gracefully", () => {
      const client = new ScreenScraperClient(dummyCredentials);
      const fixture = makeGameResponseFixture({
        rom: { id: "55001", discnum: "abc" },
      });
      const result = client.parseGameResponse(fixture);
      expect(assertDefined(result).discNumber).toBeUndefined();
    });
  });

  describe("ScreenScraperError", () => {
    it("carries errorCode and statusCode", () => {
      const error = new ScreenScraperError("Auth failed", 401, "auth-failed");

      expect(error.message).toBe("Auth failed");
      expect(error.statusCode).toBe(401);
      expect(error.errorCode).toBe("auth-failed");
      expect(error.name).toBe("ScreenScraperError");
      expect(error).toBeInstanceOf(Error);
    });

    it("defaults errorCode to network-error", () => {
      const error = new ScreenScraperError("Something broke", 500);

      expect(error.errorCode).toBe("network-error");
    });

    it("supports all defined error codes", () => {
      const codes = [
        "timeout",
        "auth-failed",
        "rate-limited",
        "network-error",
        "parse-error",
      ] as const;
      for (const code of codes) {
        const error = new ScreenScraperError(`Error: ${code}`, 0, code);
        expect(error.errorCode).toBe(code);
      }
    });
  });
});
