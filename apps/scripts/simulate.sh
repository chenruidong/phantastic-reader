#!/bin/bash
# Builds for the simulator and opens the app on each named simulator, reading from the stand-in helper on port 8897.
#   scripts/simulate.sh "iPhone 17" "iPad Pro 11-inch (M5)"
set -euo pipefail
cd "$(dirname "$0")/.."
xcodebuild build -project Phantastic.xcodeproj -scheme Phantastic -destination 'generic/platform=iOS Simulator' -derivedDataPath build/dd-sim ARCHS=arm64 2>&1 | grep -E "error:|warning: .*swift|BUILD" || true
ID="$(sed -n 's/^BUNDLE_ID *= *//p' local.xcconfig).Dev"
for S in "$@"; do
  xcrun simctl boot "$S" 2>/dev/null || true
  xcrun simctl install "$S" "build/dd-sim/Build/Products/Debug-iphonesimulator/Phantastic.app"
  SIMCTL_CHILD_READER_QUIET="${READER_QUIET-1}" SIMCTL_CHILD_READER_TEST_URL="${READER_TEST_URL:-http://127.0.0.1:8897}" xcrun simctl launch --terminate-running-process "$S" "$ID"
done
