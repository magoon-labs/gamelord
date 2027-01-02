/**
 * Emulation worker — runs in an Electron utility process.
 *
 * Loads the native libretro addon, drives the emulation loop with a hybrid
 * sleep+spin timer for sub-millisecond frame pacing, and communicates with
 * the main process via `process.parentPort`.
 */

import * as path from "node:path";
import * as fs from "node:fs";
import { performance } from "node:perf_hooks";
import type {
  NativeAddon,
  NativeLibretroCore,
  WorkerCommand,
  WorkerEvent,
  AVInfo,
} from "./core-worker-protocol";
import { filterForwardableLogs, extractSerialFromLog } from "./core-worker-protocol";
import { DisplayLock } from "./display-lock";
import { createScreenshotPng, type RgbaFrame } from "./frame-png";
import { GameWindowPort } from "./game-window-port";
import { listSaveStates, writeSaveState } from "./save-state-files";

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let native: NativeLibretroCore | null = null;
let isRunning = false;
let isPaused = false;
let serialDetected = false;
let loopTimer: ReturnType<typeof setTimeout> | null = null;
let loopImmediate: ReturnType<typeof setImmediate> | null = null;

// Last frame handed to the renderer, kept for screenshots and save
// state thumbnails.
// getVideoFrame() returns a fresh copy and null once consumed, so the loop
// stores the reference (no copy) and both read it from here.
let lastFrame: RgbaFrame | null = null;

// Paths received from main process during init
let romPath = "";
let sramDir = "";
let saveStatesDir = "";
let screenshotDir = "";

// Multi-disc: when set, SRAM derives from the group base name instead of romPath
let sramBaseName: string | null = null;

// Timing
let targetFps = 60;
let speedMultiplier = 1;
let sampleRate = 44_100;
let fastForwardAudio = false;

// Error tracking
let consecutiveErrors = 0;
const MAX_CONSECUTIVE_ERRORS = 5;

// Learns the game window's refresh timing so core frames can run just before
// each refresh. Recreated for each game, since it depends on the core's rate.
let displayLock = new DisplayLock(60);
let lastLockState = "";
// The refresh the next core frame is scheduled for, when locked.
let scheduledRefresh: number | undefined;
const epochNow = () => performance.timeOrigin + performance.now();

// Direct line to the game window: video and audio out, input and refreshes in.
const gameWindowPort = new GameWindowPort({
  getCore: () => native,
  onVsync: (time, late) => displayLock.onVsync(time, late),
});

// Spin threshold: busy-wait the last N ms of each frame for precise timing
const SPIN_THRESHOLD_MS = 2;

// ---------------------------------------------------------------------------
// Messaging
// ---------------------------------------------------------------------------

function send(event: WorkerEvent): void {
  process.parentPort.postMessage(event);
}

function sendResponse(requestId: string, success: boolean, error?: string, data?: unknown): void {
  send({ type: "response", requestId, success, error, data });
}

// ---------------------------------------------------------------------------
// File path helpers (mirror LibretroNativeCore path logic)
// ---------------------------------------------------------------------------

function getRomName(): string {
  return romPath ? path.basename(romPath, path.extname(romPath)) : "unknown";
}

function getSramPath(): string {
  const name = sramBaseName ?? getRomName();
  return path.join(sramDir, `${name}.srm`);
}

function getStatePath(slot: number): string {
  const romName = getRomName();
  if (slot === 99) {
    return path.join(saveStatesDir, romName, "autosave.sav");
  }
  return path.join(saveStatesDir, romName, `state-${slot}.sav`);
}

// ---------------------------------------------------------------------------
// SRAM management
// ---------------------------------------------------------------------------

function saveSram(): void {
  if (!native || !romPath) {
    return;
  }
  const sramData = native.getMemoryData();
  if (!sramData || sramData.length === 0) {
    return;
  }
  // Skip if all zeros (no save data)
  if (sramData.every((b) => b === 0)) {
    return;
  }

  const sramFilePath = getSramPath();
  fs.mkdirSync(path.dirname(sramFilePath), { recursive: true });
  fs.writeFileSync(
    sramFilePath,
    Buffer.from(sramData.buffer, sramData.byteOffset, sramData.byteLength),
  );
}

