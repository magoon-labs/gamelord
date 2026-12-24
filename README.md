<p align="center">
  <img src="apps/desktop/build/icon.png" alt="GameLord" width="128" />
</p>

<h1 align="center">GameLord</h1>

<p align="center">A vibesmaxxed emulation frontend built with Electron, React, and TypeScript.</p>

<p align="center">
  <img src="https://img.shields.io/badge/stage-alpha-orange" alt="Alpha" />
  <a href="https://github.com/magoon-labs/gamelord/actions/workflows/ci.yml"><img src="https://github.com/magoon-labs/gamelord/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/magoon-labs/gamelord/releases?q=nightly&expanded=true"><img src="https://img.shields.io/badge/download-nightly-blue" alt="Nightly Build" /></a>
  <a href="https://github.com/magoon-labs/gamelord/releases"><img src="https://img.shields.io/badge/releases-all-blue" alt="Releases" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="MIT License" /></a>
  <a href="https://github.com/magoon-labs/gamelord/commits/main"><img src="https://img.shields.io/github/last-commit/magoon-labs/gamelord/main" alt="Last Commit" /></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey?logo=electron" alt="Platform" />
</p>

<p align="center">
  <img src=".github/assets/screenshot-library.jpg" alt="GameLord library view" width="800" />
</p>

<p align="center">
  <img src=".github/assets/screenshot-gameplay.jpg" alt="GameLord gameplay with CRT shaders" width="800" />
</p>

## Features

- **In-process Libretro cores** — Runs cores natively via a C++ Node addon in-process (not an external RetroArch process)
- **WebGL2 shader pipeline (18 presets)** — Multi-pass CRT and display effects including CRT Geom, CRT Geom Deluxe, CRT Aperture, CRT Fast, CRT Caligari, NTSC Adaptive, LCD PSP, LCD GBA, LCD GBA + Motion Blur, xBRZ Freescale, SABR, Pixellate, Dither, Halftone, Motion Blur, Nearest Neighbor, Linear, and None
- **Sub-millisecond frame pacing** — Emulation loop runs in a dedicated Electron utility process with hybrid sleep+spin pacing (~0.1–0.5ms jitter)
- **Hash-based library IDs** — ROMs identified by MD5 against ScreenScraper, with name search only as a fallback, plus cover art sync
- **First-launch homebrew** — Bundled permissively-licensed homebrew imports on first launch so the library is not empty before you add ROMs
- **On-demand core downloads** — Cores are fetched when needed rather than hand-installed

## Supported Systems

| System | Cores |
|--------|-------|
| Arcade | MAME |
| Game Boy | Gambatte, mGBA |
| Game Boy Advance | mGBA, VBA Next |
| Game Boy Color | Gambatte, mGBA |
| Genesis / Mega Drive | Genesis Plus GX, PicoDrive |
| N64 | Mupen64Plus Next, ParaLLEl N64 |
| Nintendo DS | DeSmuME |
| NES | fceumm, Nestopia, Mesen |
| PSP | PPSSPP |
| PlayStation | PCSX ReARMed, Beetle PSX HW, SwanStation |
| Sega Saturn | Beetle Saturn, Yabause |
| SNES | Snes9x, bsnes |

More systems are on the way — the goal is to support any libretro-compatible core.

## Download

Prebuilt builds publish every night from `main` as [nightly pre-releases](https://github.com/magoon-labs/gamelord/releases?q=nightly&expanded=true). Grab the newest one:

| Platform | What's available |
|----------|------------------|
| macOS (Apple Silicon) | Signed and notarized `.dmg` |
| Windows | `Setup .exe` installer. It's unsigned, so SmartScreen will warn on first launch ([#204](https://github.com/magoon-labs/gamelord/issues/204)) |
| Linux (x86_64) | `.AppImage` (runs without FUSE 2), `.deb`, `.rpm`, and `.pacman` (Arch: `sudo pacman -U GameLord-*.pacman`) |

Stable releases will appear on the [Releases page](https://github.com/magoon-labs/gamelord/releases) once the alpha ships.

## Getting Started

### Prerequisites

- Node.js 18+
- pnpm 9+
- **macOS:** Xcode Command Line Tools (for the native addon)
- **Windows:** Visual Studio Build Tools with the C++ workload
- **Linux:** a C++ toolchain, `make`, `python3`, and ALSA headers (`build-essential libasound2-dev` on Debian/Ubuntu, `base-devel alsa-lib` on Arch)

### Setup

```bash
git clone https://github.com/magoon-labs/gamelord.git
cd gamelord
pnpm install

# Build the native addon (required for emulation)
cd apps/desktop/native && npx node-gyp rebuild && cd ../../..

# Start development
pnpm dev
```

### Other Commands

```bash
pnpm test          # Run tests
pnpm lint          # Lint
pnpm typecheck     # Type check
pnpm storybook     # Component browser
```

## Controls

The keyboard maps to a RetroPad (arrows, <kbd>Z</kbd>/<kbd>X</kbd>/<kbd>A</kbd>/<kbd>S</kbd>, <kbd>Q</kbd>/<kbd>W</kbd>, <kbd>Enter</kbd>, <kbd>Shift</kbd>), and standard gamepads work out of the box. In a game, press <kbd>?</kbd> to see the controls. See [docs/controls.md](docs/controls.md) for every key, the app shortcuts and gamepad remapping.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for setup instructions and development workflow. For a deep dive into how the app is structured, check out [ARCHITECTURE.md](ARCHITECTURE.md).

## Sponsors

<a href="https://sentry.io">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/sentry-light.svg" />
    <source media="(prefers-color-scheme: light)" srcset=".github/assets/sentry-dark.svg" />
    <img alt="Sentry" src=".github/assets/sentry-dark.svg" width="160" />
  </picture>
</a>

## License

[MIT](LICENSE)
