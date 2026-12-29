#!/bin/sh
# Builds the windowed player against a local Blood checkout with this folder's patches applied.
# Fetched Blood packages can't be patched in place, so the spike is copied in as a workspace member.
#
#   git clone --depth 1 --branch v0.0.26 https://github.com/anomalyco/blood ~/code/blood
#   git -C ~/code/blood am "$PWD"/blood-patches/*.patch
#   ./build-patched.sh ~/code/blood
set -eu
spike=$(cd "$(dirname "$0")" && pwd)
checkout=${1:?usage: build-patched.sh BLOOD_CHECKOUT}
member="$checkout/apps/blood_spike"
mkdir -p "$member"
cp "$spike"/*.blood "$spike"/*.c "$spike"/*.h "$member"/
# Workspace members take no `source` or callback approvals.
sed -i -E 's/, source: \.Blood//g; s/, allow_callbacks: \[[^]]*\]//g' "$member/package.blood"
cd "$checkout"
blood build blood_spike.play.main -o "$spike/blood_spike"
