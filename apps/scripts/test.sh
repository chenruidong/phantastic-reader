#!/bin/bash
# Unit tests on the Mac, against a stand-in for the helper. The real library is not touched.
set -euo pipefail
cd "$(dirname "$0")/.."; T=$(mktemp -d); mkdir -p "$T/site" "$T/data"
python3 Tests/mock/mock_helper.py "$T/site" "$T/data" 8898 > /dev/null 2>&1 & M=$!
trap 'kill $M 2>/dev/null; rm -rf "$T"' EXIT
xcodebuild test -project Phantastic.xcodeproj -scheme Phantastic -destination 'platform=macOS' -derivedDataPath build/dd -allowProvisioningUpdates \
  -test-timeouts-enabled YES -default-test-execution-time-allowance 60 -maximum-test-execution-time-allowance 60 2>&1 | grep -E "error:|warning: .*swift|Test Case.*(passed|failed)|XCTAssert|TEST (SUCC|FAIL)|BUILD FAIL" || true
