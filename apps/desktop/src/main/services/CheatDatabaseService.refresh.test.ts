import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { crc32 } from "node:zlib";

const testState = vi.hoisted(() => ({ idleTimeoutMs: undefined as number | undefined, port: 0 }));

let userData = "";
vi.mock("electron", () => ({ app: { getPath: () => userData } }));

// Send the service's HTTPS requests to a local server, so the real HTTP stack
// handles redirects, lost connections and aborts.
vi.mock("node:https", async () => {
  const { get } = await import("node:http");
  return {
    get: (url: string, options: object, onResponse: (response: http.IncomingMessage) => void) => {
      const { hostname, pathname, search } = new URL(url);
      const localUrl = `http://127.0.0.1:${testState.port}/${hostname}${pathname}${search}`;
      const request = get(localUrl, options, onResponse);
      const setTimeout = request.setTimeout.bind(request);
      request.setTimeout = (ms, callback) => setTimeout(testState.idleTimeoutMs ?? ms, callback);
      return request;
    },
  };
});

import { CheatDatabaseService, type CheatDatabaseProgress } from "./CheatDatabaseService";

const LIBRETRO = "/github.com/libretro/libretro-database/archive/refs/heads/master.tar.gz";
const CHTDB = "/github.com/duckstation/chtdb/archive/refs/heads/master.tar.gz";
const GAMEHACKING_LIST = "/gamehacking.org/mister/?script=fetchcheats";
const GAMEHACKING_PACK = "/gamehacking.org/mister/mister_psx_20260101.zip?script=fetchcheats";

type Route = (response: http.ServerResponse) => void;

let server: http.Server;
let routes: Record<string, Route>;
let requests: Array<string>;
let services: Array<CheatDatabaseService>;

const serve =
  (body: string | Buffer): Route =>
  (response) =>
    response.end(body);

/** Sends half of the body, then leaves the rest to `after`. */
const serveHalf =
  (body: Buffer, after: Route = () => {}): Route =>
  (response) => {
    response.writeHead(200, { "content-length": body.length });
    response.write(body.subarray(0, body.length / 2), () => after(response));
  };

/** Build an uncompressed zip. Names may repeat, which command-line tools don't allow. */
function buildZip(files: Array<[name: string, data: Buffer]>): Buffer {
  const localParts: Array<Buffer> = [];
  const centralParts: Array<Buffer> = [];
  let offset = 0;

  for (const [name, data] of files) {
    const nameBytes = Buffer.from(name);
    const shared = Buffer.alloc(26); // The fields both kinds of header have in common
    shared.writeUInt16LE(20, 0);
    shared.writeUInt32LE(crc32(data), 10);
    shared.writeUInt32LE(data.length, 14);
    shared.writeUInt32LE(data.length, 18);
    shared.writeUInt16LE(nameBytes.length, 22);

    const local = Buffer.concat([Buffer.from("PK\u0003\u0004"), shared, nameBytes, data]);
    const centralTail = Buffer.alloc(14);
    centralTail.writeUInt32LE(offset, 10);
    centralParts.push(
      Buffer.concat([
        Buffer.from("PK\u0001\u0002"),
        Buffer.from([20, 0]),
        shared,
        centralTail,
        nameBytes,
      ]),
    );
    localParts.push(local);
    offset += local.length;
  }

  const central = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.write("PK\u0005\u0006", "latin1");
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, central, end]);
}

/** One .gg code that writes `value`. */
function gg(value: number): Buffer {
  const code = Buffer.alloc(16);
  code.writeUInt32LE(0x10_00, 4);
  code.writeUInt32LE(value, 12);
  return code;
}

function writeFiles(root: string, files: Record<string, string | Buffer>): void {
  for (const [name, content] of Object.entries(files)) {
    const filePath = path.join(root, name);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content);
  }
}

