import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FramePortMessage, WorkerCommand, WorkerEvent } from "./core-worker-protocol";
import { decodePng } from "./png-test-helpers";

const CORE_FPS = 60.0988;
const REFRESH_MS = 1000 / 60;
const SAMPLES_PER_FRAME = 4;
/** What a trip through the event loop costs when the worker doesn't sleep. */
const IMMEDIATE_MS = 0.05;

/**
 * Virtual time. Reading the clock costs a little, so spin-waits end, and
 * timers fire a little late, as real ones do.
 */
const clock = vi.hoisted(() => ({ now: 0, reads: 0 }));
const CLOCK_READ_MS = 0.005;
const TIMER_LATENESS_MS = 0.4;
/** From the worker sending a frame to the game window having it ready to draw. */
const DELIVERY_MS = 1;

vi.mock("node:perf_hooks", () => ({
  performance: {
    timeOrigin: 0,
    now: () => {
      clock.reads++;
      clock.now += CLOCK_READ_MS;
      return clock.now;
    },
  },
}));

interface Timer {
  id: number;
  at: number;
  callback: () => void;
}

/** A core that counts its frames and makes audio for each one. */
class FakeCore {
  static latest: FakeCore;
  frames = 0;
  runCostMs = 0.5;
  /** Overrides `runCostMs` with a cost for each frame, counted from 1. */
  runCost: ((frame: number) => number) | null = null;
  private queuedSamples = 0;
  private hasFrame = false;

  constructor() {
    FakeCore.latest = this;
  }

  run(): void {
    this.frames++;
    this.queuedSamples += SAMPLES_PER_FRAME;
    this.hasFrame = true;
    clock.now += this.runCost?.(this.frames) ?? this.runCostMs;
  }
  getVideoFrame() {
    if (!this.hasFrame) {
      return null;
    }
    this.hasFrame = false;
    return { data: Uint8Array.of(255, 0, 0, 255, 0, 0, 255, 255), width: 2, height: 1 };
  }
  getAudioBuffer() {
    const samples = this.queuedSamples;
    this.queuedSamples = 0;
    return samples > 0 ? new Int16Array(samples) : null;
  }
  getAVInfo() {
    return { timing: { fps: CORE_FPS, sampleRate: 48_000 }, geometry: {} };
  }
  loadCore = () => true;
  loadGame = () => true;
  getLogMessages = () => [];
  getMemoryData = () => null;
  destroy = () => undefined;
  getDiscLabel = () => null;
  setSystemDirectory = () => undefined;
  setSaveDirectory = () => undefined;
}

