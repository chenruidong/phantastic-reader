#!/bin/bash
# Builds signed Release apps and installs them.
#   scripts/install.sh mac            this Mac, into /Applications
#   scripts/install.sh DEVICE…        iPhone or iPad, by the name or identifier in `xcrun devicectl list devices`
#   --no-build                        install what was built last
set -euo pipefail
cd "$(dirname "$0")/.."; mkdir -p build
BUILD=1; TO=(); for a in "$@"; do [ "$a" = --no-build ] && BUILD=0 || TO+=("$a"); done
ID="$(sed -n 's/^BUNDLE_ID *= *//p' local.xcconfig)"
make() { # destination, folder
  [ $BUILD = 1 ] || return 0
  xcodebuild build -project Phantastic.xcodeproj -scheme Phantastic -configuration Release -destination "$1" -derivedDataPath "build/$2" -allowProvisioningUpdates > "build/$2.log" 2>&1 || { grep -E "error:" "build/$2.log" | head -20; echo "Build failed, see build/$2.log"; exit 1; }
}
IOS=0
for t in "${TO[@]}"; do
  if [ "$t" = mac ]; then
    make 'platform=macOS' dd-mac; SRC="build/dd-mac/Build/Products/Release/Phantastic.app"; DST="/Applications/Phantastic.app"
    codesign --verify --deep --strict "$SRC"; osascript -e "tell application id \"$ID\" to quit" 2>/dev/null || true; sleep 1
    rm -rf "$DST"; ditto "$SRC" "$DST"; echo "mac: installed in /Applications"
  else
    [ $IOS = 1 ] || make 'generic/platform=iOS' dd-ios; IOS=1
    xcrun devicectl device install app --device "$t" "build/dd-ios/Build/Products/Release-iphoneos/Phantastic.app" > build/install.log 2>&1 || { echo "$t: not installed"; tail -5 build/install.log; continue; }
    echo "$t: installed"
    xcrun devicectl device process launch --device "$t" --terminate-existing "$ID" > build/launch.log 2>&1 && echo "$t: opened" || { echo "$t: could not be opened from here"; grep -iE "lock|error" build/launch.log | head -3; }
  fi
done
