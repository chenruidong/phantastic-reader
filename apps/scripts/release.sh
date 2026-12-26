#!/bin/bash
# Builds the Mac app that Homebrew installs: universal, with the helper inside, signed with a Developer ID, notarized, in a disk image.
# Nothing is published. It prints where the image is and its checksum, which go into the GitHub release and the cask.
#   SIGN_IDENTITY   the Developer ID Application certificate's fingerprint, from `security find-identity -v -p codesigning`
#   NOTARY_PROFILE  a profile saved with `xcrun notarytool store-credentials`. Without it the image is only good for trying out here
#   VERSION         instead of the project's own version
#   WORK_DIR        where to build (default: a new temporary folder)
#   CHECK_SCRIPT    an extra check of the finished app and image, run as `CHECK_SCRIPT verify FILE`
set -euo pipefail
umask 022
cd "$(dirname "$0")/.."; ROOT=$(cd .. && pwd)
: "${SIGN_IDENTITY:?}"; NOTARY_PROFILE=${NOTARY_PROFILE:-}; ID=${BUNDLE_ID:-com.chenruidong.PhantasticReader}
WORK=${WORK_DIR:-$(mktemp -d -t phantastic-release)}; mkdir -p "$WORK"; WORK=$(cd "$WORK" && pwd); echo "Building in $WORK"
[ -z "$(git -C "$ROOT" status --porcelain)" ] || { [ -z "$NOTARY_PROFILE" ] || { echo "Commit the changes first, so the release matches the repository."; exit 1; }; echo "Note: there are changes that are not committed."; }

echo "1. Building"
xcodebuild build -project Phantastic.xcodeproj -scheme Phantastic -configuration Release -destination 'generic/platform=macOS' -derivedDataPath "$WORK/dd" \
  ARCHS="arm64 x86_64" ONLY_ACTIVE_ARCH=NO BUNDLE_ID="$ID" HELPER_HOST= DEVELOPMENT_TEAM= ${VERSION:+MARKETING_VERSION="$VERSION"} \
  CODE_SIGN_IDENTITY= CODE_SIGNING_REQUIRED=NO CODE_SIGNING_ALLOWED=NO > "$WORK/build.log" 2>&1 || { grep -E "error:" "$WORK/build.log" | head -20; echo "Build failed, see $WORK/build.log"; exit 1; }
APP="$WORK/stage/Phantastic.app"; rm -rf "$WORK/stage"; mkdir -p "$WORK/stage"; ditto "$WORK/dd/Build/Products/Release/Phantastic.app" "$APP"
VERSION=$(plutil -extract CFBundleShortVersionString raw -o - "$APP/Contents/Info.plist")

echo "2. Adding the helper"
# Only files that Git knows are taken, so no library and no private settings can come along.
(cd "$ROOT" && git ls-files -z helper LICENSE NOTICE | xargs -0 tar cf -) | tar xf - -C "$APP/Contents/Resources"
rm "$APP/Contents/Resources/helper/install.sh"
for f in helper/data helper/site/private.js; do [ ! -e "$APP/Contents/Resources/$f" ] || { echo "$f must not be in the app"; exit 1; }; done
mkdir -p "$APP/Contents/Library/LaunchAgents"
python3 - "$APP/Contents/Library/LaunchAgents/$ID.helper.plist" "$ID" <<'PY'
import plistlib, sys
f, app = sys.argv[1:]
plistlib.dump({"Label": app + ".helper", "BundleProgram": "Contents/MacOS/Phantastic", "ProgramArguments": ["Phantastic", "--helper"], "AssociatedBundleIdentifiers": [app],
               "RunAtLoad": True, "KeepAlive": True, "ThrottleInterval": 10, "ProcessType": "Interactive"}, open(f, "wb"))
PY

echo "3. Signing"
# Without the sandbox of the app built from source: macOS only lets a sandboxed app start sandboxed helpers, and those could not run the drawing tools.
codesign --force --options runtime --timestamp --sign "$SIGN_IDENTITY" "$APP"
codesign --verify --deep --strict "$APP"

notarize() { # file, name
  shasum -a 256 "$1" | cut -c 1-64 > "$WORK/$2-upload.sha256"
  xcrun notarytool submit "$1" --keychain-profile "$NOTARY_PROFILE" --no-wait --output-format json > "$WORK/$2-submit.json"
  local id; id=$(plutil -extract id raw -o - "$WORK/$2-submit.json"); echo "   sent as $id"
  xcrun notarytool wait "$id" --keychain-profile "$NOTARY_PROFILE" > "$WORK/$2-wait.txt" || true
  xcrun notarytool log "$id" --keychain-profile "$NOTARY_PROFILE" "$WORK/$2-log.json"
  [ "$(plutil -extract status raw -o - "$WORK/$2-log.json")" = Accepted ] && [ "$(plutil -extract sha256 raw -o - "$WORK/$2-log.json")" = "$(cat "$WORK/$2-upload.sha256")" ] || { echo "Not accepted, see $WORK/$2-log.json"; exit 1; }
}
check() { [ -z "${CHECK_SCRIPT:-}" ] || python3 -I -B "$CHECK_SCRIPT" verify "$1"; }
if [ -n "$NOTARY_PROFILE" ]; then
  echo "4. Notarizing the app"; ditto -c -k --keepParent "$APP" "$WORK/app.zip"; notarize "$WORK/app.zip" app; xcrun stapler staple -q "$APP"; check "$APP"
fi

echo "5. Making the disk image"
DMG="$WORK/Phantastic-$VERSION.dmg"; rm -rf "$WORK/payload" "$DMG"; mkdir "$WORK/payload"; ditto "$APP" "$WORK/payload/Phantastic.app"; ln -s /Applications "$WORK/payload/Applications"
hdiutil create -quiet -volname Phantastic -srcfolder "$WORK/payload" -format UDZO "$DMG"
codesign --force --timestamp --sign "$SIGN_IDENTITY" "$DMG"
if [ -n "$NOTARY_PROFILE" ]; then echo "6. Notarizing the disk image"; notarize "$DMG" dmg; xcrun stapler staple -q "$DMG"; check "$DMG"; fi
echo "version $VERSION, $(lipo -archs "$APP/Contents/MacOS/Phantastic")"; echo "$DMG"; shasum -a 256 "$DMG" | cut -c 1-64
