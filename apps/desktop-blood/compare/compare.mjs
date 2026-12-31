#!/usr/bin/env node
// Runs the Electron app and the Blood app on the same test game and compares them.
//
// Usage: pnpm --filter @gamelord/desktop-blood compare [--screen] [--rounds N] [--electron PATH]
//   --screen    Use the real display. Asks with a desktop notification first (Hyprland only).
//               Without it, everything runs on a hidden display, unseen and silent (needs sway).
//   --rounds    How many times to run each app (default: 3).
//   --electron  Packaged Electron app (default: the one `pnpm --filter @gamelord/desktop package` makes).
//
// Build both apps first. Linux with Wayland only. Needs the fceumm core, a C compiler,
// wayland-scanner and libxkbcommon.
//
// Both apps run with a throwaway home folder, so your library and saves are never touched. Each
// opens its library, then starts the test game from test-rom.mjs. probe.c reads the screen on every
// refresh and presses keys, so the numbers are what a player sees, not what the app reports.
//
// The hidden display can't run at exactly 60 or 120 Hz, which keeps the Electron app from locking to
// it. Use --screen for numbers to quote.

import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
} from "node:fs";
import { rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { inputDelays, pacing, percentile } from "./readings.mjs";
import { testRom } from "./test-rom.mjs";

const HERE = import.meta.dirname;
const CDP_PORT = 9333;
const WATCH_SECONDS = 15;
const PRESSES = 30;
const CPU_TICKS_PER_SECOND = 100;

const { values: options } = parseArgs({
  options: {
    electron: {
      default: path.join(HERE, "../../desktop/dist/linux-unpacked/gamelord"),
      type: "string",
    },
    rounds: { default: "3", type: "string" },
    screen: { default: false, type: "boolean" },
  },
});
const rounds = Number(options.rounds);
const realConfig = process.env.XDG_CONFIG_HOME ?? path.join(homedir(), ".config");
const core = path.join(realConfig, "GameLord/cores/fceumm_libretro.so");
const programs = {
  Blood: path.join(HERE, "../gamelord-player"),
  Electron: path.resolve(options.electron),
};

const fail = (message) => {
  console.error(`compare: ${message}`);
  process.exit(1);
};
if (!Number.isInteger(rounds) || rounds < 1) {
  fail("--rounds must be a whole number above 0");
}
for (const [file, fix] of [
  [programs.Blood, "Build it with: pnpm --filter @gamelord/desktop-blood player:build"],
  [programs.Electron, "Build it with: pnpm --filter @gamelord/desktop package"],
  [core, "Play an NES game once in the Electron app to download it."],
]) {
  if (!existsSync(file)) {
    fail(`${file} is missing. ${fix}`);
  }
}

const work = mkdtempSync(path.join(tmpdir(), "glcmp-"));
const home = path.join(work, "home");
const config = path.join(home, ".config");
const rom = path.join(home, "ROMs/NES/compare.nes");
/** The session the apps run in. The hidden display replaces parts of it. */
const session = {
  ...process.env,
  HOME: home,
  XDG_CACHE_HOME: path.join(home, ".cache"),
  XDG_CONFIG_HOME: config,
  XDG_DATA_HOME: path.join(home, ".local/share"),
  XDG_STATE_HOME: path.join(home, ".local/state"),
};
const cleanups = [];

const run = (command, args) => execFileSync(command, args, { encoding: "utf8", env: session });

const until = async (what, seconds, check) => {
  const deadline = performance.now() + seconds * 1000;
  while (performance.now() < deadline) {
    const result = await check();
    if (result) {
      return result;
    }
    await sleep(10);
  }
  throw new Error(`${what} took more than ${seconds} s`);
};

const prepareHome = () => {
  mkdirSync(path.dirname(rom), { recursive: true });
  mkdirSync(path.join(config, "GameLord/cores"), { recursive: true });
  writeFileSync(rom, testRom());
  copyFileSync(core, path.join(config, "GameLord/cores/fceumm_libretro.so"));
};

const buildProbe = () => {
  for (const [xml, name] of [
    ["wlr-screencopy-unstable-v1.xml", "screencopy"],
    ["virtual-keyboard-unstable-v1.xml", "virtual-keyboard"],
  ]) {
    const protocol = path.join(HERE, "protocols", xml);
    run("wayland-scanner", ["client-header", protocol, path.join(work, `${name}.h`)]);
    run("wayland-scanner", ["private-code", protocol, path.join(work, `${name}.c`)]);
  }
  const sources = [
    path.join(HERE, "probe.c"),
    path.join(work, "screencopy.c"),
    path.join(work, "virtual-keyboard.c"),
  ];
  run("cc", [
    "-O2",
    "-I",
    work,
    "-o",
    path.join(work, "probe"),
    ...sources,
    "-lwayland-client",
    "-lxkbcommon",
  ]);
};

/** A hidden sway session at about 60 Hz, with no sound. */
const hiddenDisplay = async () => {
  const runtime = path.join(work, "run");
  mkdirSync(runtime, { mode: 0o700 });
  const swayConfig = path.join(work, "sway.conf");
  writeFileSync(swayConfig, "output HEADLESS-1 mode --custom 1280x800@60Hz\ndefault_border none\n");
  for (const name of [
    "DISPLAY",
    "WAYLAND_DISPLAY",
    "PULSE_SERVER",
    "DBUS_SESSION_BUS_ADDRESS",
    "HYPRLAND_INSTANCE_SIGNATURE",
  ]) {
    delete session[name];
  }
  Object.assign(session, {
    WLR_BACKENDS: "headless",
    WLR_LIBINPUT_NO_DEVICES: "1",
    XDG_RUNTIME_DIR: runtime,
  });
  const sway = spawn("sway", ["-c", swayConfig], { env: session, stdio: "ignore" });
  sway.on("error", (error) => fail(`sway didn't start: ${error.message}`));
  cleanups.push(() => sway.kill());
  await until("Starting sway", 10, () => {
    const files = readdirSync(runtime);
    const ipc = files.find((file) => file.startsWith("sway-ipc."));
    const display = files.find((file) => /^wayland-\d+$/.test(file));
    if (!ipc || !display) {
      return false;
    }
    Object.assign(session, { SWAYSOCK: path.join(runtime, ipc), WAYLAND_DISPLAY: display });
    return true;
  });
  const flatten = (node) => [node, ...[...node.nodes, ...node.floating_nodes].flatMap(flatten)];
  return {
    center: [640, 400],
    close: (id) => run("swaymsg", [`[con_id=${id}] kill`]),
    present: (id) => run("swaymsg", [`[con_id=${id}] focus, fullscreen enable`]),
    windows: () =>
      flatten(JSON.parse(run("swaymsg", ["-t", "get_tree"]))).filter(
        (node) => node.pid && node.app_id,
      ),
  };
};

/** The user's own Hyprland session, on an empty workspace, with sound sent nowhere. */
const realDisplay = async () => {
  if (!process.env.HYPRLAND_INSTANCE_SIGNATURE) {
    fail("--screen needs Hyprland");
  }
  const query = (what) => JSON.parse(run("hyprctl", [what, "-j"]));
  const dispatch = (action) => run("hyprctl", ["dispatch", action]);
  const minutes = Math.ceil((rounds * 2 * 45) / 60);
  const answer = spawnSync(
    "notify-send",
    [
      "--app-name=GameLord",
      "--urgency=critical",
      "--action=start=Start",
      "--action=later=Later",
      "Compare the apps on your screen?",
      `About ${minutes} minutes, fullscreen and silent. Dim colors flicker the whole time. Please leave the keyboard and mouse alone. To stop, switch workspace.`,
    ],
    { encoding: "utf8", timeout: 3_600_000 },
  );
  if (answer.stdout?.trim() !== "start") {
    rmSync(work, { force: true, recursive: true });
    fail("not started, because nobody pressed Start");
  }
  const sink = run("pactl", [
    "load-module",
    "module-null-sink",
    "sink_name=gamelord_compare",
  ]).trim();
  cleanups.push(() => run("pactl", ["unload-module", sink]));
  Object.assign(session, { PIPEWIRE_NODE: "gamelord_compare", PULSE_SINK: "gamelord_compare" });

  const current = () => query("activeworkspace").id;
  const original = current();
  const used = new Set(query("workspaces").map(({ id }) => id));
  const workspace = [9, 8, 7, 6, 10].find((id) => !used.has(id)) ?? fail("no empty workspace");
  dispatch(`hl.dsp.focus({ workspace = ${workspace} })`);
  await until("Switching workspace", 3, () => current() === workspace);
  const guard = setInterval(() => {
    if (current() !== workspace) {
      clearInterval(guard);
      stop("stopped, because you switched workspace");
    }
  }, 150);
  cleanups.unshift(() => {
    clearInterval(guard);
    if (current() === workspace) {
      dispatch(`hl.dsp.focus({ workspace = ${original} })`);
    }
    spawnSync("notify-send", ["-a", "GameLord", "Comparison ended", "Your screen is yours again."]);
  });
  const monitor = query("monitors").find(({ focused }) => focused);
  return {
    center: [monitor.width, monitor.height].map((size) => Math.floor(size / monitor.scale / 2)),
    close: (id) => dispatch(`hl.dsp.window.close({ window = "address:${id}" })`),
    present: (id) => {
      dispatch(`hl.dsp.focus({ window = "address:${id}" })`);
      dispatch(
        `hl.dsp.window.fullscreen({ mode = "fullscreen", action = "set", window = "address:${id}" })`,
      );
    },
    windows: () => query("clients").map(({ address, pid }) => ({ id: address, pid })),
  };
};

const processesOf = (app) =>
  readdirSync("/proc").filter((pid) => {
    try {
      return /^\d+$/.test(pid) && readlinkSync(`/proc/${pid}/exe`) === programs[app];
    } catch {
      return false; // it ended, or belongs to someone else
    }
  });

/** CPU ticks used so far and megabytes in use, over all the app's processes. */
const usage = (app) => {
  const total = { memory: 0, ticks: 0 };
  for (const pid of processesOf(app)) {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8").split(") ").at(-1).split(" ");
      total.ticks += Number(stat[11]) + Number(stat[12]);
      total.memory +=
        Number(readFileSync(`/proc/${pid}/smaps_rollup`, "utf8").match(/^Pss:\s+(\d+)/m)[1]) / 1024;
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ESRCH") {
        throw error;
      }
    }
  }
  return total;
};

