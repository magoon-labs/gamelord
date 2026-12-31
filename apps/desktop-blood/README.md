# GameLord player in Blood

An experimental native player, written in [Blood](https://github.com/anomalyco/blood), that competes with the Electron app in `apps/desktop`. It plays software-rendered libretro cores on Linux with Wayland. It has no game library: you give it a core and a ROM.

The Electron app is the one we ship.

## Build

Blood needs the patches in `blood-patches/`, so the player builds inside a patched Blood checkout. You need Blood 0.0.26, SDL3 and ALSA.

```bash
git clone --depth 1 --branch v0.0.26 https://github.com/anomalyco/blood ~/code/blood
git -C ~/code/blood am "$PWD"/apps/desktop-blood/blood-patches/*.patch
export BLOOD_CHECKOUT=~/code/blood
pnpm --filter @gamelord/desktop-blood player:build
```

`player:build` also runs Blood's check and lint and the player's tests. CI doesn't have Blood, so nothing there covers this package. The scripts aren't called `build` and `test` because `turbo` would then run them in CI.

## Run

```bash
pnpm --filter @gamelord/desktop-blood player:start CORE ROM
```

Cores the Electron app downloaded are in `~/.config/GameLord/cores`. Use absolute paths.

## Known limits

- The patches are for v0.0.26. Three of the six no longer apply cleanly to v0.0.29. Blood doesn't take outside pull requests.
- On X11, key releases, the hidden cursor and HDR don't work.
- Not built: game library, disc swapping, cheats, multi-pass shaders, in-game battery saves and GPU-rendered cores.