function loadSram(): void {
  if (!native || !romPath) {
    return;
  }
  const sramFilePath = getSramPath();
  if (!fs.existsSync(sramFilePath)) {
    return;
  }

  const data = fs.readFileSync(sramFilePath);
  const sramData = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  native.setMemoryData(sramData);
}

// ---------------------------------------------------------------------------
// Save state management
// ---------------------------------------------------------------------------

async function saveState(slot: number): Promise<void> {
  if (!native) {
    throw new Error("No core loaded");
  }

  const { thumbnailError } = await writeSaveState({
    core: native,
    statePath: getStatePath(slot),
    slot,
    romName: getRomName(),
    frame: lastFrame,
  });
  if (thumbnailError) {
    send({ type: "log", level: 2, message: `Save state thumbnail skipped: ${thumbnailError}` });
  }
}

function loadState(slot: number): void {
  if (!native) {
    throw new Error("No core loaded");
  }

  const statePath = getStatePath(slot);
  if (!fs.existsSync(statePath)) {
    throw new Error(`No save state in slot ${slot}`);
  }

  const data = fs.readFileSync(statePath);
  const stateData = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);

  if (!native.unserializeState(stateData)) {
    throw new Error("Failed to restore state");
  }
}

// ---------------------------------------------------------------------------
// Screenshot
// ---------------------------------------------------------------------------

async function takeScreenshot(outputPath?: string): Promise<string> {
  if (!native) {
    throw new Error("No core loaded");
  }

  if (!lastFrame) {
    throw new Error("No frame available");
  }

  const filePath = outputPath || path.join(screenshotDir, `screenshot-${Date.now()}.png`);
  const png = await createScreenshotPng(lastFrame);
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  await fs.promises.writeFile(filePath, png);
  return filePath;
}

// ---------------------------------------------------------------------------
// Initialization
// ---------------------------------------------------------------------------

function initialize(command: Extract<WorkerCommand, { action: "init" }>): void {
  const { addonPath, corePath, systemDir, saveDir } = command;

  // Store paths for later use
  romPath = command.romPath;
  sramDir = command.sramDir;
  saveStatesDir = command.saveStatesDir;
  // Derive screenshot dir from saveStatesDir parent (userData)
  screenshotDir = path.join(path.dirname(saveStatesDir), "screenshots");

  // Load the native addon
  // eslint-disable-next-line @typescript-eslint/no-var-requires -- native .node addons must be loaded via require() at runtime; see https://www.electronjs.org/docs/latest/tutorial/using-native-node-modules
  const addon = require(addonPath) as NativeAddon;
  native = new addon.LibretroCore();

  // Set directories
  native.setSystemDirectory(systemDir);
  native.setSaveDirectory(saveDir);

  // Load core
  if (!native.loadCore(corePath)) {
    throw new Error(`Failed to load core: ${corePath}`);
  }

  // Load game
  if (!native.loadGame(romPath)) {
    throw new Error(`Failed to load game: ${romPath}`);
  }

  // Detect CD-ROM serial. Strategy (in priority order):
  // 1. Parse from post-load log messages (Beetle PSX / PCSX ReARMed)
  // 2. Query the disc control ext callback's get_image_label (SwanStation)
  // 3. Check during emulation loop for late log messages (see drainLogs)
  for (const entry of native.getLogMessages()) {
    const serial = extractSerialFromLog(entry.message);
    if (serial) {
      send({ type: "serialDetected", serial });
      serialDetected = true;
      break;
    }
  }

  // Fallback: ask the core for the disc label via disc control ext callback.
  // SwanStation returns the game serial (e.g. "SLUS-00170") as the label.
  if (!serialDetected) {
    const label = native.getDiscLabel(0);
    if (label) {
      const serial = label.match(/[A-Za-z]{4}-?\d{5}/)?.[0];
      if (serial) {
        send({ type: "serialDetected", serial });
        serialDetected = true;
      }
    }
  }

  // Set up multi-disc support
  if (command.discPaths && command.discPaths.length > 1) {
    native.setDiscPaths(command.discPaths);

    // Derive SRAM base name from the first disc path (strip disc suffix like " (Disc 1)")
    const firstDiscName = path.basename(command.discPaths[0], path.extname(command.discPaths[0]));
    sramBaseName = firstDiscName.replace(/\s*\(Disc\s*\d+\)/i, "").trim();

    // If launching from a non-first disc, swap to it
    if (command.initialDiscIndex && command.initialDiscIndex > 0) {
      native.swapDisc(command.initialDiscIndex);
    }
  }

  // Load SRAM from disk
  loadSram();

  // Cache AV info for timing
  const avInfo = native.getAVInfo();
  if (avInfo) {
    targetFps = avInfo.timing.fps || 60;
    sampleRate = avInfo.timing.sampleRate || 44_100;
  }
  displayLock = new DisplayLock(targetFps);
  lastLockState = "";

  isRunning = true;
  isPaused = false;
  consecutiveErrors = 0;

  const saveStatesSupported = true;

  send({ type: "ready", avInfo: avInfo as AVInfo, saveStatesSupported });

  startEmulationLoop();
}

