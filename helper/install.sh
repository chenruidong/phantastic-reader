#!/bin/bash
# Keeps the reader running on this Mac and opens it to the owner's tailnet. Undo with: ./install.sh remove
set -euo pipefail
cd "$(dirname "$0")"; DIR=$PWD; ID=local.phantastic; OLD=local.illustrated-reader
[ -f "$HOME/Library/LaunchAgents/$OLD.plist" ] && ID=$OLD   # set up before the app was called Phantastic: keep that one service
PLIST="$HOME/Library/LaunchAgents/$ID.plist"; PORT=8893; TPORT=10000
TS=$(command -v tailscale || echo /Applications/Tailscale.app/Contents/MacOS/Tailscale)
if [ "${1:-}" = remove ]; then launchctl bootout "gui/$UID/$ID" 2>/dev/null || true; rm -f "$PLIST"; "$TS" serve --https=$TPORT off || true; echo "Stopped. Books and pictures are still in $DIR/data"; exit; fi
NODE=$(command -v node); NAME=$("$TS" status --self --json | python3 -c 'import json,sys; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))')
OWNER=$("$TS" status --self --json | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["User"][str(d["Self"]["UserID"])]["LoginName"])')
"$TS" serve status --json | python3 -c 'import json,sys; d=json.load(sys.stdin) or {}; t=sys.argv[1]; w={k:v for k,v in (d.get("Web") or {}).items() if k.endswith(":"+t)}; ok=all(h.get("Proxy")=="http://127.0.0.1:'$PORT'" for v in w.values() for h in v["Handlers"].values()); sys.exit(0 if ok else "Port "+t+" is already used by another app")' $TPORT
lsof -nP -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1 && ! launchctl print "gui/$UID/$ID" >/dev/null 2>&1 && { echo "Port $PORT is in use"; exit 1; }
mkdir -p data "$HOME/Library/LaunchAgents"; chmod 700 data
python3 - "$PLIST" "$ID" "$NODE" "$DIR" "$PORT" "$OWNER" "$NAME:$TPORT" <<'PY'
import plistlib, sys, os
p, id, node, d, port, owner, host = sys.argv[1:]
plistlib.dump({"Label": id, "ProgramArguments": [node, d + "/helper.mjs"], "WorkingDirectory": d, "RunAtLoad": True, "KeepAlive": True, "ThrottleInterval": 10,
  "StandardOutPath": d + "/data/helper.log", "StandardErrorPath": d + "/data/helper.log",
  "EnvironmentVariables": {"PORT": port, "OWNER": owner, "HOSTS": host, "PATH": os.environ["PATH"]}}, open(p, "wb"))
PY
launchctl bootout "gui/$UID/$ID" 2>/dev/null || true; sleep 1; launchctl bootstrap "gui/$UID" "$PLIST"
"$TS" serve --bg --https=$TPORT "http://127.0.0.1:$PORT"
echo "Ready: https://$NAME:$TPORT"