describe("core worker", () => {
  let tempDir: string;
  let timers: Array<Timer>;
  let events: Array<WorkerEvent>;
  let output: Array<FramePortMessage>;
  let sendCommand: (command: WorkerCommand) => void;
  let sendVsync: (time: number, late: boolean) => void;
  /** Frames sent to the game window that it hasn't drawn yet. */
  let undrawn: Array<{ readyAt: number; targetTime?: number }>;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "core-worker-"));
    clock.now = 0;
    clock.reads = 0;
    timers = [];
    events = [];
    output = [];
    undrawn = [];

    let nextTimerId = 1;
    vi.stubGlobal("setTimeout", (callback: () => void, ms = 0) => {
      const id = nextTimerId++;
      timers.push({ id, at: clock.now + Math.max(1, ms) + TIMER_LATENESS_MS, callback });
      return id;
    });
    vi.stubGlobal("setImmediate", (callback: () => void) => {
      const id = nextTimerId++;
      timers.push({ id, at: clock.now + IMMEDIATE_MS, callback });
      return id;
    });
    const cancel = (id: number) => {
      timers = timers.filter((timer) => timer.id !== id);
    };
    vi.stubGlobal("clearTimeout", cancel);
    vi.stubGlobal("clearImmediate", cancel);

    // The worker loads its addon with require(), so hand it a real module.
    const addonPath = path.join(tempDir, "addon.cjs");
    fs.writeFileSync(addonPath, "module.exports = { LibretroCore: globalThis.FakeLibretroCore };");
    vi.stubGlobal("FakeLibretroCore", FakeCore);

    let onMessage: (event: unknown) => void = () => undefined;
    vi.stubGlobal(
      "process",
      Object.assign(Object.create(process) as object, {
        parentPort: {
          on: (_name: string, handler: (event: unknown) => void) => {
            onMessage = handler;
          },
          postMessage: (event: WorkerEvent) => events.push(event),
        },
      }),
    );

    vi.resetModules();
    await import("./core-worker");

    sendCommand = (data) => onMessage({ data, ports: [] });
    onMessage({
      data: { action: "attachFramePort" },
      ports: [
        {
          on: (name: string, handler: (event: unknown) => void) => {
            if (name === "message") {
              sendVsync = (time, late) => handler({ data: { type: "vsync", time, late } });
            }
          },
          start: () => undefined,
          postMessage: (message: FramePortMessage) => {
            output.push(message);
            if (message.type === "videoFrame") {
              undrawn.push({ readyAt: clock.now + DELIVERY_MS, targetTime: message.targetTime });
            }
          },
        },
      ],
    });
    sendCommand({
      action: "init",
      addonPath,
      corePath: "core",
      romPath: path.join(tempDir, "game.nes"),
      systemDir: tempDir,
      saveDir: tempDir,
      sramDir: tempDir,
      saveStatesDir: path.join(tempDir, "states"),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  /** Draws the newest ready frame, as the game window does, and says if one was late. */
  function refresh(time: number): { drew: boolean; late: boolean } {
    const ready = undrawn.filter((frame) => frame.readyAt <= time);
    undrawn = undrawn.filter((frame) => frame.readyAt > time);
    const targetTime = ready.at(-1)?.targetTime;
    const replaced = ready.slice(0, -1).some((frame) => frame.targetTime !== undefined);
    const late = replaced || (targetTime !== undefined && time - targetTime > REFRESH_MS / 2);
    return { drew: ready.length > 0, late };
  }

  /** How often the display lock engaged and dropped, from the worker's log. */
  function lockChanges(): Array<string> {
    return events.flatMap((event) =>
      event.type === "log" && event.message.startsWith("Display lock")
        ? [event.message.startsWith("Display lock on") ? "on" : "off"]
        : [],
    );
  }

  /**
   * Runs the worker's timers for `ms` and returns what happened. With
   * `display`, the game window also reports each refresh of a 60 Hz display.
   */
  function advance(ms: number, { display = false } = {}) {
    const start = clock.now;
    const end = start + ms;
    const framesBefore = FakeCore.latest.frames;
    const readsBefore = clock.reads;
    output = [];
    let ticks = 0;
    let longestBlockMs = 0;
    let refreshes = 0;
    let missedRefreshes = 0;
    let nextRefresh = (Math.floor(start / REFRESH_MS) + 1) * REFRESH_MS;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const timerAt = timers[0]?.at ?? Infinity;
      if (Math.min(timerAt, display ? nextRefresh : Infinity) > end) {
        break;
      }
      if (display && nextRefresh <= timerAt) {
        clock.now = Math.max(clock.now, nextRefresh);
        const { drew, late } = refresh(nextRefresh);
        refreshes++;
        missedRefreshes += drew ? 0 : 1;
        sendVsync(nextRefresh, late);
        nextRefresh += REFRESH_MS;
        continue;
      }
      const timer = timers.shift();
      clock.now = Math.max(clock.now, timerAt);
      const calledAt = clock.now;
      timer?.callback();
      ticks++;
      longestBlockMs = Math.max(longestBlockMs, clock.now - calledAt);
    }
    clock.now = Math.max(clock.now, end);
    const seconds = (clock.now - start) / 1000;
    const video = output.filter((message) => message.type === "videoFrame");
    return {
      coreFps: (FakeCore.latest.frames - framesBefore) / seconds,
      videoFps: video.length / seconds,
      video,
      audio: output.filter((message) => message.type === "audioSamples"),
      ticksPerSecond: ticks / seconds,
      clockReads: clock.reads - readsBefore,
      longestBlockMs,
      missedShare: refreshes === 0 ? 0 : missedRefreshes / refreshes,
    };
  }

  function expectWithin(actual: number, expected: number, share: number): void {
    expect(actual).toBeGreaterThan(expected * (1 - share));
    expect(actual).toBeLessThan(expected * (1 + share));
  }

  it.each([1.5, 2, 3, 4, 6, 8])("runs the core at %sx its own frame rate", (speed) => {
    sendCommand({ action: "setSpeed", multiplier: speed });
    const { coreFps, videoFps } = advance(10_000);
    expectWithin(coreFps, speed * CORE_FPS, 0.01);
    expectWithin(videoFps, CORE_FPS, 0.01);
  });

  it("runs a slow core as fast as it can without blocking commands", () => {
    FakeCore.latest.runCostMs = 10; // 100 fps at best, and 8x needs 481.
    sendCommand({ action: "setSpeed", multiplier: 8 });
    const { coreFps, longestBlockMs } = advance(5000);
    expect(coreFps).toBeGreaterThan(85);
    // One frame period, plus the frame that crosses it.
    expect(longestBlockMs).toBeLessThan(1000 / CORE_FPS + 10 + 1);
  });

  it("doesn't rush to catch up once a slow stretch ends", () => {
    FakeCore.latest.runCostMs = 10;
    sendCommand({ action: "setSpeed", multiplier: 4 });
    advance(5000);
    FakeCore.latest.runCostMs = 0.5;
    // A tick or two of catch-up at most.
    expectWithin(advance(1000).coreFps, 4 * CORE_FPS, 0.06);
  });

  describe("with a core too slow to sleep between frames at 1x", () => {
    const minutes = (count: number) => count * 60_000;

    it.each([14.7, 15, 16.5, 20, 40])(
      "runs steady %s ms frames for minutes, yielding after each one",
      (cost) => {
        FakeCore.latest.runCostMs = cost;
        const { coreFps, longestBlockMs } = advance(minutes(4), { display: true });
        expectWithin(coreFps, Math.min(CORE_FPS, 1000 / cost), 0.01);
        // One frame, and the spin before it.
        expect(longestBlockMs).toBeLessThan(cost + 2.5);
      },
    );

    it.each([15, 20])("pauses, resumes and changes speed with %s ms frames", (cost) => {
      FakeCore.latest.runCostMs = cost;
      const fps = Math.min(CORE_FPS, 1000 / cost);
      advance(1000);
      sendCommand({ action: "pause" });
      expect(advance(1000).coreFps).toBe(0);
      sendCommand({ action: "resume" });
      expectWithin(advance(5000).coreFps, fps, 0.02);

      // Each change has to replace the pending tick, not add a second loop.
      for (const multiplier of [2, 1, 1, 1]) {
        sendCommand({ action: "setSpeed", multiplier });
      }
      expect(timers).toHaveLength(1);
      expectWithin(advance(5000).coreFps, fps, 0.02);
    });

    it("stops on shutdown", () => {
      FakeCore.latest.runCostMs = 20;
      advance(1000);
      sendCommand({ action: "shutdown", requestId: "bye" });
      expect(events).toContainEqual(expect.objectContaining({ requestId: "bye", success: true }));
      // Only the delayed process exit is left.
      expect(timers).toHaveLength(1);
    });
  });

  it.each([
    { display: false, lost: 4 },
    // Locked, a 20 ms frame has to wait for a later refresh.
    { display: true, lost: 7 },
  ])(
    "loses at most $lost frames to a short heavy run with display: $display",
    ({ display, lost }) => {
      FakeCore.latest.runCost = (frame) => (frame > 120 && frame <= 140 ? 20 : 0.5);
      // Those 20 frames take 67 ms longer than they should, or 4 frames.
      const { coreFps } = advance(5000, { display });
      expect(coreFps * 5).toBeGreaterThanOrEqual(300 - lost);

      // The lock may wait a while before trusting the core again.
      advance(12_000, { display });
      const after = advance(2000, { display });
      expectWithin(after.coreFps, 60, 0.01);
      expect(after.video.every((message) => "targetTime" in message && !!message.targetTime)).toBe(
        display,
      );
    },
  );

  it("idles while paused in fast-forward and resumes at the same speed", () => {
    sendCommand({ action: "setSpeed", multiplier: 4 });
    advance(1000);
    sendCommand({ action: "pause" });
    const paused = advance(1000);
    expect(paused.coreFps).toBe(0);
    expect(paused.ticksPerSecond).toBeLessThan(70);
    // Spinning would read the clock hundreds of times per tick.
    expect(paused.clockReads).toBeLessThan(500);

    sendCommand({ action: "resume" });
    expectWithin(advance(1000).coreFps, 4 * CORE_FPS, 0.03);
  });

  it.each([
    { speed: 1, display: false },
    { speed: 1, display: true },
    { speed: 0.5, display: false },
  ])(
    "idles while paused at speed $speed with display: $display, and resumes as before",
    ({ speed, display }) => {
      sendCommand({ action: "setSpeed", multiplier: speed });
      advance(2000, { display });
      const before = advance(2000, { display });

      sendCommand({ action: "pause" });
      const paused = advance(1000, { display });
      expect(paused.coreFps).toBe(0);
      expect(paused.ticksPerSecond).toBeLessThan(70);
      // Spinning would read the clock hundreds of times per tick.
      expect(paused.clockReads).toBeLessThan(1000);

      sendCommand({ action: "resume" });
      const resumed = advance(2000, { display });
      expect(before.coreFps).toBeGreaterThan(0);
      expectWithin(resumed.coreFps, before.coreFps, 0.01);
      // Locked frames carry the refresh they're meant for, from the first one on.
      expect(
        resumed.video.every((message) => "targetTime" in message && !!message.targetTime),
      ).toBe(display);
      expect(resumed.missedShare).toBeLessThan(0.01);
    },
  );

  it("locks to the display again at 1x, without fast-forward's leftover audio", () => {
    advance(2000, { display: true });
    sendCommand({ action: "setSpeed", multiplier: 4 });
    expect(advance(2000, { display: true }).audio).toHaveLength(0);

    sendCommand({ action: "setSpeed", multiplier: 1 });
    const { coreFps, video, audio } = advance(2000, { display: true });
    expectWithin(coreFps, 60, 0.01);
    expect(video.slice(2).every((message) => "targetTime" in message && message.targetTime)).toBe(
      true,
    );
    // The first chunk may still hold the last batch, but no more than that.
    for (const chunk of audio) {
      expect(chunk.type === "audioSamples" && chunk.samples).toHaveLength(SAMPLES_PER_FRAME);
    }
  });

  it("sends audio during fast-forward when enabled", () => {
    sendCommand({ action: "setFastForwardAudio", enabled: true });
    sendCommand({ action: "setSpeed", multiplier: 2 });
    const { audio, videoFps } = advance(1000);
    expectWithin(audio.length, videoFps, 0.02);
  });

  describe("screenshots", () => {
    async function takeScreenshot(outputPath?: string) {
      sendCommand({ action: "screenshot", requestId: "shot", outputPath });
      return vi.waitFor(() => {
        const response = events.find((event) => event.type === "response");
        if (response?.type !== "response") {
          throw new Error("No response yet");
        }
        return response;
      });
    }

    it.each(["playing", "paused"])(
      "saves the last frame shown as a PNG while %s",
      async (state) => {
        advance(100);
        if (state === "paused") {
          sendCommand({ action: "pause" });
          advance(100);
        }
        const response = await takeScreenshot();

        expect(response).toMatchObject({ requestId: "shot", success: true });
        const { path: filePath } = response.data as { path: string };
        expect(path.dirname(filePath)).toBe(path.join(tempDir, "screenshots"));
        expect(path.basename(filePath)).toMatch(/^screenshot-\d+\.png$/);
        expect(decodePng(fs.readFileSync(filePath))).toEqual({
          width: 2,
          height: 1,
          rgb: Uint8Array.of(255, 0, 0, 0, 0, 255),
        });
      },
    );

    it("saves to the requested path", async () => {
      advance(100);
      const outputPath = path.join(tempDir, "chosen.png");
      const response = await takeScreenshot(outputPath);

      expect(response).toMatchObject({ success: true, data: { path: outputPath } });
      expect(decodePng(fs.readFileSync(outputPath)).width).toBe(2);
    });

    it("fails with a clear error before the first frame", async () => {
      expect(await takeScreenshot()).toMatchObject({
        success: false,
        error: "No frame available",
      });
    });

    it("fails with a clear error when the file can't be written", async () => {
      advance(100);
      const response = await takeScreenshot(tempDir);
      expect(response).toMatchObject({ success: false });
      expect(response.error).toMatch(/EISDIR/);
    });
  });

  describe("with a display the core can lock to", () => {
    const seconds = (count: number) => count * 1000;
    const minutes = (count: number) => seconds(60 * count);

    /** Fewer frames than this and audio playback runs dry. */
    function expectFullSpeed(coreFps: number): void {
      expect(coreFps).toBeGreaterThan(59.9);
      expect(coreFps).toBeLessThan(60.2);
    }

    it("keeps a light core locked, drawing a new frame at every refresh", () => {
      advance(seconds(2), { display: true });
      const { coreFps, missedShare, video } = advance(minutes(2), { display: true });
      expectFullSpeed(coreFps);
      expect(missedShare).toBe(0);
      expect(video.every((message) => "targetTime" in message && message.targetTime)).toBe(true);
      expect(lockChanges()).toEqual(["off", "on"]);
    });

    it.each([8, 8.5, 9, 9.4, 9.5, 9.6, 10, 10.5, 11, 12, 13])(
      "holds the frame rate of a steady %s ms core without toggling the lock",
      (cost) => {
        FakeCore.latest.runCostMs = cost;
        advance(seconds(5), { display: true });
        const changes = lockChanges().length;
        for (let minute = 0; minute < 4; minute++) {
          expectFullSpeed(advance(minutes(1), { display: true }).coreFps);
        }
        expect(lockChanges()).toHaveLength(changes);
      },
    );

    it.each([
      ["noise around the cutoff", (frame: number) => 9.5 + 2 * Math.sin(frame * 2.4)],
      ["every other frame heavy", (frame: number) => (frame % 2 === 0 ? 12 : 3)],
      ["a 14 ms frame ten times a second", (frame: number) => (frame % 6 === 0 ? 14 : 4)],
      ["heavy and light seconds in turn", (frame: number) => (frame % 120 < 60 ? 13 : 5)],
    ])("holds the frame rate with %s, changing the lock at most once a minute", (_name, cost) => {
      FakeCore.latest.runCost = cost;
      advance(seconds(5), { display: true });
      const changes = lockChanges().length;
      expectFullSpeed(advance(minutes(4), { display: true }).coreFps);
      expect(lockChanges().length - changes).toBeLessThanOrEqual(4);
    });

    it("stays locked through an occasional long frame", () => {
      FakeCore.latest.runCost = (frame) => (frame % 300 === 0 ? 40 : 1);
      advance(seconds(3), { display: true });
      const changes = lockChanges().length;
      // Each 40 ms frame costs at most two others.
      expect(advance(minutes(1), { display: true }).coreFps).toBeGreaterThan(59.5);
      expect(lockChanges()).toHaveLength(changes);
    });

    it("locks a heavy core once it has stayed light for a while", () => {
      FakeCore.latest.runCostMs = 11;
      advance(minutes(3), { display: true });
      expect(lockChanges()).toEqual(["off"]);
      FakeCore.latest.runCostMs = 4;
      const { coreFps } = advance(seconds(15), { display: true });
      expectFullSpeed(coreFps);
      expect(lockChanges()).toEqual(["off", "on"]);
    });

    it("unlocks a core that gets too heavy, and locks it again later", () => {
      FakeCore.latest.runCostMs = 4;
      advance(seconds(5), { display: true });
      FakeCore.latest.runCostMs = 13.5;
      expectFullSpeed(advance(minutes(1), { display: true }).coreFps);
      expect(lockChanges()).toEqual(["off", "on", "off"]);
      FakeCore.latest.runCostMs = 4;
      expectFullSpeed(advance(minutes(1), { display: true }).coreFps);
      expect(lockChanges()).toEqual(["off", "on", "off", "on"]);
    });
  });
});