// ---------------------------------------------------------------------------
// Video and audio output
// ---------------------------------------------------------------------------

function sendVideoFrame(
  frame: { data: Uint8Array; width: number; height: number },
  targetTime?: number,
): void {
  gameWindowPort.send({
    type: "videoFrame",
    data: frame.data,
    width: frame.width,
    height: frame.height,
    targetTime,
  });
}

function sendAudioSamples(samples: Int16Array, rate = sampleRate): void {
  gameWindowPort.send({ type: "audioSamples", samples, sampleRate: rate });
}

/** Logs when the display lock engages, changes or drops, for debugging. */
function reportLockState(now: number): void {
  const state = displayLock.state(now);
  const key = state.locked ? `on:${state.refreshesPerFrame}` : "off";
  if (key === lastLockState) {
    return;
  }
  lastLockState = key;
  send({
    type: "log",
    level: 1,
    message: state.locked
      ? `Display lock on: ${state.displayHz.toFixed(2)} Hz, ${state.refreshesPerFrame} refresh(es) per frame`
      : "Display lock off: using the free-running timer",
  });
}

// ---------------------------------------------------------------------------
// Emulation loop — hybrid sleep+spin for sub-ms frame pacing
// ---------------------------------------------------------------------------

function startEmulationLoop(): void {
  // nextFrameTime tracks when the next frame *should* fire, independent of
  // when it actually fires. This prevents jitter from accumulating as drift:
  // if a frame runs 1ms late, nextFrameTime still advances by exactly
  // frameTimeMs, so the average frame rate stays locked to the target FPS.
  // This is critical because the AudioContext consumes samples at a hardware-
  // locked rate — if we produce samples even slightly too slowly, the audio
  // buffer underruns periodically causing audible gaps.
  const basePeriod = 1000 / targetFps;
  let nextFrameTime = performance.now() + basePeriod;
  scheduledRefresh = undefined;
  // Core frames due in fast-forward but not run yet. Keeps the fraction left
  // over at speeds like 1.5x, so ticks alternate between 1 and 2 frames.
  let owedFrames = 0;

  /** Drain buffered log messages. Also checks for late serial detection
   *  (some cores like SwanStation log the disc serial during the first
   *  retro_run call rather than during retro_load_game). */
  const drainLogs = () => {
    if (!native) {
      return;
    }
    for (const entry of filterForwardableLogs(native.getLogMessages())) {
      if (!serialDetected) {
        const serial = extractSerialFromLog(entry.message);
        if (serial) {
          send({ type: "serialDetected", serial });
          serialDetected = true;
        }
      }
      send({ type: "log", level: entry.level, message: entry.message });
    }
  };

  const scheduleNext = () => {
    if (!isRunning) {
      return;
    }

    // No core frame runs while paused, so there's nothing to time precisely.
    // Read when the timer fires, since a pause or resume can arrive before it.
    const waitForFrame = () => {
      if (!isPaused) {
        spinUntil(nextFrameTime);
      }
    };

    if (speedMultiplier > 1) {
      // Fast-forward mode: one batch of core frames per normal frame period.
      // Always go through a timer, even when late, so a core that can't keep
      // up doesn't starve incoming commands such as setSpeed.
      const sleepMs = Math.max(0, nextFrameTime - performance.now() - SPIN_THRESHOLD_MS);
      loopTimer = setTimeout(() => {
        waitForFrame();
        batchTick();
      }, sleepMs);
      return;
    }

    // Normal (1x) mode: precise hybrid sleep+spin timing
    const tick = () => {
      waitForFrame();
      singleTick();
    };
    const sleepMs = nextFrameTime - performance.now() - SPIN_THRESHOLD_MS;
    if (sleepMs > 0) {
      // Sleep for most of the remaining time, then spin the rest
      loopTimer = setTimeout(tick, sleepMs);
    } else {
      // Too close to the deadline to sleep, or past it. Still return to the
      // event loop first: calling tick() here would recurse for as long as the
      // core stays this slow, overflowing the stack and holding up commands,
      // input and refresh timestamps. A timer would add at least 1 ms. Go
      // around twice, because a message that arrived during the last frame can
      // take two passes to be handled, and would otherwise wait another frame.
      loopImmediate = setImmediate(() => {
        loopImmediate = setImmediate(tick);
      });
    }
  };

  /**
   * Fast-forward tick: runs the core frames due since the last tick, about
   * `speedMultiplier` of them, then sends only the last video frame. Ticks
   * fire at the core's own frame rate.
   */
  const batchTick = () => {
    if (!isRunning) {
      return;
    }

    // As in singleTick, small delays are made up and long ones are dropped.
    const batchStart = performance.now();
    nextFrameTime = Math.max(nextFrameTime + basePeriod, batchStart);

    if (isPaused || !native) {
      scheduleNext();
      return;
    }

    // Carry over at most one tick's worth of frames, so a core that can't
    // keep up doesn't build a backlog.
    owedFrames = Math.min(owedFrames + speedMultiplier, 2 * speedMultiplier);

    // Stop after one frame period, so a slow core still yields to commands
    // and sends video at close to its normal rate.
    while (owedFrames >= 1 && performance.now() - batchStart < basePeriod) {
      owedFrames--;
      try {
        native.run();
        consecutiveErrors = 0;
      } catch (error) {
        consecutiveErrors++;
        const message = error instanceof Error ? error.message : String(error);
        send({
          type: "log",
          level: 3,
          message: `Emulation frame error (${consecutiveErrors}/${MAX_CONSECUTIVE_ERRORS}): ${message}`,
        });

        if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
          send({
            type: "error",
            message: `Emulation crashed: ${message}`,
            fatal: true,
          });
          stopEmulationLoop();
          return;
        }
      }
    }

    // Send only the last frame from the batch
    const frame = native.getVideoFrame();
    if (frame) {
      lastFrame = frame;
      sendVideoFrame(frame);
    }

    // Always empty the core's audio buffer. Otherwise fast-forward's leftover
    // audio plays over the game's when the speed returns to 1x.
    const audio = native.getAudioBuffer();
    if (fastForwardAudio && audio && audio.length > 0) {
      sendAudioSamples(audio);
    }

    drainLogs();

    scheduleNext();
  };

  /**
   * Normal (1x) tick: runs a single core frame with precise timing.
   */
  const singleTick = () => {
    if (!isRunning) {
      return;
    }

    // Advance the ideal next-frame time by exactly one frame period.
    // If we fell behind (e.g. GC pause), clamp to `now` to avoid a
    // burst of catch-up frames that would flood the IPC channel.
    const now = performance.now();
    nextFrameTime += basePeriod;
    if (nextFrameTime < now - basePeriod) {
      // More than one full frame behind — reset to avoid catch-up burst
      nextFrameTime = now + basePeriod;
    }

    const refreshAt = scheduledRefresh;
    if (!isPaused && native) {
      const runStart = performance.now();
      try {
        native.run();
        consecutiveErrors = 0;
      } catch (error) {
        consecutiveErrors++;
        const message = error instanceof Error ? error.message : String(error);
        send({
          type: "log",
          level: 3,
          message: `Emulation frame error (${consecutiveErrors}/${MAX_CONSECUTIVE_ERRORS}): ${message}`,
        });

        if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
          send({
            type: "error",
            message: `Emulation crashed: ${message}`,
            fatal: true,
          });
          stopEmulationLoop();
          return;
        }
      }

      // Send video frame
      const frame = native.getVideoFrame();
      if (frame) {
        lastFrame = frame;
        sendVideoFrame(frame, refreshAt);
      }

      // Send audio samples (only at 1x speed). While locked, frames play at
      // the display's rate, so the samples play at a matching rate.
      const audio = native.getAudioBuffer();
      if (audio && audio.length > 0) {
        sendAudioSamples(audio, displayLock.audioSampleRate(sampleRate, epochNow()));
      }

      displayLock.recordRunCost(performance.now() - runStart);
      drainLogs();
    }

    // Run the next frame just before a display refresh when the lock applies.
    const epoch = epochNow();
    const next =
      speedMultiplier === 1 ? displayLock.nextRun(performance.timeOrigin + now, epoch) : null;
    scheduledRefresh = next?.refreshAt;
    if (next) {
      nextFrameTime = next.runAt - performance.timeOrigin;
    }
    reportLockState(epoch);

    scheduleNext();
  };

  scheduleNext();
}

