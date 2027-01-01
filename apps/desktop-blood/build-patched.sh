#!/bin/sh
# Checks, tests and builds the player against a Blood checkout with this folder's patches.
# Fetched Blood packages can't be patched in place, so the player is copied in as a workspace member.
# See README.md for making the checkout.
set -eu
player=$(cd "$(dirname "$0")" && pwd)
checkout=${1:-${BLOOD_CHECKOUT:?set BLOOD_CHECKOUT to a patched Blood checkout, see README.md}}
member="$checkout/apps/gamelord_player"
rm -f "$player/gamelord-player"
rm -rf "$member"
mkdir -p "$member"
trap 'rm -rf "$member"' EXIT
cp "$player"/*.blood "$player"/*.c "$player"/*.h "$player"/*.m "$member"/
# The host's tests load this like any other core.
tests=$(mktemp -d)
trap 'rm -rf "$member" "$tests"' EXIT
cc -Wall -Wextra -Werror -O2 -shared -fPIC -fvisibility=hidden -o "$tests/core.so" "$player/test_core.c"
export GAMELORD_TEST_CORE="$tests/core.so" GAMELORD_TEST_ROMS="$tests"
cd "$checkout"
blood check gamelord_player
blood lint gamelord_player
# `ui.app` has a docs test that Blood refuses once another package depends on it, so judge by the
# failure count instead of the exit status.
results=$(blood test gamelord_player 2>&1) || true
echo "$results"
case "$results" in *" failed=0 "*) ;; *) exit 1 ;; esac
blood build gamelord_player.play.main -o "$player/gamelord-player"
