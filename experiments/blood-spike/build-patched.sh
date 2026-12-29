#!/bin/sh
# Checks, tests and builds the player against a local Blood checkout with this folder's patches.
# Fetched Blood packages can't be patched in place, so the spike is copied in as a workspace member.
#
#   git clone --depth 1 --branch v0.0.26 https://github.com/anomalyco/blood ~/code/blood
#   git -C ~/code/blood am "$PWD"/blood-patches/*.patch
#   ./build-patched.sh ~/code/blood
set -eu
spike=$(cd "$(dirname "$0")" && pwd)
checkout=${1:?usage: build-patched.sh BLOOD_CHECKOUT}
member="$checkout/apps/blood_spike"
rm -f "$spike/blood_spike"
rm -rf "$member"
mkdir -p "$member"
trap 'rm -rf "$member"' EXIT
cp "$spike"/*.blood "$spike"/*.c "$spike"/*.h "$member"/
cd "$checkout"
blood check blood_spike
blood lint blood_spike
# `ui.app` has a docs test that Blood refuses once another package depends on it, so judge by the
# failure count instead of the exit status.
results=$(blood test blood_spike 2>&1) || true
echo "$results"
case "$results" in *" failed=0 "*) ;; *) exit 1 ;; esac
blood build blood_spike.play.main -o "$spike/blood_spike"
