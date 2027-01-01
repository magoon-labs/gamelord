# GameLord in Blood

An experimental native GameLord, written in [Blood](https://github.com/anomalyco/blood), that competes with the Electron app in `apps/desktop`. It plays software-rendered libretro cores on Linux with Wayland, and on macOS with the gaps listed in [Known limits](#known-limits).

It keeps its own library and progress. It also shows the games and covers the Electron app knows, from `~/.config/GameLord` (on macOS, `~/Library/Application Support/GameLord`), and uses the cores there, but never writes there.

The Electron app is the one we ship.

## Build

Blood needs the patches in `blood-patches/`, so the player builds inside a patched Blood checkout. You need Blood 0.0.26. On Linux you also need SDL3 and ALSA. On macOS you need version 15 or newer, Apple Silicon and the Xcode Command Line Tools.

```bash
git clone --depth 1 --branch v0.0.26 https://github.com/anomalyco/blood ~/code/blood
git -C ~/code/blood am "$PWD"/apps/desktop-blood/blood-patches/*.patch
export BLOOD_CHECKOUT=~/code/blood
pnpm --filter @gamelord/desktop-blood player:build
```

`player:build` also runs Blood's check and lint and the player's tests, which load `test_core.c` as a real core. CI doesn't have Blood, so nothing there covers the app itself. The `player:` prefix keeps `turbo` from running these scripts in CI. `test` covers only the comparison below.

## Run

```bash
pnpm --filter @gamelord/desktop-blood player:start            # the library
pnpm --filter @gamelord/desktop-blood player:start CORE ROM   # one game
```

Use absolute paths for one game.

## The library

Add a folder with **+ Add folder**, which needs `zenity` on Linux. GameLord works out each game's system from its folder's name and its file extension, and only reads names, so a network drive is fine. It remembers what it found, looks again each time it opens, and keeps the games of a folder it can't reach.

- **Cores** download from the libretro buildbot, with `curl`, the first time you play a system.
- **Covers** come from [libretro's thumbnail server](https://thumbnails.libretro.com), with `curl`. GameLord downloads the server's list for each system and finds your games in it by title and region, so the server only sees requests for covers it has, and only for games you scroll to. Games the list doesn't have, mostly prototypes and translations, show their system's name.
- **Zipped games** are unpacked first. The last 20 are kept.
- **Saturn** needs `mpr-17933.bin` and `sega_101.bin` in `~/.local/share/gamelord-blood/bios`.
- **N64, PSP and GameCube** games are listed but can't be played yet, because their cores draw with the GPU.

| What | Where |
| --- | --- |
| Library, cores, BIOS files | `~/.local/share/gamelord-blood` |
| Save states and in-game saves, by system | `~/.local/state/gamelord-blood` |
| Covers and unpacked games | `~/.cache/gamelord-blood` |

## Compare with the Electron app

```bash
pnpm --filter @gamelord/desktop package
pnpm --filter @gamelord/desktop-blood compare            # on a hidden display, silent
pnpm --filter @gamelord/desktop-blood compare --screen   # on your display, asks first
```

Both apps open their library and play the same test game with a throwaway home folder. The command reads the screen on every refresh and presses keys, then prints skipped frames, input delay, CPU, memory and opening times. It only runs on Linux. The hidden display can't run at exactly 60 or 120 Hz, which counts against the Electron app, so quote numbers from `--screen`. `compare/compare.mjs` lists the options and what it needs.

## Known limits

- The patches are for v0.0.26. Three of the six no longer apply cleanly to v0.0.29. Blood doesn't take outside pull requests.
- On macOS there are no shaders, power animations, HDR or hidden pointer yet, and input delay is higher than the Electron app's on a 60 Hz display. #685 tracks the gaps.
- On X11, key releases, the hidden cursor and HDR don't work.
- Nintendo DS games run, but there's no touch input.
- Not built: favorites, sorting, disc swapping, cheats, core options, multi-pass shaders and GPU-rendered cores.