/**
 * Busy-wait until the target time. Used for the final sub-millisecond
 * portion of frame timing where setTimeout lacks precision.
 */
function spinUntil(targetTime: number): void {
  while (performance.now() < targetTime) {
    // spin
  }
}

function stopEmulationLoop(): void {
  isRunning = false;
  cancelNextTick();
}

function cancelNextTick(): void {
  if (loopTimer !== null) {
    clearTimeout(loopTimer);
    loopTimer = null;
  }
  if (loopImmediate !== null) {
    clearImmediate(loopImmediate);
    loopImmediate = null;
  }
}

// ---------------------------------------------------------------------------
// Message handling
// ---------------------------------------------------------------------------

function handleMessage(command: WorkerCommand): void {
  switch (command.action) {
    case "init":
      try {
        initialize(command);
      } catch (error) {
        send({
          type: "error",
          message: error instanceof Error ? error.message : String(error),
          fatal: true,
        });
      }
      break;

    case "pause":
      isPaused = true;
      break;

    case "resume":
      isPaused = false;
      break;

    case "reset":
      native?.reset();
      break;

    case "setSpeed": {
      const newMultiplier = Math.max(0.25, Math.min(command.multiplier, 16));
      const wasRunning = isRunning;
      // Stop the current loop and restart it so the loop picks up the
      // new speed mode (batch for fast-forward, precise for 1x).
      // stopEmulationLoop sets isRunning=false, so restore it after.
      if (wasRunning) {
        cancelNextTick();
      }
      speedMultiplier = newMultiplier;
      send({ type: "speedChanged", multiplier: speedMultiplier });
      if (wasRunning) {
        startEmulationLoop();
      }
      break;
    }

    case "setFastForwardAudio":
      fastForwardAudio = command.enabled;
      break;

    case "saveState":
      // Serialization runs synchronously inside saveState(); only the
      // thumbnail encode is awaited, so the emulation loop keeps running.
      saveState(command.slot).then(
        () => sendResponse(command.requestId, true),
        (error: unknown) =>
          sendResponse(
            command.requestId,
            false,
            error instanceof Error ? error.message : String(error),
          ),
      );
      break;

    case "loadState":
      try {
        loadState(command.slot);
        sendResponse(command.requestId, true);
      } catch (error) {
        sendResponse(
          command.requestId,
          false,
          error instanceof Error ? error.message : String(error),
        );
      }
      break;

    case "saveSram":
      try {
        saveSram();
        sendResponse(command.requestId, true);
      } catch (error) {
        sendResponse(
          command.requestId,
          false,
          error instanceof Error ? error.message : String(error),
        );
      }
      break;

    case "screenshot":
      takeScreenshot(command.outputPath).then(
        (screenshotPath) =>
          sendResponse(command.requestId, true, undefined, { path: screenshotPath }),
        (error: unknown) =>
          sendResponse(
            command.requestId,
            false,
            error instanceof Error ? error.message : String(error),
          ),
      );
      break;

    case "cheatReset":
      try {
        native?.cheatReset();
        sendResponse(command.requestId, true);
      } catch (error) {
        sendResponse(
          command.requestId,
          false,
          error instanceof Error ? error.message : String(error),
        );
      }
      break;

    case "cheatSet":
      try {
        native?.cheatSet(command.index, command.enabled, command.code);
        sendResponse(command.requestId, true);
      } catch (error) {
        sendResponse(
          command.requestId,
          false,
          error instanceof Error ? error.message : String(error),
        );
      }
      break;

    case "swapDisc":
      try {
        if (!native) {
          throw new Error("No core loaded");
        }
        const swapSuccess = native.swapDisc(command.index);
        if (!swapSuccess) {
          throw new Error(`Failed to swap to disc ${command.index}`);
        }
        sendResponse(command.requestId, true);
        send({
          type: "discChanged",
          index: command.index,
          total: native.getDiscCount(),
        });
      } catch (error) {
        sendResponse(
          command.requestId,
          false,
          error instanceof Error ? error.message : String(error),
        );
      }
      break;

    case "getDiscInfo":
      try {
        if (!native) {
          throw new Error("No core loaded");
        }
        const discCount = native.getDiscCount();
        const discIndex = native.getCurrentDiscIndex();
        const labels: Array<string | null> = [];
        for (let i = 0; i < discCount; i++) {
          labels.push(native.getDiscLabel(i));
        }
        sendResponse(command.requestId, true, undefined, {
          total: discCount,
          currentIndex: discIndex,
          labels,
        });
      } catch (error) {
        sendResponse(
          command.requestId,
          false,
          error instanceof Error ? error.message : String(error),
        );
      }
      break;

    case "replaceDiscImage":
      try {
        if (!native) {
          throw new Error("No core loaded");
        }
        const replaceOk = native.replaceDiscImage(command.index, command.path);
        if (!replaceOk) {
          throw new Error(`Failed to replace disc image at index ${command.index}`);
        }
        sendResponse(command.requestId, true);
        send({
          type: "discChanged",
          index: native.getCurrentDiscIndex(),
          total: native.getDiscCount(),
        });
      } catch (error) {
        sendResponse(
          command.requestId,
          false,
          error instanceof Error ? error.message : String(error),
        );
      }
      break;

    case "addDiscImage":
      try {
        if (!native) {
          throw new Error("No core loaded");
        }
        const newIndex = native.addDiscImage(command.path);
        if (newIndex < 0) {
          throw new Error("Failed to add disc image");
        }
        sendResponse(command.requestId, true, undefined, { index: newIndex });
        send({
          type: "discChanged",
          index: native.getCurrentDiscIndex(),
          total: native.getDiscCount(),
        });
      } catch (error) {
        sendResponse(
          command.requestId,
          false,
          error instanceof Error ? error.message : String(error),
        );
      }
      break;

    case "listSaveStates":
      try {
        const states = listSaveStates(path.join(saveStatesDir, getRomName()), getRomName());
        sendResponse(command.requestId, true, undefined, { states });
      } catch (error) {
        sendResponse(
          command.requestId,
          false,
          error instanceof Error ? error.message : String(error),
        );
      }
      break;

    case "shutdown":
      try {
        stopEmulationLoop();
        saveSram();
        if (native) {
          native.destroy();
          native = null;
        }
        lastFrame = null;
        sendResponse(command.requestId, true);
      } catch (error) {
        sendResponse(
          command.requestId,
          false,
          error instanceof Error ? error.message : String(error),
        );
      }
      // Exit after sending response
      setTimeout(() => process.exit(0), 50);
      break;
  }
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

process.parentPort.on("message", (event: Electron.MessageEvent) => {
  const command = event.data as WorkerCommand;
  if (command.action === "attachFramePort") {
    gameWindowPort.attach(event.ports[0]);
    return;
  }
  handleMessage(command);
});
