#!/bin/bash
# Builds QuirePreview.appex (the Finder Quick Look extension) into ./build.
# Run after the web renderer is built (vite.quicklook.config.ts → build/web).
set -euo pipefail
cd "$(dirname "$0")"

OUT=build/QuirePreview.appex
SDK=$(xcrun --show-sdk-path)
rm -rf "$OUT"
mkdir -p "$OUT/Contents/MacOS" "$OUT/Contents/Resources"
cp Info.plist "$OUT/Contents/Info.plist"

for ARCH in arm64 x86_64; do
  xcrun swiftc -O -parse-as-library -application-extension \
    -target "$ARCH-apple-macos13.0" -sdk "$SDK" -module-name QuirePreview \
    -framework Cocoa -framework Quartz -framework WebKit \
    -Xlinker -e -Xlinker _NSExtensionMain \
    PreviewViewController.swift -o "build/QuirePreview-$ARCH"
done
lipo -create build/QuirePreview-arm64 build/QuirePreview-x86_64 -output "$OUT/Contents/MacOS/QuirePreview"
rm build/QuirePreview-arm64 build/QuirePreview-x86_64

cp -R build/web "$OUT/Contents/Resources/web"

# Ad-hoc by default; set QUIRE_SIGN_IDENTITY for a real Developer ID.
codesign --force --sign "${QUIRE_SIGN_IDENTITY:--}" --entitlements QuirePreview.entitlements --timestamp=none "$OUT"
echo "built $OUT"
