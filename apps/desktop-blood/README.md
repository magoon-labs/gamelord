# GameLord in Blood

An experimental native GameLord, written in [Blood](https://github.com/anomalyco/blood), that competes with the Electron app in `apps/desktop`. It plays software-rendered libretro cores on Linux with Wayland.

It shows the games the Electron app already knows, from `~/.config/GameLord`, and never writes there. Its own save states and in-game saves are in `~/.local/state/gamelord-blood`, so the two apps don't share progress.

The Electron app is the one we ship.

## Build

Blood needs the patches in `blood-patches/`, so the player builds inside a patched Blood checkout. You need Blood 0.0.26, SDL3 and ALSA.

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

Cores the Electron app downloaded are in `~/.config/GameLord/cores`. Use absolute paths. The library can't download a core yet, so play a system once in the Electron app first.

## Compare with the Electron app

```bash
pnpm --filter @gamelord/desktop package
pnpm --filter @gamelord/desktop-blood compare            # on a hidden display, silent
pnpm --filter @gamelord/desktop-blood compare --screen   # on your display, asks first
```

Both apps open their library and play the same test game with a throwaway home folder. The command reads the screen on every refresh and presses keys, then prints skipped frames, input delay, CPU, memory and opening times. The hidden display can't run at exactly 60 or 120 Hz, which counts against the Electron app, so quote numbers from `--screen`. `compare/compare.mjs` lists the options and what it needs.

## Known limits

- The patches are for v0.0.26. Three of the six no longer apply cleanly to v0.0.29. Blood doesn't take outside pull requests.
- On X11, key releases, the hidden cursor and HDR don't work.
- The library reads its files when it opens and shows changes only after a restart. Every cover is loaded, not just the visible ones, which hasn't been tried with a large library.
- Not built: adding or scanning games, artwork download, favorites, sorting, core download, disc swapping, cheats, multi-pass shaders and GPU-rendered cores.
