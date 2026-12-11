#!/bin/sh
# Regenerate tools/fabricjs/runtime/derived-data.js from the game's own source.
#
# The table is committed, so nobody has to run this to build the client or to load a jar. Run it
# when the pinned workspace commit moves: it says, in data, what the one-line members of the game
# do, so the runtime can answer a member the client's compiler inlined away.
#
#   tools/fabricjs/names/derive-source.sh                  # the pinned commit
#   tools/fabricjs/names/derive-source.sh <sha-or-branch>  # some other one
#
# It needs curl and tar, and about 250 MiB of scratch space. Nothing is written into the checkout
# except the one generated module.
set -eu

REF="${1:-f73bff91f0f0840bc958c09ab536dbba1e146b2e}"
REPO="kingjoeishere/Eaglercraft-26.2-Workspace"
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT INT TERM

echo "fetching $REPO @ $REF"
curl -sSL "https://codeload.github.com/$REPO/tar.gz/$REF" | tar xz -C "$TMP" --strip-components=1 source

node "$ROOT/tools/fabricjs/loader/derive.js" \
  --source "$TMP/source" \
  --out "$ROOT/tools/fabricjs/runtime/derived-data.js"

echo "done: tools/fabricjs/runtime/derived-data.js (source pin $REF)"