const start = (app, args) => {
  const child = spawn(programs[app], args, { env: session, stdio: "ignore" });
  child.on("error", (error) => stop(`${app} didn't start: ${error.message}`));
};

/** Runs an expression in the Electron library window. */
const inLibrary = async (expression) => {
  const page = await until("Finding the library page", 20, async () => {
    try {
      const pages = await (await fetch(`http://localhost:${CDP_PORT}/json/list`)).json();
      return pages.find(({ type, url }) => type === "page" && url.includes("index.html"));
    } catch {
      return null; // not listening yet
    }
  });
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve) => socket.addEventListener("open", resolve, { once: true }));
  const reply = new Promise((resolve) =>
    socket.addEventListener("message", resolve, { once: true }),
  );
  const params = { awaitPromise: true, expression, returnByValue: true };
  socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params }));
  const { result } = JSON.parse((await reply).data);
  socket.close();
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  }
  return result.result.value;
};

const apps = {
  Blood: {
    openLibrary: () => start("Blood", []),
    // What a click in its library does.
    play: () => start("Blood", [path.join(config, "GameLord/cores/fceumm_libretro.so"), rom]),
    ready: () => sleep(1000),
  },
  Electron: {
    openLibrary: () =>
      start("Electron", ["--ozone-platform=wayland", `--remote-debugging-port=${CDP_PORT}`]),
    play: async () => {
      const result = await inLibrary(
        `window.gamelord.emulator.launch(${JSON.stringify(rom)}, "nes")`,
      );
      if (!result.success) {
        throw new Error(`Electron couldn't start the test game: ${result.error}`);
      }
    },
    ready: async () => {
      await until("Loading the Electron library", 20, () =>
        inLibrary(`document.readyState === "complete" && Boolean(window.gamelord)`),
      );
      await inLibrary(
        `window.gamelord.library.addGame(${JSON.stringify(rom)}, "nes").then(() => true)`,
      );
      await sleep(1000);
    },
  },
};

