# GameLord Architecture

GameLord is a native emulator frontend (OpenEmu-style) where Electron handles UI/library management and libretro cores are loaded directly via a native Node addon (`gamelord_libretro.node`) using dlopen. No external emulator processes.

## How It Works

1. **Native addon** (`apps/desktop/native/src/libretro_core.cc`) loads libretro cores (`.dylib` on macOS, `.dll` on Windows, `.so` on Linux) directly, implementing the full libretro frontend API (environment callbacks, video/audio/input)
2. **Utility process** (`core-worker.ts`) runs the emulation loop in a dedicated Electron utility process with hybrid sleep+spin frame pacing (~0.1-0.5ms jitter). When the display's refresh rate is within 1% of a whole multiple of the core's rate, `display-lock.ts` times each core frame to finish just before a refresh, using the `requestAnimationFrame` timestamps the game window sends back. Otherwise, or when those timestamps stop or the core is too slow to fit reliably, frames run on the free-running timer. Fast-forward uses that timer too: at N times speed, each tick runs N core frames and sends only the last one to the game window.
3. **Video and audio** go straight from the worker to the game window over a `MessagePort` (`game-window-port.ts` is the worker's end), bypassing the main process so its work can't delay them. Main creates the channel when the window reports it's ready, and the preload hands the port to the page with `window.postMessage`, because `contextBridge` would copy every frame. Messages are still copied by structured clone. A `SharedArrayBuffer` can't cross into a utility process, so true zero-copy would need a different mechanism. `EmulationWorkerClient` manages the worker lifecycle and request/response protocol.
4. **Renderer** buffers the latest frame, then uploads it as a texture and draws it through the multi-pass shader pipeline in `packages/ui/webgl/` on the next `requestAnimationFrame`. Audio plays via Web Audio API with seamless chunk scheduling, nudging the playback rate by at most 0.5% to keep the queue near its pre-buffer
5. **Input** is captured in the renderer (keyboard events and gamepad polling) and sent straight to the worker over the same port. The worker releases all input when the port closes or is replaced, and `game-input.ts` sends what is still held to each new port, so a reload can't leave a button stuck. Main process work can still delay key presses before they reach the renderer, because macOS delivers them to the main process first. Gamepads are read without it.

## Key Files

```
apps/desktop/native/src/
├── libretro_core.cc          - Native addon: dlopen, libretro API, frame/audio buffers
├── libretro_core.h           - Native addon header
├── libretro.h                - Libretro API definitions
└── addon.cc                  - N-API module registration

apps/desktop/src/main/
├── GameWindowManager.ts      - Game window lifecycle, frame/audio forwarding to renderer
├── deepLinks.ts              - Parses gamelord:// links and holds a launch until the user confirms it
├── launchFlight.ts           - Short-lived window that flies cover art from the library to the game window
├── emulator/
│   ├── EmulatorCore.ts       - Abstract base class
│   ├── LibretroNativeCore.ts - Path validation & config for the worker
│   ├── EmulationWorkerClient.ts - Spawns & communicates with utility process worker
│   └── EmulatorManager.ts    - Core selection & orchestration
├── workers/
│   ├── core-worker.ts        - Utility process: emulation loop, native addon, frame pacing
│   ├── display-lock.ts       - Times core frames to the display refresh
│   ├── game-window-port.ts   - Worker's end of the port to the game window: input in, video and audio out
│   └── core-worker-protocol.ts - Shared message types (worker ↔ main, worker ↔ game window)
└── ipc/
    └── handlers.ts           - IPC endpoints

apps/desktop/src/renderer/
├── components/GameWindow.tsx - Canvas rendering, audio playback, controls overlay
├── hooks/useKeyboardInput.ts, useGamepad.ts - Read the keyboard and gamepads
└── lib/input/game-input.ts   - Sends input to the worker

packages/ui/webgl/            - WebGL renderer and shader presets

apps/desktop/src/preload.ts   - Renderer API bridge
```

## Links

Packaged builds open `gamelord://library` and `gamelord://launch/<gameId>`. Any web page can open these links, so `deepLinks.ts` accepts only those exact forms and takes nothing from a link but an ID that matches a library game. The library window always asks before launching. Dev builds neither register the scheme nor take the single-instance lock. macOS and Linux declare the scheme in `electron-builder.yml`, and Windows registers it when the app starts.

## Cheat Databases

`CheatDatabaseService.ts` keeps three downloaded cheat sources in `cheats/` under `userData` and refreshes each one weekly, starting when a game is launched. Because a game is running, `tar`, `unzip` and `rm` do the heavy file work in low-priority processes (`utils/backgroundProcess.ts`). Each source is built in a `.refresh-*` work folder and swapped in with two renames, so lookups always see one complete copy, and an interrupted refresh leaves the old one in place. The gamehacking.org packs stay as one zip per game, read on lookup: extracted, they are more than 450,000 files.

`CheatPersistenceService.ts` saves which cheats are on in `cheat-config.json`, by code and description rather than list position, because a refresh can move cheats around. Launch and the cheat panel both get their on/off state from its `getDatabaseCheats`. The running core's cheats belong to `CheatSession.ts` in the main process: after every change it clears them all and applies the enabled ones again, because many cores can't switch off a single cheat. The panel only says which cheat changed.

## Supported Cores

- **NES:** fceumm (primary), nestopia, mesen
- **PSX:** pcsx_rearmed (PCSX ReARMed, primary), mednafen_psx_hw (Beetle PSX HW), swanstation (SwanStation) — requires BIOS file (`scph5501.bin`). SwanStation (DuckStation fork) enables full chtdb cheat support including extended code types.
- **Sega Saturn:** mednafen_saturn (Beetle Saturn, primary), yabause — requires BIOS files (`sega_101.bin`, `mpr-17933.bin`)
- **GameCube:** dolphin (Dolphin) — no BIOS files required (HLE BIOS)
- Cores and BIOS live under Electron's `userData` directory, in `cores/` and `BIOS/` (BIOS is created automatically on startup, mirroring the OpenEmu convention):
  - macOS: `~/Library/Application Support/GameLord/`
  - Windows: `%APPDATA%\GameLord\`
  - Linux: `~/.config/GameLord/` (or `$XDG_CONFIG_HOME/GameLord/`)
- Cores download on demand from the libretro buildbot for the current OS and architecture (`CoreDownloader.ts`).
