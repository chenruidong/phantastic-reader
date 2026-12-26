#!/bin/bash
# Starts the helper inside the Mac app. launchd runs this; run helper.mjs yourself when working from source.
# Everything that is yours is kept outside the app, so an upgrade never touches it:
#   ~/Library/Application Support/Phantastic/Library         books and pictures
#   ~/Library/Application Support/Phantastic/settings.json   optional, see the README
#   ~/Library/Logs/Phantastic/helper.log
set -u
HERE=$(cd "$(dirname "$0")" && pwd); CONTENTS=$(cd "$HERE/../.." && pwd)
HOMEDIR="$HOME/Library/Application Support/Phantastic"; LOGS="$HOME/Library/Logs/Phantastic"
umask 077; mkdir -p "$HOMEDIR" "$LOGS"
[ "$(stat -f %z "$LOGS/helper.log" 2>/dev/null || echo 0)" -gt 5000000 ] && mv -f "$LOGS/helper.log" "$LOGS/helper.old.log"
exec >> "$LOGS/helper.log" 2>&1 < /dev/null

# launchd knows few folders. The drawing tools are wherever your own terminal finds them, so its list is asked for, briefly.
SH=$(dscl . -read "/Users/$(id -un)" UserShell 2>/dev/null | sed 's/^UserShell: //'); case "$SH" in */zsh|*/bash) ;; *) SH=/bin/zsh ;; esac
MORE=$(/usr/bin/perl -e 'alarm 10; exec @ARGV' "$SH" -ilc 'printf "\n<<%s>>\n" "$PATH"' 2>/dev/null | sed -n 's/^<<\(.*\)>>$/\1/p' | tail -1)
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin${MORE:+:$MORE}"

NODE=$(command -v node) || { echo "$(date -u +%FT%TZ) Node.js was not found. Install it with: brew install node"; sleep 20; exit 1; }
export DATA="$HOMEDIR/Library" SETTINGS="$HOMEDIR/settings.json" APP_INFO="$CONTENTS/Info.plist"
export VERSION=$(/usr/bin/plutil -extract CFBundleShortVersionString raw -o - "$APP_INFO") SERVICE=${XPC_SERVICE_NAME:-}
cd "$HOMEDIR" && exec "$NODE" "$HERE/helper.mjs"