let display;
let probeProcess;

const windowsOf = (app) => {
  const pids = new Set(processesOf(app).map(Number));
  return display.windows().filter(({ pid }) => pids.has(pid));
};

const probe = (mode, amount) =>
  new Promise((resolve, reject) => {
    const [x, y] = display.center.map(String);
    probeProcess = spawn(path.join(work, "probe"), [x, y, mode, String(amount)], { env: session });
    let log = "";
    let errors = "";
    probeProcess.stdout.on("data", (data) => (log += data));
    probeProcess.stderr.on("data", (data) => (errors += data));
    probeProcess.on("error", reject);
    probeProcess.on("close", (code) =>
      code === 0 ? resolve(log) : reject(new Error(errors || "probe stopped")),
    );
  });

const closeApp = async (app) => {
  for (let attempt = 0; attempt < 3 && processesOf(app).length > 0; attempt++) {
    for (const { id } of windowsOf(app)) {
      display.close(id);
    }
    try {
      await until(`Closing ${app}`, 3, () => processesOf(app).length === 0);
    } catch {
      // Closing the game brings the library back, so ask again.
    }
  }
  for (const pid of processesOf(app)) {
    console.error(`compare: ${app} didn't close by itself`);
    process.kill(Number(pid));
  }
  for (const saves of [
    path.join(config, "GameLord/savestates"),
    path.join(home, ".local/state/gamelord-blood"),
  ]) {
    rmSync(saves, { force: true, recursive: true });
  }
};