function buildTarball(files: Record<string, string>): Buffer {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gamelord-tarball-"));
  try {
    writeFiles(dir, files);
    return execFileSync("tar", ["-czf", "-", "-C", dir, ...fs.readdirSync(dir)]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const cht = (description: string): string =>
  `cheats = 1\ncheat0_desc = "${description}"\ncheat0_code = "${description}"\n`;

const libretroTarball = (description: string): Buffer =>
  buildTarball({
    "libretro-database-master/cht/Nintendo - Nintendo Entertainment System/Game (USA).cht":
      cht(description),
    "libretro-database-master/README.md": "Not a cheat",
  });

const chtdbTarball = (description: string): Buffer =>
  buildTarball({
    "chtdb-master/cheats/SLUS-00001.cht": `[${description}]\n80001000 0001\n`,
    "chtdb-master/README.md": "Not a cheat",
  });

const gamehackingPack = (description: string): Buffer =>
  buildZip([["SLUS-00001.zip", buildZip([[`${description}.gg`, gg(2)]])]]);

function serveAll(description: string): void {
  routes = {
    [LIBRETRO]: serve(libretroTarball(description)),
    [CHTDB]: serve(chtdbTarball(description)),
    [GAMEHACKING_LIST]: serve('<a href="mister_psx_20260101.zip">PSX</a>'),
    [GAMEHACKING_PACK]: serve(gamehackingPack(description)),
  };
}

function createService(): CheatDatabaseService {
  const service = new CheatDatabaseService();
  services.push(service);
  return service;
}

const nesCheats = (service: CheatDatabaseService): Array<string> =>
  service.getCheatsForGame("nes", "Game (USA).nes").map((cheat) => cheat.description);

/** chtdb's cheats, then gamehacking.org's. */
const psxCheats = (service: CheatDatabaseService): Array<string> =>
  service
    .getCheatsForGame("psx", "Game (USA).cue", "SLUS-00001", "swanstation")
    .map((cheat) => cheat.description);

const cheatsDir = (): string => path.join(userData, "cheats");

/** Wait for background deletion to leave only the live folders and metadata. */
const expectNoLeftovers = (): Promise<void> =>
  vi.waitFor(
    () =>
      expect(fs.readdirSync(cheatsDir()).sort()).toEqual(
        ["chtdb", "cht", "gamehacking", "metadata.json"].sort(),
      ),
    { timeout: 5000 },
  );

function markStale(): void {
  fs.rmSync(path.join(cheatsDir(), "metadata.json"));
}

/** Install a complete database, then make every source due for a refresh. */
async function installOldDatabase(): Promise<void> {
  serveAll("Old");
  await createService().ensureDatabase();
  await expectNoLeftovers();
  markStale();
  requests = [];
}

beforeEach(async () => {
  userData = fs.mkdtempSync(path.join(os.tmpdir(), "gamelord-cheats-"));
  testState.idleTimeoutMs = undefined;
  routes = {};
  requests = [];
  services = [];
  server = http.createServer((request, response) => {
    const url = request.url ?? "";
    requests.push(url);
    const route = routes[url];
    if (route) {
      route(response);
    } else {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  testState.port = (server.address() as AddressInfo).port;
});

afterEach(async () => {
  for (const service of services) {
    service.dispose();
  }
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe("CheatDatabaseService refresh", () => {
  it("downloads every source and clears its temporary files", async () => {
    serveAll("New");
    const service = createService();

    await service.ensureDatabase();

    expect(nesCheats(service)).toEqual(["New"]);
    expect(psxCheats(service)).toEqual(["New", "New"]);
    expect(service.isDownloading()).toBe(false);
    await expectNoLeftovers();
  });

  it("downloads nothing while the databases are fresh", async () => {
    serveAll("New");
    await createService().ensureDatabase();
    requests = [];

    await createService().ensureDatabase();

    expect(requests).toEqual([]);
  });

  it("follows absolute and relative redirects", async () => {
    serveAll("New");
    routes["/codeload.github.com/first"] = (response) =>
      response.writeHead(302, { location: "/second" }).end();
    routes["/codeload.github.com/second"] = routes[LIBRETRO]!;
    routes[LIBRETRO] = (response) =>
      response.writeHead(302, { location: "https://codeload.github.com/first" }).end();
    const service = createService();

    await service.ensureDatabase();

    expect(nesCheats(service)).toEqual(["New"]);
  });

  it("serves the complete old cheats until the new ones are ready", async () => {
    await installOldDatabase();
    serveAll("New");
    const service = createService();
    const seen = new Set<string>();

    let refreshing = true;
    const refresh = service.ensureDatabase().finally(() => {
      refreshing = false;
    });
    while (refreshing) {
      seen.add(`nes ${nesCheats(service)}`);
      seen.add(`psx ${psxCheats(service)}`);
      await new Promise((resolve) => setImmediate(resolve));
    }
    await refresh;

    // Each source swaps separately, so a PSX game can briefly mix old and new
    // sources, but it never loses either one.
    expect(seen).toContain("nes Old");
    expect(seen).toContain("psx Old,Old");
    for (const cheats of seen) {
      expect(cheats).toMatch(/^(nes (Old|New)|psx (Old|New),(Old|New))$/);
    }
    expect(nesCheats(service)).toEqual(["New"]);
    expect(psxCheats(service)).toEqual(["New", "New"]);
    await expectNoLeftovers();
  });

  it("shares one refresh between callers, even after one source has failed", async () => {
    serveAll("New");
    let finishLibretro = (): void => {};
    routes[LIBRETRO] = (response) => {
      finishLibretro = () => response.end(libretroTarball("New"));
    };
    routes[CHTDB] = (response) => response.writeHead(500).end();
    const service = createService();

    const first = service.ensureDatabase();
    await vi.waitFor(() => expect(fs.existsSync(path.join(cheatsDir(), "gamehacking"))).toBe(true));
    const second = service.ensureDatabase();
    expect(service.isDownloading()).toBe(true);
    finishLibretro();
    await Promise.all([first, second]);

    expect(requests.toSorted()).toEqual(
      [LIBRETRO, CHTDB, GAMEHACKING_LIST, GAMEHACKING_PACK].toSorted(),
    );
    expect(nesCheats(service)).toEqual(["New"]);
  });

  it("keeps the old cheats when the connection drops, and retries only that source", async () => {
    await installOldDatabase();
    serveAll("New");
    routes[LIBRETRO] = serveHalf(libretroTarball("New"), (response) => response.destroy());
    const service = createService();
    const progress: Array<CheatDatabaseProgress> = [];
    service.on("progress", (event: CheatDatabaseProgress) => progress.push(event));

    await service.ensureDatabase();

    expect(progress.at(-1)?.phase).toBe("error");
    expect(nesCheats(service)).toEqual(["Old"]);
    expect(psxCheats(service)).toEqual(["New", "New"]);

    serveAll("New");
    requests = [];
    await service.ensureDatabase();

    expect(requests).toEqual([LIBRETRO]);
    expect(nesCheats(service)).toEqual(["New"]);
    await expectNoLeftovers();
  });

  it("gives up on a download that stops sending data", async () => {
    await installOldDatabase();
    serveAll("New");
    routes[LIBRETRO] = serveHalf(libretroTarball("New"));
    testState.idleTimeoutMs = 100;
    const service = createService();

    await service.ensureDatabase();

    expect(service.isDownloading()).toBe(false);
    expect(nesCheats(service)).toEqual(["Old"]);
  });

  it.each([
    ["a corrupt archive", { [GAMEHACKING_PACK]: serve("not a zip") }],
    ["an archive with no games", { [GAMEHACKING_PACK]: serve(buildZip([])) }],
    ["a page without the archive, such as a Wi-Fi login", { [GAMEHACKING_LIST]: serve("Hello") }],
  ])("keeps the old cheats when it gets %s", async (_name, badRoutes) => {
    await installOldDatabase();
    serveAll("New");
    Object.assign(routes, badRoutes);
    const service = createService();

    await service.ensureDatabase();

    expect(psxCheats(service)).toEqual(["New", "Old"]);
  });

  it("keeps the old cheats when the app quits mid-refresh, and finishes next session", async () => {
    await installOldDatabase();
    serveAll("New");
    const downloadStarted = new Promise<void>((resolve) => {
      routes[LIBRETRO] = serveHalf(libretroTarball("New"), () => resolve());
    });
    const service = createService();

    const refresh = service.ensureDatabase();
    await downloadStarted;
    service.dispose();
    await refresh;

    expect(nesCheats(service)).toEqual(["Old"]);

    serveAll("New");
    const nextSession = createService();
    expect(nesCheats(nextSession)).toEqual(["Old"]);
    await nextSession.ensureDatabase();

    expect(nesCheats(nextSession)).toEqual(["New"]);
    expect(psxCheats(nextSession)).toEqual(["New", "New"]);
    await expectNoLeftovers();
  });

  it("restores the old cheats if the app was killed halfway through a swap", async () => {
    await installOldDatabase();
    const workDir = path.join(cheatsDir(), ".refresh-libretro-abc123");
    fs.mkdirSync(workDir);
    fs.renameSync(path.join(cheatsDir(), "cht"), path.join(workDir, "previous"));
    routes = {}; // Every download fails
    const service = createService();

    await service.ensureDatabase();

    expect(nesCheats(service)).toEqual(["Old"]);
  });

  it("clears leftover work folders even when nothing is due for a refresh", async () => {
    serveAll("New");
    await createService().ensureDatabase();
    writeFiles(cheatsDir(), { ".refresh-libretro-abc123/staged/partial.cht": "partial" });
    const service = createService();

    await service.ensureDatabase();

    await expectNoLeftovers();
    expect(nesCheats(service)).toEqual(["New"]);
  });

  it("clears archives that older versions left behind", async () => {
    await installOldDatabase();
    writeFiles(cheatsDir(), { "libretro-database.tar.gz": "partial" });
    serveAll("New");

    await createService().ensureDatabase();

    await expectNoLeftovers();
  });
});

describe("gamehacking.org packs", () => {
  const packDescriptions = (): Array<string> =>
    createService()
      .getCheatsForGame("psx", "Game (USA).cue", "SLUS-00001")
      .map((cheat) => cheat.description);

  it("reads packs that an older version extracted into folders", () => {
    writeFiles(path.join(cheatsDir(), "gamehacking/psx"), {
      "SLUS-00001/B.gg": gg(2),
      "SLUS-00001/A.gg": gg(1),
    });

    expect(packDescriptions()).toEqual(["A", "B"]);
  });

  it("prefers the zip when an older version was interrupted while extracting it", () => {
    writeFiles(path.join(cheatsDir(), "gamehacking/psx"), {
      "SLUS-00001/A.gg": gg(1),
      "SLUS-00001.zip": buildZip([
        ["A.gg", gg(1)],
        ["B.gg", gg(2)],
      ]),
    });

    expect(packDescriptions()).toEqual(["A", "B"]);
  });

  it("lists a zip's cheats in the order an extracted pack had, because they're saved by index", () => {
    writeFiles(path.join(cheatsDir(), "gamehacking/psx"), {
      "SLUS-00001.zip": buildZip([
        ["b.gg", gg(3)],
        ["Speed.gg", gg(1)],
        ["Line\nbreak.gg", gg(2)],
        ["SPEED.gg", gg(4)],
        ["readme.txt", gg(5)],
      ]),
    });

    expect(packDescriptions()).toEqual(["Linebreak", "SPEED", "b"]);
  });

  it("returns no cheats for a corrupt zip", () => {
    writeFiles(path.join(cheatsDir(), "gamehacking/psx"), { "SLUS-00001.zip": "not a zip" });

    expect(packDescriptions()).toEqual([]);
  });
});
