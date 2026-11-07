#!/bin/bash
# Build a signed Quire release and the updater manifest (latest.json).
#
#   scripts/release.sh            build into release/<version>/
#   scripts/release.sh --publish  …and create the GitHub release (needs `gh`)
#
# Env: QUIRE_REPO (default looksystems/quire), TAURI_SIGNING_PRIVATE_KEY_PATH
# (default ~/.tauri/quire.key), TAURI_SIGNING_PRIVATE_KEY_PASSWORD, NOTES.
# Bump "version" in src-tauri/tauri.conf.json first.
set -euo pipefail
cd "$(dirname "$0")/.."

REPO=${QUIRE_REPO:-looksystems/quire}
VERSION=$(node -p "require('./src-tauri/tauri.conf.json').version")
KEY_PATH=${TAURI_SIGNING_PRIVATE_KEY_PATH:-$HOME/.tauri/quire.key}
[ -f "$KEY_PATH" ] || { echo "Signing key not found at $KEY_PATH (pnpm tauri signer generate -w $KEY_PATH)"; exit 1; }
export TAURI_SIGNING_PRIVATE_KEY="$(cat "$KEY_PATH")"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}"

# Universal (Apple silicon + Intel) when the Intel target is installed:
#   rustup target add x86_64-apple-darwin
if rustup target list --installed | grep -q '^x86_64-apple-darwin$'; then
  TARGET=universal-apple-darwin; PLATFORMS="darwin-aarch64 darwin-x86_64"
else
  TARGET=aarch64-apple-darwin; PLATFORMS="darwin-aarch64"
fi

echo "Building Quire $VERSION ($TARGET)…"
pnpm tauri build --target "$TARGET" --bundles app,dmg --config '{"bundle":{"createUpdaterArtifacts":true}}'

BUNDLE=src-tauri/target/$TARGET/release/bundle
OUT=release/$VERSION
rm -rf "$OUT" && mkdir -p "$OUT"
ARCHIVE="Quire_${VERSION}_${TARGET}.app.tar.gz"
cp "$BUNDLE/macos/Quire.app.tar.gz" "$OUT/$ARCHIVE"
cp "$BUNDLE/macos/Quire.app.tar.gz.sig" "$OUT/$ARCHIVE.sig"
cp "$BUNDLE"/dmg/*.dmg "$OUT/" 2>/dev/null || echo "(no .dmg produced)"

URL="https://github.com/$REPO/releases/download/v$VERSION/$ARCHIVE"
SIG=$(cat "$OUT/$ARCHIVE.sig")
NOTES=${NOTES:-"Quire $VERSION"} node -e '
  const [out, version, url, signature, ...platforms] = process.argv.slice(1)
  const manifest = { version, notes: process.env.NOTES, pub_date: new Date().toISOString(), platforms: {} }
  for (const p of platforms) manifest.platforms[p] = { signature, url }
  require("fs").writeFileSync(out, JSON.stringify(manifest, null, 2) + "\n")
' "$OUT/latest.json" "$VERSION" "$URL" "$SIG" $PLATFORMS

echo "Release files in $OUT:"; ls -1 "$OUT"

if [ "${1:-}" = "--publish" ]; then
  gh release create "v$VERSION" "$OUT"/* --repo "$REPO" --title "Quire $VERSION" --notes "${NOTES:-Quire $VERSION}"
else
  echo; echo "Publish with:  scripts/release.sh --publish   (or: gh release create v$VERSION $OUT/* --repo $REPO)"
fi