const measure = async (app) => {
  const opened = performance.now();
  apps[app].openLibrary();
  const [library] = await until(`Opening the ${app} library`, 20, () => {
    const windows = windowsOf(app);
    return windows.length > 0 && windows;
  });
  const libraryMs = performance.now() - opened;
  await apps[app].ready();

  const asked = performance.now();
  const launched = apps[app].play();
  const game = await until(`Starting the game in ${app}`, 20, () =>
    windowsOf(app).find(({ id }) => id !== library.id),
  );
  const gameMs = performance.now() - asked;
  await launched;

  await sleep(1500);
  display.present(game.id);
  await sleep(4000);

  const before = usage(app);
  const steady = pacing(await probe("watch", WATCH_SECONDS * 1000));
  const after = usage(app);
  if (!steady) {
    throw new Error(`the test game wasn't visible in ${app}`);
  }
  const input = inputDelays(await probe("press", PRESSES), steady.shades);
  return {
    ...steady,
    ...input,
    cpu: (after.ticks - before.ticks) / CPU_TICKS_PER_SECOND / WATCH_SECONDS,
    gameMs,
    libraryMs,
    memory: after.memory,
  };
};

const report = (results) => {
  const sum = (app, key) => results[app].reduce((total, round) => total + round[key], 0);
  const middle = (app, key) =>
    percentile(
      results[app].map((round) => round[key]),
      0.5,
    );
  const delays = (app) => results[app].flatMap((round) => round.delays);
  const ms = (value) => `${value.toFixed(0)} ms`;
  const rows = {
    "Frames never shown": (app) =>
      `${((100 * sum(app, "neverShown")) / sum(app, "gameFrames")).toFixed(2)}%`,
    "Input delay, typical": (app) => ms(percentile(delays(app), 0.5)),
    "Input delay, slowest 5%": (app) => ms(percentile(delays(app), 0.95)),
    "Key presses seen": (app) => `${delays(app).length} of ${sum(app, "presses")}`,
    "CPU, of one core": (app) => `${(100 * middle(app, "cpu")).toFixed(0)}%`,
    Memory: (app) => `${middle(app, "memory").toFixed(0)} MB`,
    "Library window opens in": (app) => ms(middle(app, "libraryMs")),
    "Game window opens in": (app) => ms(middle(app, "gameMs")),
    "Display ran at": (app) => `${middle(app, "displayHz").toFixed(1)} Hz`,
    "Rounds measured": (app) => String(results[app].length),
  };
  const names = Object.keys(results);
  console.log(`| | ${names.join(" | ")} |\n|---|${names.map(() => "---").join("|")}|`);
  for (const [label, cell] of Object.entries(rows)) {
    console.log(
      `| ${label} | ${names.map((app) => (results[app].length > 0 ? cell(app) : "–")).join(" | ")} |`,
    );
  }
};

let stopping = false;
const stop = async (reason) => {
  if (stopping) {
    return;
  }
  stopping = true;
  probeProcess?.kill();
  if (display) {
    for (const app of Object.keys(apps)) {
      await closeApp(app);
    }
  }
  for (const cleanup of cleanups) {
    cleanup();
  }
  rmSync(work, { force: true, maxRetries: 5, recursive: true });
  if (reason) {
    fail(reason);
  }
};

for (const app of Object.keys(apps)) {
  if (processesOf(app).length > 0) {
    fail(`${app} is already running from ${programs[app]}. Close it first.`);
  }
}
process.on("SIGINT", () => stop("stopped"));
process.on("SIGTERM", () => stop("stopped"));

const results = { Blood: [], Electron: [] };
let problems = 0;
try {
  prepareHome();
  buildProbe();
  display = options.screen ? await realDisplay() : await hiddenDisplay();
  for (let round = 0; round < rounds && !stopping; round++) {
    // Swap the order each round, so neither app always runs on a warmer machine.
    const order = round % 2 === 0 ? ["Electron", "Blood"] : ["Blood", "Electron"];
    for (const app of order) {
      console.error(`${app}, round ${round + 1} of ${rounds}`);
      try {
        results[app].push(await measure(app));
      } catch (error) {
        if (stopping) {
          break;
        }
        problems++;
        console.error(`compare: ${error.message}`);
      }
      await closeApp(app);
    }
  }
} catch (error) {
  await stop(error.message);
}
if (!stopping) {
  await stop();
  report(results);
  process.exitCode = problems > 0 ? 1 : 0;
}
